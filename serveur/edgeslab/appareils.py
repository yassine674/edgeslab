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
import weakref
from collections import deque
from pathlib import Path
from urllib.parse import quote

import asyncssh

from .erreurs import clair
from . import diagnostic as D
from . import iroh as I
from . import materiel as M
from . import pc as PCM
from . import routes as R
from . import ssh as S

HISTORIQUE_S = 15 * 60       # mesures gardées en mémoire par appareil (1 par seconde)
MORCEAU = 1 << 20            # envoi des fichiers par morceaux de 1 Mio


class ErreurAppareil(Exception):
    def __init__(self, message, code="erreur"):
        super().__init__(message)
        self.code = code


MESSAGE_TAILSCALE_ETEINT = "éteint pour économiser la mémoire de l'appareil ; démarré quand une route en a besoin"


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
        self.rpc = {k: v for k, v in (bonjour.get("aide") or {}).items() if k != "type"}   # serveur RPC : il aide un modèle réparti
        self.moteur = bonjour.get("moteur") or {"etat": "arret"}
        self.modeles = bonjour.get("modeles") or []
        self.attentes = {}   # req -> Future (réponse unique)
        self.flux = {}       # req -> Queue (réponses en plusieurs messages)
        self.verrou = asyncio.Lock()

    async def envoyer(self, message):
        async with self.verrou:
            try:
                self.processus.stdin.write((json.dumps(message) + "\n").encode())
                await self.processus.stdin.drain()
            except (OSError, ConnectionError) as e:      # liaison coupée entre-temps (changement de route, coupure)
                raise ErreurAppareil("la liaison avec l'appareil vient de se couper", "hors_ligne") from e


# sshd refuse une nouvelle session au-delà de 10 en même temps (« open failed ») : on en garde au plus 6 ouvertes par
# liaison (la liaison permanente « relier » en occupe une de plus) et on réessaie si l'appareil refuse quand même.
MAX_CANAUX = 6
_CANAUX = weakref.WeakKeyDictionary()


def canaux(conn):
    try:
        s = _CANAUX.get(conn)
        if s is None:
            s = _CANAUX[conn] = asyncio.Semaphore(MAX_CANAUX)
    except TypeError:          # objet sans référence faible (doublure de test)
        s = asyncio.Semaphore(MAX_CANAUX)
    return s


async def reessayer(action, pauses=(1, 3, 6)):
    """Lance `action()` ; si l'appareil refuse d'ouvrir une session, attend et recommence."""
    for pause in (*pauses, None):
        try:
            return await action()
        except asyncssh.ChannelOpenError as e:
            if pause is None:
                raise ErreurAppareil("l'appareil refuse une nouvelle session SSH (trop de commandes en cours) : réessayez dans un instant",
                                     "occupe") from e
            await asyncio.sleep(pause)


async def commande(conn, demande, entree=None, delai=120):
    """Lance une demande de l'agent (« edgeslab-agent ssh ») ; renvoie (code, sortie, erreurs)."""
    try:
        async with canaux(conn):
            r = await reessayer(lambda: asyncio.wait_for(conn.run(demande, input=entree, encoding=None, check=False), timeout=delai))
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
    async with canaux(conn):
        return await _pousser(conn, demande, local, decalage, progression)


