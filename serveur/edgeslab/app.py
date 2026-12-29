import socket
# serveur EdgesLab (sur le PC, dans Docker) : API pour l'interface web (seulement sur ce PC),
# et liaison avec les appareils, que le PC appelle lui-même par SSH (voir appareils.py).
import asyncio
import json
import logging
import re
import base64
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
import httpx
import uvicorn

from . import __version__
from . import appairage as AP
from .accueil import PORT_ACCUEIL, Accueil, application as accueil_application
from . import assistant as AS
from . import anomalies as AN
from . import comptes as CO
from . import api_openai as OA
from . import diagnostic as D
from . import effacement as EF
from .erreurs import clair
from . import explication as EX
from . import repartiteur as RT
from . import documents as DOC
from . import entrainement as ENT
from . import retours as RET
from . import roofline as RL
from . import routes as R_ROUTES
from .tailscale import ClientTailscale, ErreurTailscale
from . import repartition as RP
from .execution import sans_dotprod_au_calcul
from . import estimation as E
from . import optimisation as O
from . import adapte as AD
from . import moteurs as MO
from . import choix_moteur as CM
from . import ssh as S
from .appareils import Concentrateur, ErreurAppareil, commande_json
from .installation import Installations
from .catalogue import CATEGORIES, Catalogue, ErreurCatalogue, regrouper
from .essais import TESTS, Essais
from .evenements import Diffuseur
from .execution import Execution
from .connexions import Connexions
from .moteur_pc import MoteurPC
from .calibration import Calibration
from .servir import Servir
from .media import CATALOGUE as MEDIA, Media
from .stock import VERSION_LLAMA, ErreurStock, Stock, identifiant, verifier_place
from .stockage import Stockage
from .taches import Taches

DONNEES = Path(os.environ.get("EDGESLAB_DONNEES", Path.cwd() / "donnees"))
PORT = int(os.environ.get("EDGESLAB_PORT", "8484"))   # interface web, seulement sur ce PC (127.0.0.1)
OUTILS = os.environ.get("EDGESLAB_OUTILS_LLAMA")
AGENTS = Path(os.environ.get("EDGESLAB_AGENTS", Path(__file__).resolve().parents[2] / "agent" / "dist"))
MEDIA_OUTILS = Path(os.environ.get("EDGESLAB_OUTILS_MEDIA", Path(__file__).resolve().parents[2] / "media" / "dist"))
WEB = Path(os.environ.get("EDGESLAB_WEB", Path(__file__).resolve().parents[2] / "web" / "dist"))
DEPOT = os.environ.get("EDGESLAB_DEPOT", "yassine674/edgeslab")


class Etat:
    pass


etat = Etat()


def _appliquer_jeton_hf(jeton):
    etat.catalogue.definir_jeton_hf(jeton)
    etat.stock.jeton_hf = jeton


@asynccontextmanager
async def cycle(app):
    etat.stockage = Stockage(DONNEES / "edgeslab.db")
    etat.stockage.interrompre_taches_orphelines()
    for d in etat.stockage.discussions(limite=100000):
        if (d.get("reglages") or {}).get("temporaire"):
            etat.stockage.supprimer_discussion(d["id"])
    etat.stockage.supprimer_discussions_vides(time.time() - 3600)    # ouvertes puis jamais commencées
    etat.evenements = Diffuseur()
    etat.cle_pc, etat.cle_publique = S.cle_pc(DONNEES)
    etat.concentrateur = Concentrateur(etat.stockage, etat.evenements, etat.cle_pc, AGENTS, __version__)
    etat.catalogue = Catalogue(jeton_hf=os.environ.get("HF_TOKEN"))
    etat.stock = Stock(DONNEES, etat.stockage, OUTILS)
    _appliquer_jeton_hf(etat.stockage.jeton_compte("huggingface") or os.environ.get("HF_TOKEN"))
    etat.taches = Taches(etat.stockage, etat.evenements)
    etat.execution = Execution(etat.stockage, etat.concentrateur, etat.stock, etat.taches)
    for a in etat.stockage.appareils():
        etat.concentrateur.derives[a["id"]] = AN.deriver(etat.stockage.vitesses(a["id"], 400))
    etat.connexions = Connexions(etat.stockage, etat.taches, [
        *([MoteurPC(etat.stockage, etat.stock, OUTILS)] if OUTILS else []),
        *([MoteurPC(etat.stockage, etat.stock, os.environ["EDGESLAB_LLAMA_VULKAN"], "vulkan")]
          if os.environ.get("EDGESLAB_LLAMA_VULKAN") else [])])
    etat.connexions.assurer_connexion_pc()
    etat.moteur_embeddings = MoteurPC(etat.stockage, etat.stock, OUTILS or None, "embeddings")
    etat.documents = DOC.Documents(etat.stockage, etat.moteur_embeddings)
    etat.execution.documents = etat.connexions.documents = etat.documents
    etat.atelier = ENT.Atelier(etat.stockage, etat.stock, etat.taches, DONNEES / "entrainement")
    etat.atelier.reprendre()
    etat.servir = Servir(etat.stockage, app)
    await etat.servir.appliquer()
    tache_servir = asyncio.create_task(etat.servir.surveiller())
    etat.essais = Essais(etat.stockage, etat.concentrateur, etat.execution)
    etat.media = Media(etat.stockage, etat.concentrateur, etat.stock, etat.execution, etat.taches, DONNEES / "images",
                       MEDIA_OUTILS)
    etat.installations = Installations(etat.concentrateur, etat.stockage, etat.stock, AGENTS, etat.cle_publique)
    etat.calibration = Calibration(etat.stockage, etat.concentrateur, etat.execution, etat.stock, etat.catalogue,
                                   etat.taches, etat.essais, etat.connexions)
    tache_calibration_pc = asyncio.create_task(etat.calibration.au_demarrage())

    async def apres_connexion(i):
        await EF.appliquer(etat.stockage, etat.concentrateur, i)      # discussions effacées pendant son absence
        await etat.installations.assurer_moteur(i, etat.taches)
        await etat.calibration.apres_connexion(i)                    # moteurs mesurés dès la connexion (calibration.py)

    etat.concentrateur.apres_connexion = apres_connexion
    etat.accueil = Accueil(DONNEES, AGENTS, etat.cle_publique, etat.evenements, etat.stockage, etat.concentrateur)
    etat.concentrateur.pont = etat.accueil
    serveur_accueil = uvicorn.Server(uvicorn.Config(accueil_application(etat.accueil, AGENTS), host="127.0.0.1",
                                                    port=int(os.environ.get("EDGESLAB_PORT_ACCUEIL", PORT_ACCUEIL)),
                                                    log_level="warning", ws_max_size=2 ** 20))
    tache_accueil = asyncio.create_task(serveur_accueil.serve())
    etat.concentrateur.demarrer()   # le PC appelle chaque appareil déjà ajouté
    yield
    serveur_accueil.should_exit = True
    await tache_accueil
    await etat.concentrateur.arreter()
    await etat.catalogue.fermer()
    await etat.connexions.fermer()
    await etat.moteur_embeddings.fermer()
    tache_servir.cancel()
    tache_calibration_pc.cancel()
    await etat.servir.fermer()
    await etat.stock.fermer()


app = FastAPI(title="EdgesLab", version=__version__, lifespan=cycle)


class GardeV1:
    """/v1 n'existe que si « Servir EdgesLab » est activé ; chaque requête est journalisée (servir.py)."""
    def __init__(self, suivant):
        self.suivant = suivant

    async def __call__(self, scope, receive, send):
        s = getattr(etat, "servir", None)
        if s is None or scope["type"] != "http" or not scope["path"].startswith("/v1"):
            return await self.suivant(scope, receive, send)
        return await s.intergiciel(self.suivant, "pc")(scope, receive, send)


app.add_middleware(GardeV1)


@app.exception_handler(ErreurAppareil)
@app.exception_handler(ErreurCatalogue)
@app.exception_handler(ErreurStock)
async def erreur_metier(request, e):
    statut = {"introuvable": 404, "hors_ligne": 503, "protege": 403, "sature": 429, "expire": 410}.get(e.code, 400)
    return JSONResponse({"erreur": str(e), "code": e.code}, status_code=statut)


