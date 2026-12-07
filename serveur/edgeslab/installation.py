# Ajouter un appareil depuis le PC, dans cet ordre :
#
#   1. sonder     : le PC lit l'empreinte SSH de l'appareil (vous la comparez/acceptez)
#   2. connecter  : connexion SSH avec l'utilisateur et le mot de passe (une seule fois), copie
#                   de l'agent, DÉTECTION du matériel -> liste des moteurs possibles
#   3. finaliser  : vous choisissez le moteur ; le PC dépose sa clé bridée, installe le service,
#                   vérifie que la clé suffit, envoie le moteur et l'ESSAIE sur l'appareil
#
# Le mot de passe ne reste qu'en mémoire, le temps de l'ajout ; il n'est jamais enregistré.
# Variante « depuis l'appareil » : le script GitHub a déjà installé l'agent et autorisé la clé
# du PC ; l'étape 2 se fait alors sans mot de passe.
import asyncio
import json
import logging
import secrets
import shlex
import time
from pathlib import Path

from . import materiel as M
from . import moteurs as MO
from . import ssh as S
from .appareils import ErreurAppareil, commande, commande_json, pousser_fichier

DUREE_SESSION_S = 15 * 60
BINAIRES = {("Linux", "aarch64"): "linux-arm64", ("Linux", "arm64"): "linux-arm64", ("Linux", "x86_64"): "linux-amd64",
            ("Linux", "armv7l"): "linux-arm", ("Linux", "armv6l"): "linux-arm", ("Darwin", "arm64"): "darwin-arm64"}
AGENT_DISTANT = "$HOME/.local/bin/edgeslab-agent"


def _unite_systemd(agent, utilisateur=None):
    lignes = ["[Unit]", "Description=Agent EdgesLab", "After=network-online.target", "Wants=network-online.target", "",
              "[Service]"]
    if utilisateur:
        lignes.append(f"User={utilisateur}")
    lignes += [f"ExecStart={agent}", "Restart=always", "RestartSec=3", "Nice=5", "", "[Install]",
               "WantedBy=multi-user.target" if utilisateur else "WantedBy=default.target", ""]
    return "\n".join(lignes)


journal = logging.getLogger("edgeslab.installation")


