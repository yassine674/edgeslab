# Guide de choix de modèle : « Chercher pour mon besoin ».
#
# Le catalogue n'est pas pré-rempli : on cherche sur Hugging Face au moment de la demande, pour l'appareil choisi.
#   1. le besoin (usage, curseur intelligence / équilibré / rapidité, français, textes longs) devient des requêtes ;
#   2. on garde les dépôts dont la taille annoncée dans le nom peut tenir dans la mémoire de l'appareil ;
#   3. on lit leur fiche (architecture, versions GGUF), puis assistant.recommander les note sur cet appareil
#      (mêmes calculs mémoire et vitesse que partout ailleurs) ;
#   4. les modèles d'autres familles (dictée, images générées, voix vers voix) sont traités à part.
# Aucune IA ici : des règles et des chiffres, donc des résultats que l'on peut expliquer ligne par ligne.
import asyncio
import re

from . import assistant as AS
from .catalogue import ErreurCatalogue

# usage -> {catégorie Hugging Face, requêtes}. Les requêtes sont ajoutées à « gguf ».
USAGES_LIVE = {
    "discussion": {"categorie": "texte", "requetes": ["instruct", "chat"]},
    "redaction": {"categorie": "texte", "requetes": ["instruct"]},
    "code": {"categorie": "texte", "requetes": ["coder", "code"]},
    "raisonnement": {"categorie": "texte", "requetes": ["reasoning", "thinking"]},
    "images": {"categorie": "image", "requetes": ["vl", "vision"]},
    "documents": {"categorie": "embeddings", "requetes": ["embedding"]},
}
# usages qui ne passent pas par llama.cpp : on le dit clairement
AUTRES = {
    "dictee": {"disponible": True, "categorie_media": "parole",
               "message": "La dictée utilise Whisper (whisper.cpp). Téléchargez-le dans Paramètres > Modèles et stockage."},
    "generation_image": {"disponible": True, "categorie_media": "generation",
                         "message": "Les images sont créées avec SD-Turbo (stable-diffusion.cpp). Téléchargez-le dans Paramètres > Modèles et stockage."},
    "parole_vers_parole": {"disponible": False,
                           "message": "Pas encore disponible : EdgesLab ne sait pas encore faire tourner un modèle de voix vers voix "
                                      "(il faut enchaîner écoute, réflexion et voix, ce qui demande beaucoup de mémoire)."},
}
CURSEURS = ("intelligence", "equilibre", "rapidite")
CURSEUR_VERS_PRIORITE = {"intelligence": "intelligence", "equilibre": "equilibre", "rapidite": "rapide"}
MAX_CANDIDATS = 10
GO_PAR_MD_PARAMETRES = 0.62      # ordre de grandeur d'un modèle en Q4 : ~0,6 Go par milliard de paramètres


def taille_annoncee(nom):
    """Milliards de paramètres annoncés dans le nom d'un dépôt (« Qwen3-4B », « SmolLM2-135M »), ou None."""
    m = re.search(r"(?<![0-9A-Za-z.])(\d+(?:[.,]\d+)?)\s*([bBmM])(?![a-zA-Z])", nom)
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    return v if m.group(2) in "bB" else v / 1000


def tient_peut_etre(nom, ram_totale):
    """Écarte d'avance (sans appel réseau) un dépôt qui ne peut pas tenir : trop gros pour la RAM de l'appareil."""
    t = taille_annoncee(nom)
    return t is None or t * GO_PAR_MD_PARAMETRES * 1024 ** 3 <= ram_totale * 0.95


def modele_depuis_fiche(fiche, usage, francais_demande):
    """Fiche Hugging Face -> entrée au format de selection.json, pour assistant.evaluer."""
    arch = fiche.get("architecture")
    if not arch or not arch.get("num_layers"):
        return None
    langues = [str(x).lower() for x in (fiche.get("langues") or [])]
    if "fr" in langues or "multilingual" in langues:
        francais, source = "oui", "fiche du dépôt (champ language)"
    elif langues and "fr" not in langues:
        francais, source = "anglais" if langues == ["en"] else "non_garanti", "fiche du dépôt (champ language)"
    else:
        francais, source = "non_garanti", "la fiche du dépôt n'indique pas les langues"
    return {"depot": fiche["depot"], "nom": fiche["depot"].split("/", 1)[1], "categorie": fiche.get("categorie"),
            "nb_param": arch.get("nb_param"), "architecture": arch, "versions": fiche["versions"],
            "usages": [usage], "francais": francais, "source_langues": source, "vision": fiche.get("vision", False)}


