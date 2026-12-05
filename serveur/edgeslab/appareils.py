# Liaison avec les appareils : c'est le PC qui appelle chaque edge par SSH (port 22, déjà
# ouvert sur l'appareil). Le PC n'a aucun port ouvert vers le réseau.
#
# Pour chaque appareil ajouté, le PC garde une connexion SSH (clé du PC, empreinte de
# l'appareil exigée) et, dedans, lance « relier » : l'entrée et la sortie sont branchées sur
# le service de l'agent. Sur cette liaison passent la fiche matériel, les mesures (1 par
# seconde), l'état du moteur llama.cpp, et des "appels" du PC dont la réponse arrive en un
# ou plusieurs messages (flux de tokens). Un objet JSON par ligne.
#
# Les fichiers (modèles, moteurs) passent par d'autres commandes SSH dans la même connexion,
# le partage d'écran par un transfert de port SSH vers le serveur d'écran LOCAL de l'appareil.
# Si la liaison coupe, le PC se reconnecte tout seul (et retrouve l'appareil par son nom
# mDNS s'il a changé d'adresse : l'empreinte garantit que c'est bien le même).
import asyncio
import json
import time
import uuid
from collections import deque
from pathlib import Path
from urllib.parse import quote

from . import diagnostic as D
from . import materiel as M
from . import ssh as S

HISTORIQUE_S = 15 * 60       # mesures gardées en mémoire par appareil (1 par seconde)
MORCEAU = 1 << 20            # envoi des fichiers par morceaux de 1 Mio


class ErreurAppareil(Exception):
    def __init__(self, message, code="erreur"):
        super().__init__(message)
        self.code = code


class Lien:
    """Un appareil connecté : sa connexion SSH et la liaison avec son agent."""

    def __init__(self, id_, conn, processus, bonjour, adresse):
        self.id = id_
        self.conn = conn
        self.processus = processus
        self.bonjour = bonjour
        self.adresse = adresse
        self.connecte_depuis = time.time()
        self.mesures = deque(maxlen=HISTORIQUE_S)
        self.sante = ()     # codes des constats de santé déjà publiés
        self.recues = 0     # mesures reçues (la santé est relue toutes les 5)
        self.rpc = {}       # serveur RPC actif : l'appareil aide un modèle réparti
        self.moteur = bonjour.get("moteur") or {"etat": "arret"}
        self.modeles = bonjour.get("modeles") or []
        self.attentes = {}   # req -> Future (réponse unique)
        self.flux = {}       # req -> Queue (réponses en plusieurs messages)
        self.verrou = asyncio.Lock()

    async def envoyer(self, message):
        async with self.verrou:
            self.processus.stdin.write((json.dumps(message) + "\n").encode())
            await self.processus.stdin.drain()


async def commande(conn, demande, entree=None, delai=120):
    """Lance une demande de l'agent (« edgeslab-agent ssh ») ; renvoie (code, sortie, erreurs)."""
    try:
        r = await asyncio.wait_for(conn.run(demande, input=entree, encoding=None, check=False), timeout=delai)
    except asyncio.TimeoutError as e:
        raise ErreurAppareil(f"l'appareil ne répond pas ({demande.split()[0]})", "delai") from e
    return r.exit_status, (r.stdout or b"").decode(errors="replace"), (r.stderr or b"").decode(errors="replace")


async def commande_json(conn, demande, entree=None, delai=120):
    code, sortie, erreurs = await commande(conn, demande, entree, delai)
    if code != 0:
        raise ErreurAppareil((erreurs or sortie).strip() or f"échec de « {demande} »", "agent")
    try:
        return json.loads(sortie.strip().splitlines()[-1])
    except (ValueError, IndexError) as e:
        raise ErreurAppareil(f"réponse illisible de l'agent ({demande.split()[0]})", "agent") from e


