# liaison avec les appareils : chaque edge fait tourner un petit agent (Go) qui se connecte
# LUI-MÊME au PC par WebSocket. Le PC n'a jamais besoin de joindre l'appareil : ça marche
# derrière une box ou derrière un autre appareil (la Jetson branchée sur la Raspberry Pi
# sort sur le réseau par la Pi, qui partage sa connexion).
#
# Sur cette unique connexion passent : la fiche matériel, les mesures (1 par seconde),
# l'état du moteur llama.cpp, et des "appels" du PC (démarrer le moteur, discuter...) dont
# la réponse arrive en un ou plusieurs messages (flux de tokens).
#
# Appairage, comme T3 Code : un nouvel appareil affiche un code (ex. K7QM-2XFD) ; le PC
# montre le même code et attend qu'on l'approuve. Une commande d'installation générée
# par le PC contient un jeton à usage unique : l'appareil est alors approuvé d'office.
import asyncio
import hashlib
import ipaddress
import secrets
import time
import uuid
from collections import deque

from fastapi import WebSocket, WebSocketDisconnect

from . import materiel as M

HISTORIQUE_S = 15 * 60       # mesures gardées en mémoire par appareil (1 par seconde)
DUREE_JETON_S = 30 * 60      # jeton d'installation à usage unique


def _hacher(cle):
    return hashlib.sha256(cle.encode()).hexdigest()


class ErreurAppareil(Exception):
    def __init__(self, message, code="erreur"):
        super().__init__(message)
        self.code = code


class Lien:
    """Un agent connecté."""

    def __init__(self, ws, id_, bonjour, adresse):
        self.ws = ws
        self.id = id_
        self.bonjour = bonjour
        self.adresse = adresse
        self.connecte_depuis = time.time()
        self.mesures = deque(maxlen=HISTORIQUE_S)
        self.moteur = bonjour.get("moteur") or {"etat": "arret"}
        self.modeles = bonjour.get("modeles") or []
        self.attentes = {}   # req -> Future (réponse unique)
        self.flux = {}       # req -> Queue (réponses en plusieurs messages)
        self.verrou = asyncio.Lock()

    async def envoyer(self, message):
        async with self.verrou:
            await self.ws.send_json(message)