async def candidats(catalogue, usage, ram_totale, tri="downloads", proteges=None):
    """Dépôts trouvés sur Hugging Face pour cet usage et qui peuvent tenir : [{depot, telechargements}].
    Un dépôt protégé (licence à accepter) n'est lisible qu'avec un jeton Hugging Face : sans jeton il est mis dans
    `proteges` (s'il est fourni) pour être montré avec un cadenas, au lieu d'être caché."""
    a_jeton = getattr(catalogue, "a_jeton_hf", False)
    cfg = USAGES_LIVE[usage]
    reponses = await asyncio.gather(*(catalogue.rechercher(q, cfg["categorie"], tri, 20) for q in cfg["requetes"]),
                                    return_exceptions=True)
    vus, sortie = set(), []
    for r in reponses:
        if isinstance(r, BaseException):
            continue
        for d in r:
            nom = d["depot"].split("/", 1)[1]
            if d["depot"] in vus or not tient_peut_etre(nom, ram_totale):
                continue
            vus.add(d["depot"])
            if d.get("protege") and not a_jeton:
                if proteges is not None:
                    proteges.append({"depot": d["depot"], "nom": nom, "telechargements": d.get("telechargements", 0)})
                continue
            sortie.append(d)
    sortie.sort(key=lambda d: -d.get("telechargements", 0))
    return sortie[:MAX_CANDIDATS]


_EN_FOND = set()      # lectures de fiches qui continuent après la réponse : elles remplissent le cache pour la fois suivante


async def fiches(catalogue, depots, usage, francais, budget=None):
    """Lit les fiches en parallèle (8 à la fois). Un dépôt illisible est ignoré, pas fatal. `budget` (secondes) : au-delà
    on répond avec ce qui est prêt ; les autres lectures continuent en arrière-plan."""
    verrou = asyncio.Semaphore(8)

    async def une(d):
        async with verrou:
            try:
                return modele_depuis_fiche(await catalogue.fiche(d["depot"]), usage, francais)
            except (ErreurCatalogue, KeyError, OSError):
                return None

    if not depots:
        return []
    taches = [asyncio.ensure_future(une(d)) for d in depots]
    faites, restantes = await asyncio.wait(taches, timeout=budget)
    for t in restantes:
        _EN_FOND.add(t)
        t.add_done_callback(_EN_FOND.discard)
    return [t.result() for t in taches if t in faites and t.result()]


async def guider(catalogue, besoin, appareils, mesurees, media=(), rapide=False, budget=12.0):
    """besoin : {usage, curseur, francais, textes_longs}. -> {usage, indisponible?, message?, media?, appareils: [...], etapes: [...]}.
    `etapes` raconte ce qui a été fait (nombre de dépôts trouvés, écartés, lus) pour le raisonnement visible."""
    usage = besoin.get("usage", "discussion")
    if usage in AUTRES:
        a = AUTRES[usage]
        liste = [m for m in media if m.get("categorie") == a.get("categorie_media")]
        return {"usage": usage, "disponible": a["disponible"], "message": a["message"], "media": liste, "appareils": [], "etapes": []}
    if usage not in USAGES_LIVE:
        raise ValueError("usage inconnu")
    curseur = besoin.get("curseur") if besoin.get("curseur") in CURSEURS else "equilibre"
    priorite = CURSEUR_VERS_PRIORITE[curseur]
    async def pour(a):
        ram = a["profil"]["ram_totale"]
        proteges, trouves, lus = [], [], []
        if not rapide:        # rapide : la sélection de l'application seulement, sans réseau (réponse immédiate)
            try:
                trouves = await asyncio.wait_for(candidats(catalogue, usage, ram, "trendingScore" if curseur == "rapidite" else "downloads", proteges), budget)
            except asyncio.TimeoutError:
                trouves = []
            lus = await fiches(catalogue, trouves, usage, besoin.get("francais"), budget)
        etape = {"appareil": a["id"], "nom": a["nom"], "ram": ram, "trouves": len(trouves), "lus": len(lus)}
        deja = {m["depot"] for m in lus}
        retenus = [s for s in catalogue.selection() if usage in (s.get("usages") or []) and s["depot"] not in deja]
        etape["selection"] = len(retenus)          # la sélection fixe de l'application complète la recherche (et marche hors ligne)
        reco = AS.recommander({**besoin, "usage": usage, "priorite": priorite}, lus + retenus, [a], mesurees, AS.GARDES_GUIDE)[0]
        return etape, {**reco, "ram": ram, "proteges": sorted(proteges, key=lambda p: -p["telechargements"])[:6]}

    resultats = await asyncio.gather(*(pour(a) for a in appareils))
    etapes, sortie = [r[0] for r in resultats], [r[1] for r in resultats]
    return {"usage": usage, "disponible": True, "curseur": curseur, "appareils": sortie, "etapes": etapes,
            "jeton_hf": bool(getattr(catalogue, "a_jeton_hf", False))}


def groupe(appareils):
    """Plusieurs appareils vus comme un seul : les poids se répartissent, donc la mémoire s'additionne ; la vitesse
    est limitée par le plus lent (couches enchaînées d'un appareil à l'autre)."""
    if len(appareils) < 2:
        return appareils
    profils = [a["profil"] for a in appareils]
    bandes = [p["bande_passante_go_s"] for p in profils if p.get("bande_passante_go_s")]
    tete = max(appareils, key=lambda a: a["profil"]["ram_totale"])["profil"]
    return [{"id": "groupe", "nom": " + ".join(a["nom"] for a in appareils),
             "profil": {**tete, "ram_totale": sum(p["ram_totale"] for p in profils),
                        "ram_disponible": sum(p["ram_disponible"] or 0 for p in profils),
                        "bande_passante_go_s": min(bandes) if bandes else None, "coeurs": None}}]