# --- général --------------------------------------------------------------------------------
@app.get("/api/etat")
async def api_etat():
    # les anciens échecs sont enregistrés avec le journal brut du moteur : on les dit en clair à l'affichage
    taches = [{**t, "message": clair(t["message"])} if t["etat"] == "erreur" else t for t in etat.stockage.taches_recentes()]
    return {"version": __version__, "version_llama": VERSION_LLAMA,             "appareils": etat.concentrateur.etats(),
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


# avant /api/appareils/{id_}, sinon « reseau » serait pris pour un identifiant d'appareil
@app.get("/api/radar")
async def api_radar_complet(profond: bool = False, ultime: bool = False):
    """Tous les appareils visibles : depuis le PC et à travers chaque appareil déjà joint (qui balaie ses réseaux).
    profond=true : montre aussi tout ce qui répond (téléphones, téléviseurs...), pas seulement les appareils ajoutables."""
    from . import radar as RA
    # le balayage automatique ne fait pas travailler les edges : les relais ne balaient que sur demande (double ou triple clic)
    return await RA.radar(etat.concentrateur, etat.stockage, profond, ultime, etat.accueil, relayer=profond or ultime)


@app.post("/api/appairage")
async def api_appairer(corps: dict):
    """{adresse, code} -> appairage, puis la même détection que l'ajout par mot de passe."""
    adresse = (corps.get("adresse") or "").strip()
    if not adresse:
        raise HTTPException(422, "choisissez un appareil ou entrez son adresse")
    via = corps.get("via") or None          # appareil relais : l'appareil à appairer n'est visible que de lui
    tunnel = None
    try:
        if via:
            try:
                tunnel = await etat.concentrateur.tunnel_vers(via, adresse, AP.PORT)
            except S.ErreurSSH as e:
                raise HTTPException(422, str(e)) from e
        a = await AP.appairer(adresse, corps.get("code"), etat.cle_publique, tunnel=tunnel)
    except AP.ErreurAppairage as e:
        raise HTTPException(422, str(e)) from e
    finally:
        if tunnel:
            tunnel.close()
    return await etat.installations.connecter(adresse, adresse, int(a.get("port") or 22), a["utilisateur"], a["cle_hote"], via=via)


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


# --- ajouter un appareil (dans l'ordre : sonder, connecter + détecter, finaliser) ----------------
@app.get("/api/pc")
async def api_pc():
    """Clé publique du PC et commande d'installation depuis l'appareil (GitHub) : courte, sans clé ;
    elle finit par afficher le code d'appairage."""
    commande = f"curl -fsSL https://github.com/{DEPOT}/releases/latest/download/install.sh | bash -s -- --installer"
    return {"cle_publique": etat.cle_publique, "empreinte": S.empreinte(etat.cle_publique), "commande": commande}


# --- accueil : les appareils appellent le PC (voir accueil.py) --------------------------------------
@app.get("/api/accueil")
async def api_accueil():
    etat.accueil.nettoyer()
    etat.accueil.ouvrir_inscription()   # la page « Ajouter » l'interroge toutes les 3 s : tant qu'elle est ouverte, l'inscription l'est aussi
    return etat.accueil.etat()


@app.post("/api/accueil/url")
async def api_accueil_url(corps: dict):
    etat.accueil.regler_url(corps.get("url") or "")
    return etat.accueil.etat()


@app.post("/api/accueil/auto")
async def api_accueil_auto(corps: dict):
    etat.accueil.regler_acceptation_auto(bool(corps.get("actif")))
    return etat.accueil.etat()


@app.post("/api/accueil/lien/regenerer")
async def api_accueil_regenerer():
    etat.accueil.regenerer()
    return etat.accueil.etat()


@app.post("/api/accueil/{id_}/accepter")
async def api_accueil_accepter(id_: str):
    return etat.accueil.accepter(id_)


@app.post("/api/accueil/{id_}/refuser")
async def api_accueil_refuser(id_: str):
    return etat.accueil.refuser(id_)


@app.post("/api/appareils/sonder")
async def api_sonder(corps: dict):
    return await etat.installations.sonder(corps["hote"], int(corps.get("port") or 22), corps.get("via"))


@app.post("/api/appareils/connecter")
async def api_connecter(corps: dict):
    return await etat.installations.connecter(
        corps["hote"], corps.get("adresse") or corps["hote"], int(corps.get("port") or 22), corps["utilisateur"],
        corps["cle_hote"], corps.get("mot_de_passe"), corps.get("via"), corps.get("suivi"))


@app.post("/api/appareils/finaliser")
async def api_finaliser(corps: dict):
    sid = corps["session"]
    etat.installations.options_session(sid)
    id_ = etat.taches.lancer("ajout", lambda ctx: etat.installations.finaliser(ctx, sid, corps.get("variante"),
                                                                               corps.get("nom")))
    return {"tache": id_}


@app.delete("/api/appareils/sessions/{sid}")
async def api_abandonner(sid: str):
    etat.installations.fermer(sid)
    return {"ok": True}


@app.get("/api/appareils/{id_}/fond")
async def api_fond(id_: str, rafraichir: bool = False):
    """Miniature du fond d'écran de l'appareil (gardée sur le PC une fois lue)."""
    import base64
    dossier = DONNEES / "fonds"
    fichier = dossier / f"{Path(id_).name}.jpg"
    if (rafraichir or not fichier.exists()) and (lien := etat.concentrateur.liens.get(id_)):
        try:
            r = await commande_json(lien.conn, "fond", delai=30)
            if r.get("donnees"):
                dossier.mkdir(parents=True, exist_ok=True)
                fichier.write_bytes(base64.b64decode(r["donnees"]))
        except ErreurAppareil:
            pass
    if not fichier.exists():
        raise HTTPException(404, "pas de fond d'écran connu")
    return FileResponse(fichier, media_type="image/jpeg", headers={"Cache-Control": "max-age=300"})


@app.get("/api/appareils/{id_}/voisins")
async def api_voisins(id_: str):
    """Appareils vus par celui-ci (pour en ajouter un branché derrière lui)."""
    lien = etat.concentrateur.liens.get(id_)
    if not lien:
        raise ErreurAppareil("l'appareil est hors ligne", "hors_ligne")
    r = await commande_json(lien.conn, "voisins", delai=15)
    connus = {(a.get("connexion") or {}).get("hote") for a in etat.stockage.appareils()}
    propres = set(((lien.bonjour.get("reseau") or {}).get("adresses")) or [])
    return [v for v in r.get("voisins") or [] if v["adresse"] not in connus and v["adresse"] not in propres]


@app.get("/api/appareils/{id_}/moteurs")
async def api_moteurs(id_: str):
    a = etat.stockage.appareil(id_)
    if not a:
        raise HTTPException(404, "appareil inconnu")
    options = MO.options(a["materiel"] or {})
    choisi = a.get("moteur") or {}

    tableau = CM.tableau(a["materiel"] or {}, choisi.get("variante"), etat.stockage.vitesses(id_, 400),
                         lambda m: m.split("/")[-1].replace("-GGUF", ""))
    return {"moteurs": options, "conseil": MO.conseil(a["materiel"] or {}, options), "choisi": a.get("moteur"),
            "tableau": tableau, "calibration": etat.calibration.etat(id_)}


@app.post("/api/appareils/{id_}/calibration")
async def api_calibrer(id_: str, corps: dict | None = None):
    """Mesure chaque moteur possible de l'appareil sur le modèle de référence. force : tout remesurer."""
    if not etat.stockage.appareil(id_):
        raise HTTPException(404, "appareil inconnu")
    return {"tache": etat.calibration.lancer(id_, bool((corps or {}).get("force")))}


@app.post("/api/connexions/calibration")
async def api_calibrer_pc():
    """Compare les moteurs du PC (Ollama, llama.cpp d'EdgesLab processeur et Vulkan...) sur le modèle de référence."""
    return {"tache": etat.calibration.lancer_pc()}


@app.post("/api/appareils/{id_}/moteur")
async def api_changer_moteur(id_: str, corps: dict):
    v = corps["variante"]
    tache = etat.taches.lancer("moteur", lambda ctx: etat.installations.changer_moteur(ctx, id_, v), appareil=id_)
    return {"tache": tache}


@app.post("/api/appareils/{id_}/moteur/arreter")
async def api_arreter(id_: str):
    return await etat.execution.arreter(id_)


@app.get("/api/appareils/{id_}/bureau")
async def api_bureau(id_: str):
    return await etat.concentrateur.appeler(id_, "bureau.etat", {}, delai=15)


# --- routes : toutes les façons de joindre un appareil (voir routes.py) ---------------------------------
@app.get("/api/appareils/{id_}/routes")
async def api_routes(id_: str):
    r = etat.concentrateur.etat_routes(id_)
    if r is None:
        raise HTTPException(404, "appareil inconnu")
    return r


@app.post("/api/appareils/{id_}/routes/politique")
async def api_routes_politique(id_: str, corps: dict):
    """Choix de l'utilisateur : « auto », « rapide », « sur » ou l'identifiant d'une route à forcer."""
    etat.concentrateur.regler_politique(id_, str(corps.get("politique", "")))
    return etat.concentrateur.etat_routes(id_)


@app.post("/api/appareils/{id_}/tailscale")
async def api_tailscale(id_: str, corps: dict):
    """Allume ou éteint Tailscale sur l'appareil, à la demande de l'utilisateur."""
    await etat.concentrateur.regler_tailscale(id_, bool(corps.get("actif")))
    return etat.concentrateur.etat_routes(id_)


@app.post("/api/appareils/{id_}/connecter")
async def api_connecter_appareil(id_: str):
    """Lance la connexion tout de suite (sans attendre la reconnexion automatique) ; remesure les routes si déjà joint."""
    if not etat.stockage.appareil(id_):
        raise HTTPException(404, "appareil inconnu")
    ok = await etat.concentrateur.connecter(id_)
    return {"en_ligne": ok, "routes": etat.concentrateur.etat_routes(id_)}


@app.post("/api/appareils/{id_}/routes/debit")
async def api_routes_debit(id_: str, corps: dict):
    """Mesure le débit d'une route (quelques Mo envoyés par l'appareil)."""
    mbps = await etat.concentrateur.mesurer_debit(id_, str(corps.get("route", "")))
    return {"debit_mbps": mbps, **etat.concentrateur.etat_routes(id_)}


# --- intelligence : roofline, causes, anomalies, explication -------------------------------------------------------

@app.get("/api/appareils/{id_}/roofline")
async def api_roofline(id_: str, modele: str):
    """Ce que le matériel permet pour ce modèle (plafond mémoire en écriture, calcul en lecture) et la part atteinte,
    d'après les dernières mesures de l'appareil."""
    e = etat.concentrateur.etat(id_)
    m = etat.stockage.modele(modele)
    if not e or not m:
        raise HTTPException(404, "appareil ou modèle inconnu")
    historique = etat.stockage.vitesses(id_, 100)
    sur_ce_modele = [v for v in historique if v["modele"] == modele and v["ecriture"]]
    derniere = sur_ce_modele[0] if sur_ce_modele else {}
    arch = m.get("architecture") or {}
    gf = [RL.gflops_atteints(arch.get("nb_param"), v["prefill"]) for v in sur_ce_modele if not v["degrade"]]
    gmax = max([g for g in gf if g], default=None)
    appareil = {"bande_passante_go_s": (e.get("fiche") or {}).get("bande_passante_go_s"), "rendement": e.get("rendement"),
                "compat": (e.get("moteur_choisi") or {}).get("compat"), "gflops_max": gmax}
    r = RL.analyser(m, appareil, {"ecriture_tokens_s": derniere.get("ecriture"), "prefill_tokens_s": derniere.get("prefill")},
                    contexte=(derniere.get("n_prompt") or 0) + (derniere.get("n_gen") or 0))
    return {"roofline": r, "rendement": e.get("rendement"), "mesures": len(historique)}


@app.get("/api/taches/{id_}/remedes")
async def api_remedes(id_: str):
    """Une tâche a échoué : la cause et ce qu'on peut faire en un clic (voir diagnostic.remedes). Les appareils concernés :
    celui de la tâche, et tous ceux du groupe si la discussion est répartie."""
    t = etat.stockage.tache(id_)
    if not t:
        raise HTTPException(404, "tâche inconnue")
    ids = [t["appareil"]] if t.get("appareil") else []
    d = etat.stockage.discussion((t.get("parametres") or {}).get("discussion") or "") if t["type"] == "discussion" else None
    if d and (groupe := (d.get("reglages") or {}).get("groupe")) and (g := etat.stockage.groupe(groupe)):
        ids = list(dict.fromkeys([*ids, *g["membres"]]))
    appareils = [e for i in ids if (e := etat.concentrateur.etat(i))]
    aides_de = {a: rep.get("modele") for rep in etat.execution.repartitions.values() for a in rep.get("aides", [])}
    return D.remedes(t.get("message"), (t.get("resultat") or {}).get("code"), appareils, t.get("modele"), aides_de)


@app.post("/api/appareils/{id_}/depannage")
async def api_depannage(id_: str, corps: dict):
    """Dépannage : ce qui a été vérifié, la cause principale, ce qu'on peut faire. {constats?, modele?, vitesse?, attendue?} :
    ceux d'une réponse ; sans eux, la santé en direct de l'appareil et son moteur actuel."""
    e = etat.concentrateur.etat(id_)
    if not e:
        raise HTTPException(404, "appareil inconnu")
    moteur = e.get("moteur") or {}
    constats = corps.get("constats") if corps.get("constats") is not None else e.get("sante") or []
    modele = corps.get("modele") or moteur.get("modele")
    return D.depannage(bool(e.get("en_ligne")), constats, id_, modele, corps.get("vitesse"), corps.get("attendue"), moteur,
                       accelere=e.get("acceleration") not in (None, "cpu"), mesure=e.get("mesure"))


@app.post("/api/appareils/{id_}/expliquer")
async def api_expliquer(id_: str, corps: dict):
    """Explication en mots du diagnostic par le modèle déjà chargé sur l'edge (jamais sur le PC).
    {constats?, causes?, verifie?, speculatif?, question?, historique?} ; sans constats, la santé en direct de l'appareil.
    Réponse en flux NDJSON : {"t": morceau} puis {"fin": true, texte, diagnostic, ecarts}. Ne charge ni ne change rien."""
    e = etat.concentrateur.etat(id_)
    if not e:
        raise HTTPException(404, "appareil inconnu")
    moteur = e.get("moteur") or {}
    if moteur.get("etat") != "pret" or not moteur.get("modele"):
        raise HTTPException(409, "chargez d'abord un modèle sur cet appareil : c'est lui qui rédige l'explication")
    if e.get("activite"):
        raise HTTPException(409, "l'appareil est occupé : réessayez quand il aura fini")
    sante = e.get("sante") or []
    constats = corps.get("constats") if corps.get("constats") is not None else sante
    # les dérives (vitesse en baisse, mise à jour du moteur) viennent de l'historique : ajoutées si absentes
    constats = list(constats) + [c for c in sante if c["code"].startswith("derive") and c not in constats]
    causes = corps.get("causes") or D.causes(constats)
    # le modèle lui-même (en-tête GGUF, fiche Hugging Face si elle se lit vite) et la configuration du moteur
    contexte = []
    if (st := getattr(etat, "stockage", None)) and (m := st.modele(moteur["modele"])):
        try:
            fiche = await asyncio.wait_for(etat.catalogue.fiche(m["depot"]), 4)
        except Exception:  # noqa: BLE001 - hors ligne ou lent : l'en-tête GGUF suffit
            fiche = None
        contexte += EX.lignes_modele(m, fiche)
    contexte += EX.lignes_config(moteur.get("args"))
    msgs = EX.messages(e["nom"], moteur["modele"].split(":")[0].split("/")[-1], constats, causes, contexte=contexte,
                       verifie=corps.get("verifie"), speculatif=corps.get("speculatif"),
                       question=(corps.get("question") or "").strip() or None, historique=corps.get("historique"))
    file = asyncio.Queue()

    async def morceau(m, _p=None):
        if m:
            await file.put({"t": m})

    async def produire():
        try:
            r = await etat.execution.generer(id_, {"messages": msgs, "temperature": 0.2, "max_tokens": 300, "cache_prompt": False}, morceau)
            texte = r["texte"].strip()
            await file.put({"fin": True, "texte": texte, "modele": moteur["modele"], "diagnostic": EX.diagnostic_lisible(msgs),
                            "ecarts": EX.ecarts(texte, msgs)})
        except Exception as err:  # noqa: BLE001 - l'erreur part dans le flux, l'interface l'affiche
            await file.put({"erreur": str(err)})
        await file.put(None)

    async def flux():
        tache = asyncio.ensure_future(produire())
        try:
            while (x := await file.get()) is not None:
                yield json.dumps(x, ensure_ascii=False) + "\n"
        finally:
            tache.cancel()
    return StreamingResponse(flux(), media_type="application/x-ndjson")


# --- réglages optimisés : appliquer le résultat d'une auto-optimisation -------------------------------------------------
REGLAGES_APPLICABLES = {"contexte": int, "threads": int, "micro_lot": int, "flash": bool, "type_k": str, "type_v": str}
# couches_gpu : un nombre, ou « auto » (llama.cpp place lui-même) ; speculatif : brouillon (True), tête MTP, n-grammes ;
# moteur : celui de l'appareil ou le llama.cpp récent du PC
VALEURS_APPLICABLES = {"couches_gpu": ("auto",), "speculatif": (True, False, "mtp", "ngram"), "moteur": ("recent", "appareil")}
TYPES_KV = ("f16", "q8_0", "q4_0")


def _reglages_valides(brut):
    """Garde seulement les réglages applicables, avec le bon type ; refuse une valeur absurde."""
    r = {}
    for k, v in (brut or {}).items():
        if v is None:
            continue
        if k in VALEURS_APPLICABLES:          # réglages à valeurs choisies (auto-optimisation)
            if v not in VALEURS_APPLICABLES[k] and not (k == "couches_gpu" and isinstance(v, int) and not isinstance(v, bool) and v >= 0):
                raise HTTPException(422, f"réglage « {k} » invalide")
            r[k] = v
            continue
        if k not in REGLAGES_APPLICABLES:
            continue
        t = REGLAGES_APPLICABLES[k]
        if not isinstance(v, t) or (t is int and isinstance(v, bool)):
            raise HTTPException(422, f"réglage « {k} » invalide")
        if t is int and v < 0:
            raise HTTPException(422, f"réglage « {k} » invalide")
        if k in ("type_k", "type_v") and v not in TYPES_KV:
            raise HTTPException(422, f"type de cache KV inconnu : {v}")
        r[k] = v
    if not r:
        raise HTTPException(422, "aucun réglage à appliquer")
    return r


@app.get("/api/appareils/{id_}/reglages-appliques")
async def api_reglages_appliques(id_: str):
    return etat.stockage.reglages_appliques(id_)


@app.post("/api/appareils/{id_}/reglages-appliques")
async def api_appliquer_reglages(id_: str, corps: dict):
    """Garde les réglages recommandés par l'auto-optimisation : ils servent aux prochains lancements de ce modèle sur
    cet appareil (une demande qui impose un réglage passe avant). Le moteur en cours n'est pas redémarré."""
    if not etat.concentrateur.etat(id_):
        raise HTTPException(404, "appareil inconnu")
    modele = etat.stockage.modele(corps.get("modele") or "")
    if not modele:
        raise HTTPException(404, "modèle inconnu")
    reglages = _reglages_valides(corps.get("reglages"))
    gain = corps.get("gain_pct") if isinstance(corps.get("gain_pct"), (int, float)) else None
    etat.stockage.appliquer_reglages(id_, modele["id"], reglages, gain)
    lien = etat.concentrateur.liens.get(id_)
    en_cours = bool(lien and lien.moteur.get("etat") == "pret" and lien.moteur.get("modele") == modele["id"])
    return {"modele": modele["id"], "reglages": reglages, "au_prochain_lancement": en_cours}


@app.post("/api/appareils/{id_}/reglages-appliques/retirer")
async def api_retirer_reglages(id_: str, corps: dict):
    etat.stockage.retirer_reglages(id_, corps.get("modele") or "")
    return {"ok": True}


# --- groupes d'edges (mode « repartir ») ----------------------------------------------------------------------------

def _groupe_vue(g, modele=None, forcer=None, streaming=False, couches=None, explorer=False):
    """Un groupe avec l'état de ses edges ; avec un modèle, le classement que le répartiteur appliquerait maintenant."""
    vue = {**g, "membres_detail": [], "memoire": sum(((etat.concentrateur.etat(m) or {}).get("materiel") or {}).get("ram_totale") or 0
                                                   for m in g["membres"])}
    detail = {}
    if modele and etat.stockage.modele(modele):
        detail = {c["id"]: c for c in etat.execution.candidats_groupe(g["id"], modele, forcer, streaming)}
        vue["classement"] = [c["id"] for c in sorted(detail.values(), key=lambda c: (c["rang"] is None, c["rang"] or 0))]
        vue["decoupage"] = etat.execution.bilan_decoupage(g["id"], modele, streaming, couches)
        vue["auto"] = etat.execution.choix_auto(g["id"], modele, streaming, explorer)
    for id_ in g["membres"]:
        e = etat.concentrateur.etat(id_)
        if not e:
            continue
        vue["membres_detail"].append({"id": id_, "nom": e["nom"], "en_ligne": bool(e.get("en_ligne")),
                                      "modele": (e.get("moteur") or {}).get("modele") if (e.get("moteur") or {}).get("etat") == "pret" else None,
                                      "file": etat.execution.file.get(id_, 0), **({"cout": detail[id_]["cout"], "rang": detail[id_]["rang"],
                                                                                    "exclu": detail[id_]["exclu"], "vitesse": detail[id_]["vitesse"],
                                                                                    "disque": detail[id_]["disque"], "disque_possible": detail[id_]["disque_possible"]} if id_ in detail else {})})
    return vue


@app.get("/api/groupes")
async def api_groupes():
    return [_groupe_vue(g) for g in etat.stockage.groupes()]


@app.get("/api/decoupage_auto")
async def api_decoupage_auto(appareil: str, modele: str):
    """Découpage automatique prévu quand le modèle ne tient pas sur cet edge seul (edges choisis par EdgesLab)."""
    if not etat.stockage.modele(modele) or not etat.concentrateur.etat(appareil):
        raise HTTPException(404, "modèle ou appareil introuvable")
    return etat.execution.apercu_decoupage(appareil, modele)


@app.get("/api/groupes/{id_}")
async def api_groupe(id_: str, modele: str | None = None, streaming: bool = False, couches: str | None = None, explorer: bool = False):
    """couches : répartition choisie à la main, JSON {id d'edge: nombre de couches}."""
    g = etat.stockage.groupe(id_)
    if not g:
        raise HTTPException(404, "groupe introuvable")
    try:
        voulues = json.loads(couches) if couches else None
    except ValueError:
        raise HTTPException(422, "répartition illisible")
    return _groupe_vue(g, modele, streaming=streaming, couches=voulues, explorer=explorer)


@app.post("/api/groupes")
async def api_creer_groupe(corps: dict):
    try:
        v = RT.valider(corps, {a["id"] for a in etat.concentrateur.etats()})
    except RT.ErreurGroupe as e:
        raise HTTPException(422, str(e))
    id_ = uuid.uuid4().hex[:10]
    etat.stockage.enregistrer_groupe(id_, **v)
    return _groupe_vue(etat.stockage.groupe(id_))


@app.put("/api/groupes/{id_}")
async def api_modifier_groupe(id_: str, corps: dict):
    if not etat.stockage.groupe(id_):
        raise HTTPException(404, "groupe introuvable")
    try:
        v = RT.valider(corps, {a["id"] for a in etat.concentrateur.etats()})
    except RT.ErreurGroupe as e:
        raise HTTPException(422, str(e))
    etat.stockage.enregistrer_groupe(id_, **v)
    return _groupe_vue(etat.stockage.groupe(id_))


@app.delete("/api/groupes/{id_}")
async def api_supprimer_groupe(id_: str):
    etat.stockage.supprimer_groupe(id_)
    return {"ok": True}


# --- paramètres de l'application (page Paramètres) -----------------------------------------------------------------

@app.get("/api/parametres")
async def api_parametres():
    return {"politique_defaut": etat.stockage.reglage("politique_defaut", "auto"), "politiques": list(R_ROUTES.POLITIQUES),
            "dossier_donnees": str(DONNEES), "dossier_stock": str(etat.stock.racine), "version": __version__}


@app.put("/api/parametres")
async def api_parametres_regler(corps: dict):
    if "politique_defaut" in corps:
        if corps["politique_defaut"] not in R_ROUTES.POLITIQUES:
            raise HTTPException(422, "politique inconnue (auto, rapide ou sur)")
        etat.stockage.definir_reglage("politique_defaut", corps["politique_defaut"])
        for a in etat.concentrateur.etats():
            etat.concentrateur._reveil_routes(a["id"])
    return await api_parametres()


# --- comptes et clés : services externes qui débloquent des options (rien n'est obligatoire) --------------------------
def _carte_compte(service):
    jeton = etat.stockage.jeton_compte(service)
    return {"service": service, "titre": CO.SERVICES[service]["titre"], "aide": CO.SERVICES[service]["aide"],
            "configure": bool(jeton), "fin": CO.fin(jeton)}


@app.get("/api/comptes")
async def api_comptes():
    return {"comptes": [_carte_compte(s) for s in CO.SERVICES]}


@app.put("/api/comptes/{service}")
async def api_compte_enregistrer(service: str, corps: dict):
    try:
        jeton = CO.nettoyer(service, corps.get("jeton"))
    except CO.ErreurCompte as e:
        raise HTTPException(400, str(e)) from e
    etat.stockage.enregistrer_compte(service, jeton, time.time())
    if service == "huggingface":
        _appliquer_jeton_hf(jeton)
    return _carte_compte(service)


@app.delete("/api/comptes/{service}")
async def api_compte_retirer(service: str):
    if service not in CO.SERVICES:
        raise HTTPException(404, "service inconnu")
    etat.stockage.retirer_compte(service)
    if service == "huggingface":
        _appliquer_jeton_hf(os.environ.get("HF_TOKEN"))
    return _carte_compte(service)


def _client_tailscale():
    jeton = etat.stockage.jeton_compte("tailscale")
    if not jeton:
        raise HTTPException(409, "aucun jeton Tailscale : ajoutez-le dans « Comptes et clés »")
    return ClientTailscale(jeton, transport=getattr(etat, "transport_tailscale", None))


@app.post("/api/comptes/{service}/tester")
async def api_compte_tester(service: str):
    """Vérifie que le jeton est accepté par le service."""
    if service not in CO.SERVICES:
        raise HTTPException(404, "service inconnu")
    if service == "tailscale":
        try:
            return {"ok": True, "detail": f"{len(await _client_tailscale().appareils())} appareil(s) dans le tailnet"}
        except ErreurTailscale as e:
            return {"ok": False, "detail": str(e)}
    jeton = etat.stockage.jeton_compte(service)
    if not jeton:
        raise HTTPException(409, "aucun jeton enregistré")
    try:
        r = await etat.catalogue._http.get("https://huggingface.co/api/whoami-v2", headers={"Authorization": f"Bearer {jeton}"})
    except httpx.HTTPError:
        return {"ok": False, "detail": "Hugging Face injoignable"}
    if r.status_code == 200:
        return {"ok": True, "detail": f"connecté en tant que {r.json().get('name', '?')}"}
    return {"ok": False, "detail": "jeton refusé par Hugging Face"}


@app.get("/api/tailscale/appareils")
async def api_tailscale_appareils():
    """Appareils du tailnet, rapprochés des edges d'EdgesLab (par adresse Tailscale annoncée, sinon par nom)."""
    try:
        machines = await _client_tailscale().appareils()
    except ErreurTailscale as e:
        raise HTTPException(502, str(e)) from e
    edges = etat.stockage.appareils()
    for m in machines:
        edge = next((a for a in edges if ((a.get("connexion") or {}).get("tailscale") == m["ip"] and m["ip"])
                     or (a["nom"] or "").lower() == (m["nom"] or "").lower()), None)
        m["edge"] = {"id": edge["id"], "nom": edge["nom"]} if edge else None
        m["ce_pc"] = (m.get("hote") or m["nom"] or "").lower() == socket.gethostname().lower()
    return {"appareils": machines}


@app.post("/api/tailscale/cle")
async def api_tailscale_cle():
    """Clé d'appairage à usage unique (1 h) pour ajouter UN edge au tailnet avec l'option --tailscale du script."""
    try:
        cle = await _client_tailscale().creer_cle(3600)
    except ErreurTailscale as e:
        raise HTTPException(502, str(e)) from e
    return {"cle": cle, "options": f"--tailscale --cle-tailscale {cle}", "expire_s": 3600}


# --- interface de l'edge : le site de l'agent (127.0.0.1 de l'appareil) vu à travers la liaison existante ---------
@app.get("/api/appareils/{id_}/interface")
async def api_interface_racine(id_: str):
    return RedirectResponse(f"/api/appareils/{id_}/interface/")


@app.api_route("/api/appareils/{id_}/interface/{chemin:path}", methods=["GET", "POST", "DELETE"])
async def api_interface(id_: str, chemin: str, requete: Request):
    """Rejoue la requête sur l'interface de l'edge (aucun port ouvert : tout passe par la liaison SSH de l'agent)."""
    if not etat.stockage.appareil(id_):
        raise HTTPException(404, "appareil inconnu")
    corps = (await requete.body())[:1 << 20].decode("utf-8", "replace")
    cible = "/" + chemin + (f"?{requete.url.query}" if requete.url.query else "")
    flux = etat.concentrateur.appeler_flux(id_, "interface.http", {"methode": requete.method, "chemin": cible, "corps": corps},
                                           delai_silence=300)
    entete = None
    try:
        async for msg in flux:
            d = msg.get("donnees") or {}
            if msg.get("type") == "flux" and "statut" in d:
                entete = d
                break
    except ErreurAppareil as e:
        await flux.aclose()
        raise HTTPException(502 if e.code != "hors_ligne" else 503, str(e)) from e
    if entete is None:
        await flux.aclose()
        raise HTTPException(502, "l'interface de l'edge n'a pas répondu")

    async def morceaux():
        try:
            async for msg in flux:
                if octets := (msg.get("donnees") or {}).get("octets"):
                    yield base64.b64decode(octets)
        except ErreurAppareil:
            return
        finally:
            await flux.aclose()

    entetes = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
    if entete.get("csp"):
        entetes["Content-Security-Policy"] = entete["csp"]
    return StreamingResponse(morceaux(), status_code=int(entete.get("statut") or 200),
                             media_type=(entete.get("type_contenu") or "application/octet-stream"), headers=entetes)


@app.get("/api/appareils/{id_}/interface-reglage")
async def api_interface_reglage(id_: str):
    """Réglage de l'interface de l'edge : port et accès depuis le réseau local (éteint par défaut)."""
    try:
        return await etat.concentrateur.appeler(id_, "interface.etat", delai=10)
    except ErreurAppareil as e:
        raise HTTPException(503, str(e)) from e


@app.post("/api/appareils/{id_}/interface-reglage")
async def api_interface_regler(id_: str, corps: dict):
    try:
        return await etat.concentrateur.appeler(id_, "interface.regler", {"lan": bool(corps.get("lan"))}, delai=15)
    except ErreurAppareil as e:
        raise HTTPException(503, str(e)) from e


@app.post("/api/appareils/{id_}/bureau")
async def api_regler_bureau(id_: str, corps: dict):
    """Allume ou éteint l'interface graphique de l'appareil (libère de la mémoire pour le modèle)."""
    return await etat.concentrateur.appeler(id_, "bureau.regler", {"actif": bool(corps.get("actif"))}, delai=60)


@app.post("/api/appareils/{id_}/memoire/liberer")
async def api_liberer_memoire(id_: str):
    """Arrête ce qui tourne en arrière-plan sans servir au modèle (liste fixe dans l'agent), vide les caches."""
    return await etat.concentrateur.appeler(id_, "memoire.liberer", {}, delai=90)


@app.post("/api/appareils/{id_}/memoire/restaurer")
async def api_restaurer_memoire(id_: str):
    return await etat.concentrateur.appeler(id_, "memoire.restaurer", {}, delai=90)


@app.websocket("/api/appareils/{id_}/ecran")
async def api_ecran(ws: WebSocket, id_: str):
    """Partage d'écran : le navigateur (noVNC) <-> le PC <-> SSH <-> le serveur VNC local de l'appareil.
    Le transfert n'existe que tant que le panneau est ouvert."""
    await ws.accept(subprotocol="binary" if "binary" in (ws.scope.get("subprotocols") or []) else None)
    a = etat.concentrateur.etat(id_)
    port = ((a or {}).get("materiel") or {}).get("ecran", {}).get("port_vnc") or 5900
    try:
        lecteur, ecrivain = await etat.concentrateur.ouvrir_ecran(id_, port)
    except Exception as e:  # noqa: BLE001 : toute erreur ferme proprement le panneau
        await ws.close(code=4004, reason=str(e)[:100])
        return

    async def vers_appareil():
        try:
            while True:
                ecrivain.write(await ws.receive_bytes())
                await ecrivain.drain()
        except (WebSocketDisconnect, RuntimeError, KeyError, OSError):
            pass

    async def vers_navigateur():
        try:
            while donnees := await lecteur.read(65536):
                await ws.send_bytes(donnees)
        except (RuntimeError, OSError):
            pass

    t1, t2 = asyncio.create_task(vers_appareil()), asyncio.create_task(vers_navigateur())
    await asyncio.wait([t1, t2], return_when=asyncio.FIRST_COMPLETED)
    for t in (t1, t2):
        t.cancel()
    ecrivain.close()
    try:
        await ws.close()
    except RuntimeError:
        pass
    await etat.concentrateur.fermer_ecran(id_)


# --- catalogue ------------------------------------------------------------------------------
def _noms_cibles():
    """Appareils et groupes tels qu'on les nomme dans une recherche (« pour le pi », « sur la jetson »)."""
    noms = [{"id": e["id"], "nom": e["nom"], "carte": (e.get("fiche") or {}).get("nom_carte")}
            for e in etat.concentrateur.etats() if e["statut"] == "approuve"]
    return noms + [{"id": f"groupe:{g['id']}", "nom": g["nom"]} for g in etat.stockage.groupes()]


# critères tirés du texte qu'on peut relâcher, dans cet ordre, quand ils ne laissent aucun résultat
ORDRE_RELACHE = ("langue", "licence", "moe", "capacites", "parametres")


@app.get("/api/explorer")
async def api_explorer(q: str = "", tache: str = "", taille: str = "", licence: str = "", langue: str = "", moe: bool = False,
                       tri: str = "", curseur: str = "", cap: str = "", pour: str = "", tient: str = "", usage: str = "",
                       techno: str = "", params: str = "", ctx_min: int = 0, vitesse_min: float = 0, mode: str = ""):
    """Explorer : la recherche de Hugging Face (GGUF), avec ses filtres. La phrase tapée est d'abord comprise (recherche.py) :
    taille, langue, licence, MoE, tri, capacités, appareil et mémoire deviennent des filtres, rendus dans `puces` avec les
    mots qui les ont déclenchés. Ce qui reste est cherché dans les noms ; 3 mots ou plus, ou un thème connu, sont cherchés
    mot par mot dans les noms et les étiquettes (pas de page suivante). Si les critères tirés du texte ne laissent rien,
    ils sont relâchés un par un (`relache`) ; les filtres choisis explicitement ne le sont jamais."""
    from . import capacites as CAP
    from . import guide as GD
    from . import recherche as RC
    q = q.strip()[:200]
    c = RC.comprendre(q, _noms_cibles()) if q else {"filtres": {}, "appareil": None, "puces": [], "reste": "", "depot": None}
    lu = c["filtres"]
    demandees = [x for x in cap.split(",") if x in CAP.CAPACITES]
    du_texte = {
        "langue": None if langue else lu.get("langue"),
        "licence": None if licence else lu.get("licence"),
        "moe": None if moe else lu.get("moe"),
        "capacites": [x for x in lu.get("capacites", []) if x not in demandees],
        "parametres": None if taille else lu.get("parametres"),
    }
    relache = []

    cible = next(iter(_appareils_de_recherche(pour)), None) if pour else None
    utilisable = E.budget(cible["profil"]["ram_totale"], cible["profil"]["ram_disponible"])["utilisable"] if cible else None

    # sans taille demandée : seulement les tailles qui tournent à la vitesse voulue sur la cible (streaming compris)
    tranches = {"lt1": (None, 1), "1-4": (1, 4), "4-10": (4, 10), "gt10": (10, None)}
    utiles = AD.fenetre(cible, vitesse_min, mode or None) if cible else (None, None)
    if params in tranches:
        b, h = tranches[params]
        utiles = (max(filter(None, (b, utiles[0])), default=None), min(filter(None, (h, utiles[1])), default=None))

    def filtres():
        garde = {k: v for k, v in du_texte.items() if k not in relache}
        voulus = garde.get("parametres") or (utiles if any(utiles) else None)
        return {"tache": tache or None, "taille": taille or None, "parametres": voulus,
                "licence": licence or garde.get("licence"), "langue": langue or garde.get("langue"),
                "etiquettes": ["moe"] if (moe or garde.get("moe")) else [],
                "capacites": list(dict.fromkeys([*demandees, *garde.get("capacites", [])]))}

    reste = c["reste"]
    # avec des mots : les plus téléchargés d'abord (la tendance remonte des dépôts d'essai sans rapport)
    adapte = tri in ("", "adapte") and not lu.get("tri")
    tri = "" if tri == "adapte" else tri
    tri_choisi = tri if tri else lu.get("tri") or ("downloads" if reste else "trendingScore")

    async def chercher():
        groupes = GD.termes(reste) if reste else []
        if len(reste.split()) >= 3 or any(len(g) > 1 for g in groupes):     # une phrase, ou un thème connu (« sans censure »)
            resultats, groupes = await GD.explorer_phrase(etat.catalogue, reste, filtres())
            if groupes:
                return {"resultats": resultats, "suivant": None, "termes": [m for g in groupes for m in g[:1]]}
        r = await etat.catalogue.explorer(q=reste, tri=tri_choisi, curseur=curseur or None,
                                          limite=50 if utilisable and tient == "1" else 24, **filtres())
        return {**r, "termes": []}

    try:
        r = await chercher()
        # rien : on relâche les critères tirés du texte, un à la fois (jamais sur une page suivante)
        for cle in ORDRE_RELACHE:
            if r["resultats"] or curseur:
                break
            if du_texte[cle]:
                relache.append(cle)
                r = await chercher()
    except ErreurCatalogue as e:
        raise HTTPException(502, str(e))
    ecrit = usage in AS.USAGES_ECRITS and not cap

    def pertinent(x):
        """Pour discuter, écrire ou coder : pas les modèles de voix, d'image ou d'embeddings."""
        return not ecrit or (x.get("tache") in (None, "text-generation", "image-text-to-text", "conversational")
                             and not re.search(r"(?i)(tts|asr|whisper|embed|rerank|image-\d|diffusion|flux)", x["depot"]))

    r["resultats"] = [x for x in r["resultats"] if pertinent(x)]
    voulues = [t for t in techno.split(",") if t]

    def garder(x):
        """Filtres de la recherche : techniques, tranche de taille, contexte minimum, vitesse minimum."""
        x["techniques"] = AD.techniques(x)
        if cible and x.get("nb_param"):
            x["modes"] = AD.modes(x, cible)
            x["mode"] = AD.choisir(x["modes"], mode or None)
            x["score"] = AD.score(x, x["mode"])
        return (all(t in x["techniques"] for t in voulues) and AD.tranche(x.get("nb_param"), params)
                and (not ctx_min or (x.get("contexte") or 0) >= ctx_min)
                and (not cible or ((x.get("mode") or {}).get("vitesse") or 0) >= max(vitesse_min, AD.PLANCHER)))

    r["resultats"] = [x for x in r["resultats"] if garder(x)]

    def estimer(liste):
        # verdict immédiat d'après le nombre de paramètres (Q4 ≈ 0,6 octet, Q2 ≈ 0,35) ; la fiche l'affine ensuite
        for x in liste:
            n = x.get("nb_param") or None
            x["estime"] = None if not n else {"verdict": "ok" if n * 0.6 + 3e8 <= utilisable else "juste" if n * 0.35 + 3e8 <= utilisable
                                               else "trop_gros", "memoire": n * 0.6 + 3e8}
        # « ne montrer que ce qui tient » : ce qui est sûrement trop gros part tout de suite (le filtre de taille de
        # Hugging Face ignore les dépôts GGUF)
        # avec un appareil choisi, le streaming rend tout possible : c'est la vitesse minimum qui trie
        return [x for x in liste if tient != "1" or cible or (x.get("estime") or {}).get("verdict") != "trop_gros"]

    if utilisable:
        r["resultats"] = estimer(r["resultats"])
        pages = 0
        while tient == "1" and len(r["resultats"]) < 12 and r.get("suivant") and pages < 4:
            pages += 1
            try:
                s = await etat.catalogue.explorer(q=reste, tri=tri_choisi, curseur=r["suivant"], limite=50, **filtres())
            except ErreurCatalogue:
                break
            r = {**r, "resultats": r["resultats"] + estimer([x for x in s["resultats"] if pertinent(x) and garder(x)]),
                 "suivant": s["suivant"]}
    if adapte and cible:
        for x in r["resultats"]:
            if x.get("score") is not None:
                x["score"] = round(x["score"] + AD.qualite(x, q), 2)
        r["resultats"].sort(key=lambda x: -(x.get("score") or -99))
    r["resultats"] = regrouper(r["resultats"])
    puces = [{**p, "relache": p["cle"] in relache or (p["cle"].startswith("cap:") and "capacites" in relache)} for p in c["puces"]]
    return {**r, "compris": lu.get("capacites", []), "puces": puces, "reste": reste, "appareil": c["appareil"],
            "depot": c["depot"], "memoire_max": lu.get("memoire_max"), "tri": tri_choisi, "relache": relache,
            "fenetre": utiles, "debit_disque_go_s": cible and AD.debit_disque(cible)}


@app.get("/api/pc/etat")
async def api_pc_etat():
    """Ce que ce PC a déjà de configuré (Tailscale, iroh, clé SSH, jeton Hugging Face), détecté sans rien demander."""
    from . import pc as PC
    return PC.etat(S.empreinte(etat.cle_publique), etat.catalogue.a_jeton_hf, etat.stockage.jeton_compte("tailscale"),
                   etat.concentrateur.etats())


@app.get("/api/catalogue/avatar")
async def api_avatar(auteur: str):
    """Image de profil d'un auteur Hugging Face : l'interface la demande ici, le PC la retrouve (et la garde en cache)."""
    url = await etat.catalogue.avatar(auteur)
    if not url:
        raise HTTPException(404, "pas d'image")
    return RedirectResponse(url, status_code=302, headers={"Cache-Control": "public, max-age=86400"})


@app.post("/api/explorer/compat")
async def api_explorer_compat(corps: dict):
    """Pour des dépôts de l'Explorer : la meilleure version qui tient sur chaque appareil (ou groupe). Lit les fiches
    (un Mo d'en-tête chacune) ; ce qui n'est pas prêt au bout de 8 s est rendu dans `a_lire` : redemander."""
    from . import guide as GD
    depots = [d for d in (corps.get("depots") or []) if isinstance(d, str)][:30]
    appareils = _appareils_de_recherche(corps.get("appareil") or None)
    verrou = asyncio.Semaphore(8)

    async def une(d):
        async with verrou:
            try:
                return await etat.catalogue.fiche(d)
            except (ErreurCatalogue, KeyError, OSError):
                return None

    taches = {d: asyncio.ensure_future(une(d)) for d in depots}
    _, restantes = await asyncio.wait(taches.values(), timeout=8)
    resultat, indisponibles, a_lire = {}, [], []
    for d, t in taches.items():
        if t in restantes:
            a_lire.append(d)
            GD._EN_FOND.add(t)                     # la lecture continue en arrière-plan : la prochaine demande la trouve prête
            t.add_done_callback(GD._EN_FOND.discard)
            continue
        fiche = t.result()
        if not fiche or not fiche.get("architecture") or not fiche.get("versions"):
            indisponibles.append(d)
            continue
        versions = [{**v, "exacte": True, "source": "huggingface"} for v in fiche["versions"]]
        par_appareil = {}
        for ap in appareils:
            profil = ap["profil"] if ap["id"].startswith("groupe:") else {**ap["profil"], "formats_presents": _formats_presents(ap["id"], d)}
            o = O.proposer(fiche["architecture"], versions, profil, "equilibre", 4096, _qualite(d))
            p, st = o["proposition"], o["streaming"]
            par_appareil[ap["id"]] = {"verdict": p["verdict"] if p else ("streaming" if st else "trop_gros"),
                                      "format": p["format"] if p else (st and st["format"]),
                                      "total": p and p["estimation"]["total"], "vitesse": p and p["vitesse_estimee"],
                                      "streaming": st and resume_streaming(st), "refus_streaming": o.get("refus_streaming")}
        resultat[d] = par_appareil
    return {"compat": resultat, "indisponibles": indisponibles, "a_lire": a_lire,
            "appareils": [{"id": a["id"], "nom": a["nom"]} for a in appareils]}


def resume_streaming(st):
    """Ce que l'interface montre d'un modèle qui tournerait en lisant ses poids sur le disque."""
    return {"tokens_s": st["tokens_s"], "moe": st["moe"], "format": st["format"], "lent": st["lent"],
            "premier_mot_s": st["premier_mot_s"], "taille_octets": st["taille_octets"], "place_disque": st["place_disque"],
            "disque_libre": st["disque_libre"], "debit_disque_go_s": st["debit_disque_go_s"], "debit_mesure": st["debit_mesure"],
            "calibre": st.get("calibre")}


# --- API compatible OpenAI : les modèles déjà chargés sur les edges, pour d'autres applications -----------------------
def _etats_pour_api():
    return [e for e in etat.concentrateur.etats() if e["statut"] == "approuve"]


def _groupes_pour_api():
    return {g["nom"]: set(g["membres"]) for g in etat.stockage.groupes()}


@app.get("/v1/models")
async def v1_modeles():
    return OA.liste_modeles(_etats_pour_api(), [m["id"] for m in etat.stockage.modeles()])


async def _cible_v1(demande):
    """Où répondre : un modèle déjà chargé, sinon un modèle du stock du PC chargé tout de suite sur le meilleur edge
    (ou sur le groupe demandé avec `modele@groupe`)."""
    if getattr(etat, "atelier", None):          # « minimind-3-<nom> » : la version servie du modèle entraîné
        demande = etat.atelier.alias(demande)
    try:
        return OA.choisir(_etats_pour_api(), demande, etat.execution.file, _groupes_pour_api())
    except OA.ErreurApi as e:
        if e.code != "model_not_found":
            raise
        stock = OA.modele_du_stock([m["id"] for m in etat.stockage.modeles()], demande)
        if not stock:
            raise
        try:
            return await etat.execution.servir_a_la_demande(stock, OA.decouper(demande)[1])
        except ErreurAppareil as x:
            raise OA.ErreurApi(f"impossible de charger « {stock} » : {x}", 503, "model_load_failed") from x


@app.post("/v1/chat/completions")
async def v1_chat(corps: dict):
    """Chat compatible OpenAI (`modele`, `modele@edge` ou `modele@groupe`, voir /v1/models). Un modèle déjà chargé répond
    tout de suite ; un modèle du stock du PC est d'abord chargé sur un edge (la première réponse met le temps du chargement) ;
    sinon, erreur 404 qui liste ce qui est disponible."""
    try:
        requete = OA.corps_moteur(corps)
        cible = await _cible_v1(corps.get("model"))
    except OA.ErreurApi as e:
        return JSONResponse(OA.erreur(e), status_code=e.statut)
    id_, nom = OA.nouvel_id(), OA.identifiant(cible)
    aid = cible["appareil"]
    etat.execution.file[aid] = etat.execution.file.get(aid, 0) + 1

    def libere():
        etat.execution.file[aid] = max(0, etat.execution.file.get(aid, 1) - 1)

    if not corps.get("stream"):
        try:
            r = await etat.execution.generer(aid, requete)
        except ErreurAppareil as e:
            return JSONResponse(OA.erreur(e), status_code=502)
        finally:
            libere()
        return OA.reponse(id_, nom, r, cible["nom"])

    async def flux():
        file_ = asyncio.Queue()

        async def morceau(m, p):
            await file_.put((m, p))

        tache = asyncio.ensure_future(etat.execution.generer(aid, requete, morceau))

        def ligne(x):
            return f"data: {json.dumps(x, ensure_ascii=False)}\n\n"
        try:
            yield ligne(OA.debut(id_, nom))
            while True:
                lecture = asyncio.ensure_future(file_.get())
                faits, _ = await asyncio.wait({lecture, tache}, return_when=asyncio.FIRST_COMPLETED)
                if lecture in faits:
                    yield ligne(OA.morceau(id_, nom, *lecture.result()))
                    continue
                lecture.cancel()
                break
            while not file_.empty():
                yield ligne(OA.morceau(id_, nom, *file_.get_nowait()))
            try:
                tache.result()
                yield ligne(OA.fin(id_, nom))
            except ErreurAppareil as e:
                yield ligne(OA.erreur(e))
            yield "data: [DONE]\n\n"
        finally:
            tache.cancel()                   # le client est parti : on ne continue pas à faire écrire l'edge pour personne
            libere()

    return StreamingResponse(flux(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})


@app.get("/api/catalogue/fiche")
async def api_fiche(depot: str):
    fiche = await etat.catalogue.fiche(depot)
    stock = {m["format"]: m for m in etat.stockage.modeles() if m["depot"] == depot}
    config = await etat.catalogue.config(fiche.get("base") or depot) or await etat.catalogue.config(depot)
    arch = fiche.get("architecture") or {}
    techniques = AD.techniques({"architecture": arch.get("architecture"), "depot": depot, "moe": bool(arch.get("experts"))})
    if (config or {}).get("couches") and any(c != "full_attention" for c in config["couches"]) and "hybride" not in techniques \
            and any("linear" in c or "mamba" in c or "ssm" in c for c in config["couches"]):
        techniques.append("hybride")
    if arch.get("sliding_window") and "swa" not in techniques:
        techniques.append("swa")
    if arch.get("num_kv_heads") and arch.get("num_heads") and arch["num_kv_heads"] >= arch["num_heads"]:
        techniques = [t for t in techniques if t != "gqa"]      # autant de têtes KV que de têtes : pas d'attention groupée
    from . import capacites as CAP
    capacites = CAP.detecter(depot, fiche.get("etiquettes") or [], fiche.get("tache"),
                             {"context_length": arch.get("context_max"), "chat_template": arch.get("chat_template") or ""})["capacites"]
    return {**fiche, "stock": stock, "config": config, "techniques": techniques, "capacites": capacites}


@app.get("/api/catalogue/description")
async def api_description(depot: str, langue: str = "fr"):
    """Description complète du modèle dans la langue de l'interface (l'anglais d'origine si `langue` vaut en)."""
    from . import traduction as TR
    fiche = await etat.catalogue.fiche(depot)
    d = await etat.catalogue.description(depot, fiche.get("base")) or {}
    if not d.get("texte") or langue == "en":
        return {**d, "langue": "en"}
    return {**d, "texte": await TR.traduire(d["texte"], langue[:2]), "langue": langue[:2], "traduit": True}


@app.get("/api/catalogue/hf")
async def api_infos_hf(depot: str):
    """Informations de la page Hugging Face du dépôt GGUF et du modèle d'origine (lu à part : la fiche reste rapide)."""
    fiche = await etat.catalogue.fiche(depot)
    return await etat.catalogue.infos_hf(depot, fiche.get("base"))


def _formats_presents(appareil_id, depot):
    """Versions de ce dépôt déjà sur l'appareil : envoyées, ou dont les poids y sont entiers (envoi coupé avant la fin)."""
    envoyes = {i.split(":", 1)[1] for x in etat.stockage.installations(appareil_id) if (i := x["modele"]).startswith(f"{depot}:")}
    sur_place = {m["format"] for m in etat.stockage.modeles() if m["depot"] == depot
                 and etat.execution.present(appareil_id, m, projecteur=False)}
    return sorted(envoyes | sur_place)


def _profil_appareil(e, depot=None):
    """Ce qui décide ce qu'un appareil peut faire tourner. depot : les versions de ce dépôt déjà sur l'appareil ne
    demandent pas de place sur son disque."""
    mesure = e.get("mesure") or {}
    mat = e["materiel"] or {}
    presents = _formats_presents(e["id"], depot) if depot else []
    calibrage = etat.execution.calibrage_streaming(e["id"])
    return {"ram_totale": mat.get("ram_totale") or 0,
            "ram_disponible": E.ram_hors_moteur(e),
            "acceleration": e["acceleration"], "coeurs": mat.get("coeurs_physiques") or mat.get("coeurs"), "sans_dotprod": O.sans_dotprod(mat),
            "bande_passante_go_s": e["fiche"].get("bande_passante_go_s"), "rendement": e.get("rendement"),
            "surcout_moteur": e.get("surcout_moteur"), "compat": e.get("compat"),
            "debit_disque_go_s": (mat.get("disque") or {}).get("debit_lecture_go_s"),
            "support_disque": (mat.get("disque") or {}).get("support"),
            "disque_libre": mesure.get("disque_libre"), "formats_presents": presents,
            "calibrage_streaming": calibrage}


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
        if id_.startswith("groupe:"):
            # un groupe : mémoire additionnée, bande passante du groupe (les couches sont réparties entre les membres)
            g = next(iter(_appareils_de_recherche(id_)), None)
            if not g:
                continue
            profil = g["profil"]
        else:
            e = etat.concentrateur.etat(id_)
            if not e or not (e["materiel"] or {}).get("ram_totale"):
                continue
            profil = _profil_appareil(e, depot)
        r = O.proposer(fiche["architecture"], fiche["versions"], profil, corps.get("objectif", "equilibre"),
                       corps.get("contexte", 4096), _qualite(depot), corps.get("imposer"))
        if r["proposition"]:
            r["commande"] = O.arguments_llama(r["proposition"], f"<modèles>/{r['proposition']['format']}.gguf")
        resultats.append({"appareil": id_, **r})
    return resultats


@app.get("/api/moteur/choix")
async def api_choix_moteur(appareils: str, modele: str, mode: str = "normal", utilisateurs: int = 1):
    """Moteur d'inférence conseillé pour ces cartes, ce modèle et ce mode (normal, streaming, decoupage), avec le mur
    franchi, la source dans la base de connaissances et les moteurs écartés (choix_moteur.py)."""
    from . import choix_moteur as CM
    m = etat.stockage.modele(modele)
    if not m:
        raise HTTPException(404, "modèle absent du stock du PC")
    ids = [a for a in appareils.split(",") if a]
    return CM.choisir([(etat.concentrateur.etat(a) or {}).get("materiel") or {} for a in ids], m, mode, utilisateurs)


@app.get("/api/regler/modes")
async def api_regler_modes(depot: str, pour: str):
    """Page Régler, étape Télécharger : chaque façon de faire tourner ce modèle sur la cible (en mémoire, équilibré,
    découpé, streaming disque), avec la quantification qu'il faut et la vitesse, calculées comme dans la recherche."""
    cible = next(iter(_appareils_de_recherche(pour)), None)
    if not cible:
        raise HTTPException(404, "appareil inconnu")
    fiche = await etat.catalogue.fiche(depot)
    arch = fiche.get("architecture") or {}
    x = {"depot": depot, "nb_param": arch.get("nb_param"), "moe": bool(arch.get("experts"))}
    liste = AD.modes(x, cible)
    return {"modes": liste, "conseille": AD.choisir(liste)}


# --- parole et images (whisper.cpp, stable-diffusion.cpp) -------------------------------------
@app.get("/api/media")
async def api_media():
    """Modèles de parole et d'images proposés, et ceux déjà dans le stock du PC."""
    en_stock = {m["id"] for m in etat.stockage.modeles()}
    return [{**m, "en_stock": m["id"] in en_stock} for m in MEDIA]


@app.post("/api/media/telecharger")
async def api_media_telecharger(corps: dict):
    m = next((x for x in MEDIA if x["id"] == corps.get("id")), None)
    if not m:
        raise HTTPException(404, "modèle inconnu")
    id_ = etat.taches.lancer("telechargement", lambda ctx: etat.stock.telecharger_media(ctx, m), modele=m["id"],
                             parametres={"depot": m["depot"], "format": m["format"]})
    return {"tache": id_}


@app.post("/api/parole/transcrire")
async def api_transcrire(corps: dict):
    """{appareil, modele, audio (WAV 16 kHz mono en base64), langue} -> texte et mesures."""
    import base64
    try:
        audio = base64.b64decode(corps.get("audio") or "")
    except ValueError as e:
        raise HTTPException(422, "enregistrement illisible") from e
    if len(audio) > 20 * 1024 * 1024:
        raise HTTPException(413, "enregistrement trop long (5 minutes au plus)")
    # la dictée se fait sur le PC : plus rapide, et l'edge reste libre pour répondre
    return await etat.media.transcrire_pc(corps["modele"], audio, corps.get("langue") or "fr")


@app.post("/api/images")
async def api_creer_image(corps: dict):
    if not (corps.get("prompt") or "").strip():
        raise HTTPException(422, "décrivez l'image à créer")
    reglages = {k: corps[k] for k in ("prompt", "etapes", "largeur", "hauteur", "graine", "cfg") if k in corps}
    return {"tache": etat.media.lancer_image(corps["appareil"], corps["modele"], reglages)}


@app.get("/api/images")
async def api_images():
    return [t for t in etat.stockage.taches(None, "image", 200) if t["etat"] == "termine" and (t.get("resultat") or {}).get("image")]


@app.get("/api/images/{id_}.png")
async def api_image(id_: str):
    p = etat.media.image(id_)
    if not p:
        raise HTTPException(404, "image introuvable")
    return FileResponse(p, media_type="image/png")


@app.post("/api/repartition")
async def api_repartition(corps: dict):
    """Plan de répartition d'un modèle : {depot, format, principal, aides, contexte, type_kv} ->
    {problemes, plan} (couches et mémoire ≈ par appareil). Rien n'est démarré."""
    principal = etat.concentrateur.etat(corps.get("principal", ""))
    aides = [e for a in corps.get("aides") or [] if a != corps.get("principal") and (e := etat.concentrateur.etat(a))]
    if not principal:
        raise HTTPException(404, "appareil inconnu")
    m = etat.stockage.modele(f"{corps.get('depot')}:{corps.get('format')}")
    if m:
        arch, taille = m["architecture"], m["taille_octets"]
    else:
        fiche = await etat.catalogue.fiche(corps["depot"])
        v = next((v for v in fiche["versions"] if v["format"] == corps.get("format")), None)
        if not v or not fiche.get("architecture"):
            raise HTTPException(404, "version introuvable")
        arch, taille = fiche["architecture"], v["taille_octets"]
    problemes = RP.verifier(principal, aides)
    # le principal mesure lui-même le trajet vers chaque aide : c'est celui que prendront les tenseurs
    rtt, joignables = [], True
    for e in aides:
        j = await etat.concentrateur.joindre_depuis(principal["id"], e["id"]) if principal.get("en_ligne") and e.get("en_ligne") else None
        if j:
            rtt.append(j["ms"])
        else:
            joignables = False
            if principal.get("en_ligne") and e.get("en_ligne"):
                problemes.append(f"{principal['nom']} ne joint {e['nom']} sur aucune adresse du réseau local")
    variantes = RP.moteurs_du_groupe([principal] + aides)[0] if aides else {}
    moteur_groupe = [i for i, v in variantes.items() if v == MO.GROUPE]
    # modèle déjà sur le PC : exactement les réglages que le lancement prendra, sinon l'aperçu annonce autre chose
    r = {"contexte": int(corps.get("contexte") or 4096), "type_k": corps.get("type_kv") or "f16", "micro_lot": 512, "flash": True}
    if m and aides:
        try:
            r = etat.execution.reglages_complets(principal["id"], m, {"contexte": r["contexte"], "aides": [e["id"] for e in aides],
                                                                     **({"objectif": corps["objectif"]} if corps.get("objectif") else {})})
        except ErreurAppareil:
            pass          # ne tient pas : le plan ci-dessous le montre appareil par appareil
    try:
        p = RP.plan(arch, taille, r["contexte"], r["type_k"], [RP.profil(e, e["id"] in moteur_groupe) for e in [principal] + aides], r["micro_lot"], r["flash"],
                    compat=None if principal["id"] in moteur_groupe else principal.get("compat"),
                    manuel=corps.get("couches"), rtt_ms=rtt if joignables and aides else None)
    except RP.ErreurRepartition as e:
        raise HTTPException(422, str(e))
    accelerations = {e["id"]: e.get("acceleration") for e in [principal] + aides}
    return {"problemes": problemes, "plan": p, "moteur_groupe": moteur_groupe,
            "annonces": RP.annonces(p, variantes, accelerations, sans_dotprod_au_calcul([principal] + aides, variantes),
                                    corps.get("format")) if aides else []}


def _appareils_de_recherche(choisi=None):
    """Appareils pour lesquels chercher un modèle. Un groupe est un appareil de plus : mémoire additionnée."""
    from . import guide as GD
    tous = {e["id"]: {"id": e["id"], "nom": e["nom"], "profil": _profil_appareil(e)} for e in etat.concentrateur.etats()
            if e["statut"] == "approuve" and (e["materiel"] or {}).get("ram_totale")}
    groupes = []
    for g in etat.stockage.groupes():
        membres = [tous[m] for m in g["membres"] if m in tous]
        if len(membres) >= 2:
            groupes.append({**GD.groupe(membres)[0], "id": f"groupe:{g['id']}", "nom": g["nom"], "membres": membres})
    return [a for a in list(tous.values()) + groupes if not choisi or a["id"] == choisi]


@app.get("/api/guide/appareils")
async def api_guide_appareils():
    """Les cibles possibles de « Pour mes appareils » (chaque appareil approuvé, puis chaque groupe) avec leur budget mémoire
    et la vitesse de leur disque : ce qui décide ce qu'on peut leur proposer."""
    sortie = []
    for a in _appareils_de_recherche():
        p = a["profil"]
        groupe = a["id"].startswith("groupe:")
        disque = p.get("debit_disque_go_s")
        support = p.get("support_disque")
        sortie.append({"id": a["id"], "nom": a["nom"], "groupe": groupe,
                       "budget": E.budget(p["ram_totale"], p["ram_disponible"]),
                       "disque": {"debit_go_s": disque or E.DEBIT_DISQUE_DEFAUT.get(support, E.DEBIT_DISQUE_DEFAUT["emmc"]),
                                  "mesure": bool(disque), "support": support},
                       "acceleration": p.get("acceleration"), "bande_passante_go_s": p.get("bande_passante_go_s")})
    return sortie


@app.post("/api/guide")
async def api_guide(corps: dict):
    """Chercher pour mon besoin : {usage, curseur: intelligence|equilibre|rapidite, francais, textes_longs, appareil?}.
    Cherche sur Hugging Face pour l'appareil choisi (voir guide.py)."""
    from . import guide as GD
    if corps.get("usage") not in GD.USAGES_LIVE and corps.get("usage") not in GD.AUTRES:
        raise HTTPException(422, "usage inconnu")
    appareils = _appareils_de_recherche(corps.get("appareil"))
    # vitesses mesurées : tests de Benchmark, puis chaque réponse des discussions (plus nombreuses, plus récentes)
    mesurees = {**AS.vitesses_mesurees(etat.stockage.taches(None, "test", 500)),
                **AS.vitesses_des_reponses(etat.stockage.vitesses_recentes(), etat.stockage.groupes())}
    en_stock = {m["id"] for m in etat.stockage.modeles()}
    media = [{**m, "en_stock": m["id"] in en_stock} for m in MEDIA]
    return await GD.guider(etat.catalogue, corps, appareils, mesurees, media, rapide=bool(corps.get("rapide")))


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


@app.get("/api/stock/compat")
async def api_stock_compat(appareil: str):
    """Menu de choix du modèle : pour chaque modèle du PC, s'il tient sur cet edge, s'il y est chargé, sa vitesse."""
    return etat.execution.compat_stock(appareil)


@app.get("/api/stock/brouillon")
async def api_brouillon_disponible(modele: str):
    """Brouillon (décodage spéculatif) d'un modèle du stock : déjà là, à télécharger, ou aucun."""
    m = etat.stockage.modele(modele)
    if not m:
        raise HTTPException(404, "modèle absent du stock du PC")
    g = E.gain_speculatif(m.get("architecture"))
    gain = round(g, 2) if g else None      # None : modèle à experts, gain mesuré à la première réponse
    moe = E.est_moe(m.get("architecture"))
    if m.get("brouillon"):
        return {"etat": "present", "brouillon": m["brouillon"], "gain": gain, "moe": moe}
    if f := E.brouillon_famille(m, etat.stockage.modeles()):
        return {"etat": "famille", "brouillon": {"modele": f["id"], "nom": f["architecture"].get("nom") or f["depot"],
                                                 "taille_octets": f["taille_octets"]}, "gain": gain, "moe": moe}
    try:
        fiche = await etat.catalogue.fiche(m["depot"])
    except Exception:  # noqa: BLE001 - hors ligne, dépôt retiré : pas de brouillon proposé
        return {"etat": "aucun", "brouillon": None}
    v = next((x for x in fiche["versions"] if x["format"] == m["format"]), None) or (fiche["versions"] or [{}])[0]
    b = v.get("brouillon")
    return {"etat": "a_telecharger" if b else "aucun", "brouillon": b, "gain": gain, "moe": moe}


@app.post("/api/stock/brouillon")
async def api_brouillon_telecharger(corps: dict):
    m = etat.stockage.modele(corps.get("modele", ""))
    if not m:
        raise HTTPException(404, "modèle absent du stock du PC")
    if m.get("brouillon"):
        return {"tache": None}
    dispo = await api_brouillon_disponible(m["id"])
    if not dispo["brouillon"]:
        raise HTTPException(404, "ce modèle n'a pas de brouillon publié")
    id_ = etat.taches.lancer("telechargement", lambda ctx: etat.stock.telecharger_brouillon(ctx, m, dispo["brouillon"]),
                             modele=m["id"], parametres={"depot": m["depot"], "format": m["format"], "brouillon": True})
    return {"tache": id_}


@app.post("/api/stock/preparer")
async def api_preparer(corps: dict):
    """Rend une version disponible dans le stock du PC, en une seule tâche : téléchargement,
    et fabrication (quantification sur le PC) quand Hugging Face ne la publie pas."""
    depot, format_ = corps["depot"], corps["format"]
    id_ = identifiant(depot, format_)
    if etat.stockage.modele(id_):
        return {"modele": id_, "tache": None}
    if m := next((x for x in MEDIA if x["id"] == id_), None):
        return {"modele": id_, "tache": (await api_media_telecharger({"id": m["id"]}))["tache"]}
    fiche = await etat.catalogue.fiche(depot)
    publiee = next((v for v in fiche["versions"] if v["format"] == format_), None)
    source = None
    if not publiee:
        source = next((v for v in fiche["versions"] if v["format"] in ("BF16", "F16", "F32")), None) or \
            next((v for v in fiche["versions"] if v["format"] == "Q8_0"), None)
        if not source:
            raise HTTPException(404, "aucune version source pour fabriquer ce format")

    # refus immédiat si le PC n'a pas la place : sinon chaque « Reprendre » crée une tâche qui échoue pareil
    besoin = publiee["taille_octets"] if publiee else \
        (0 if etat.stockage.modele(identifiant(depot, source["format"])) else source["taille_octets"]) + source["taille_octets"]
    try:
        verifier_place(etat.stock.racine, besoin)
    except ErreurStock as e:
        raise HTTPException(507, str(e))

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
    id_ = etat.taches.lancer("envoi", lambda ctx: etat.execution.envoyer(ctx, a, m), appareil=a, modele=m)
    return {"tache": id_}


@app.post("/api/stock/installer")
async def api_installer(corps: dict):
    """Télécharge un modèle de Hugging Face et le met sur un appareil, le PC et l'appareil en même temps."""
    depot, format_, a = corps["depot"], corps["format"], corps["appareil"]
    if not etat.concentrateur.etat(a):
        raise HTTPException(404, "appareil inconnu")
    fiche = await etat.catalogue.fiche(depot)
    version = next((v for v in fiche["versions"] if v["format"] == format_), None)
    if not version:
        raise HTTPException(404, "version introuvable dans ce dépôt")
    m = identifiant(depot, format_)
    id_ = etat.taches.lancer("envoi", lambda ctx: etat.execution.installer(ctx, a, depot, version, fiche), appareil=a, modele=m,
                             parametres={"depot": depot, "format": format_})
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
    # discussion temporaire : jamais dans l'historique, supprimée quand on la quitte (ou au redémarrage)
    # pas les discussions jamais commencées, sauf celle qu'on vient d'ouvrir (comme Open WebUI)
    return [d for d in etat.stockage.discussions(appareil, vides_depuis=time.time() - 120)
            if not (d.get("reglages") or {}).get("temporaire")]


@app.post("/api/discussions")
async def api_creer_discussion(corps: dict):
    if str(corps.get("appareil") or "").startswith("cnx:"):
        # discussion servie par une connexion : le modèle est celui de la machine, pas du stock du PC
        etat.connexions._connexion(corps["appareil"][4:])
        id_ = etat.stockage.creer_discussion(corps["appareil"], corps.get("modele") or "", corps.get("reglages") or {})
        return etat.stockage.discussion(id_)
    if not etat.stockage.modele(corps.get("modele", "")):
        raise HTTPException(404, "modèle absent du stock du PC")
    reglages = corps.get("reglages") or {}
    appareil = corps.get("appareil")
    if corps.get("groupe"):
        # discussion servie par un groupe : l'edge est choisi à chaque réponse, « appareil » suit le dernier choisi
        g = etat.stockage.groupe(corps["groupe"])
        if not g:
            raise HTTPException(404, "groupe introuvable")
        reglages = {**reglages, "groupe": g["id"]}
        decoupe = etat.execution.decoupage_groupe(g["id"], corps["modele"], bool(reglages.get("streaming"))) \
            if etat.execution.mode_groupe(reglages, corps["modele"]) != "repartir" else None
        appareil = decoupe[0] if decoupe else next(
            (c["id"] for c in etat.execution.candidats_groupe(g["id"], corps["modele"]) if not c["exclu"]), g["membres"][0])
    id_ = etat.stockage.creer_discussion(appareil, corps["modele"], reglages)
    return etat.stockage.discussion(id_)


@app.get("/api/discussions/{id_}")
async def api_discussion(id_: str):
    d = etat.stockage.discussion(id_)
    if not d:
        raise HTTPException(404, "discussion introuvable")
    en_cours = [t for t in etat.stockage.taches(None if (d["reglages"] or {}).get("groupe") else d["appareil"], "discussion", 10)
                if t["etat"] == "en_cours" and (t["parametres"] or {}).get("discussion") == id_]
    d["tache_en_cours"] = en_cours[0]["id"] if en_cours else None
    return d


@app.get("/api/discussions/{id_}/coulisses")
async def api_discussion_coulisses(id_: str):
    """Couches du modèle et où elles tournent, état du répartiteur d'un groupe : le panneau de droite."""
    d = etat.stockage.discussion(id_)
    if not d:
        raise HTTPException(404, "discussion introuvable")
    return etat.execution.coulisses(d)


@app.patch("/api/discussions/{id_}")
async def api_modifier_discussion(id_: str, corps: dict):
    champs = {k: corps[k] for k in ("titre", "reglages") if k in corps}
    if corps.get("appareil") or corps.get("groupe"):
        # changer d'edge (ou de groupe) en cours de discussion : la suite de la conversation part sur la nouvelle cible
        d = etat.stockage.discussion(id_)
        if not d:
            raise HTTPException(404, "discussion introuvable")
        reglages = {k: v for k, v in {**(d.get("reglages") or {}), **champs.get("reglages", {})}.items()
                    if k not in ("groupe", "couches_choisies", "forcer")}
        if corps.get("groupe"):
            g = etat.stockage.groupe(corps["groupe"])
            if not g:
                raise HTTPException(404, "groupe introuvable")
            reglages["groupe"] = g["id"]
            champs["appareil"] = next((c["id"] for c in etat.execution.candidats_groupe(g["id"], d["modele"]) if not c["exclu"]),
                                      g["membres"][0])
        else:
            if not etat.stockage.appareil(corps["appareil"]):
                raise HTTPException(404, "edge introuvable")
            champs["appareil"] = corps["appareil"]
        champs["reglages"] = reglages
    etat.stockage.modifier_discussion(id_, **champs)
    return etat.stockage.discussion(id_)


# --- retours : notes des réponses, base des données d'entraînement (plan « spécialiser les modèles », phase 1) ---
@app.put("/api/messages/{message}/retour")
async def api_noter_message(message: int, corps: dict):
    note = corps.get("note", 0)
    if note not in (-1, 0, 1):
        raise HTTPException(400, "note : -1, 0 ou 1")
    try:
        retour = etat.stockage.noter_message(message, note, corps.get("correction"))
    except KeyError:
        raise HTTPException(404, "réponse introuvable")
    # Mémoire : une bonne réponse ou une correction devient une connaissance que les modèles retrouvent ensuite
    if retour and (retour["note"] > 0 or retour.get("correction")):
        _lancer_en_fond(_memoriser(retour))
    else:
        etat.documents.oublier(message)
    return {"retour": retour}


async def _memoriser(retour):
    try:
        await etat.documents.memoriser(retour)
    except Exception as e:  # noqa: BLE001 - sans modèle d'embeddings, la note reste enregistrée sans mémoire
        logging.getLogger("edgeslab").info("mémoire non mise à jour : %s", e)


@app.get("/api/retours")
async def api_retours(modele: str | None = None):
    liste = etat.stockage.retours(modele)
    return {"retours": liste, "resume": RET.resume(etat.stockage.retours())}


@app.delete("/api/retours/{id_}")
async def api_supprimer_retour(id_: int):
    etat.stockage.supprimer_retour(id_)
    return {"ok": True}


@app.get("/api/retours/export")
async def api_exporter_retours(format: str = "sft", modele: str | None = None):
    if format not in RET.FORMATS:
        raise HTTPException(400, "format : sft ou dpo")
    texte, n = RET.exporter(etat.stockage.retours(modele), format)
    nom = f"edgeslab-{format}{'-' + re.sub(r'[^A-Za-z0-9._-]+', '_', modele) if modele else ''}.jsonl"
    return StreamingResponse(iter([texte.encode()]), media_type="application/jsonl",
                             headers={"Content-Disposition": f'attachment; filename="{nom}"', "X-Exemples": str(n)})


# --- atelier d'entraînement (plan « spécialiser les modèles », phase 3) ---
@app.get("/api/atelier")
async def api_atelier():
    return etat.atelier.etat()


@app.post("/api/atelier/base")
async def api_atelier_base():
    return {"tache": etat.taches.lancer("telechargement", etat.atelier.telecharger_base, modele="MiniMind-3 (64M)")}


@app.post("/api/entrainements")
async def api_entrainer(corps: dict):
    """corps : nom, methode (lora | sft | dpo), source (retours | fichier), modele (filtre des retours),
    fichier (texte JSONL si source = fichier), passes, lr, melange."""
    methode = corps.get("methode", "lora")
    nom = (corps.get("nom") or "").strip()[:60]
    if not nom:
        raise HTTPException(400, "nom manquant")
    if corps.get("source") == "fichier":
        donnees = corps.get("fichier") or ""
        if len(donnees) > 20_000_000:
            raise HTTPException(413, "fichier trop gros (20 Mo au plus)")
    else:
        donnees, _ = RET.exporter(etat.stockage.retours(corps.get("modele") or None), "dpo" if methode == "dpo" else "sft")
    try:
        id_, tache = etat.atelier.lancer(nom, methode, donnees,
                                         {**corps, "fichier_brut": donnees if corps.get("source") == "fichier" else None})
    except ValueError as e:
        raise HTTPException(400, f"données : {e}")
    except ENT.ErreurAtelier as e:
        raise HTTPException(409, str(e))
    return {"entrainement": etat.stockage.entrainement(id_), "tache": tache}


@app.post("/api/lignees/{id_}/reentrainer")
async def api_reentrainer(id_: str):
    """Phase 4 : nouvel entraînement proposé quand assez de retours sont arrivés ; jamais lancé sans ce clic."""
    try:
        e_id, tache = etat.atelier.reentrainer(id_)
    except ValueError as e:
        raise HTTPException(400, f"données : {e}")
    except ENT.ErreurAtelier as e:
        raise HTTPException(409, str(e))
    return {"entrainement": etat.stockage.entrainement(e_id), "tache": tache}


@app.patch("/api/lignees/{id_}")
async def api_modifier_lignee(id_: str, corps: dict):
    if not etat.stockage.lignee(id_):
        raise HTTPException(404, "lignée introuvable")
    if "seuil" in corps:
        etat.stockage.modifier_lignee(id_, seuil=max(1, min(1000, int(corps["seuil"]))))
    if corps.get("servi"):
        try:
            etat.atelier.servir(id_, corps["servi"])
        except ENT.ErreurAtelier as e:
            raise HTTPException(400, str(e))
    return etat.atelier.vue_lignee(etat.stockage.lignee(id_))


@app.get("/api/entrainements/{id_}")
async def api_entrainement(id_: str):
    e = etat.stockage.entrainement(id_)
    if not e:
        raise HTTPException(404, "entraînement introuvable")
    return e


@app.post("/api/entrainements/{id_}/annuler")
async def api_annuler_entrainement(id_: str):
    e = etat.stockage.entrainement(id_)
    if not e:
        raise HTTPException(404, "entraînement introuvable")
    if e.get("tache"):
        etat.taches.annuler(e["tache"])
    return {"ok": True}


@app.delete("/api/entrainements/{id_}")
async def api_supprimer_entrainement(id_: str):
    try:
        etat.atelier.supprimer(id_)
    except ENT.ErreurAtelier as e:
        raise HTTPException(409, str(e))
    return {"ok": True}


# --- connaissances : documents consultés par les modèles (plan « spécialiser les modèles », phase 2) ---
@app.get("/api/collections")
async def api_collections():
    m = etat.documents.modele()
    return {"collections": etat.stockage.collections(), "modele_embeddings": m["id"] if m else None,
            "suggestion": "ggml-org/embeddinggemma-300M-GGUF"}


@app.post("/api/collections")
async def api_creer_collection(corps: dict):
    nom = (corps.get("nom") or "").strip()
    if not nom:
        raise HTTPException(400, "nom manquant")
    return etat.stockage.collection(etat.stockage.creer_collection(nom[:80]))


@app.patch("/api/collections/{id_}")
async def api_renommer_collection(id_: str, corps: dict):
    nom = (corps.get("nom") or "").strip()
    if not nom:
        raise HTTPException(400, "nom manquant")
    etat.stockage.renommer_collection(id_, nom[:80])
    return etat.stockage.collection(id_)


@app.delete("/api/collections/{id_}")
async def api_supprimer_collection(id_: str):
    etat.stockage.supprimer_collection(id_)
    return {"ok": True}


@app.put("/api/collections/{id_}/documents")
async def api_ajouter_document(id_: str, nom: str, requete: Request):
    """Le fichier arrive brut dans le corps (pas de formulaire multipart) ; son nom dans l'adresse."""
    if not etat.stockage.collection(id_):
        raise HTTPException(404, "collection introuvable")
    if not etat.documents.modele():
        raise HTTPException(409, "aucun modèle d'embeddings dans le stock : téléchargez-en un (embeddinggemma)")
    contenu = await requete.body()
    if len(contenu) > 50_000_000:
        raise HTTPException(413, "fichier trop gros (50 Mo au plus)")
    try:
        texte = DOC.extraire_texte(nom, contenu)
    except Exception as e:  # noqa: BLE001 - PDF illisible, fichier binaire
        raise HTTPException(400, f"fichier illisible : {e}")
    titre = re.sub(r"\.[A-Za-z0-9]{1,5}$", "", nom)
    doc = etat.stockage.ajouter_document(id_, nom, len(contenu), titre)

    async def indexer(ctx):
        async def progres(fait, total):
            await ctx.progression(fait / total, f"{fait} morceaux sur {total}")
        await etat.documents.indexer(doc, texte, titre, progres)
        return {"document": doc, "morceaux": etat.stockage.document(doc)["morceaux"]}

    tache = etat.taches.lancer("indexation", indexer, modele=nom, parametres={"collection": id_, "document": doc})
    return {"document": etat.stockage.document(doc), "tache": tache}


@app.delete("/api/documents/{id_}")
async def api_supprimer_document(id_: int):
    etat.stockage.supprimer_document(id_)
    return {"ok": True}


@app.get("/api/collections/{id_}/chercher")
async def api_chercher(id_: str, q: str):
    try:
        trouves = await etat.documents.chercher([id_], q)
    except RuntimeError as e:
        raise HTTPException(409, str(e))
    return {"resultats": [{k: v for k, v in m.items() if k != "vecteur"} for m in trouves]}


_EN_FOND = set()


def _lancer_en_fond(coroutine):
    tache = asyncio.ensure_future(coroutine)
    _EN_FOND.add(tache)
    tache.add_done_callback(_EN_FOND.discard)


@app.delete("/api/discussions/{id_}")
async def api_supprimer_discussion(id_: str):
    etat.stockage.supprimer_discussion(id_)
    # les edges en gardent une copie : à effacer aussi, sans faire attendre la réponse
    edges = [e["id"] for e in etat.concentrateur.etats() if e["statut"] == "approuve"]
    EF.demander(etat.stockage, edges, id_)
    for edge in edges:
        _lancer_en_fond(EF.appliquer(etat.stockage, etat.concentrateur, edge))
    return {"ok": True}


@app.post("/api/discussions/{id_}/messages")
async def api_message(id_: str, corps: dict):
    d = etat.stockage.discussion(id_)
    if not d:
        raise HTTPException(404, "discussion introuvable")
    if d["appareil"].startswith("cnx:"):
        return {"tache": etat.connexions.lancer_reponse(id_, corps.get("contenu") or "", bool(corps.get("relancer")))}
    modele = etat.stockage.modele(d["modele"]) or {}
    if modele.get("categorie") == "generation":      # Discuter avec un modèle d'images : le message est la description de l'image
        return {"tache": etat.media.lancer_dans_discussion(id_, corps["contenu"], corps.get("reglages_image"))}
    tache = etat.execution.lancer_reponse(id_, corps.get("contenu") or "", corps.get("image"), bool(corps.get("relancer")))
    return {"tache": tache}


# --- connexions : machines qui font tourner leur propre moteur -------------------------------
@app.get("/api/servir")
async def api_servir():
    return etat.servir.public()


@app.patch("/api/servir")
async def api_servir_modifier(corps: dict):
    return await etat.servir.modifier(corps)


@app.get("/api/servir/stats")
async def api_servir_stats(periode: str = "24h"):
    return etat.servir.stats(periode)


@app.get("/api/connexions")
async def api_connexions():
    return etat.connexions.liste()


@app.get("/api/connexions/modeles")
async def api_connexions_modeles():
    return etat.connexions.modeles_visibles()


@app.post("/api/connexions/sonder")
async def api_connexions_sonder(corps: dict):
    return await etat.connexions.sonder(corps.get("adresse") or "", corps.get("cle") or None)


@app.get("/api/connexions/scanner")
async def api_connexions_scanner():
    return await etat.connexions.scanner()


@app.post("/api/connexions")
async def api_connexions_ajouter(corps: dict):
    return await etat.connexions.ajouter(corps.get("adresse") or "", corps.get("nom"), corps.get("cle") or None,
                                         corps.get("genre") or "pc")


@app.patch("/api/connexions/{id_}")
async def api_connexions_modifier(id_: str, corps: dict):
    return etat.connexions.modifier(id_, corps)


@app.delete("/api/connexions/{id_}")
async def api_connexions_supprimer(id_: str):
    etat.stockage.supprimer_connexion(id_)
    return {"ok": True}


@app.get("/api/connexions/{id_}/direct")
async def api_connexions_direct(id_: str):
    return await etat.connexions.direct(id_)


@app.get("/api/connexions/{id_}/moteurs")
async def api_connexions_moteurs(id_: str):
    return await etat.connexions.moteurs_machine(id_)


@app.post("/api/connexions/{id_}/telecharger")
async def api_connexions_telecharger(id_: str, corps: dict):
    return {"tache": etat.connexions.telecharger(id_, corps.get("depot", ""), corps.get("format"))}


@app.post("/api/connexions/{id_}/benchmark")
async def api_connexions_benchmark(id_: str, corps: dict):
    return {"tache": etat.connexions.benchmark(id_, corps.get("modele") or "", corps.get("repetitions") or 3)}


@app.get("/api/connexions/{id_}/stats")
async def api_connexions_stats(id_: str, periode: str = "7j"):
    return etat.connexions.stats(id_, periode)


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
    a, reglages = corps["appareil"], corps.get("reglages") or {}
    if a.startswith("groupe:"):          # un groupe est testé découpé : le premier edge mène, les autres l'aident
        decoupe = etat.execution.decoupage_groupe(a.removeprefix("groupe:"), corps["modele"])
        if not decoupe or len(decoupe) < 2:
            raise HTTPException(422, "ce groupe ne peut pas découper ce modèle : vérifiez que ses edges sont en ligne")
        a, reglages = decoupe[0], {**reglages, "aides": decoupe[1:]}
    id_ = etat.essais.lancer(corps["type"], a, corps["modele"], reglages, corps.get("options"))
    return {"tache": id_}


@app.get("/api/rapport.pdf")
async def api_rapport(appareil: str | None = None):
    """Rapport PDF des tests (tous les appareils, ou un seul)."""
    from fastapi.responses import Response
    from .rapport import produire
    tests = [t for t in etat.stockage.taches(type_="test", limite=500) if t["etat"] == "termine"]
    pdf = await asyncio.to_thread(produire, tests, etat.stockage.observations(limite=500), etat.concentrateur.etats(), appareil)
    nom = f"edgeslab-rapport-{__import__('time').strftime('%Y-%m-%d')}.pdf"
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{nom}"'})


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
        # la page d'entrée n'est jamais gardée en cache : après une mise à jour, la fenêtre
        # (application de bureau, navigateur) charge tout de suite la nouvelle interface
        return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})