class Installations:
    def __init__(self, concentrateur, stockage, stock, agents: Path, cle_publique):
        self.c = concentrateur
        self.stockage = stockage
        self.stock = stock
        self.agents = Path(agents)
        self.cle_publique = cle_publique
        self.sessions = {}
        self._moteur_en_cours = set()

    # --- moteur : tout appareil joint doit en avoir un, sans qu'on ait à le demander ---------------------
    async def assurer_moteur(self, id_, taches):
        """À la connexion d'un appareil sans moteur choisi (arrivé par l'accueil, réinstallé...) : on reprend le moteur
        déjà présent sur l'appareil s'il démarre, sinon on installe celui qui est conseillé (tâche visible)."""
        a, lien = self.stockage.appareil(id_), self.c.liens.get(id_)
        if not a or not lien or (a.get("moteur") or {}).get("ok") or id_ in self._moteur_en_cours:
            return
        self._moteur_en_cours.add(id_)
        try:
            materiel = a.get("materiel") or {}
            options = [o for o in MO.options(materiel) if o["possible"]]
            presents = materiel.get("moteurs") or {}
            for o in options:
                if o["variante"] not in presents:
                    continue
                r = await commande_json(lien.conn, f"moteur-verifier {o['variante']}", delai=90)
                if r.get("ok"):
                    self.stockage.enregistrer_appareil(id_, moteur={
                        "variante": o["variante"], "acceleration": o.get("acceleration") or MO.acceleration_lue(r.get("peripheriques")),
                        "titre": o.get("titre"), "compat": o.get("compat"), "ok": True, "sortie": r.get("sortie"),
                        "peripheriques": r.get("peripheriques"), "diagnostic": None, "t": time.time()})
                    self.c.evenements.publier("appareil", self.c.etat(id_))
                    return
            cible = next((o for o in options if o.get("recommande")), options[0] if options else None)
            if cible:
                taches.lancer("moteur", lambda ctx: self.changer_moteur(ctx, id_, cible["variante"]), appareil=id_)
        except (ErreurAppareil, OSError, asyncio.TimeoutError) as e:
            journal.warning("choix du moteur impossible pour %s : %s", id_, e)
        finally:
            self._moteur_en_cours.discard(id_)

    def _nettoyer(self):
        maintenant = time.time()
        for sid in [s for s, v in self.sessions.items() if v["expire"] < maintenant]:
            self.fermer(sid)

    def fermer(self, sid):
        s = self.sessions.pop(sid, None)
        if s:
            s["mot_de_passe"] = None
            s["conn"].close()
            if s.get("tunnel"):
                s["tunnel"].close()

    async def _tunnel(self, via, adresse, port):
        if not via:
            return None
        try:
            return await self.c.tunnel_vers(via, adresse, port)
        except S.ErreurSSH as e:
            raise ErreurAppareil(str(e), e.code) from e

    # --- 1. empreinte ---------------------------------------------------------------------------
    async def sonder(self, hote, port=22, via=None):
        hote = hote.strip()
        adresse = hote
        if hote.endswith(".local") and not via:
            adresse = await S.resoudre(hote)
            if not adresse:
                raise ErreurAppareil(f"{hote} ne répond pas sur le réseau local (mDNS)", "injoignable")
        try:
            tunnel = await self._tunnel(via, adresse, port)
        except ErreurAppareil:
            raise
        try:
            cle_hote = await S.cle_hote(adresse, port, tunnel=tunnel)
        except S.ErreurSSH as e:
            raise ErreurAppareil(str(e), e.code) from e
        finally:
            if tunnel:
                tunnel.close()
        connu = next((a for a in self.stockage.appareils()
                      if (a.get("connexion") or {}).get("cle_hote") == cle_hote), None)
        return {"hote": hote, "adresse": adresse, "port": port, "via": via, "cle_hote": cle_hote,
                "empreinte": S.empreinte(cle_hote), "deja_ajoute": connu["nom"] if connu else None}

    # --- 2. connexion et détection --------------------------------------------------------------------
    def _journal(self, suivi, ligne, genre="sortie", remplace=False):
        """Ligne affichée en direct dans la fenêtre « Ajouter un appareil » et, si le bureau de l'appareil
        l'accepte, dans un terminal ouvert sur son écran."""
        if not suivi:
            return
        self.c.evenements.publier("journal", {"suivi": suivi, "ligne": ligne, "genre": genre, "remplace": remplace})

    async def _lancer_terminal(self, conn, script_distant):
        """Ouvre un terminal sur l'écran de l'appareil (bureau déjà ouvert) qui exécute « bash script_distant ».
        Renvoie le nom du terminal, ou None si l'appareil n'a pas de bureau ou de terminal."""
        script = ("export XDG_RUNTIME_DIR=/run/user/$(id -u) WAYLAND_DISPLAY=wayland-0 DISPLAY=:0; "
                  "export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus; "
                  "if command -v gnome-terminal >/dev/null 2>&1; then "
                  f"nohup gnome-terminal -- bash {script_distant} >/dev/null 2>&1 & echo gnome-terminal; "
                  "else for t in lxterminal xterm x-terminal-emulator; do command -v $t >/dev/null 2>&1 || continue; "
                  f"nohup $t -e bash {script_distant} >/dev/null 2>&1 & echo $t; break; done; fi")
        try:
            code, sortie, _ = await commande(conn, script, delai=15)
        except Exception:
            return None
        return sortie.strip() or None if code == 0 else None

    async def _installer_dans_terminal(self, conn, adresse, port, utilisateur, cle_hote, j):
        """Installe l'agent AVEC le script d'installation, dans un terminal visible sur l'écran de l'appareil :
        le PC envoie le script et l'agent, le terminal les exécute (animation du script), puis le PC attend
        que sa clé bridée fonctionne. Renvoie False si l'appareil n'a pas de terminal (on installe alors en silence)."""
        installateur = self.agents / "install.sh"
        code, sortie, _ = await commande(conn, "uname -sm; echo $HOME", delai=15)
        champs = (sortie.split("\n") or [""])[0].split()
        cible = BINAIRES.get(tuple(champs[:2])) if len(champs) >= 2 else None
        binaire = self.agents / f"edgeslab-agent-{cible}" if cible else None
        if not installateur.exists() or not binaire or not binaire.exists():
            return False
        commande_installer = (f"EDGESLAB_SANS_QUESTION=1 EDGESLAB_BINAIRE=/tmp/edgeslab-agent.bin bash /tmp/edgeslab-install.sh --installer --oui "
                              f"--cle-pc {shlex.quote(self.cle_publique)}\n")
        # « script » garde un vrai terminal (l'animation du script marche) et enregistre ce qu'il affiche
        lance = ("#!/usr/bin/env bash\nrm -f /tmp/edgeslab-install.rc /tmp/edgeslab-install.log\n"
                 "if command -v script >/dev/null 2>&1; then script -qefc 'bash /tmp/edgeslab-run.sh' /tmp/edgeslab-install.log; rc=$?\n"
                 "else bash /tmp/edgeslab-run.sh; rc=$?; fi\n"
                 "echo $rc > /tmp/edgeslab-install.rc\necho\n"
                 "if [ $rc -eq 0 ]; then echo 'Terminé : cette fenêtre se ferme.'; sleep 4\n"
                 "else read -r -p \"Échec de l'installation (code $rc). Entrée pour fermer. \" _; fi\n")
        j("envoi du script d'installation et de l'agent dans /tmp", "commande")
        async with conn.start_sftp_client() as sftp:
            await sftp.put(str(binaire), "/tmp/edgeslab-agent.bin")
            await sftp.put(str(installateur), "/tmp/edgeslab-install.sh")
        await commande(conn, "cat > /tmp/edgeslab-run.sh", entree=commande_installer.encode(), delai=15)
        await commande(conn, "cat > /tmp/edgeslab-lance.sh && chmod 755 /tmp/edgeslab-agent.bin", entree=lance.encode(), delai=15)
        nom = await self._lancer_terminal(conn, "/tmp/edgeslab-lance.sh")
        if not nom:
            j("pas de terminal graphique sur l'appareil : installation sans fenêtre", "sortie")
            return False
        j(f"{nom} ouvert sur l'écran de l'appareil : l'installation s'y déroule", "ok")
        j("attente de la fin de l'installation (5 minutes au plus) ; aucun mot de passe demandé", "commande")
        fin = time.time() + 300
        while time.time() < fin:
            await asyncio.sleep(3)
            _, rc, _ = await commande(conn, "cat /tmp/edgeslab-install.rc 2>/dev/null", delai=10)
            if rc.strip() not in ("", "0"):
                _, fin_log, _ = await commande(conn, "tail -n 6 /tmp/edgeslab-install.log 2>/dev/null | tr -d '\\033\\r'", delai=10)
                raise ErreurAppareil(f"le script d'installation a échoué sur l'appareil (code {rc.strip()}) : {fin_log.strip()[-400:]}",
                                     "installation")
            try:
                c2 = await S.connecter(adresse, port, utilisateur, cle_hote, cle_client=self.c.cle, mot_de_passe=None, tunnel=None)
            except S.ErreurSSH:
                continue
            try:
                code, sortie, _ = await commande(c2, "identite", delai=20)
            finally:
                c2.close()
            if code == 0 and sortie.strip().startswith("{"):
                j("agent installé et clé du PC autorisée", "ok")
                return True
        _, fin_log, _ = await commande(conn, "tail -n 6 /tmp/edgeslab-install.log 2>/dev/null | tr -d '\\033\\r'", delai=10)
        raise ErreurAppareil("l'installation sur l'appareil n'a pas abouti en 5 minutes (regardez la fenêtre sur son écran) : "
                             + fin_log.strip()[-400:], "installation")

    async def connecter(self, hote, adresse, port, utilisateur, cle_hote, mot_de_passe=None, via=None, suivi=None):
        self._nettoyer()
        j = lambda *a, **k: self._journal(suivi, *a, **k)  # noqa: E731
        j(f"ssh {utilisateur}@{adresse}" + (f" -p {port}" if port != 22 else ""), "commande")
        tunnel = await self._tunnel(via, adresse, port)
        try:
            conn = await S.connecter(adresse, port, utilisateur, cle_hote, cle_client=self.c.cle,
                                     mot_de_passe=mot_de_passe or None, tunnel=tunnel)
        except S.ErreurSSH as e:
            if tunnel:
                tunnel.close()
            if e.code == "refuse" and not mot_de_passe:
                raise ErreurAppareil("la clé du PC n'est pas autorisée sur cet appareil : entrez le mot de passe",
                                     "mot_de_passe") from e
            j(str(e), "erreur")
            raise ErreurAppareil(str(e), e.code) from e
        j("connexion établie, empreinte de l'appareil vérifiée", "ok")
        s = {"conn": conn, "tunnel": tunnel, "hote": hote, "adresse": adresse, "port": port, "utilisateur": utilisateur,
             "cle_hote": cle_hote, "via": via, "mot_de_passe": mot_de_passe or None,
             "version_ssh": conn.get_extra_info("server_version") or "", "expire": time.time() + DUREE_SESSION_S}
        try:
            # la clé du PC est-elle déjà autorisée (installation depuis l'appareil) ? alors on est
            # dans la commande bridée : seules les demandes de l'agent fonctionnent
            code, sortie, _ = await commande(conn, "identite", delai=20)
            bridee = code == 0 and sortie.strip().startswith("{")
            if bridee:
                s["mode"] = "cle"
                await self._mettre_a_jour_bride(s)
                materiel = await commande_json(conn, "materiel", delai=60)
            else:
                if not mot_de_passe:
                    raise ErreurAppareil("entrez le mot de passe de l'appareil", "mot_de_passe")
                if suivi and not via and await self._installer_dans_terminal(conn, adresse, port, utilisateur, cle_hote, j):
                    conn.close()   # installé avec le script : on repart avec la clé bridée, sans mot de passe
                    return await self.connecter(hote, adresse, port, utilisateur, cle_hote, None, via, suivi)
                s["mode"] = "mdp"
                await self._copier_agent(s, j)
                j("edgeslab-agent materiel", "commande")
                code, sortie, erreurs = await commande(conn, f'"{AGENT_DISTANT}" materiel', delai=60)
                if code != 0:
                    raise ErreurAppareil(f"l'agent ne démarre pas sur l'appareil : {erreurs.strip()[:300]}", "agent")
                materiel = json.loads(sortie)
        except Exception as e:
            j(str(e), "erreur")
            conn.close()
            raise
        j(f"matériel lu : {materiel.get('modele') or materiel.get('hote')}, {materiel.get('coeurs')} coeurs", "ok")
        s["suivi"] = suivi
        s["materiel"] = materiel
        sid = secrets.token_urlsafe(12)
        self.sessions[sid] = s
        options = MO.options(materiel)
        return {"session": sid, "materiel": materiel, "fiche": M.identifier(materiel), "moteurs": options,
                "conseil": MO.conseil(materiel, options), "mode": s["mode"], "nom": materiel.get("hote") or hote}

    async def _copier_agent(self, s, j=lambda *a, **k: None):
        conn = s["conn"]
        j("uname -sm", "commande")
        code, sortie, _ = await commande(conn, 'uname -sm; echo "$HOME"', delai=15)
        lignes = sortie.split("\n")
        champs = lignes[0].split() if lignes else []
        cible = BINAIRES.get(tuple(champs[:2])) if len(champs) >= 2 else None
        if not cible:
            raise ErreurAppareil(f"système non pris en charge : {lignes[0] if lignes else '?'}", "systeme")
        binaire = self.agents / f"edgeslab-agent-{cible}"
        if not binaire.exists():
            raise ErreurAppareil(f"agent {cible} absent du PC (reconstruisez EdgesLab)", "agent")
        j(lignes[0] if lignes else "?")
        s["home"] = lignes[1].strip() if len(lignes) > 1 else ""
        s["os"] = champs[0]
        j('mkdir -p ~/.local/bin', "commande")
        await commande(conn, 'mkdir -p "$HOME/.local/bin"', delai=15)
        taille = binaire.stat().st_size
        j(f"envoi de l'agent EdgesLab ({binaire.name}, {taille / 1048576:.1f} Mo)", "commande")
        dernier = [-1]

        def progression(_src, _dst, fait, total):
            pct = int(100 * fait / max(total, 1)) // 5 * 5
            if pct != dernier[0]:
                dernier[0] = pct
                j("[" + "#" * (pct // 5) + "." * (20 - pct // 5) + f"] {pct} %", "barre", remplace=pct > 0)

        async with conn.start_sftp_client() as sftp:
            await sftp.put(str(binaire), f"{s['home']}/.local/bin/edgeslab-agent.nouveau", progress_handler=progression)
        j("chmod +x puis essai : edgeslab-agent version", "commande")
        code, _, erreurs = await commande(
            conn, f'chmod 755 "{AGENT_DISTANT}.nouveau" && "{AGENT_DISTANT}.nouveau" version >/dev/null '
                  f'&& mv -f "{AGENT_DISTANT}.nouveau" "{AGENT_DISTANT}"', delai=30)
        if code != 0:
            raise ErreurAppareil(f"l'agent ne démarre pas sur l'appareil : {erreurs.strip()[:300]}", "agent")

    async def _mettre_a_jour_bride(self, s):
        """Installation depuis l'appareil : on remplace l'agent s'il est plus ancien que celui du PC."""
        from . import __version__
        conn = s["conn"]
        ident = await commande_json(conn, "identite", delai=20)
        if ident.get("version") == __version__:
            return
        materiel = await commande_json(conn, "materiel", delai=60)
        cible = f"{materiel.get('os')}-{materiel.get('architecture')}"
        binaire = self.agents / f"edgeslab-agent-{cible}"
        if binaire.exists():
            await pousser_fichier(conn, f"mettre-a-jour {binaire.stat().st_size}", binaire)
            await asyncio.sleep(2)

    # --- 3. finalisation (tâche en arrière-plan) ------------------------------------------------------
    def options_session(self, sid):
        s = self.sessions.get(sid)
        if not s:
            raise ErreurAppareil("ajout expiré : recommencez", "expire")
        return s

    async def finaliser(self, ctx, sid, variante, nom=None):
        s = self.options_session(sid)
        option = next((o for o in MO.options(s["materiel"]) if o["variante"] == variante), None)
        if variante and (not option or not option["possible"]):
            raise ErreurAppareil("ce moteur ne peut pas marcher sur cet appareil", "moteur")
        conn = s["conn"]
        try:
            if s["mode"] == "mdp":
                await ctx.evenement({"type": "etape", "etape": "cle", "detail": "clé du PC limitée à EdgesLab"})
                self._journal(s.get("suivi"), "autorisation de la clé du PC (bridée : ne lance que l'agent)", "commande")
                await self._autoriser_cle(s)
                self._journal(s.get("suivi"), "clé du PC autorisée", "ok")
                await ctx.evenement({"type": "etape", "etape": "service"})
                self._journal(s.get("suivi"), "installation du service au démarrage", "commande")
                mode_service = await self._installer_service(s)
                self._journal(s.get("suivi"), mode_service, "ok")
                await ctx.evenement({"type": "etape", "etape": "service", "detail": mode_service})
            # à partir d'ici, plus de mot de passe : on vérifie que la clé bridée suffit
            s["mot_de_passe"] = None
            await ctx.evenement({"type": "etape", "etape": "liaison", "detail": "connexion avec la clé du PC"})
            try:
                cle_conn = await self.c.connexion_ssh({"hote": s["adresse"], "port": s["port"], "via": s["via"],
                                                       "utilisateur": s["utilisateur"], "cle_hote": s["cle_hote"]})
            except S.ErreurSSH as e:
                raise ErreurAppareil(f"la clé du PC ne suffit pas pour se connecter : {e}", e.code) from e
            try:
                ident = await commande_json(cle_conn, "identite", delai=20)
                for _ in range(20):   # le service vient peut-être juste de démarrer
                    etat = await commande_json(cle_conn, "etat", delai=20)
                    if etat.get("service"):
                        break
                    await asyncio.sleep(0.5)
                choix = None
                if option:
                    await ctx.evenement({"type": "etape", "etape": "moteur", "detail": option["titre"]})
                    choix = await self.c.installer_moteur(cle_conn, option, self.stock, ctx)
            finally:
                self.c.fermer_connexion(cle_conn)
            id_ = ident["id"]
            nom_mdns = (ident.get("hote") or "").split(".")[0]
            self.stockage.enregistrer_appareil(
                id_, nom=(nom or s["materiel"].get("hote") or s["hote"])[:64], statut="approuve",
                materiel=s["materiel"], vu=time.time(), moteur=choix,
                connexion={"hote": s["adresse"], "port": s["port"], "utilisateur": s["utilisateur"],
                           "cle_hote": s["cle_hote"], "via": s["via"],
                           "nom_mdns": f"{nom_mdns}.local" if nom_mdns and not s["via"] else None})
            self.c.surveiller(id_)
            self.c.evenements.publier("appareil", self.c.etat(id_))
            if choix and not choix["ok"]:
                await ctx.evenement({"type": "etape", "etape": "essai", "etat": "erreur", "detail": choix["sortie"]})
            return {"appareil": id_, "moteur": choix}
        finally:
            self.fermer(sid)

    async def _autoriser_cle(self, s):
        conn = s["conn"]
        ligne = S.ligne_autorisee(self.cle_publique, f'{s["home"]}/.local/bin/edgeslab-agent', s["version_ssh"])
        b64 = self.cle_publique.split()[1]
        script = ('umask 077; mkdir -p "$HOME/.ssh"; f="$HOME/.ssh/authorized_keys"; touch "$f"; l="$(cat)"; '
                  f'grep -v -F {shlex.quote(b64)} "$f" > "$f.edgeslab" || true; '
                  'printf "%s\\n" "$l" >> "$f.edgeslab"; mv -f "$f.edgeslab" "$f"; chmod 600 "$f"')
        code, _, erreurs = await commande(conn, f"sh -c {shlex.quote(script)}", entree=(ligne + "\n").encode(), delai=20)
        if code != 0:
            raise ErreurAppareil(f"impossible d'autoriser la clé du PC : {erreurs.strip()[:300]}", "cle")

    async def _installer_service(self, s):
        """Service qui démarre avec l'appareil ; renvoie le mode utilisé (pour l'affichage)."""
        conn, mdp, agent = s["conn"], (s["mot_de_passe"] or "") + "\n", f'{s["home"]}/.local/bin/edgeslab-agent'
        if s.get("os") == "Darwin":
            plist = (f'<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Label</key>'
                     f'<string>lab.edges.agent</string><key>ProgramArguments</key><array><string>{agent}</string>'
                     f'</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>')
            p = "$HOME/Library/LaunchAgents/lab.edges.agent.plist"
            await commande(conn, f'mkdir -p "$HOME/Library/LaunchAgents" && cat > "{p}" && '
                                 f'(launchctl unload "{p}" 2>/dev/null; launchctl load "{p}")', entree=plist.encode())
            return "launchd (démarre à la connexion)"
        a_systemd = (await commande(conn, "command -v systemctl", delai=10))[0] == 0
        sudo_ok = a_systemd and (await commande(conn, "sudo -S -p '' true", entree=mdp.encode(), delai=20))[0] == 0
        if sudo_ok:
            await commande(conn, "cat > /tmp/edgeslab-agent.service",
                           entree=_unite_systemd(agent, s["utilisateur"]).encode())
            script = ("install -m 644 /tmp/edgeslab-agent.service /etc/systemd/system/edgeslab-agent.service && "
                      "rm -f /tmp/edgeslab-agent.service && systemctl daemon-reload && "
                      "systemctl enable edgeslab-agent >/dev/null 2>&1 && systemctl restart edgeslab-agent")
            code, _, erreurs = await commande(conn, f"sudo -S -p '' sh -c {shlex.quote(script)}", entree=mdp.encode(),
                                              delai=60)
            if code == 0:
                # un ancien service « utilisateur » ferait tourner un deuxième agent
                await commande(conn, "systemctl --user disable --now edgeslab-agent >/dev/null 2>&1; true", delai=20)
                return "service système (systemd), démarre avec l'appareil"
        if a_systemd and (await commande(conn, "systemctl --user show-environment >/dev/null", delai=10))[0] == 0:
            await commande(conn, 'mkdir -p "$HOME/.config/systemd/user" && '
                                 'cat > "$HOME/.config/systemd/user/edgeslab-agent.service"',
                           entree=_unite_systemd(agent).encode())
            await commande(conn, "systemctl --user daemon-reload && systemctl --user enable edgeslab-agent >/dev/null 2>&1 "
                                 "&& systemctl --user restart edgeslab-agent; loginctl enable-linger \"$USER\" 2>/dev/null; true",
                           delai=30)
            return "service utilisateur (systemd --user)"
        await commande(conn, f'mkdir -p "$HOME/.local/share/edgeslab"; (pkill -f "{agent}$" || true); '
                             f'nohup "{agent}" > "$HOME/.local/share/edgeslab/agent.log" 2>&1 & echo $! > '
                             '"$HOME/.local/share/edgeslab/agent.pid"', delai=20)
        return "lancé sans service : il ne redémarrera pas tout seul après un redémarrage"

    # --- changer de moteur plus tard -------------------------------------------------------------------
    async def changer_moteur(self, ctx, id_, variante):
        a = self.stockage.appareil(id_)
        if not a or not a.get("connexion"):
            raise ErreurAppareil("appareil inconnu", "introuvable")
        lien = self.c.liens.get(id_)
        if not lien:
            raise ErreurAppareil("l'appareil est hors ligne", "hors_ligne")
        option = next((o for o in MO.options(a["materiel"] or {}) if o["variante"] == variante), None)
        if not option or not option["possible"]:
            raise ErreurAppareil("ce moteur ne peut pas marcher sur cet appareil", "moteur")
        choix = await self.c.installer_moteur(lien.conn, option, self.stock, ctx)
        if choix["ok"]:
            if lien.moteur.get("etat") == "pret":
                await self.c.appeler(id_, "moteur.arreter", {}, delai=30)
            self.stockage.enregistrer_appareil(id_, moteur=choix)
            self.c.evenements.publier("appareil", self.c.etat(id_))
        return choix