async def _pousser(conn, demande, local, decalage, progression):
    processus = await reessayer(lambda: conn.create_process(demande, encoding=None))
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
        self.avant_coupure = {}   # id -> constats de santé au moment de la coupure
        self.problemes = {}            # id -> {code, message, t} : pourquoi il n'est pas connecté
        self.activites = {}            # id appareil -> {type, libelle, tache, depuis}
        self.derives = {}              # id appareil -> constats de dérive (anomalies.py), recalculés à chaque réponse
        self._tunnels = {}             # connexion -> connexion de la passerelle qui la porte
        self.pont = None               # accueil.Accueil : appareils qui appellent le PC (voir accueil.py)
        self.apres_connexion = None    # coroutine(id) lancée à chaque liaison établie (choix du moteur)
        self._reveil = {}              # id -> événement qui réveille la reconnexion d'un appareil
        self.agents = Path(agents) if agents else None   # agents à jour, un par système
        self.version = version
        self.mises_a_jour = set()      # (appareil, version) déjà tentées
        self.voisins = {}              # id -> adresses vues par cet appareil sur ses réseaux (relais possibles)
        self.mesures_routes = {}       # id -> {id de route -> {ok, latence_ms, debit_mbps, t, erreur}}
        self.route_active = {}         # id -> id de la route de la liaison en cours
        self._changer = {}             # id -> route vers laquelle basculer (la liaison est coupée pour ça)
        self.veilleurs = {}            # id -> tâche qui mesure les routes pendant que l'appareil est joint
        self.journal_routes = {}       # id -> dernières bascules [{t, de, vers, raison}]
        self.ts_info = {}              # id -> {installe, actif, ip} : Tailscale installé mais éteint tant qu'aucune route n'en a besoin
        self._ts_essai = {}            # id -> date du dernier essai de démarrage (pas plus d'un toutes les 10 minutes)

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
                          "via": cx.get("via"), "empreinte": S.empreinte(cx["cle_hote"]) if cx.get("cle_hote") else None,
                          "route": self.route_active.get(id_), "politique": self.politique(id_)},
            "probleme": None if lien else (self.problemes.get(id_) if cx else {
                "code": "ancien", "message": "ajouté avec l'ancienne version d'EdgesLab : retirez-le puis ajoutez-le à nouveau"}),
            "activite": self.activites.get(id_),
            "aide": (lien.rpc if lien and lien.rpc.get("actif") else None),
            # ce qui freine l'appareil en ce moment (30 dernières secondes de mesures, moteur)
            "sante": D.trier(D.sante(list(lien.mesures)[-30:], lien.moteur, acceleration) + self.derives.get(id_, [])) if lien else [],
        }

    def etats(self):
        return [e for a in self.stockage.appareils() if (e := self.etat(a["id"]))]

    def _liaison(self, a):
        cx = a.get("connexion") or {}
        if not cx:
            return None
        active = self.route_active.get(a["id"])
        if active:
            r = next((r for r in self.routes_de(a["id"]) if r["id"] == active), None)
            if r:
                return {"type": r["type"], "via": r.get("via"), "adresse": r.get("hote"), "route": active}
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
        taches = list(self.surveillances.values()) + list(self.veilleurs.values())
        for t in taches:
            t.cancel()
        await asyncio.gather(*taches, return_exceptions=True)
        self.surveillances.clear()
        self.veilleurs.clear()

    def surveiller(self, id_):
        t = self.surveillances.get(id_)
        if t is None or t.done():
            self.surveillances[id_] = asyncio.create_task(self._maintenir(id_))
        v = self.veilleurs.get(id_)
        if v is None or v.done():
            self.veilleurs[id_] = asyncio.create_task(self._veiller_routes(id_))

    def _probleme(self, id_, code, message):
        self.problemes[id_] = {"code": code, "message": message, "t": time.time()}
        self.evenements.publier("appareil", self.etat(id_))

    # --- routes : toutes les façons de joindre un appareil (voir routes.py) -------------------------------
    def routes_de(self, id_):
        a = self.stockage.appareil(id_)
        if not a:
            return []
        return R.possibles(a, self.stockage.appareils(), {i: v for i, v in self.voisins.items()}, PCM.interfaces_pc())

    def _noter_route(self, id_, route_id, **mesure):
        m = self.mesures_routes.setdefault(id_, {})
        ancienne = m.get(route_id) or {}
        if mesure.get("erreur"):
            mesure["erreur"] = clair(mesure["erreur"])
        # un échec garde la dernière latence connue (utile à l'affichage) mais la route n'est plus valide
        m[route_id] = {**{k: v for k, v in ancienne.items() if k in ("latence_ms", "debit_mbps")}, **mesure, "t": time.time()}

    def politique(self, id_):
        a = self.stockage.appareil(id_) or {}
        # une politique choisie pour cet appareil l'emporte ; sinon celle de la page Paramètres
        choisie = (a.get("connexion") or {}).get("politique") or self.stockage.reglage("politique_defaut", "auto")
        return R.politique_valide(choisie, [r["id"] for r in self.routes_de(id_)])

    def regler_politique(self, id_, politique):
        a = self.stockage.appareil(id_)
        if not a or not a.get("connexion"):
            raise ErreurAppareil("appareil inconnu", "inconnu")
        if politique == "pont":
            raise ErreurAppareil("l'accueil du PC est un secours automatique : il ne se choisit pas", "refuse")
        if politique not in R.POLITIQUES and politique not in [r["id"] for r in self.routes_de(id_)]:
            raise ErreurAppareil("route inconnue", "inconnu")
        self.stockage.enregistrer_appareil(id_, connexion={**a["connexion"], "politique": politique})
        self._reveil_routes(id_)
        self.evenements.publier("appareil", self.etat(id_))
        try:
            if politique == "tailscale":
                asyncio.get_running_loop().create_task(self._preparer_tailscale(id_))
            elif (self.ts_info.get(id_) or {}).get("actif"):
                asyncio.get_running_loop().create_task(self._eteindre_tailscale_si_inutile(id_))
        except RuntimeError:
            pass                                     # appelé hors de la boucle (tests) : la veille s'en chargera

    def _reveil_routes(self, id_):
        """Demande une réévaluation immédiate des routes (changement de politique, route forcée)."""
        if lien := self.liens.get(id_):
            m = self.mesures_routes.get(id_, {})
            vers = R.meilleure_route(self.routes_de(id_), m, self.politique(id_), self.route_active.get(id_))
            if vers:
                self._basculer(id_, lien, vers, "politique")

    def _basculer(self, id_, lien, vers, raison):
        """Coupe la liaison : _maintenir la rétablit tout de suite par la route demandée."""
        de = self.route_active.get(id_)
        self._changer[id_] = vers
        self.journal_routes.setdefault(id_, []).append({"t": time.time(), "de": de, "vers": vers, "raison": raison})
        del self.journal_routes[id_][:-20]
        lien.conn.close()

    def etat_routes(self, id_):
        a = self.stockage.appareil(id_)
        if not a:
            return None
        m = self.mesures_routes.get(id_, {})
        pol = self.politique(id_)
        routes = R.classer(self.routes_de(id_), m, pol)
        active = self.route_active.get(id_)
        return {"politique": pol, "active": active, "journal": self.journal_routes.get(id_, [])[-8:],
                "tailscale": {**self.ts_info[id_], "voulu": bool((a.get("connexion") or {}).get("tailscale_voulu"))} if id_ in self.ts_info else None,
                "routes": [{**{k: v for k, v in r.items() if k != "ticket"}, "exposition": R.EXPOSITION.get(r["type"], 9), "mesure": m.get(r["id"]),
                            "active": r["id"] == active, "rang": i, "cable": r.get("cable")} for i, r in enumerate(routes)]}

    async def _banniere(self, ouvrir, delai=4):
        """Latence d'un chemin : temps pour que le serveur SSH au bout envoie sa bannière (sans s'authentifier)."""
        t0 = time.monotonic()
        lecteur, ecrivain = await asyncio.wait_for(ouvrir(), delai)
        try:
            ligne = await asyncio.wait_for(lecteur.readline(), delai)
        finally:
            ecrivain.close()
        if not ligne.startswith(b"SSH-"):
            raise OSError("pas de serveur SSH au bout du chemin")
        return (time.monotonic() - t0) * 1000

    async def sonder_route(self, id_, route):
        """Mesure une route sans établir de liaison. Renvoie et enregistre {ok, latence_ms | erreur}."""
        try:
            if route["type"] in ("direct", "tailscale"):
                ms = await self._banniere(lambda: asyncio.open_connection(route["hote"], route["port"]))
            elif route["type"] == "pont":
                if not self.pont:
                    raise OSError("l'accueil du PC n'est pas démarré")
                adresse, port, serveur = await self.pont.ouvrir(route["pont"], delai=5)
                try:
                    ms = await self._banniere(lambda: asyncio.open_connection(adresse, port))
                finally:
                    serveur.close()
            elif route["type"] == "via":
                passerelle = self.liens.get(route["via"])
                if not passerelle:
                    raise OSError("l'appareil relais n'est pas connecté")
                rep = await commande_json(passerelle.conn, f"sonder {route['hote']} {int(route['port'])}", delai=10)
                if not rep.get("ok"):
                    raise OSError(rep.get("erreur") or "le relais ne voit pas l'appareil")
                m_relais = (self.mesures_routes.get(route["via"], {}).get(self.route_active.get(route["via"]) or "") or {})
                ms = float(rep["ms"]) + float(m_relais.get("latence_ms") or 0)
            elif route["type"] == "iroh":
                tunnel = await I.ouvrir(route["ticket"])
                try:
                    ms = await self._banniere(lambda: asyncio.open_connection("127.0.0.1", tunnel.port), delai=15)
                finally:
                    tunnel.close()
            else:
                raise OSError("route non disponible pour l'instant")
        except (OSError, asyncio.TimeoutError, ErreurAppareil, S.ErreurSSH) as e:
            self._noter_route(id_, route["id"], ok=False, erreur=str(e) or type(e).__name__)
        else:
            self._noter_route(id_, route["id"], ok=True, latence_ms=round(ms, 1), erreur=None)
        return self.mesures_routes[id_][route["id"]]

    async def sonder_routes(self, id_):
        routes = [r for r in self.routes_de(id_) if not (r["id"] == "tailscale" and self._tailscale_eteint(id_))]
        await asyncio.gather(*(self.sonder_route(id_, r) for r in routes))
        self.evenements.publier("appareil", self.etat(id_))

    async def mesurer_debit(self, id_, route_id, mo=8):
        """Débit d'une route : l'appareil envoie `mo` Mo, le PC mesure (on ouvre une liaison de test par cette route)."""
        a = self.stockage.appareil(id_)
        route = next((r for r in self.routes_de(id_) if r["id"] == route_id), None)
        if not a or not route:
            raise ErreurAppareil("route inconnue", "inconnu")
        try:
            conn = await self.connexion_route(a["connexion"], route, interdits={id_})
        except S.ErreurSSH as e:
            self._noter_route(id_, route_id, ok=False, erreur=str(e))
            raise ErreurAppareil(str(e), "injoignable") from e
        try:
            t0 = time.monotonic()
            r = await asyncio.wait_for(conn.run(f"debit {int(mo)}", encoding=None, check=False), timeout=120)
            octets = len(r.stdout or b"")
        finally:
            self.fermer_connexion(conn)
        duree = max(time.monotonic() - t0, 1e-3)
        if r.exit_status != 0 or octets < mo * (1 << 20) * 0.9:
            raise ErreurAppareil("l'appareil n'a pas envoyé les données de mesure", "agent")
        mbps = round(octets * 8 / duree / 1e6, 1)
        self._noter_route(id_, route_id, ok=True, debit_mbps=mbps)
        self.evenements.publier("appareil", self.etat(id_))
        return mbps

    async def tunnel_vers(self, via, hote, port=22, interdits=frozenset()):
        """Connexion à travers un appareil relais (ex. la Jetson branchée sur la Pi).
        Le relais autorise d'abord la clé du PC à rejoindre CE port SSH (et lui seul),
        puis le PC ouvre une nouvelle connexion vers lui, qui porte cette autorisation."""
        a = self.stockage.appareil(via)
        if via in interdits or not a or not a.get("connexion"):
            raise S.ErreurSSH("l'appareil relais n'est pas utilisable", "passerelle")
        passerelle = self.liens.get(via)
        if not passerelle:
            raise S.ErreurSSH("l'appareil relais n'est pas connecté", "passerelle")
        try:
            code, _, erreurs = await commande(passerelle.conn, f"autoriser-passage {hote} {int(port)}", delai=20)
        except ErreurAppareil as e:
            raise S.ErreurSSH(f"le relais ne répond pas : {e}", "passerelle") from e
        if code != 0:
            raise S.ErreurSSH(f"le relais refuse le passage : {erreurs.strip()[:200]}", "passerelle")
        conn, _ = await self.joindre(via, interdits=interdits)
        return conn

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

    async def connexion_route(self, cx, route, interdits=frozenset()):
        """Connexion SSH par la clé du PC en suivant une route précise."""
        if route["type"] == "pont":
            if not self.pont:
                raise S.ErreurSSH("l'accueil du PC n'est pas démarré", "injoignable")
            adresse, port, serveur = await self.pont.ouvrir(route["pont"])
            try:
                conn = await S.connecter(adresse, port, cx["utilisateur"], cx["cle_hote"], cle_client=self.cle)
            except S.ErreurSSH:
                serveur.close()
                raise
            self._tunnels[id(conn)] = serveur
            return conn
        if route["type"] == "via":
            tunnel = await self.tunnel_vers(route["via"], route["hote"], route.get("port", 22), interdits)
        elif route["type"] == "iroh":
            try:
                tunnel = await I.ouvrir(route["ticket"])
            except I.IrohIndisponible as e:
                raise S.ErreurSSH(str(e), "injoignable") from e
            conn = None
            try:
                conn = await S.connecter("127.0.0.1", tunnel.port, cx["utilisateur"], cx["cle_hote"], cle_client=self.cle)
            except S.ErreurSSH:
                tunnel.close()
                raise
            self._tunnels[id(conn)] = tunnel
            return conn
        elif route["type"] in ("direct", "tailscale"):
            tunnel = None
        else:
            raise S.ErreurSSH("cette route n'est pas disponible pour l'instant", "injoignable")
        try:
            conn = await S.connecter(route["hote"], route.get("port", 22), cx["utilisateur"], cx["cle_hote"],
                                     cle_client=self.cle, tunnel=tunnel)
        except S.ErreurSSH:
            if tunnel:
                tunnel.close()
            raise
        if tunnel:
            self._tunnels[id(conn)] = tunnel
        return conn

    async def joindre(self, id_, interdits=frozenset()):
        """Se connecte à un appareil enregistré par la meilleure route disponible (essaie les suivantes en cas
        d'échec). Renvoie (connexion, route). Un autre appareil à une adresse apprise (empreinte différente) n'est
        pas une panne : la route est écartée ; l'erreur de la route d'origine reste prioritaire."""
        a = self.stockage.appareil(id_)
        cx = (a or {}).get("connexion") or {}
        routes = [r for r in self.routes_de(id_) if not (r["type"] == "via" and r["via"] in interdits | {id_})]
        ordre = R.classer(routes, self.mesures_routes.get(id_, {}), self.politique(id_))
        base = routes[0] if routes else None      # la route enregistrée à l'ajout
        erreurs = []
        for r in ordre:
            try:
                conn = await self.connexion_route(cx, r, interdits | {id_})
            except S.ErreurSSH as e:
                self._noter_route(id_, r["id"], ok=False, erreur=str(e))
                erreurs.append((r is base, e))
                continue
            self._noter_route(id_, r["id"], ok=True)
            return conn, r
        if not erreurs:
            raise S.ErreurSSH("aucune route pour joindre cet appareil", "injoignable")
        prioritaires = [e for est_base, e in erreurs if est_base and e.code in ("empreinte", "refuse")]
        raise (prioritaires or [e for _, e in erreurs])[0]

    async def connexion_ssh(self, cx, hote=None):
        """Connexion pour un appareil pas encore enregistré (ajout) : une seule route, celle qu'on demande."""
        if cx.get("pont"):
            route = {"id": "pont", "type": "pont", "pont": cx["pont"]}
        elif cx.get("via"):
            route = {"id": "via", "type": "via", "via": cx["via"], "hote": hote or cx["hote"], "port": cx.get("port", 22)}
        else:
            route = {"id": "direct", "type": "direct", "hote": hote or cx["hote"], "port": cx.get("port", 22)}
        return await self.connexion_route(cx, route)

    def fermer_connexion(self, conn):
        conn.close()
        if t := self._tunnels.pop(id(conn), None):
            if id(t) in self._tunnels:
                self.fermer_connexion(t)       # relais : sa connexion a elle-même un tunnel (iroh) à arrêter
            else:
                t.close()

    async def _maintenir(self, id_):
        attente, echecs = 2, 0
        while True:
            a = self.stockage.appareil(id_)
            if not a or not a.get("connexion"):
                return
            cx = a["connexion"]
            try:
                if vers := self._changer.pop(id_, None):
                    # bascule demandée : on essaie d'abord cette route, les autres ensuite
                    route = next((r for r in self.routes_de(id_) if r["id"] == vers), None)
                    conn = None
                    if route:
                        try:
                            conn, choisie = await self.connexion_route(cx, route, {id_}), route
                            self._noter_route(id_, vers, ok=True)
                        except S.ErreurSSH as e:
                            self._noter_route(id_, vers, ok=False, erreur=str(e))
                    if conn is None:
                        conn, choisie = await self.joindre(id_)
                else:
                    conn, choisie = await self.joindre(id_)
            except asyncio.CancelledError:
                raise
            except (ErreurAppareil, OSError, asyncio.TimeoutError, asyncssh.Error) as e:
                # une panne inattendue ne doit jamais arrêter la reconnexion : sans cela l'appareil reste « hors ligne »
                # jusqu'au redémarrage du serveur
                self._probleme(id_, "coupure", str(e) or type(e).__name__)
                await self._dormir(id_, attente)
                attente = min(attente * 2, 30)
                continue
            except S.ErreurSSH as e:
                echecs += 1
                # l'appareil a peut-être changé d'adresse : on le cherche par son nom (mDNS)
                if e.code == "injoignable" and echecs % 3 == 0 and cx.get("nom_mdns") and cx.get("hote") not in (None, "pont"):
                    ip = await S.resoudre(cx["nom_mdns"])
                    if ip and ip != cx["hote"]:
                        try:
                            conn = await self.connexion_ssh(cx, hote=ip)
                            self.stockage.enregistrer_appareil(id_, connexion={**cx, "hote": ip})
                        except S.ErreurSSH:
                            conn = None
                        if conn:
                            await self._servir(id_, conn, {"id": f"direct:{ip}", "type": "direct", "hote": ip, "port": cx.get("port", 22)})
                            attente, echecs = 2, 0
                            continue
                self._probleme(id_, e.code, str(e))
                await self._dormir(id_, 60 if e.code in ("empreinte", "refuse") else attente)
                attente = min(attente * 2, 30)
                continue
            debut = time.time()
            await self._servir(id_, conn, choisie)
            if time.time() - debut > 60 or id_ in self._changer:
                attente, echecs = 2, 0
            if id_ in self._changer:
                continue                  # bascule voulue : on se reconnecte sans attendre
            await self._dormir(id_, attente)
            attente = min(attente * 2, 30)

    async def _chercher_voisins(self, id_, lien):
        """Quels autres appareils cet appareil voit-il sur ses réseaux ? On lui demande de tester, une par une, les
        adresses locales que les autres ont annoncées (aucun balayage du réseau) : ceux qu'il voit sont des cibles
        qu'il peut relayer."""
        vus = set()
        for autre in self.stockage.appareils():
            if autre["id"] == id_ or not autre.get("connexion"):
                continue
            for ip in R.adresses_locales(autre):
                if ip in R.adresses_locales({"materiel": (self.stockage.appareil(id_) or {}).get("materiel")}):
                    continue                       # c'est une adresse de l'appareil lui-même
                try:
                    rep = await commande_json(lien.conn, f"sonder {ip} {int((autre['connexion'] or {}).get('port') or 22)}", delai=8)
                except ErreurAppareil:
                    continue
                if rep.get("ok"):
                    vus.add(ip)
        self.voisins[id_] = vus

    async def joindre_depuis(self, principal_id, aide_id):
        """Adresse locale de l'aide que le principal atteint, avec le temps aller-retour mesuré par le principal
        lui-même (c'est ce trajet que prendront les tenseurs). {ip, ms} ou None si aucune adresse n'est joignable."""
        aide = self.stockage.appareil(aide_id)
        lien = self.liens.get(principal_id)
        if not aide or not lien:
            return None
        port = int((aide.get("connexion") or {}).get("port") or 22)
        for ip in R.adresses_locales(aide):
            try:
                rep = await commande_json(lien.conn, f"sonder {ip} {port}", delai=8)
            except ErreurAppareil:
                continue
            if rep.get("ok"):
                return {"ip": ip, "ms": float(rep.get("ms") or 0)}
        return None

    def _retenir_annonce(self, id_, cle, valeur):
        """Garde ce que l'appareil annonce pour être joint autrement : ticket iroh, adresse Tailscale."""
        a = self.stockage.appareil(id_)
        if not valeur or not a or not a.get("connexion") or a["connexion"].get(cle) == valeur:
            return
        self.stockage.enregistrer_appareil(id_, connexion={**a["connexion"], cle: valeur})

    # --- Tailscale à la demande : installé, mais éteint tant qu'aucune route n'en a besoin -----------------------
    # Tailscale occupe de la mémoire tant que son service tourne (Jetson, Pi) : l'appareil le garde éteint, sauf si
    # l'utilisateur l'a allumé depuis la fiche de l'appareil (regler_tailscale). Sinon le PC le démarre
    # (commande « tailscale-marche ») quand la route « tailscale » est choisie, ou en secours quand plus aucune autre route
    # ne marche, et l'arrête (« tailscale-arret ») dès que la liaison passe par une autre route. Démarrer exige une
    # liaison déjà établie par un autre chemin : si l'appareil est injoignable partout, Tailscale ne peut pas être réveillé.
    def _veut_tailscale(self, id_):
        voulu = ((self.stockage.appareil(id_) or {}).get("connexion") or {}).get("tailscale_voulu")
        if voulu or self.politique(id_) == "tailscale" or self.route_active.get(id_) == "tailscale":
            return True
        m = self.mesures_routes.get(id_, {})
        autres = [r for r in self.routes_de(id_) if r["id"] != "tailscale"]
        return bool(autres) and all((m.get(r["id"]) or {}).get("ok") is False for r in autres)

    async def _gerer_tailscale(self, id_, lien, info):
        self.ts_info[id_] = {"installe": bool(info.get("installe")), "actif": bool(info.get("actif")), "ip": info.get("ip")}
        if not info.get("installe"):
            return
        veut = self._veut_tailscale(id_)
        if veut and not info.get("actif"):
            if time.time() - self._ts_essai.get(id_, 0) < 600:
                return
            self._ts_essai[id_] = time.time()
            rep = await commande_json(lien.conn, "tailscale-marche", delai=60)
            if rep.get("ok"):
                self._retenir_annonce(id_, "tailscale", rep.get("ip"))
                self.ts_info[id_] = {"installe": True, "actif": True, "ip": rep.get("ip")}
            else:
                self._noter_route(id_, "tailscale", ok=False, erreur=rep.get("erreur") or "démarrage impossible")
        elif not veut and info.get("actif") and self.route_active.get(id_) != "tailscale":
            rep = await commande_json(lien.conn, "tailscale-arret", delai=30)
            if rep.get("ok"):
                self.ts_info[id_] = {"installe": True, "actif": False, "ip": info.get("ip")}
                self._noter_route(id_, "tailscale", ok=False, erreur=MESSAGE_TAILSCALE_ETEINT)
        if not self.ts_info[id_]["actif"]:
            self._noter_route(id_, "tailscale", ok=False, erreur=(self.mesures_routes.get(id_, {}).get("tailscale") or {}).get("erreur")
                              or MESSAGE_TAILSCALE_ETEINT)

    def _tailscale_eteint(self, id_):
        i = self.ts_info.get(id_)
        return bool(i and i.get("installe") and not i.get("actif"))

    async def regler_tailscale(self, id_, actif):
        """Interrupteur de la fiche appareil : allume Tailscale et le laisse allumé, ou l'éteint."""
        a = self.stockage.appareil(id_)
        lien = self.liens.get(id_)
        if not a or not a.get("connexion"):
            raise ErreurAppareil("appareil inconnu", "inconnu")
        if not lien:
            raise ErreurAppareil("appareil hors connexion : il faut une liaison pour piloter Tailscale", "hors_ligne")
        cx = dict(a["connexion"])
        if actif:
            rep = await commande_json(lien.conn, "tailscale-marche", delai=60)
            if not rep.get("ok"):
                raise ErreurAppareil(rep.get("erreur") or "démarrage de Tailscale impossible", "tailscale")
            self.stockage.enregistrer_appareil(id_, connexion={**cx, "tailscale_voulu": True,
                                                              "tailscale": rep.get("ip") or cx.get("tailscale")})
            self.ts_info[id_] = {"installe": True, "actif": True, "ip": rep.get("ip")}
            if route := next((r for r in self.routes_de(id_) if r["id"] == "tailscale"), None):
                await self.sonder_route(id_, route)
        else:
            autre = None
            if self.route_active.get(id_) == "tailscale":
                m = self.mesures_routes.get(id_, {})
                autre = next((r["id"] for r in R.classer(self.routes_de(id_), m, "auto")
                              if r["id"] != "tailscale" and (m.get(r["id"]) or {}).get("ok") is not False), None)
                if not autre:
                    raise ErreurAppareil("Tailscale est la seule route qui répond : l'éteindre couperait la liaison", "refuse")
            if cx.get("politique") == "tailscale":
                cx["politique"] = "auto"
            self.stockage.enregistrer_appareil(id_, connexion={**cx, "tailscale_voulu": False})
            self._ts_essai.pop(id_, None)
            if autre:
                self._basculer(id_, lien, autre, "Tailscale éteint")     # la veille l'arrête après la reconnexion
            else:
                rep = await commande_json(lien.conn, "tailscale-arret", delai=30)
                if not rep.get("ok"):
                    raise ErreurAppareil(rep.get("erreur") or "arrêt de Tailscale impossible", "tailscale")
                self.ts_info[id_] = {**(self.ts_info.get(id_) or {"installe": True, "ip": None}), "actif": False}
                self._noter_route(id_, "tailscale", ok=False, erreur=MESSAGE_TAILSCALE_ETEINT)
        self.evenements.publier("appareil", self.etat(id_))

    async def _preparer_tailscale(self, id_):
        """La route « tailscale » vient d'être choisie : démarrer Tailscale, la mesurer, puis basculer dessus."""
        lien = self.liens.get(id_)
        if not lien:
            return
        try:
            info = await commande_json(lien.conn, "tailscale", delai=8)
            self._ts_essai.pop(id_, None)
            await self._gerer_tailscale(id_, lien, info)
            route = next((r for r in self.routes_de(id_) if r["id"] == "tailscale"), None)
            if route and not self._tailscale_eteint(id_):
                await self.sonder_route(id_, route)
            self._reveil_routes(id_)
            self.evenements.publier("appareil", self.etat(id_))
        except (ErreurAppareil, OSError, asyncio.TimeoutError):
            pass

    async def _eteindre_tailscale_si_inutile(self, id_):
        """Après un changement de route : dès que la liaison ne passe plus par Tailscale, on l'éteint."""
        for _ in range(20):
            await asyncio.sleep(2)
            lien = self.liens.get(id_)
            if not lien or self.route_active.get(id_) == "tailscale":
                continue
            try:
                info = await commande_json(lien.conn, "tailscale", delai=8)
                await self._gerer_tailscale(id_, lien, info)
                self.evenements.publier("appareil", self.etat(id_))
            except (ErreurAppareil, OSError, asyncio.TimeoutError):
                pass
            return

    def _retenir_ticket_iroh(self, id_, ticket):
        self._retenir_annonce(id_, "iroh", ticket)

    def _chercher_mieux(self, id_, lien):
        """Bascule vers une meilleure route, jamais pendant un travail (envoi, test…) : changer coupe la liaison."""
        if self.activites.get(id_) or self.liens.get(id_) is not lien:
            return
        if vers := R.meilleure_route(self.routes_de(id_), self.mesures_routes.get(id_, {}), self.politique(id_),
                                     self.route_active.get(id_)):
            self._basculer(id_, lien, vers, "meilleure route")

    async def _veiller_routes(self, id_):
        """Tant que l'appareil est joint : met à jour ce que ses voisins voient, mesure toutes les routes et bascule
        quand une autre devient nettement meilleure (voir routes.meilleure_route)."""
        await asyncio.sleep(5)
        while True:
            lien = self.liens.get(id_)
            if lien:
                try:
                    try:
                        rep = await commande_json(lien.conn, "iroh", delai=8)
                        self._retenir_ticket_iroh(id_, rep.get("ticket"))
                    except ErreurAppareil:
                        pass                       # agent sans route iroh (ancienne version, dumbpipe absent)
                    try:
                        rep = await commande_json(lien.conn, "tailscale", delai=8)
                        self._retenir_annonce(id_, "tailscale", rep.get("ip"))
                        await self._gerer_tailscale(id_, lien, rep)
                    except ErreurAppareil:
                        pass                       # Tailscale n'est pas installé sur l'appareil (c'est une option)
                    await self._chercher_voisins(id_, lien)
                    await self.sonder_routes(id_)
                    self._chercher_mieux(id_, lien)
                except (ErreurAppareil, OSError, asyncio.TimeoutError):
                    pass
            await asyncio.sleep(30)

    async def _servir(self, id_, conn, route=None):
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
            if route:
                self.route_active[id_] = route["id"]
            self.stockage.enregistrer_appareil(
                id_, materiel={**(bonjour.get("materiel") or {}), "reseau": bonjour.get("reseau") or {}}, vu=time.time())
            self._retenir_ticket_iroh(id_, bonjour.get("iroh"))
            self._retenir_annonce(id_, "tailscale", bonjour.get("tailscale"))
            if bonjour.get("tailscale") and not (route and route["id"] == "tailscale"):
                asyncio.get_running_loop().create_task(self._eteindre_tailscale_si_inutile(id_))
            self.evenements.publier("appareil", self.etat(id_))
            if self.apres_connexion:
                asyncio.get_running_loop().create_task(self.apres_connexion(id_))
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
                self.avant_coupure[id_] = list(lien.sante)
                del self.liens[id_]
                self.route_active.pop(id_, None)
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
        processus = await reessayer(lambda: lien.conn.create_process(f"telecharger {quote(relatif)} {taille} {url}", encoding=None))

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

    async def assurer_moteur_groupe(self, id_, stock, ctx):
        """Pose le moteur de groupe à côté du moteur choisi (qui reste celui de l'appareil), une seule fois."""
        from . import moteurs as MO
        lien = self._lien(id_)
        try:
            if (await commande_json(lien.conn, f"moteur-verifier {MO.GROUPE}", delai=90)).get("ok"):
                return
        except ErreurAppareil:
            pass
        choix = await self.installer_moteur(lien.conn, {"variante": MO.GROUPE, "acceleration": "cpu"}, stock, ctx)
        if not choix["ok"]:
            raise ErreurAppareil(f"le moteur de groupe ne démarre pas sur l'appareil : {(choix.get('sortie') or '')[-300:]}", "moteur")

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
