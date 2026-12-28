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
import gzip
import json
import shutil
import tempfile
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
DECALAGE_S = 0.35            # course entre routes : un essai de plus toutes les 350 ms tant qu'aucun n'a abouti
AVANCE_S = 2.0               # avance laissée à la route directe qui marchait (mesurée, ou celle de la dernière liaison)
DELAI_PONT_S = 3.0           # le secours par l'accueil du PC ne part qu'après 3 s
GUET_S = 2.0                 # hors ligne : les routes légères sont sondées toutes les 2 s
DELAI_TELECHARGEMENT_HORS_S = 1800   # téléchargement sur l'edge : on attend jusqu'à 30 min le retour de la liaison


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
        self.bascule = None  # Future pendant un changement de route sans coupure : la nouvelle sortie de l'agent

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


def agent_compresse(binaire: Path) -> Path:
    """Copie gzip de l'agent, refaite quand l'agent change (dans le dossier temporaire : celui des agents peut être en
    lecture seule dans le conteneur)."""
    gz = Path(tempfile.gettempdir()) / (binaire.name + ".gz")
    if not gz.exists() or gz.stat().st_mtime < binaire.stat().st_mtime:
        tmp = gz.with_suffix(".gz.part")
        with open(binaire, "rb") as src, gzip.open(tmp, "wb", compresslevel=9) as dst:
            shutil.copyfileobj(src, dst)
        tmp.replace(gz)
    return gz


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
        self._bascules = {}            # id -> tâche qui change de route sans couper la liaison
        self._annonces = {}            # id -> date de la dernière relecture du ticket iroh et de Tailscale
        self._iroh_sonde = {}          # id -> date du dernier essai de la route iroh (lancer un tunnel coûte)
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
            # version de l'agent sur l'appareil ; « a_jour » : la même que celle du PC (sinon la mise à jour est en cours)
            "agent": {"version": (getattr(lien, "bonjour", None) or {}).get("version"),
                      "a_jour": (getattr(lien, "bonjour", None) or {}).get("version") == self.version} if lien else None,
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
                # ce que chaque appareil voyait sur ses réseaux : les routes « à travers » existent dès le démarrage
                self.voisins[a["id"]] = set(a["connexion"].get("voit") or [])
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
        routes = R.possibles(a, self.stockage.appareils(), {i: v for i, v in self.voisins.items()}, PCM.interfaces_pc(),
                             PCM.adresses_pc(), cables_pc=PCM.cables_pc())
        # un relais joint à travers cet appareil ne peut pas le relayer à son tour (boucle PC -> A -> B -> A)
        return [r for r in routes if not (r["type"] == "via" and (self.route_active.get(r["via"]) or "").startswith(f"via:{id_}:"))]

    def _noter_route(self, id_, route_id, **mesure):
        m = self.mesures_routes.setdefault(id_, {})
        ancienne = m.get(route_id) or {}
        if mesure.get("erreur"):
            mesure["erreur"] = clair(mesure["erreur"])
        # la latence retenue est la médiane des 5 dernières : un seul essai lent (carte occupée) ne fait pas changer de route
        echantillons = list(ancienne.get("echantillons") or [])
        if mesure.get("latence_ms") is not None:
            echantillons = (echantillons + [mesure["latence_ms"]])[-5:]
            mesure["latence_ms"] = round(sorted(echantillons)[len(echantillons) // 2], 1)
        # un échec garde la dernière latence connue (utile à l'affichage) mais la route n'est plus valide
        m[route_id] = {**{k: v for k, v in ancienne.items() if k in ("latence_ms", "debit_mbps")}, **mesure,
                       "echantillons": echantillons, "t": time.time()}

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
        """Change de route SANS couper : la nouvelle liaison est établie d'abord, l'ancienne n'est fermée qu'une fois
        l'agent passé sur la nouvelle. Si la nouvelle route n'aboutit pas, on reste où l'on est."""
        t = self._bascules.get(id_)
        if t is None or t.done():
            try:
                boucle = asyncio.get_running_loop()
            except RuntimeError:
                return                           # appelé hors de la boucle : la veille des routes s'en chargera
            self._bascules[id_] = boucle.create_task(self._basculer_sans_coupure(id_, lien, vers, raison))

    def _occupe(self, id_, lien):
        """Un travail ou une réponse attendue passe par la liaison : on ne change pas de route maintenant."""
        return bool(self.activites.get(id_) or lien.attentes or lien.flux)

    async def _basculer_sans_coupure(self, id_, lien, vers, raison):
        route = next((r for r in self.routes_de(id_) if r["id"] == vers), None)
        cx = ((self.stockage.appareil(id_) or {}).get("connexion")) or {}
        if not route or not cx:
            return
        try:
            conn = await self.connexion_route(cx, route, {id_})
        except (S.ErreurSSH, OSError, asyncio.TimeoutError, asyncssh.Error) as e:
            self._noter_route(id_, vers, ok=False, erreur=str(e) or type(e).__name__)
            return
        if self.liens.get(id_) is not lien or self._occupe(id_, lien):
            self.fermer_connexion(conn)
            return
        lien.bascule = asyncio.get_running_loop().create_future()
        try:
            processus = await conn.create_process("relier", encoding=None)
            bonjour = json.loads(await asyncio.wait_for(processus.stdout.readline(), timeout=15) or b"{}")
            if bonjour.get("type") != "bonjour" or bonjour.get("id") != id_:
                raise OSError("l'agent ne répond pas comme prévu sur la nouvelle route")
        except (OSError, asyncio.TimeoutError, asyncssh.Error, ValueError) as e:
            lien.bascule.set_result(None)
            lien.bascule = None
            self.fermer_connexion(conn)
            self._noter_route(id_, vers, ok=False, erreur=str(e) or type(e).__name__)
            return
        de = self.route_active.get(id_)
        lien.conn, lien.processus, lien.bonjour = conn, processus, bonjour
        lien.adresse = conn.get_extra_info("peername", ("", 0))[0]
        self.route_active[id_] = vers
        self._retenir_route(id_, vers)
        self.journal_routes.setdefault(id_, []).append({"t": time.time(), "de": de, "vers": vers, "raison": raison})
        del self.journal_routes[id_][:-20]
        lien.bascule.set_result(processus)
        lien.bascule = None
        self._noter_route(id_, vers, ok=True)
        self.evenements.publier("appareil", self.etat(id_))

    def _retenir_route(self, id_, route_id):
        """La route de la liaison en cours : essayée en premier à la prochaine connexion (après un redémarrage du PC)."""
        a = self.stockage.appareil(id_)
        if a and a.get("connexion") and a["connexion"].get("derniere_route") != route_id:
            self.stockage.enregistrer_appareil(id_, connexion={**a["connexion"], "derniere_route": route_id})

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
                            "active": r["id"] == active, "rang": i, "cable": r.get("cable")} for i, r in enumerate(routes)],
                "relaie": self.relaies_par(id_)}

    def relaies_par(self, id_):
        """Appareils joints en ce moment à travers celui-ci : [{id, nom, cable}] (cable : interface du câble, ou None)."""
        sortie = []
        for autre in self.stockage.appareils():
            route = self.route_active.get(autre["id"]) or ""
            if autre["id"] == id_ or not route.startswith(f"via:{id_}:"):
                continue
            r = next((x for x in self.routes_de(autre["id"]) if x["id"] == route), None)
            sortie.append({"id": autre["id"], "nom": autre.get("nom"), "cable": (r or {}).get("cable")})
        return sortie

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

    async def sonder_route(self, id_, route, delai=4):
        """Mesure une route sans établir de liaison. Renvoie et enregistre {ok, latence_ms | erreur}."""
        try:
            if route["type"] in ("direct", "tailscale"):
                ms = await self._banniere(lambda: asyncio.open_connection(route["hote"], route["port"]), delai)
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
                rep = await commande_json(passerelle.conn, f"sonder {route['hote']} {int(route['port'])}", delai=max(delai, 3))
                if not rep.get("ok"):
                    raise OSError(rep.get("erreur") or "le relais ne voit pas l'appareil")
                m_relais = (self.mesures_routes.get(route["via"], {}).get(self.route_active.get(route["via"]) or "") or {})
                ms = float(rep["ms"]) + float(m_relais.get("latence_ms") or 0)
            elif route["type"] == "iroh":
                self._iroh_sonde[id_] = time.time()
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
        """Mesure toutes les routes. La route iroh (un tunnel à lancer) n'est remesurée que toutes les 2 minutes, sauf
        si c'est elle qui porte la liaison."""
        iroh_recente = time.time() - self._iroh_sonde.get(id_, 0) < 120 and self.route_active.get(id_) != "iroh"
        routes = [r for r in self.routes_de(id_) if not (r["id"] == "tailscale" and self._tailscale_eteint(id_))
                  and not (r["type"] == "iroh" and iroh_recente)]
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
        for _ in range(40):              # au démarrage le relais se connecte en même temps : on lui laisse 4 s
            if passerelle or via not in self.surveillances:
                break
            await asyncio.sleep(0.1)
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

    async def connecter(self, id_, delai=20):
        """Bouton « Connecter » : la boucle de reconnexion est réveillée tout de suite (sans attendre son prochain
        essai) ; si l'appareil est déjà joint, toutes les routes sont remesurées et la meilleure peut être prise.
        Rend True dès que la liaison existe, False après `delai` secondes."""
        self.surveiller(id_)
        if id_ in self.liens:
            await self.sonder_routes(id_)
            return True
        self.reveiller(id_)
        fin = time.monotonic() + delai
        while time.monotonic() < fin:
            if id_ in self.liens:
                return True
            await asyncio.sleep(0.25)
        return False

    def reveiller(self, id_):
        """Un appareil vient d'ouvrir une connexion vers le PC : on se reconnecte tout de suite."""
        if e := self._reveil.get(id_):
            e.set()

    async def _dormir(self, id_, delai):
        # le signal n'est effacé qu'APRÈS l'attente : un réveil demandé juste avant (bouton Connecter, appareil qui
        # rappelle le PC) n'est pas perdu
        e = self._reveil.setdefault(id_, asyncio.Event())
        try:
            await asyncio.wait_for(e.wait(), delai)
        except asyncio.TimeoutError:
            pass
        finally:
            e.clear()

    async def connexion_route(self, cx, route, interdits=frozenset()):
        """Connexion SSH par la clé du PC en suivant une route précise."""
        if route["type"] == "pont":
            if not self.pont:
                raise S.ErreurSSH("l'accueil du PC n'est pas démarré", "injoignable")
            adresse, port, serveur = await self.pont.ouvrir(route["pont"])
            try:
                conn = await S.connecter(adresse, port, cx["utilisateur"], cx["cle_hote"], cle_client=self.cle)
            except BaseException:          # échec, ou essai abandonné parce qu'une autre route a gagné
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
            except BaseException:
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
        except BaseException:
            if tunnel:
                self.fermer_connexion(tunnel)
            raise
        if tunnel:
            self._tunnels[id(conn)] = tunnel
        return conn

    def _ordre_essai(self, id_, routes):
        """Ordre de la course : le classement habituel, mais la route de la dernière liaison réussie passe devant tant
        qu'aucune mesure récente ne dit mieux (après un redémarrage du PC, rien n'est encore mesuré)."""
        m = self.mesures_routes.get(id_, {})
        ordre = R.classer(routes, m, self.politique(id_))
        derniere = ((self.stockage.appareil(id_) or {}).get("connexion") or {}).get("derniere_route")
        if derniere and not (m.get(derniere) or {}).get("ok") is False and self.politique(id_) in R.POLITIQUES:
            ordre = [r for r in ordre if r["id"] == derniere] + [r for r in ordre if r["id"] != derniere]
        return ordre

    async def joindre(self, id_, interdits=frozenset()):
        """Se connecte à un appareil enregistré. Toutes les routes sont essayées en course (comme « happy eyeballs ») :
        la première de l'ordre part seule, une autre la rejoint toutes les DECALAGE_S tant qu'aucune n'a abouti ; la
        première liaison établie gagne, les autres essais sont abandonnés. Une route dont on sait qu'elle répond a une
        avance de AVANCE_S ; le secours par l'accueil du PC (pont) ne part qu'après DELAI_PONT_S.
        Renvoie (connexion, route). L'erreur de la route d'origine (empreinte, clé refusée) reste prioritaire."""
        a = self.stockage.appareil(id_)
        cx = (a or {}).get("connexion") or {}
        routes = [r for r in self.routes_de(id_) if not (r["type"] == "via" and r["via"] in interdits | {id_})]
        if not routes:
            raise S.ErreurSSH("aucune route pour joindre cet appareil", "injoignable")
        base = routes[0]                          # la route enregistrée à l'ajout
        ordre = self._ordre_essai(id_, routes)
        mesures = self.mesures_routes.get(id_, {})
        boucle = asyncio.get_running_loop()
        debut = boucle.time()

        def depart(i, r):
            """Quand lancer le i-ème essai (secondes après le début)."""
            if r["type"] == "pont":
                return DELAI_PONT_S
            # avance seulement pour une route qui s'ouvre d'un coup (réseau local, Tailscale) : un tunnel iroh ou un
            # passage par relais met plusieurs secondes à s'établir, on ne retarde pas les autres pour lui
            sure = ordre[0]["type"] in ("direct", "tailscale") and (
                (mesures.get(ordre[0]["id"]) or {}).get("ok") or ordre[0]["id"] == cx.get("derniere_route"))
            return (AVANCE_S if sure and i else 0) + max(0, i - 1 if sure else i) * DECALAGE_S

        a_lancer = sorted(((depart(i, r), i, r) for i, r in enumerate(ordre)), key=lambda x: (x[0], x[1]))
        en_cours, erreurs, gagnant = {}, [], None

        async def essai(r):
            try:
                return await self.connexion_route(cx, r, interdits | {id_})
            except S.ErreurSSH:
                raise
            except (OSError, asyncio.TimeoutError, asyncssh.Error, ErreurAppareil) as e:
                raise S.ErreurSSH(str(e) or type(e).__name__, "injoignable") from e

        try:
            while gagnant is None and (a_lancer or en_cours):
                maintenant = boucle.time() - debut
                while a_lancer and a_lancer[0][0] <= maintenant:
                    _, _, r = a_lancer.pop(0)
                    en_cours[asyncio.ensure_future(essai(r))] = r
                if not en_cours:                  # rien en vol : on saute directement au prochain départ
                    await asyncio.sleep(max(0, a_lancer[0][0] - maintenant))
                    continue
                attente = max(0, a_lancer[0][0] - maintenant) if a_lancer else None
                faits, _ = await asyncio.wait(en_cours, timeout=attente, return_when=asyncio.FIRST_COMPLETED)
                for t in faits:
                    r = en_cours.pop(t)
                    try:
                        conn = t.result()
                    except S.ErreurSSH as e:
                        self._noter_route(id_, r["id"], ok=False, erreur=str(e))
                        erreurs.append((r is base, e))
                        continue
                    if gagnant is None:
                        gagnant = (conn, r)
                        self._noter_route(id_, r["id"], ok=True)
                    else:
                        self.fermer_connexion(conn)
        finally:
            if en_cours:
                asyncio.ensure_future(self._abandonner(en_cours))
        if gagnant:
            return gagnant
        prioritaires = [e for est_base, e in erreurs if est_base and e.code in ("empreinte", "refuse")]
        raise (prioritaires or [e for _, e in erreurs])[0]

    async def _abandonner(self, taches):
        """Essais devenus inutiles : on les arrête ; celui qui aboutit quand même est refermé aussitôt."""
        for t in taches:
            t.cancel()
        for t, _ in zip(taches, await asyncio.gather(*taches, return_exceptions=True)):
            if not t.cancelled() and t.exception() is None:
                self.fermer_connexion(t.result())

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
        """Garde la liaison : se connecte par la course des routes, et après une coupure recommence aussitôt (1 s, puis
        jusqu'à 5 s si la liaison retombe tout de suite). Hors ligne, guette l'appareil toutes les GUET_S secondes."""
        attente = 1
        while True:
            a = self.stockage.appareil(id_)
            if not a or not a.get("connexion"):
                return
            cx = a["connexion"]
            try:
                conn, choisie = await self.joindre(id_)
            except asyncio.CancelledError:
                raise
            except S.ErreurSSH as e:
                # l'appareil a peut-être changé d'adresse : on le cherche par son nom (mDNS)
                if e.code == "injoignable" and cx.get("nom_mdns") and cx.get("hote") not in (None, "pont"):
                    ip = await S.resoudre(cx["nom_mdns"])
                    if ip and ip != cx["hote"]:
                        self.stockage.enregistrer_appareil(id_, connexion={**cx, "hote": ip})
                        continue
                self._probleme(id_, e.code, str(e))
                if e.code in ("empreinte", "refuse"):
                    await self._dormir(id_, 60)
                else:
                    await self._guetter(id_)
                continue
            except (ErreurAppareil, OSError, asyncio.TimeoutError, asyncssh.Error) as e:
                # une panne inattendue ne doit jamais arrêter la reconnexion
                self._probleme(id_, "coupure", str(e) or type(e).__name__)
                await self._guetter(id_)
                continue
            debut = time.time()
            await self._servir(id_, conn, choisie)
            attente = 1 if time.time() - debut > 30 else min(attente * 2, 5)
            await self._dormir(id_, attente)

    async def _guetter(self, id_, maximum=15):
        """Appareil hors ligne : sonde ses routes légères (bannière SSH directe ou à travers un relais, 1,5 s au plus)
        toutes les GUET_S secondes, et rend la main dès que l'une répond, qu'il appelle le PC (reveiller), ou après
        `maximum` secondes : la course complète (iroh, accueil du PC) est alors relancée."""
        e = self._reveil.setdefault(id_, asyncio.Event())
        e.clear()
        fin = time.monotonic() + maximum
        while time.monotonic() < fin:
            legeres = [r for r in self.routes_de(id_) if r["type"] in ("direct", "via")
                       or (r["type"] == "tailscale" and not self._tailscale_eteint(id_))]
            if legeres:
                resultats = await asyncio.gather(*(self.sonder_route(id_, r, delai=1.5) for r in legeres), return_exceptions=True)
                if any(isinstance(x, dict) and x.get("ok") for x in resultats):
                    return
            try:
                await asyncio.wait_for(e.wait(), GUET_S)
                return
            except asyncio.TimeoutError:
                pass

    async def _chercher_voisins(self, id_, lien):
        """Quels autres appareils cet appareil voit-il sur ses réseaux ? On lui demande de tester, une par une, les
        adresses locales que les autres ont annoncées (aucun balayage du réseau) : ceux qu'il voit sont des cibles
        qu'il peut relayer."""
        vus = set()
        moi = (self.stockage.appareil(id_) or {}).get("materiel")
        # câbles branchés sur ce relais : un appareil au bout n'a parfois qu'une adresse de lien local (pas de DHCP)
        ses_cables = [i["nom"] for i in ((moi or {}).get("reseau") or {}).get("interfaces") or []
                      if i.get("branche") and i.get("type") in ("ethernet", "usb")]
        siennes = set(R.adresses_locales({"materiel": moi})) | R.adresses_cable({"materiel": moi})
        for autre in self.stockage.appareils():
            if autre["id"] == id_ or not autre.get("connexion"):
                continue
            for ip in R.adresses_locales(autre) + R.cibles_cable(autre, ses_cables):
                if ip in siennes:
                    continue                       # c'est une adresse de l'appareil lui-même
                try:
                    rep = await commande_json(lien.conn, f"sonder {ip} {int((autre['connexion'] or {}).get('port') or 22)}", delai=8)
                except ErreurAppareil:
                    continue
                if rep.get("ok"):
                    vus.add(ip)
        self.voisins[id_] = vus
        a = self.stockage.appareil(id_)
        if a and a.get("connexion") and set(a["connexion"].get("voit") or []) != vus:
            self.stockage.enregistrer_appareil(id_, connexion={**a["connexion"], "voit": sorted(vus)})

    async def joindre_depuis(self, principal_id, aide_id, ipv4=False):
        """Adresse locale de l'aide que le principal atteint, avec le temps aller-retour mesuré par le principal
        lui-même (c'est ce trajet que prendront les tenseurs). {ip, ms} ou None si aucune adresse n'est joignable.
        ipv4 : seulement les adresses IPv4 (distributed-llama ne connaît pas l'IPv6)."""
        aide = self.stockage.appareil(aide_id)
        lien = self.liens.get(principal_id)
        if not aide or not lien:
            return None
        port = int((aide.get("connexion") or {}).get("port") or 22)
        for ip in R.adresses_locales(aide):
            if ipv4 and ":" in ip:
                continue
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
        """Passe sur une meilleure route (sans couper), jamais pendant un travail (envoi, test, réponse en cours)."""
        if self._occupe(id_, lien) or self.liens.get(id_) is not lien:
            return
        if vers := R.meilleure_route(self.routes_de(id_), self.mesures_routes.get(id_, {}), self.politique(id_),
                                     self.route_active.get(id_)):
            self._basculer(id_, lien, vers, "meilleure route")

    async def _veiller_routes(self, id_):
        """Tant que l'appareil est joint : met à jour ce que ses voisins voient, mesure toutes les routes et bascule
        quand une autre devient nettement meilleure (voir routes.meilleure_route)."""
        await asyncio.sleep(3)
        tour = 0
        while True:
            lien = self.liens.get(id_)
            if lien:
                try:
                    # ticket iroh et Tailscale changent rarement (le bonjour les donne déjà) : relus toutes les 5 minutes
                    if time.time() - self._annonces.get(id_, 0) > 300:
                        self._annonces[id_] = time.time()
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
                    if tour % 4 == 0:                  # les voisins : au début, puis toutes les 2 minutes
                        await self._chercher_voisins(id_, lien)
                    tour += 1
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
                self._retenir_route(id_, route["id"])
            self.stockage.enregistrer_appareil(
                id_, materiel={**(bonjour.get("materiel") or {}), "reseau": bonjour.get("reseau") or {}}, vu=time.time())
            self._retenir_ticket_iroh(id_, bonjour.get("iroh"))
            self._retenir_annonce(id_, "tailscale", bonjour.get("tailscale"))
            if bonjour.get("tailscale") and not (route and route["id"] == "tailscale"):
                asyncio.get_running_loop().create_task(self._eteindre_tailscale_si_inutile(id_))
            self.evenements.publier("appareil", self.etat(id_))
            if self.apres_connexion:
                asyncio.get_running_loop().create_task(self.apres_connexion(id_))
            lu = processus
            while True:
                ligne = await lu.stdout.readline()
                if ligne:
                    try:
                        msg = json.loads(ligne)
                    except ValueError:
                        continue
                    await self._recevoir(lien, msg)
                    continue
                # fin du flux : si un changement de route est en cours, l'agent vient de passer sur la nouvelle
                if lien.bascule is not None:
                    try:
                        await asyncio.wait_for(asyncio.shield(lien.bascule), 20)
                    except asyncio.TimeoutError:
                        pass
                if lien.processus is lu:
                    break                         # vraie coupure
                ancienne, conn, lu = conn, lien.conn, lien.processus
                self.fermer_connexion(ancienne)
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
            # un agent qui l'annonce (« maj_gz ») lit sa nouvelle version compressée en gzip (6 Mo -> 2,5 Mo : 38 s ->
            # 15 s sur le lien Tailscale de la Nano, mesuré le 28/12/2026)
            if bonjour.get("maj_gz"):
                gz = agent_compresse(binaire)
                await pousser_fichier(conn, f"mettre-a-jour {gz.stat().st_size} gz", gz)
            else:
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

    async def telecharger_direct(self, id_, relatif: str, taille: int, url: str, progression=None, jeton=None):
        """L'appareil télécharge lui-même le fichier depuis Hugging Face (s'il a Internet), avec reprise.
        Le téléchargement tourne dans le service de l'agent : il continue si la liaison avec le PC tombe ou change de
        route, et reprend seul après une coupure réseau. Lève ErreurAppareil s'il n'y arrive pas : l'appelant envoie
        alors le fichier par SSH. progression(fait, total, debit en octets/s ou None)."""
        demande = {"chemin": relatif, "taille": taille, "url": url, **({"jeton": jeton} if jeton else {})}
        try:
            await self.appeler(id_, "telechargement", demande)
        except ErreurAppareil as e:
            if "action inconnue" not in str(e):
                raise
            return await self._telecharger_par_ssh(id_, relatif, taille, url, progression)    # agent d'avant 1.9.5
        injoignable = None
        while True:
            await asyncio.sleep(2)
            try:
                e = await self.appeler(id_, "telechargement.etat", {"chemin": relatif})
            except Exception:  # noqa: BLE001 - liaison coupée : l'agent continue, on attend qu'elle revienne
                injoignable = injoignable or time.monotonic()
                if time.monotonic() - injoignable > DELAI_TELECHARGEMENT_HORS_S:
                    raise ErreurAppareil("appareil injoignable pendant le téléchargement", "hors_ligne")
                continue
            injoignable = None
            if e.get("etat") == "absent":           # l'agent a redémarré : on relance, il repart du fichier .partiel
                await self.appeler(id_, "telechargement", demande)
                continue
            if progression:
                await progression(min(int(e.get("fait") or 0), taille), taille, e.get("debit") or None)
            if e.get("etat") == "fini":
                break
            if e.get("etat") == "erreur":
                raise ErreurAppareil(e.get("erreur") or "téléchargement impossible", "telechargement")
        await self.appeler(id_, "modeles")
        return taille

    async def _telecharger_par_ssh(self, id_, relatif, taille, url, progression=None):
        """Ancien chemin (agent d'avant 1.9.5) : commande SSH qui s'arrête si la liaison tombe."""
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
                    await progression(min(e["partiel"], taille), taille, None)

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
        await self.assurer_moteur(id_, MO.GROUPE, stock, ctx)

    async def assurer_moteur(self, id_, variante, stock, ctx):
        """Pose un autre moteur (variante de `moteurs.options`, ou le moteur de groupe) à côté du moteur choisi, qui
        reste celui de l'appareil ; une seule fois. Sert aux essais mesurés entre moteurs (règle 04)."""
        from . import moteurs as MO
        lien = self._lien(id_)
        try:
            if (await commande_json(lien.conn, f"moteur-verifier {variante}", delai=90)).get("ok"):
                return
        except ErreurAppareil:
            pass
        materiel = (self.etat(id_) or {}).get("materiel") or {}
        option = next((o for o in MO.options(materiel) + MO.autres_moteurs(materiel) if o["variante"] == variante), None) or \
            {"variante": variante, "acceleration": "cpu"}
        choix = await self.installer_moteur(lien.conn, option, stock, ctx)
        if not choix["ok"]:
            raise ErreurAppareil(f"le moteur {variante} ne démarre pas sur l'appareil : {(choix.get('sortie') or '')[-300:]}", "moteur")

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
