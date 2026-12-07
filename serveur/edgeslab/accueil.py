# L'« accueil » d'EdgesLab : une petite porte, sur un port à part (127.0.0.1:8485), que l'utilisateur peut
# publier (Tailscale Funnel) sans publier l'application. Les appareils l'APPELLENT :
#   GET  /i/<jeton>        le script d'installation (une seule commande sur l'appareil)
#   GET  /a/<plateforme>   l'agent compilé
#   POST /inscrire         l'appareil se présente et attend d'être accepté dans EdgesLab
#   GET  /statut/<id>      état de son inscription
#   WS   /pont/<id>        connexion libre que le PC prend pour se connecter en SSH à l'appareil
# Voir agent/pont.go pour l'autre moitié.
import asyncio
import hashlib
import hmac
import json
import re
import secrets
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, PlainTextResponse

from . import ssh as S

PORT_ACCUEIL = 8485
PLATEFORME = re.compile(r"^(linux|darwin)-(amd64|arm64|arm)$")
IDENTIFIANT = re.compile(r"^[0-9a-f]{8,64}$")


def _empreinte_secret(secret: str) -> str:
    return hashlib.sha256((secret or "").encode()).hexdigest()


class Libre:
    """Une connexion WebSocket libre d'un appareil, en attente que le PC la prenne."""

    def __init__(self, ws: WebSocket):
        self.ws = ws
        self.prise = False
        self.ecrivain: asyncio.StreamWriter | None = None


