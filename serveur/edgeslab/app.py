# serveur EdgesLab (sur le PC, dans Docker) : API pour l'interface web, liaison avec les agents
# des appareils, et fichiers à leur envoyer (agent, moteur llama.cpp, modèles).
import asyncio
import json
import os
import socket
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from . import estimation as E
from . import optimisation as O
from .appareils import Concentrateur, ErreurAppareil
from .catalogue import CATEGORIES, Catalogue, ErreurCatalogue
from .securite import certificat, empreinte_courte
from .essais import TESTS, Essais
from .evenements import Diffuseur
from .execution import Execution
from .stock import VERSION_LLAMA, ErreurStock, Stock, identifiant
from .stockage import Stockage
from .taches import Taches

DONNEES = Path(os.environ.get("EDGESLAB_DONNEES", Path.cwd() / "donnees"))
PORT = int(os.environ.get("EDGESLAB_PORT", "8484"))            # interface web, seulement sur le PC
# port des appareils : chiffré (TLS), ne sert que les adresses /api/agent/... (voir securite.py)
PORT_AGENTS = int(os.environ.get("EDGESLAB_PORT_AGENTS", "8485"))
# port UDP fixe où les agents cherchent le PC (indépendant du port de l'application)
PORT_DECOUVERTE = int(os.environ.get("EDGESLAB_PORT_DECOUVERTE", "8484"))
OUTILS = os.environ.get("EDGESLAB_OUTILS_LLAMA")
AGENTS = Path(os.environ.get("EDGESLAB_AGENTS", Path(__file__).resolve().parents[2] / "agent" / "dist"))
WEB = Path(os.environ.get("EDGESLAB_WEB", Path(__file__).resolve().parents[2] / "web" / "dist"))
# le même script que sur GitHub (agent/install.sh) ; le PC y écrit son adresse
INSTALLEUR = next((p for p in (AGENTS / "install.sh", Path(__file__).resolve().parents[2] / "agent" / "install.sh")
                   if p.exists()), AGENTS / "install.sh")


def adresse_locale():
    """Adresse du PC sur le réseau local (celle que les appareils utiliseront)."""
    if a := os.environ.get("EDGESLAB_ADRESSE"):
        return a
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def empreinte_pc():
    """Empreinte du certificat du PC, que chaque appareil retient (sha256//...)."""
    return certificat(DONNEES)[2]


def url_agents(ip=None):
    return f"https://{ip or adresse_locale()}:{PORT_AGENTS}"


class Etat:
    pass


class Decouverte(asyncio.DatagramProtocol):
    """Répond « je suis là » aux agents qui cherchent le PC sur le réseau local (diffusion UDP)."""

    def connection_made(self, transport):
        self.transport = transport

    def datagram_received(self, donnees, adresse):
        if donnees.strip() != b"EDGESLAB?":
            return
        # adresse du PC vue depuis l'appareil qui demande (la bonne carte réseau)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect((adresse[0], 9))
            ip = s.getsockname()[0]
        except OSError:
            ip = adresse_locale()
        finally:
            s.close()
        reponse = {"url": url_agents(ip), "nom": socket.gethostname(), "version": __version__,
                   "empreinte": empreinte_courte(empreinte_pc())}
        self.transport.sendto(json.dumps(reponse).encode(), adresse)


etat = Etat()


@asynccontextmanager
async def cycle(app):
    etat.stockage = Stockage(DONNEES / "edgeslab.db")
    etat.stockage.interrompre_taches_orphelines()
    etat.evenements = Diffuseur()
    etat.concentrateur = Concentrateur(etat.stockage, etat.evenements)
    etat.catalogue = Catalogue(jeton_hf=os.environ.get("HF_TOKEN"))
    etat.stock = Stock(DONNEES, etat.stockage, OUTILS)
    etat.taches = Taches(etat.stockage, etat.evenements)
    etat.execution = Execution(etat.stockage, etat.concentrateur, etat.stock, etat.taches)
    etat.essais = Essais(etat.stockage, etat.concentrateur, etat.execution)
    decouverte = None
    try:
        decouverte, _ = await asyncio.get_running_loop().create_datagram_endpoint(
            Decouverte, local_addr=("0.0.0.0", PORT_DECOUVERTE), allow_broadcast=True)
    except OSError as e:
        print(f"découverte UDP indisponible : {e}")
    yield
    if decouverte:
        decouverte.close()
    await etat.catalogue.fermer()
    await etat.stock.fermer()