async def pousser_fichier(conn, demande, local: Path, decalage=0, progression=None):
    """Envoie un fichier à une demande de l'agent (recevoir, moteur-recevoir...) par morceaux."""
    processus = await conn.create_process(demande, encoding=None)
    taille = local.stat().st_size
    fait = decalage
    try:
        try:
            with open(local, "rb") as f:
                f.seek(decalage)
                while morceau := f.read(MORCEAU):
                    processus.stdin.write(morceau)
                    await processus.stdin.drain()
                    fait += len(morceau)
                    if progression:
                        await progression(fait, taille)
            processus.stdin.write_eof()
        except (BrokenPipeError, ConnectionResetError):
            pass   # l'agent a refusé l'envoi et s'est arrêté : sa raison est dans stderr, lue ci-dessous
        r = await asyncio.wait_for(processus.wait(check=False), timeout=600)
    finally:
        processus.close()
    if r.exit_status != 0:
        raise ErreurAppareil(((r.stderr or b"").decode(errors="replace") or "envoi refusé").strip(), "envoi")
    return (r.stdout or b"").decode(errors="replace")


class Concentrateur:
    def __init__(self, stockage, evenements, cle, agents=None, version=None):
        self.stockage = stockage
        self.evenements = evenements   # diffuseur vers l'interface (voir evenements.py)
        self.cle = cle                 # clé privée SSH du PC
        self.liens = {}                # id -> Lien
        self.surveillances = {}        # id -> tâche qui garde la liaison ouverte
        self.problemes = {}            # id -> {code, message, t} : pourquoi il n'est pas connecté
        self.activites = {}            # id appareil -> {type, libelle, tache, depuis}
        self._tunnels = {}             # connexion -> connexion de la passerelle qui la porte
        self.pont = None               # accueil.Accueil : appareils qui appellent le PC (voir accueil.py)
        self._reveil = {}              # id -> événement qui réveille la reconnexion d'un appareil
        self.agents = Path(agents) if agents else None   # agents à jour, un par système
        self.version = version
        self.mises_a_jour = set()      # (appareil, version) déjà tentées

    # --- état pour l'interface ------------------------------------------------------------
    def etat(self, id_):
        a = self.stockage.appareil(id_)
        if not a:
            return None
        lien = self.liens.get(id_)
        materiel = a["materiel"] or {}
        choix = a.get("moteur") or {}
        cx = a.get("connexion") or {}
        derniere = lien.mesures[-1] if lien and lien.mesures else None
        acceleration = choix.get("acceleration") or M.acceleration(materiel)
        return {
            "id": a["id"], "nom": a["nom"], "statut": a["statut"],
            "en_ligne": lien is not None, "vu": a["vu"], "materiel": materiel, "fiche": M.identifier(materiel),
            "acceleration": acceleration, "rendement": a.get("rendement"),
            # estimation recalée sur l'appareil : surcoût du moteur mesuré, version de llama.cpp
            "surcout_moteur": self.stockage.surcout_moteur(id_, acceleration), "compat": choix.get("compat"),
            "moteur_choisi": choix or None,
            "moteur": lien.moteur if lien else {"etat": "hors_ligne"},
            "modeles_locaux": lien.modeles if lien else [],
            "mesure": derniere, "liaison": self._liaison(a),
            "connexion": {"hote": cx.get("hote"), "utilisateur": cx.get("utilisateur"), "port": cx.get("port", 22),
                          "via": cx.get("via"), "empreinte": S.empreinte(cx["cle_hote"]) if cx.get("cle_hote") else None},
            "probleme": None if lien else (self.problemes.get(id_) if cx else {
                "code": "ancien", "message": "ajouté avec l'ancienne version d'EdgesLab : retirez-le puis ajoutez-le à nouveau"}),
            "activite": self.activites.get(id_),
            "aide": (lien.rpc if lien and lien.rpc.get("actif") else None),
            # ce qui freine l'appareil en ce moment (30 dernières secondes de mesures, moteur)
            "sante": D.sante(list(lien.mesures)[-30:], lien.moteur, acceleration) if lien else [],
        }

    def etats(self):
        return [e for a in self.stockage.appareils() if (e := self.etat(a["id"]))]

    def _liaison(self, a):
        cx = a.get("connexion") or {}
        if not cx:
            return None
        if cx.get("via"):
            return {"type": "passerelle", "via": cx["via"], "adresse": cx.get("hote")}
        return {"type": "local", "adresse": cx.get("hote")}

    def mesures(self, id_, depuis=0):
        lien = self.liens.get(id_)
        if not lien:
            return []
        return [m for m in lien.mesures if m.get("t", 0) > depuis]

    def definir_activite(self, id_, type_=None, libelle=None, tache=None):
        if type_ is None:
            self.activites.pop(id_, None)
        else:
            self.activites[id_] = {"type": type_, "libelle": libelle, "tache": tache, "depuis": time.time()}
        self.evenements.publier("appareil", self.etat(id_))

    # --- garder la liaison ouverte -----------------------------------------------------------
    def demarrer(self):
        for a in self.stockage.appareils():
            if a.get("connexion"):
                self.surveiller(a["id"])

    async def arreter(self):
        for t in list(self.surveillances.values()):
            t.cancel()
        await asyncio.gather(*self.surveillances.values(), return_exceptions=True)
        self.surveillances.clear()

    def surveiller(self, id_):
        t = self.surveillances.get(id_)
        if t is None or t.done():
            self.surveillances[id_] = asyncio.create_task(self._maintenir(id_))

    def _probleme(self, id_, code, message):
        self.problemes[id_] = {"code": code, "message": message, "t": time.time()}
        self.evenements.publier("appareil", self.etat(id_))

    async def tunnel_vers(self, via, hote, port=22):
        """Connexion à travers un appareil passerelle (ex. la Jetson branchée sur la Pi).
        La passerelle autorise d'abord la clé du PC à rejoindre CE port SSH (et lui seul),
        puis le PC ouvre une nouvelle connexion vers elle, qui porte cette autorisation."""
        passerelle = self.liens.get(via)
        a = self.stockage.appareil(via)
        if not passerelle or not a:
            raise S.ErreurSSH("l'appareil passerelle n'est pas connecté", "passerelle")
        code, _, erreurs = await commande(passerelle.conn, f"autoriser-passage {hote} {int(port)}", delai=20)
        if code != 0:
            raise S.ErreurSSH(f"la passerelle refuse le passage : {erreurs.strip()[:200]}", "passerelle")
        return await self.connexion_ssh(a["connexion"])

    def reveiller(self, id_):
        """Un appareil vient d'ouvrir une connexion vers le PC : on se reconnecte tout de suite."""
        if e := self._reveil.get(id_):
            e.set()

    async def _dormir(self, id_, delai):
        e = self._reveil.setdefault(id_, asyncio.Event())
        e.clear()
        try:
            await asyncio.wait_for(e.wait(), delai)
        except asyncio.TimeoutError:
            pass

    async def connexion_ssh(self, cx, hote=None):
        """Connexion SSH par la clé du PC (à travers l'appareil passerelle si besoin, ou par le pont d'un appareil
        qui appelle le PC)."""
        if cx.get("pont"):
            if not self.pont:
                raise S.ErreurSSH("l'accueil du PC n'est pas démarré", "injoignable")
            adresse, port, serveur = await self.pont.ouvrir(cx["pont"])
            try:
                conn = await S.connecter(adresse, port, cx["utilisateur"], cx["cle_hote"], cle_client=self.cle)
            except S.ErreurSSH:
                serveur.close()
                raise
            self._tunnels[id(conn)] = serveur
            return conn
        tunnel = await self.tunnel_vers(cx["via"], hote or cx["hote"], cx.get("port", 22)) if cx.get("via") else None
        try:
            conn = await S.connecter(hote or cx["hote"], cx.get("port", 22), cx["utilisateur"], cx["cle_hote"],
                                     cle_client=self.cle, tunnel=tunnel)
        except S.ErreurSSH:
            if tunnel:
                tunnel.close()
            raise
        if tunnel:
            self._tunnels[id(conn)] = tunnel
        return conn

    def fermer_connexion(self, conn):
        conn.close()
        if t := self._tunnels.pop(id(conn), None):
            t.close()

    async def _maintenir(self, id_):
        attente, echecs = 2, 0
        while True:
            a = self.stockage.appareil(id_)
            if not a or not a.get("connexion"):
                return
            cx = a["connexion"]
            try:
                conn = await self.connexion_ssh(cx)
            except S.ErreurSSH as e:
                echecs += 1
                # l'appareil a peut-être changé d'adresse : on le cherche par son nom (mDNS)
                if e.code == "injoignable" and echecs % 3 == 0 and cx.get("nom_mdns"):
                    ip = await S.resoudre(cx["nom_mdns"])
                    if ip and ip != cx["hote"]:
                        try:
                            conn = await self.connexion_ssh(cx, hote=ip)
                            self.stockage.enregistrer_appareil(id_, connexion={**cx, "hote": ip})
                        except S.ErreurSSH:
                            conn = None
                        if conn:
                            await self._servir(id_, conn)
                            attente, echecs = 2, 0
                            continue
                self._probleme(id_, e.code, str(e))
                await self._dormir(id_, 60 if e.code in ("empreinte", "refuse") else attente)
                attente = min(attente * 2, 30)
                continue
            debut = time.time()
            await self._servir(id_, conn)
            if time.time() - debut > 60:
                attente, echecs = 2, 0
            await self._dormir(id_, attente)
            attente = min(attente * 2, 30)

    async def _servir(self, id_, conn):
        """Une liaison : bonjour, puis lecture des messages jusqu'à la coupure."""
        lien = None
        try:
            processus = await conn.create_process("relier", encoding=None)
            ligne = await asyncio.wait_for(processus.stdout.readline(), timeout=30)
            bonjour = json.loads(ligne or b"{}")
            if bonjour.get("type") == "service_arrete":
                self._probleme(id_, "service", "le service de l'agent est arrêté sur l'appareil")
                return
            if bonjour.get("type") != "bonjour":
                self._probleme(id_, "agent", "l'agent de l'appareil ne répond pas comme prévu")
                return
            if bonjour.get("id") != id_:
                self._probleme(id_, "agent", "un autre agent répond à cette adresse")
                return
            if await self._mettre_a_jour(id_, conn, bonjour):
                return   # l'agent redémarre avec la nouvelle version : on se reconnecte
            lien = Lien(id_, conn, processus, bonjour, conn.get_extra_info("peername", ("", 0))[0])
            self.liens[id_] = lien
            self.problemes.pop(id_, None)
            self.stockage.enregistrer_appareil(id_, materiel=bonjour.get("materiel") or {}, vu=time.time())
            self.evenements.publier("appareil", self.etat(id_))
            while ligne := await processus.stdout.readline():
                try:
                    msg = json.loads(ligne)
                except ValueError:
                    continue
                await self._recevoir(lien, msg)
        except (OSError, asyncio.TimeoutError, ValueError) as e:
            self._probleme(id_, "coupure", f"liaison coupée ({e or type(e).__name__})")
        except Exception as e:  # noqa: BLE001 : erreur SSH inattendue -> on se reconnecte
            self._probleme(id_, "coupure", f"liaison coupée ({e or type(e).__name__})")
        finally:
            if lien and self.liens.get(id_) is lien:
                del self.liens[id_]
                self.stockage.enregistrer_appareil(id_, vu=time.time())
                for f in lien.attentes.values():
                    if not f.done():
                        f.set_exception(ErreurAppareil("appareil déconnecté", "hors_ligne"))
                for q in lien.flux.values():
                    q.put_nowait({"type": "erreur", "message": "appareil déconnecté", "code": "hors_ligne"})
                if id_ not in self.problemes:
                    self._probleme(id_, "coupure", "liaison coupée")
                self.evenements.publier("appareil", self.etat(id_))
            self.fermer_connexion(conn)

    async def _mettre_a_jour(self, id_, conn, bonjour):
        """L'agent de l'appareil est plus ancien que celui du PC : on envoie le nouveau (une fois)."""
        if not self.agents or not self.version or bonjour.get("version") == self.version:
            return False
        if (id_, self.version) in self.mises_a_jour:
            return False
        self.mises_a_jour.add((id_, self.version))
        m = bonjour.get("materiel") or {}
        binaire = self.agents / f"edgeslab-agent-{m.get('os')}-{m.get('architecture')}"
        if not binaire.exists():
            return False
        try:
            await pousser_fichier(conn, f"mettre-a-jour {binaire.stat().st_size}", binaire)
        except ErreurAppareil as e:
            self._probleme(id_, "mise_a_jour", f"mise à jour de l'agent impossible : {e}")
            return False
        self._probleme(id_, "mise_a_jour", f"agent mis à jour ({bonjour.get('version')} -> {self.version}), redémarrage")
        return True

    async def _recevoir(self, lien, msg):
        t = msg.get("type")
        if t == "mesures":
            msg["t"] = msg.get("t") or time.time()
            lien.mesures.append(msg)
            self.evenements.publier("mesures", {"appareil": lien.id, "mesure": msg}, bruyant=True)
            # la santé (swap, bridage...) se lit sur les mesures : on republie l'appareil quand elle change
            lien.recues += 1
            if lien.recues % 5 == 0:
                etat = self.etat(lien.id)
                codes = tuple(c["code"] for c in (etat or {}).get("sante") or [])
                if etat and codes != lien.sante:
                    lien.sante = codes
                    self.evenements.publier("appareil", etat)
        elif t == "moteur":
            lien.moteur = {k: v for k, v in msg.items() if k != "type"}
            self.evenements.publier("appareil", self.etat(lien.id))
        elif t == "rpc":
            lien.rpc = {k: v for k, v in msg.items() if k != "type"}
            self.evenements.publier("appareil", self.etat(lien.id))
        elif t == "modeles":
            lien.modeles = msg.get("modeles") or []
            self.evenements.publier("appareil", self.etat(lien.id))
        elif t == "materiel":
            self.stockage.enregistrer_appareil(lien.id, materiel=msg.get("materiel") or {})
            self.evenements.publier("appareil", self.etat(lien.id))
        elif t in ("flux", "progression"):
            q = lien.flux.get(msg.get("req"))
            if q:
                q.put_nowait(msg)
        elif t in ("reponse", "fin", "erreur"):
            req = msg.get("req")
            if req in lien.flux:
                lien.flux[req].put_nowait(msg)
            f = lien.attentes.pop(req, None)
            if f and not f.done():
                if t == "erreur":
                    f.set_exception(ErreurAppareil(msg.get("message") or "erreur de l'appareil", msg.get("code") or "erreur"))
                else:
                    f.set_result(msg)

    # --- appels vers un agent --------------------------------------------------------------
    def _lien(self, id_):
        lien = self.liens.get(id_)
        if not lien:
            raise ErreurAppareil("l'appareil est hors ligne", "hors_ligne")
        return lien

    async def appeler(self, id_, action, params=None, delai=30):
        """Appel avec une seule réponse."""
        lien = self._lien(id_)
        req = uuid.uuid4().hex[:10]
        f = asyncio.get_running_loop().create_future()
        lien.attentes[req] = f
        await lien.envoyer({"type": "rpc", "req": req, "action": action, "params": params or {}})
        try:
            return await asyncio.wait_for(f, timeout=delai)
        except asyncio.TimeoutError as e:
            raise ErreurAppareil(f"l'appareil n'a pas répondu ({action})", "delai") from e
        finally:
            lien.attentes.pop(req, None)

    async def appeler_flux(self, id_, action, params=None, delai_silence=180):
        """Appel dont la réponse arrive en plusieurs messages (tokens, progression)."""
        lien = self._lien(id_)
        req = uuid.uuid4().hex[:10]
        q = asyncio.Queue()
        lien.flux[req] = q
        await lien.envoyer({"type": "rpc", "req": req, "action": action, "params": params or {}})
        try:
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=delai_silence)
                except asyncio.TimeoutError as e:
                    raise ErreurAppareil("l'appareil ne répond plus", "delai") from e
                if msg.get("type") == "erreur":
                    raise ErreurAppareil(msg.get("message") or "erreur de l'appareil", msg.get("code") or "erreur")
                yield msg
                if msg.get("type") in ("fin", "reponse"):
                    return
        finally:
            lien.flux.pop(req, None)
            if id_ in self.liens and self.liens[id_] is lien:
                try:
                    await lien.envoyer({"type": "rpc", "req": uuid.uuid4().hex[:10], "action": "annuler",
                                        "params": {"cible": req}})
                except Exception:
                    pass

    # --- fichiers et moteur ----------------------------------------------------------------------
    async def envoyer_fichier(self, id_, local: Path, relatif: str, progression=None):
        """Pousse un fichier de modèle vers l'appareil, en reprenant un envoi coupé."""
        lien = self._lien(id_)
        taille = local.stat().st_size
        e = await self.appeler(id_, "fichier.etat", {"chemin": relatif})
        if e.get("complet") == taille:
            return 0
        decalage = e.get("partiel") or 0
        if decalage > taille:
            decalage = 0
        await pousser_fichier(lien.conn, f"recevoir {quote(relatif)} {taille} {decalage}", local, decalage, progression)
        await self.appeler(id_, "modeles")
        return taille - decalage

    async def telecharger_direct(self, id_, relatif: str, taille: int, url: str, progression=None):
        """L'appareil télécharge lui-même le fichier depuis Hugging Face (s'il a Internet), avec reprise.
        Lève ErreurAppareil s'il n'y arrive pas : l'appelant envoie alors le fichier par SSH."""
        lien = self._lien(id_)
        processus = await lien.conn.create_process(f"telecharger {quote(relatif)} {taille} {url}", encoding=None)

        async def suivre():
            while True:
                await asyncio.sleep(2)
                try:
                    e = await self.appeler(id_, "fichier.etat", {"chemin": relatif})
                except Exception:  # noqa: BLE001
                    continue
                if progression and e.get("partiel") is not None:
                    await progression(min(e["partiel"], taille), taille)

        suivi = asyncio.create_task(suivre())
        try:
            r = await processus.wait(check=False)
        finally:
            suivi.cancel()
            processus.close()
        if r.exit_status != 0:
            raise ErreurAppareil(((r.stderr or b"").decode(errors="replace") or "téléchargement impossible").strip(), "telechargement")
        await self.appeler(id_, "modeles")
        return taille

    async def installer_moteur(self, conn, option, stock, ctx):
        """Envoie et ESSAIE le moteur choisi sur l'appareil. Renvoie le choix enregistré."""
        from . import moteurs as MO
        variante = option["variante"]
        if variante == "systeme":
            r = await commande_json(conn, "moteur-verifier systeme", delai=60)
        else:
            await commande_json(conn, f"moteur-vider {variante}")
            noms = MO.archives(variante)
            for i, nom in enumerate(noms):
                await ctx.evenement({"type": "etape", "etape": "moteur", "detail": f"téléchargement sur le PC : {nom}"})
                archive = await stock.preparer_archive(ctx, nom)

                async def prog(fait, total, i=i):
                    await ctx.progression((i + fait / total) / len(noms), {"octets": fait, "total": total})
                await ctx.evenement({"type": "etape", "etape": "moteur", "detail": f"envoi à l'appareil : {nom}"})
                await pousser_fichier(conn, f"moteur-recevoir {variante}", archive, progression=prog)
            await ctx.evenement({"type": "etape", "etape": "essai", "detail": "llama-server --version sur l'appareil"})
            r = await commande_json(conn, f"moteur-valider {variante}", delai=90)
        acceleration = option.get("acceleration") or MO.acceleration_lue(r.get("peripheriques"))
        return {"variante": variante, "acceleration": acceleration, "titre": option.get("titre"), "compat": option.get("compat"),
                "ok": bool(r.get("ok")), "sortie": r.get("sortie"), "peripheriques": r.get("peripheriques"),
                "diagnostic": None if r.get("ok") else MO.diagnostic(r.get("sortie")), "t": time.time()}

    # --- partage d'écran -------------------------------------------------------------------------
    async def ouvrir_ecran(self, id_, port):
        """Transfert de port SSH vers le serveur d'écran local de l'appareil."""
        lien = self._lien(id_)
        rep = await self.appeler(id_, "ecran.preparer", {"port": port}, delai=20)
        return await lien.conn.open_connection("127.0.0.1", int(rep.get("port") or port))

    async def fermer_ecran(self, id_):
        if id_ in self.liens:
            try:
                await self.appeler(id_, "ecran.fermer", {}, delai=10)
            except ErreurAppareil:
                pass

    # --- gestion ------------------------------------------------------------------------------
    async def oublier(self, id_):
        """Retire l'appareil : la clé du PC est effacée de l'appareil, puis tout est oublié."""
        lien = self.liens.get(id_)
        if lien:
            try:
                await commande(lien.conn, "oublier-pc", delai=15)
            except Exception:  # noqa: BLE001 : on oublie l'appareil même s'il ne répond pas
                pass
        t = self.surveillances.pop(id_, None)
        if t:
            t.cancel()
        if lien:
            self.fermer_connexion(lien.conn)
            self.liens.pop(id_, None)
        self.problemes.pop(id_, None)
        self.stockage.supprimer_appareil(id_)
        self.evenements.publier("appareil_supprime", {"id": id_})