class Accueil:
    def __init__(self, donnees: Path, agents: Path, cle_publique: str, evenements, stockage, concentrateur=None):
        self.fichier = Path(donnees) / "accueil.json"
        self.agents = Path(agents)
        self.cle_publique = cle_publique
        self.evenements = evenements
        self.stockage = stockage
        self.concentrateur = concentrateur
        self.attente: dict[str, dict] = {}     # appareils qui ont frappé et ne sont pas encore acceptés
        self.libres: dict[str, list[Libre]] = {}
        self.ouvert_jusqua = 0.0   # l'inscription de nouveaux appareils n'est ouverte que si la page « Ajouter » est ouverte
        self.reglages = self._lire()
        if len(self.reglages.get("jeton") or "") < 30:   # jeton long : il sert de clé d'entrée, publiée dans install.sh
            self.regenerer()

    # --- réglages (jeton d'inscription, adresse publique) -------------------------------------------
    def _lire(self):
        try:
            return json.loads(self.fichier.read_text())
        except (OSError, ValueError):
            return {}

    def _ecrire(self):
        self.fichier.write_text(json.dumps(self.reglages))

    @property
    def jeton(self):
        return self.reglages["jeton"]

    def ouvrir_inscription(self, secondes=120):
        """Ouvre (ou prolonge) la porte d'inscription : /i, /a, /c et /inscrire. Les appareils déjà ajoutés
        gardent leur pont, protégé par leur secret."""
        self.ouvert_jusqua = time.time() + secondes

    @property
    def acceptation_auto(self) -> bool:
        return bool(self.reglages.get("acceptation_auto", True))

    def regler_acceptation_auto(self, actif: bool):
        self.reglages["acceptation_auto"] = bool(actif)
        self._ecrire()

    @property
    def ouvert(self):
        return time.time() < self.ouvert_jusqua

    def regenerer(self):
        """Nouveau jeton : l'ancien lien cesse de marcher (à faire si le lien a fuité)."""
        self.reglages["jeton"] = secrets.token_urlsafe(30)
        self._ecrire()

    @property
    def lien(self):
        base = self.reglages.get("url")
        return f"{base}/c/{self.jeton}" if base else None

    def regler_url(self, url: str):
        self.reglages["url"] = (url or "").strip().rstrip("/")
        self._ecrire()

    def commande(self, url=None):
        base = url or self.reglages.get("url")
        return f"curl -fsSL {base}/i/{self.jeton} | bash" if base else None

    def etat(self):
        return {"url": self.reglages.get("url"), "jeton": self.jeton, "acceptation_auto": self.acceptation_auto, "commande": self.commande(), "lien": self.lien,
                "attente": [{"id": i, "nom": a["nom"], "modele": (a.get("materiel") or {}).get("modele"),
                             "architecture": (a.get("materiel") or {}).get("architecture"), "ip": a.get("ip"),
                             "code": a.get("code") or "", "vu": a["vu"], "etat": a["etat"]} for i, a in self.attente.items() if a["etat"] == "attente"]}

    def _publier(self):
        self.evenements.publier("attente", self.etat()["attente"])

    # --- inscription ------------------------------------------------------------------------------
    def _connu(self, id_, secret):
        a = self.stockage.appareil(id_)
        cx = (a or {}).get("connexion") or {}
        return bool(cx.get("secret_hash")) and hmac.compare_digest(cx["secret_hash"], _empreinte_secret(secret))

    def inscrire(self, corps: dict, ip: str | None):
        if not hmac.compare_digest(str(corps.get("jeton", "")), self.jeton):
            raise HTTPException(403, "jeton invalide")
        id_, secret = str(corps.get("id", "")), str(corps.get("secret", ""))
        if not IDENTIFIANT.match(id_) or len(secret) < 16:
            raise HTTPException(400, "identité invalide")
        if self._connu(id_, secret):
            return {"etat": "accepte"}
        deja = self.attente.get(id_)
        if deja and not hmac.compare_digest(deja["secret_hash"], _empreinte_secret(secret)):
            raise HTTPException(409, "cet identifiant attend déjà avec un autre secret")
        nouveau = deja is None
        self.attente[id_] = {"nom": str(corps.get("nom") or id_)[:64], "utilisateur": str(corps.get("utilisateur") or ""),
                             "cle_hote": str(corps.get("cle_hote") or ""), "materiel": corps.get("materiel") or {},
                             "version": corps.get("version"), "code": re.sub(r"[^A-Z0-9]", "", str(corps.get("code") or "").upper())[:5],
                             "secret_hash": _empreinte_secret(secret), "ip": ip,
                             "vu": time.time(), "etat": (deja or {}).get("etat", "attente")}
        # le jeton long est la clé d'entrée et la porte n'est ouverte que pendant « Ajouter un appareil » : un appareil
        # qui frappe avec cette clé est accepté tout de suite (réglage « acceptation_auto », actif par défaut)
        a = self.attente[id_]
        if a["etat"] == "attente" and self.acceptation_auto and self.ouvert and a["utilisateur"] and a["cle_hote"]:
            self.accepter(id_)
            return {"etat": "accepte"}
        if nouveau:
            self._publier()
        return {"etat": self.attente[id_]["etat"]}

    def statut(self, id_, secret):
        if self._connu(id_, secret):
            return {"etat": "accepte"}
        a = self.attente.get(id_)
        if not a or not hmac.compare_digest(a["secret_hash"], _empreinte_secret(secret)):
            raise HTTPException(404, "inconnu")
        a["vu"] = time.time()
        return {"etat": a["etat"]}

    def accepter(self, id_):
        a = self.attente.get(id_)
        if not a or a["etat"] != "attente":
            raise HTTPException(404, "aucun appareil en attente avec cet identifiant")
        if not a["utilisateur"] or not a["cle_hote"]:
            raise HTTPException(400, "l'appareil n'a pas donné son utilisateur ou sa clé SSH (SSH est-il actif ?)")
        self.stockage.enregistrer_appareil(
            id_, nom=a["nom"], statut="approuve", materiel=a["materiel"], vu=time.time(), moteur=None,
            connexion={"hote": "pont", "port": 22, "utilisateur": a["utilisateur"], "cle_hote": a["cle_hote"],
                       "via": None, "pont": id_, "secret_hash": a["secret_hash"]})
        self.attente.pop(id_, None)
        if self.concentrateur:
            self.concentrateur.surveiller(id_)
            self.evenements.publier("appareil", self.concentrateur.etat(id_))
        self._publier()
        return {"appareil": id_}

    def refuser(self, id_):
        if id_ in self.attente:
            self.attente[id_]["etat"] = "refuse"
            self._publier()
        return {"ok": True}

    def nettoyer(self):
        limite = time.time() - 600
        for i in [i for i, a in self.attente.items() if a["vu"] < limite]:
            self.attente.pop(i, None)

    # --- le pont ----------------------------------------------------------------------------------
    async def ouvrir(self, id_, delai=15):
        """Prend une connexion libre de l'appareil et l'offre au PC sur un port local à usage unique.
        Renvoie (hôte, port, serveur) ; le serveur se ferme après la première connexion."""
        fin = time.time() + delai
        libre = None
        while time.time() < fin and libre is None:
            libre = next((l for l in self.libres.get(id_, []) if not l.prise), None)
            if libre is None:
                await asyncio.sleep(0.25)
        if libre is None:
            raise S.ErreurSSH("l'appareil n'a pas de connexion ouverte vers le PC (éteint, sans réseau ou agent arrêté)",
                              "injoignable")
        libre.prise = True

        async def relier(lecteur, ecrivain):
            serveur.close()
            libre.ecrivain = ecrivain
            try:
                await libre.ws.send_text("OUVRIR")
                while donnees := await lecteur.read(32 * 1024):
                    await libre.ws.send_bytes(donnees)
            except Exception:  # noqa: BLE001 : le pont est tombé, SSH le saura par la coupure
                pass
            finally:
                ecrivain.close()
                try:
                    await libre.ws.close()
                except Exception:  # noqa: BLE001
                    pass

        serveur = await asyncio.start_server(relier, "127.0.0.1", 0)
        asyncio.get_running_loop().call_later(30, serveur.close)   # personne ne s'est connecté : on libère le port
        return "127.0.0.1", serveur.sockets[0].getsockname()[1], serveur