app = FastAPI(title="EdgesLab", version=__version__, lifespan=cycle)


@app.exception_handler(ErreurAppareil)
@app.exception_handler(ErreurCatalogue)
@app.exception_handler(ErreurStock)
async def erreur_metier(request, e):
    statut = {"introuvable": 404, "hors_ligne": 503, "protege": 403, "sature": 429}.get(e.code, 400)
    return JSONResponse({"erreur": str(e), "code": e.code}, status_code=statut)


def url_pc(appareil_id=None, request=None):
    """URL du PC telle que l'appareil la connaît (celle qu'il a utilisée pour se connecter)."""
    lien = etat.concentrateur.liens.get(appareil_id) if appareil_id else None
    if lien and lien.bonjour.get("url_pc"):
        return lien.bonjour["url_pc"].rstrip("/")
    return url_agents()


# --- général --------------------------------------------------------------------------------
@app.get("/api/etat")
async def api_etat():
    taches = etat.stockage.taches(limite=30)
    return {"version": __version__, "version_llama": VERSION_LLAMA, "adresse": url_agents(),
            "appareils": etat.concentrateur.etats(),
            "taches": taches, "categories": list(CATEGORIES), "objectifs": list(O.OBJECTIFS),
            "tests": TESTS, "stock": etat.stockage.modeles()}