class Concentrateur:
    def __init__(self, stockage, evenements):
        self.stockage = stockage
        self.evenements = evenements   # diffuseur vers l'interface (voir evenements.py)
        self.liens = {}                # id -> Lien
        self.jetons = {}               # jeton d'installation -> expiration
        self.tunnels = {}              # id tunnel -> Future(WebSocket de l'agent)
        self.activites = {}            # id appareil -> {type, libelle, tache, depuis}

    # --- jetons d'installation ------------------------------------------------------------
    def nouveau_jeton(self):
        jeton = secrets.token_urlsafe(18)
        maintenant = time.time()
        self.jetons = {j: e for j, e in self.jetons.items() if e > maintenant}
        self.jetons[jeton] = maintenant + DUREE_JETON_S
        return jeton

    def _consommer_jeton(self, jeton):
        if jeton and self.jetons.get(jeton, 0) > time.time():
            del self.jetons[jeton]
            return True
        return False

    def verifier_agent(self, id_, cle):
        a = self.stockage.appareil(id_)
        return bool(a and a["statut"] == "approuve" and a.get("jeton") == _hacher(cle or ""))

    # --- état pour l'interface ------------------------------------------------------------
    def etat(self, id_):
        a = self.stockage.appareil(id_)
        if not a:
            return None
        lien = self.liens.get(id_)
        materiel = a["materiel"] or {}
        fiche = M.identifier(materiel)
        derniere = lien.mesures[-1] if lien and lien.mesures else None
        return {
            "id": a["id"], "nom": a["nom"], "statut": a["statut"], "code": a["code"] if a["statut"] == "en_attente" else None,
            "en_ligne": lien is not None, "vu": a["vu"], "materiel": materiel, "fiche": fiche,
            "acceleration": M.acceleration(materiel), "rendement": a.get("rendement"),
            "moteur": lien.moteur if lien else {"etat": "hors_ligne"},
            "modeles_locaux": lien.modeles if lien else [],
            "mesure": derniere, "liaison": self._liaison(id_),
            "activite": self.activites.get(id_),
        }

    def etats(self):
        return [e for a in self.stockage.appareils() if (e := self.etat(a["id"]))]

    def _liaison(self, id_):
        """Comment l'appareil est relié : réseau local direct, ou via un autre appareil."""
        lien = self.liens.get(id_)
        if not lien:
            return None
        propres = set((lien.bonjour.get("reseau") or {}).get("adresses") or [])
        source = lien.adresse
        if not source or source in propres or source.startswith("127.") or source == "::1":
            return {"type": "local", "adresse": source}
        for autre_id, autre in self.liens.items():
            if autre_id != id_ and source in set((autre.bonjour.get("reseau") or {}).get("adresses") or []):
                return {"type": "passerelle", "via": autre_id, "adresse": source}
        try:
            prive = ipaddress.ip_address(source).is_private
        except ValueError:
            prive = True
        return {"type": "local" if prive else "distant", "adresse": source}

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

    # --- connexion d'un agent ---------------------------------------------------------------
    async def accueillir(self, ws: WebSocket):
        await ws.accept()
        try:
            bonjour = await asyncio.wait_for(ws.receive_json(), timeout=15)
        except (asyncio.TimeoutError, WebSocketDisconnect, ValueError):
            await ws.close(code=4000)
            return
        if bonjour.get("type") != "bonjour" or not bonjour.get("id") or not bonjour.get("cle"):
            await ws.close(code=4000)
            return
        id_ = str(bonjour["id"])[:64]
        cle = str(bonjour["cle"])
        a = self.stockage.appareil(id_)
        nom = (bonjour.get("nom") or "appareil")[:64]
        if a is None:
            statut = "approuve" if self._consommer_jeton(bonjour.get("jeton_installation")) else "en_attente"
            self.stockage.enregistrer_appareil(id_, nom=nom, statut=statut, code=bonjour.get("code"), jeton=_hacher(cle),
                                               materiel=bonjour.get("materiel") or {}, vu=time.time())
        else:
            if a["jeton"] != _hacher(cle):
                await ws.send_json({"type": "refus", "raison": "cle"})
                await ws.close(code=4003)
                return
            if a["statut"] == "refuse":
                await ws.send_json({"type": "refus", "raison": "refuse"})
                await ws.close(code=4003)
                return
            if a["statut"] == "en_attente" and self._consommer_jeton(bonjour.get("jeton_installation")):
                self.stockage.enregistrer_appareil(id_, statut="approuve")
            self.stockage.enregistrer_appareil(id_, materiel=bonjour.get("materiel") or a["materiel"], vu=time.time(),
                                               code=bonjour.get("code") or a["code"])
        a = self.stockage.appareil(id_)

        ancien = self.liens.get(id_)
        if ancien:
            try:
                await ancien.ws.close(code=4001)
            except RuntimeError:
                pass
        adresse = ws.client.host if ws.client else None
        lien = Lien(ws, id_, bonjour, adresse)
        self.liens[id_] = lien
        await lien.envoyer({"type": "bienvenue", "statut": a["statut"], "nom": a["nom"]})
        self.evenements.publier("appareil", self.etat(id_))
        try:
            while True:
                msg = await ws.receive_json()
                await self._recevoir(lien, msg)
        except (WebSocketDisconnect, RuntimeError, ValueError):
            pass
        finally:
            if self.liens.get(id_) is lien:
                del self.liens[id_]
                self.stockage.enregistrer_appareil(id_, vu=time.time())
                for f in lien.attentes.values():
                    if not f.done():
                        f.set_exception(ErreurAppareil("appareil déconnecté", "hors_ligne"))
                for q in lien.flux.values():
                    q.put_nowait({"type": "erreur", "message": "appareil déconnecté", "code": "hors_ligne"})
                self.evenements.publier("appareil", self.etat(id_))

    async def _recevoir(self, lien, msg):
        t = msg.get("type")
        if t == "mesures":
            msg["t"] = msg.get("t") or time.time()
            lien.mesures.append(msg)
            self.evenements.publier("mesures", {"appareil": lien.id, "mesure": msg}, bruyant=True)
        elif t == "moteur":
            lien.moteur = {k: v for k, v in msg.items() if k != "type"}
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
        a = self.stockage.appareil(id_)
        if not a or a["statut"] != "approuve":
            raise ErreurAppareil("l'appareil n'est pas encore approuvé", "non_approuve")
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

    # --- tunnel (partage d'écran) ------------------------------------------------------------
    async def ouvrir_tunnel(self, id_, port):
        tunnel = secrets.token_urlsafe(12)
        f = asyncio.get_running_loop().create_future()
        self.tunnels[tunnel] = f
        try:
            await self.appeler(id_, "tunnel.ouvrir", {"tunnel": tunnel, "port": port}, delai=15)
            return await asyncio.wait_for(f, timeout=10)
        finally:
            self.tunnels.pop(tunnel, None)

    def tunnel_arrive(self, tunnel, ws):
        f = self.tunnels.get(tunnel)
        if f and not f.done():
            f.set_result(ws)
            return True
        return False

    # --- gestion ------------------------------------------------------------------------------
    async def approuver(self, id_, nom=None):
        champs = {"statut": "approuve"}
        if nom:
            champs["nom"] = nom[:64]
        self.stockage.enregistrer_appareil(id_, **champs)
        lien = self.liens.get(id_)
        if lien:
            await lien.envoyer({"type": "bienvenue", "statut": "approuve", "nom": nom or lien.bonjour.get("nom")})
        self.evenements.publier("appareil", self.etat(id_))

    async def oublier(self, id_):
        lien = self.liens.pop(id_, None)
        self.stockage.supprimer_appareil(id_)
        if lien:
            try:
                await lien.ws.send_json({"type": "refus", "raison": "oublie"})
                await lien.ws.close(code=4003)
            except RuntimeError:
                pass
        self.evenements.publier("appareil_supprime", {"id": id_})