def application(accueil: Accueil, agents: Path) -> FastAPI:
    app = FastAPI(title="EdgesLab accueil", docs_url=None, redoc_url=None, openapi_url=None)

    def base(requete: Request):
        if accueil.reglages.get("url"):
            return accueil.reglages["url"]
        hote = requete.headers.get("x-forwarded-host") or requete.headers.get("host") or f"127.0.0.1:{PORT_ACCUEIL}"
        schema = requete.headers.get("x-forwarded-proto") or ("http" if hote.startswith(("127.", "localhost")) else "https")
        return f"{schema}://{hote}"

    @app.get("/i/{jeton}", response_class=PlainTextResponse)
    async def script(jeton: str, requete: Request):
        if not accueil.ouvert or not hmac.compare_digest(jeton, accueil.jeton):
            raise HTTPException(404)
        installateur = (Path(agents) / "install.sh")
        if not installateur.exists():
            raise HTTPException(503, "script d'installation absent du PC")
        corps = installateur.read_text().split("\n", 1)[1]   # sans la ligne « #! »
        url = base(requete)
        entete = ("#!/usr/bin/env bash\n"
                  f"export EDGESLAB_SANS_QUESTION=1 EDGESLAB_AGENT_URL='{url}/a'\n"
                  f"set -- --installer --oui --cle-pc '{accueil.cle_publique}' --pont '{url}' --jeton '{accueil.jeton}'\n")
        return entete + corps

    @app.get("/c/{jeton}", response_class=PlainTextResponse)
    async def cle(jeton: str):
        # appelé par install.sh publié sur GitHub : le jeton long est la seule chose qu'il contient
        if not accueil.ouvert or not hmac.compare_digest(jeton, accueil.jeton):
            raise HTTPException(404)
        return accueil.cle_publique

    @app.get("/a/{plateforme}")
    async def agent(plateforme: str):
        if not accueil.ouvert or not PLATEFORME.match(plateforme):
            raise HTTPException(404)
        fichier = Path(agents) / f"edgeslab-agent-{plateforme}"
        if not fichier.exists():
            raise HTTPException(404)
        return FileResponse(fichier, media_type="application/octet-stream")

    @app.post("/inscrire")
    async def inscrire(corps: dict, requete: Request):
        if not accueil.ouvert and str(corps.get("id", "")) not in accueil.attente and not accueil._connu(str(corps.get("id", "")), str(corps.get("secret", ""))):
            raise HTTPException(404)
        ip = requete.headers.get("x-forwarded-for", "").split(",")[0].strip() or (requete.client.host if requete.client else None)
        return accueil.inscrire(corps, ip)

    @app.get("/statut/{id_}")
    async def statut(id_: str, secret: str = ""):
        return accueil.statut(id_, secret)

    @app.websocket("/pont/{id_}")
    async def pont(ws: WebSocket, id_: str, secret: str = ""):
        if not accueil._connu(id_, secret):
            await ws.close(code=4403)
            return
        await ws.accept()
        libre = Libre(ws)
        accueil.libres.setdefault(id_, []).append(libre)
        if accueil.concentrateur:
            accueil.concentrateur.reveiller(id_)
        try:
            while True:
                message = await ws.receive()
                if message["type"] == "websocket.disconnect":
                    break
                donnees = message.get("bytes")
                if donnees and libre.ecrivain:
                    libre.ecrivain.write(donnees)
                    await libre.ecrivain.drain()
        except (WebSocketDisconnect, RuntimeError, ConnectionError):
            pass
        finally:
            if libre.ecrivain:
                libre.ecrivain.close()
            if libre in accueil.libres.get(id_, []):
                accueil.libres[id_].remove(libre)

    return app