@app.get("/api/evenements")
async def api_evenements():
    q = etat.evenements.abonner()
    return StreamingResponse(etat.evenements.flux(q), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# --- appareils ------------------------------------------------------------------------------
@app.get("/api/appareils")
async def api_appareils():
    return etat.concentrateur.etats()


@app.get("/api/appareils/{id_}")
async def api_appareil(id_: str):
    e = etat.concentrateur.etat(id_)
    if not e:
        raise HTTPException(404, "appareil inconnu")
    e["installes"] = [i["modele"] for i in etat.stockage.installations(id_)]
    e["observations"] = etat.stockage.observations(id_, 50)
    return e


@app.get("/api/appareils/{id_}/mesures")
async def api_mesures(id_: str, depuis: float = 0):
    return etat.concentrateur.mesures(id_, depuis)


@app.post("/api/appareils/{id_}/approuver")
async def api_approuver(id_: str, corps: dict | None = None):
    await etat.concentrateur.approuver(id_, (corps or {}).get("nom"))
    return etat.concentrateur.etat(id_)


@app.patch("/api/appareils/{id_}")
async def api_renommer(id_: str, corps: dict):
    if nom := (corps.get("nom") or "").strip():
        etat.stockage.enregistrer_appareil(id_, nom=nom[:64])
        etat.evenements.publier("appareil", etat.concentrateur.etat(id_))
    return etat.concentrateur.etat(id_)


@app.delete("/api/appareils/{id_}")
async def api_oublier(id_: str):
    await etat.concentrateur.oublier(id_)
    return {"ok": True}


@app.post("/api/appareils/installation")
async def api_installation():
    jeton = etat.concentrateur.nouveau_jeton()
    base, e = url_agents(), empreinte_pc()
    # -k : le certificat du PC n'est signé par personne ; --pinnedpubkey : curl vérifie que c'est
    # bien CE PC (même empreinte), sinon il refuse avant d'échanger quoi que ce soit
    commande = f"curl -fsSLk --pinnedpubkey '{e}' {base}/installer.sh | bash -s -- --jeton {jeton}"
    return {"commande": commande, "jeton": jeton, "adresse": base, "empreinte": empreinte_courte(e),
            "expire_s": 1800}


@app.post("/api/appareils/{id_}/moteur/arreter")
async def api_arreter(id_: str):
    return await etat.execution.arreter(id_)


@app.websocket("/api/appareils/{id_}/ecran")
async def api_ecran(ws: WebSocket, id_: str):
    """Partage d'écran : le navigateur (noVNC) <-> le PC <-> l'agent <-> le serveur VNC de l'appareil.
    Le tunnel n'existe que tant que le panneau est ouvert."""
    await ws.accept(subprotocol="binary" if "binary" in (ws.scope.get("subprotocols") or []) else None)
    a = etat.concentrateur.etat(id_)
    port = ((a or {}).get("materiel") or {}).get("ecran", {}).get("port_vnc") or 5900
    try:
        agent_ws = await etat.concentrateur.ouvrir_tunnel(id_, port)
    except (ErreurAppareil, asyncio.TimeoutError) as e:
        await ws.close(code=4004, reason=str(e)[:100])
        return
    await _relier(ws, agent_ws)


async def _relier(a, b):
    async def copier(src, dst):
        try:
            while True:
                donnees = await src.receive_bytes()
                await dst.send_bytes(donnees)
        except (WebSocketDisconnect, RuntimeError, KeyError):
            pass
    t1 = asyncio.create_task(copier(a, b))
    t2 = asyncio.create_task(copier(b, a))
    await asyncio.wait([t1, t2], return_when=asyncio.FIRST_COMPLETED)
    for t in (t1, t2):
        t.cancel()
    for w in (a, b):
        try:
            await w.close()
        except RuntimeError:
            pass


# --- côté agent -----------------------------------------------------------------------------
@app.websocket("/api/agent/ws")
async def agent_ws(ws: WebSocket):
    await etat.concentrateur.accueillir(ws)


def _agent_autorise(request_or_ws):
    h = request_or_ws.headers
    q = request_or_ws.query_params
    id_ = h.get("x-edgeslab-id") or q.get("id")
    cle = h.get("x-edgeslab-cle") or q.get("cle")
    if not etat.concentrateur.verifier_agent(id_, cle):
        raise HTTPException(403, "agent non autorisé")
    return id_


@app.websocket("/api/agent/tunnel/{tunnel}")
async def agent_tunnel(ws: WebSocket, tunnel: str):
    try:
        _agent_autorise(ws)
    except HTTPException:
        await ws.close(code=4003)
        return
    await ws.accept()
    if not etat.concentrateur.tunnel_arrive(tunnel, ws):
        await ws.close(code=4004)
        return
    # la connexion est désormais servie par api_ecran : on la garde ouverte jusqu'à sa fermeture
    try:
        while ws.client_state.name == "CONNECTED":
            await asyncio.sleep(1)
    except asyncio.CancelledError:
        pass


@app.get("/api/agent/fichier/{index}")
async def agent_fichier(request: Request, index: str, modele: str):
    _agent_autorise(request)
    m = etat.stockage.modele(modele)
    if not m:
        raise HTTPException(404, "modèle absent du stock")
    chemin = etat.stock.chemin_projecteur(m) if index == "projecteur" else etat.stock.chemin(m, int(index))
    if not chemin or not chemin.exists():
        raise HTTPException(404, "fichier absent du stock")
    return FileResponse(chemin, media_type="application/octet-stream")


@app.get("/api/agent/moteur/{nom}")
async def agent_moteur(request: Request, nom: str):
    _agent_autorise(request)
    chemin = etat.stock.moteurs_dir / Path(nom).name
    if not chemin.exists():
        raise HTTPException(404, "moteur non préparé")
    return FileResponse(chemin, media_type="application/gzip")


@app.get("/api/agent/binaire/{plateforme}")
async def agent_binaire(plateforme: str):
    chemin = AGENTS / f"edgeslab-agent-{Path(plateforme).name}"
    if not chemin.exists():
        raise HTTPException(404, f"pas d'agent pour {plateforme}")
    return FileResponse(chemin, media_type="application/octet-stream")


@app.get("/api/agent/sante")
async def agent_sante():
    """Réponse minimale pour vérifier qu'on joint bien le PC (rien de privé)."""
    return {"edgeslab": True, "version": __version__}


@app.get("/installer.sh")
async def installeur():
    texte = (INSTALLEUR.read_text().replace('PC_DEFAUT=""', f'PC_DEFAUT="{url_agents()}"', 1)
             .replace('EMPREINTE_DEFAUT=""', f'EMPREINTE_DEFAUT="{empreinte_pc()}"', 1))
    return PlainTextResponse(texte, media_type="text/x-shellscript")


# --- catalogue ------------------------------------------------------------------------------
@app.get("/api/catalogue/selection")
async def api_selection(categorie: str | None = None):
    return etat.catalogue.selection(categorie)


@app.get("/api/catalogue/recherche")
async def api_recherche(q: str = "", categorie: str | None = None, tri: str = "downloads"):
    tri = tri if tri in ("downloads", "likes", "lastModified", "trendingScore") else "downloads"
    return await etat.catalogue.rechercher(q.strip()[:80], categorie, tri)


@app.get("/api/catalogue/fiche")
async def api_fiche(depot: str):
    fiche = await etat.catalogue.fiche(depot)
    stock = {m["format"]: m for m in etat.stockage.modeles() if m["depot"] == depot}
    return {**fiche, "stock": stock}


def _profil_appareil(e):
    mesure = e.get("mesure") or {}
    mat = e["materiel"] or {}
    return {"ram_totale": mat.get("ram_totale") or 0,
            "ram_disponible": mesure.get("ram_disponible") or mat.get("ram_disponible") or 0,
            "acceleration": e["acceleration"], "coeurs": mat.get("coeurs_physiques") or mat.get("coeurs"),
            "bande_passante_go_s": e["fiche"].get("bande_passante_go_s"), "rendement": e.get("rendement")}


def _qualite(depot):
    """Perplexités mesurées sur le PC -> hausse par rapport à la version la plus fidèle mesurée."""
    mesurees = {m["format"]: m["perplexite"] for m in etat.stockage.modeles() if m["depot"] == depot and m.get("perplexite")}
    if len(mesurees) < 2:
        return None
    ref = min(mesurees.values())
    return {f: p - ref for f, p in mesurees.items()}


@app.post("/api/optimiser")
async def api_optimiser(corps: dict):
    depot = corps.get("depot")
    fiche = await etat.catalogue.fiche(depot)
    if not fiche.get("architecture"):
        raise HTTPException(422, "architecture du modèle illisible")
    ids = [corps["appareil"]] if corps.get("appareil") else [e["id"] for e in etat.concentrateur.etats()
                                                              if e["statut"] == "approuve"]
    resultats = []
    for id_ in ids:
        e = etat.concentrateur.etat(id_)
        if not e or not (e["materiel"] or {}).get("ram_totale"):
            continue
        r = O.proposer(fiche["architecture"], fiche["versions"], _profil_appareil(e), corps.get("objectif", "equilibre"),
                       corps.get("contexte", 4096), _qualite(depot), corps.get("imposer"))
        if r["proposition"]:
            r["commande"] = O.arguments_llama(r["proposition"], f"<modèles>/{r['proposition']['format']}.gguf")
        resultats.append({"appareil": id_, **r})
    return resultats


@app.get("/api/catalogue/compatibilite")
async def api_compat_selection(objectif: str = "equilibre", contexte: int = 4096):
    """Pour chaque modèle de la sélection et chaque appareil : la meilleure version qui tient.
    Sans réseau : architecture et tailles sont déjà dans selection.json."""
    appareils = [e for e in etat.concentrateur.etats() if e["statut"] == "approuve" and (e["materiel"] or {}).get("ram_totale")]
    r = {}
    for s in etat.catalogue.selection():
        if not s.get("architecture", {}).get("num_layers"):
            continue
        versions = [{**v, "exacte": True, "source": "huggingface"} for v in s["versions"]]
        par_appareil = {}
        for e in appareils:
            o = O.proposer(s["architecture"], versions, _profil_appareil(e), objectif, contexte, _qualite(s["depot"]))
            p = o["proposition"]
            par_appareil[e["id"]] = {"verdict": p["verdict"] if p else "trop_gros", "format": p and p["format"],
                                     "total": p and p["estimation"]["total"], "vitesse": p and p["vitesse_estimee"],
                                     "contexte": p and p["contexte"]}
        r[s["depot"]] = par_appareil
    return r


# --- stock du PC ----------------------------------------------------------------------------
@app.get("/api/stock")
async def api_stock():
    return {"modeles": etat.stockage.modeles(), "installations": etat.stockage.installations()}


@app.post("/api/stock/telecharger")
async def api_telecharger(corps: dict):
    depot, format_ = corps["depot"], corps["format"]
    fiche = await etat.catalogue.fiche(depot)
    version = next((v for v in fiche["versions"] if v["format"] == format_), None)
    if not version:
        raise HTTPException(404, "version introuvable dans ce dépôt")
    id_ = etat.taches.lancer("telechargement", lambda ctx: etat.stock.telecharger(ctx, depot, version, fiche),
                             modele=identifiant(depot, format_), parametres={"depot": depot, "format": format_})
    return {"tache": id_}


@app.post("/api/stock/preparer")
async def api_preparer(corps: dict):
    """Rend une version disponible dans le stock du PC, en une seule tâche : téléchargement,
    et fabrication (quantification sur le PC) quand Hugging Face ne la publie pas."""
    depot, format_ = corps["depot"], corps["format"]
    id_ = identifiant(depot, format_)
    if etat.stockage.modele(id_):
        return {"modele": id_, "tache": None}
    fiche = await etat.catalogue.fiche(depot)
    publiee = next((v for v in fiche["versions"] if v["format"] == format_), None)
    source = None
    if not publiee:
        source = next((v for v in fiche["versions"] if v["format"] in ("BF16", "F16", "F32")), None) or \
            next((v for v in fiche["versions"] if v["format"] == "Q8_0"), None)
        if not source:
            raise HTTPException(404, "aucune version source pour fabriquer ce format")

    async def travail(ctx):
        if publiee:
            return await etat.stock.telecharger(ctx, depot, publiee, fiche)
        src_id = identifiant(depot, source["format"])
        if not etat.stockage.modele(src_id):
            await ctx.evenement({"type": "etape", "etape": "source", "format": source["format"]})
            await etat.stock.telecharger(ctx, depot, source, fiche)
        await ctx.evenement({"type": "etape", "etape": "quantification"})
        return await etat.stock.fabriquer(ctx, src_id, format_)

    tache = etat.taches.lancer("telechargement" if publiee else "quantification", travail, modele=id_,
                               parametres={"depot": depot, "format": format_,
                                           "source": source["format"] if source else None})
    return {"modele": id_, "tache": tache}


@app.post("/api/stock/fabriquer")
async def api_fabriquer(corps: dict):
    id_ = etat.taches.lancer("quantification", lambda ctx: etat.stock.fabriquer(ctx, corps["source"], corps["format"]),
                             modele=corps["source"], parametres=corps)
    return {"tache": id_}


@app.post("/api/stock/qualite")
async def api_qualite(corps: dict):
    id_ = etat.taches.lancer("qualite", lambda ctx: etat.stock.mesurer_qualite(ctx, corps["modele"]),
                             modele=corps["modele"], parametres=corps)
    return {"tache": id_}


@app.delete("/api/stock")
async def api_supprimer_modele(modele: str):
    etat.stock.supprimer(modele)
    return {"ok": True}


@app.post("/api/stock/envoyer")
async def api_envoyer(corps: dict):
    a, m = corps["appareil"], corps["modele"]
    id_ = etat.taches.lancer("envoi", lambda ctx: etat.execution.envoyer(ctx, a, m, url_pc(a)), appareil=a, modele=m)
    return {"tache": id_}


@app.post("/api/appareils/{id_}/supprimer_modele")
async def api_supprimer_sur_appareil(id_: str, corps: dict):
    from .stock import dossier_modele
    dossier = corps.get("dossier")
    if not dossier:
        m = etat.stockage.modele(corps.get("modele", ""))
        if not m:
            raise HTTPException(404, "modèle inconnu")
        dossier = dossier_modele(m["id"])
    await etat.concentrateur.appeler(id_, "fichier.supprimer", {"dossier": dossier})
    for m in etat.stockage.modeles():
        if dossier_modele(m["id"]) == dossier:
            etat.stockage.desinstaller(id_, m["id"])
    return {"ok": True}


# --- discussions ----------------------------------------------------------------------------
@app.get("/api/discussions")
async def api_discussions(appareil: str | None = None):
    return etat.stockage.discussions(appareil)


@app.post("/api/discussions")
async def api_creer_discussion(corps: dict):
    if not etat.stockage.modele(corps.get("modele", "")):
        raise HTTPException(404, "modèle absent du stock du PC")
    id_ = etat.stockage.creer_discussion(corps["appareil"], corps["modele"], corps.get("reglages") or {})
    return etat.stockage.discussion(id_)


@app.get("/api/discussions/{id_}")
async def api_discussion(id_: str):
    d = etat.stockage.discussion(id_)
    if not d:
        raise HTTPException(404, "discussion introuvable")
    en_cours = [t for t in etat.stockage.taches(d["appareil"], "discussion", 10)
                if t["etat"] == "en_cours" and (t["parametres"] or {}).get("discussion") == id_]
    d["tache_en_cours"] = en_cours[0]["id"] if en_cours else None
    return d


@app.patch("/api/discussions/{id_}")
async def api_modifier_discussion(id_: str, corps: dict):
    champs = {k: corps[k] for k in ("titre", "reglages") if k in corps}
    etat.stockage.modifier_discussion(id_, **champs)
    return etat.stockage.discussion(id_)


@app.delete("/api/discussions/{id_}")
async def api_supprimer_discussion(id_: str):
    etat.stockage.supprimer_discussion(id_)
    return {"ok": True}


@app.post("/api/discussions/{id_}/messages")
async def api_message(id_: str, corps: dict):
    d = etat.stockage.discussion(id_)
    if not d:
        raise HTTPException(404, "discussion introuvable")
    tache = etat.execution.lancer_reponse(id_, corps["contenu"], url_pc(d["appareil"]), corps.get("image"))
    return {"tache": tache}


# --- tâches et tests ------------------------------------------------------------------------
@app.get("/api/taches")
async def api_taches(appareil: str | None = None, type: str | None = None):
    return etat.stockage.taches(appareil, type, 100)


@app.get("/api/taches/{id_}")
async def api_tache(id_: str):
    t = etat.stockage.tache(id_)
    if not t:
        raise HTTPException(404, "tâche introuvable")
    return t


@app.get("/api/taches/{id_}/flux")
async def api_flux(id_: str, depuis: int = 0):
    return StreamingResponse(etat.taches.flux(id_, depuis), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/taches/{id_}/annuler")
async def api_annuler(id_: str):
    return {"ok": etat.taches.annuler(id_)}


@app.post("/api/tests")
async def api_test(corps: dict):
    a = corps["appareil"]
    id_ = etat.essais.lancer(corps["type"], a, corps["modele"], corps.get("reglages") or {}, url_pc(a),
                             corps.get("options"))
    return {"tache": id_}


@app.get("/api/tableau")
async def api_tableau():
    tests = [t for t in etat.stockage.taches(type_="test", limite=300) if t["etat"] == "termine"]
    # part du cache KV selon le contexte, pour chaque modèle du stock (calcul, pas de mesure)
    kv = []
    for m in etat.stockage.modeles():
        a = m["architecture"] or {}
        if not a.get("num_layers"):
            continue
        points = []
        for c in (1024, 2048, 4096, 8192, 16384, 32768):
            if c > (a.get("context_max") or 4096):
                break
            f16 = E.estimer(a, m["taille_octets"], c, "f16", "f16")
            q8 = E.estimer(a, m["taille_octets"], c, "q8_0", "q8_0", flash=True)
            points.append({"contexte": c, "kv_f16": f16["cache_kv"], "kv_q8": q8["cache_kv"], "total_f16": f16["total"],
                           "total_q8": q8["total"]})
        kv.append({"modele": m["id"], "points": points})
    return {"tests": tests, "observations": etat.stockage.observations(limite=500), "kv": kv,
            "appareils": etat.concentrateur.etats(), "modeles": etat.stockage.modeles(),
            "reference_perte": E.PERTE_PPL_REFERENCE}


# --- interface web --------------------------------------------------------------------------
if WEB.exists():
    app.mount("/assets", StaticFiles(directory=WEB / "assets"), name="assets")

    @app.get("/{chemin:path}")
    async def interface(chemin: str):
        fichier = (WEB / chemin).resolve()
        if chemin and fichier.is_file() and fichier.is_relative_to(WEB.resolve()):
            return FileResponse(fichier)
        return FileResponse(WEB / "index.html")
