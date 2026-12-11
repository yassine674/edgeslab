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
MAX_CANDIDATS = 60
GO_PAR_MD_PARAMETRES = 0.62      # ordre de grandeur d'un modèle en Q4 : ~0,6 Go par milliard de paramètres


def taille_annoncee(nom):
    """Milliards de paramètres annoncés dans le nom d'un dépôt (« Qwen3-4B », « SmolLM2-135M »), ou None."""
    m = re.search(r"(?<![0-9A-Za-z.])(\d+(?:[.,]\d+)?)\s*([bBmM])(?![a-zA-Z])", nom)
    if not m:
        return None
    v = float(m.group(1).replace(",", "."))
    return v if m.group(2) in "bB" else v / 1000


STREAMING_FACTEUR = 4      # avec le streaming, un modèle jusqu'à ~4 fois la RAM reste envisageable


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
            "usages": [usage], "langues": langues, "francais": francais, "source_langues": source, "vision": fiche.get("vision", False)}


# --- recherche précise : n'importe quel besoin écrit librement ---------------------------------------------------------
# thème -> (comment on le dit en français ou en anglais, mots que les dépôts mettent dans leur nom ou leurs étiquettes)
THEMES = {
    "sans_censure": (r"sans censure|non[ -]censur\w*|d[ée]censur\w*|uncensored|abliterat\w*", ["uncensored", "abliterated"]),
    "cybersecurite": (r"cyber\w*|s[ée]curit[ée] informatique|pentest\w*|hack\w*|security", ["cybersecurity", "cyber", "security", "pentest"]),
    "medecine": (r"m[ée]dec\w*|m[ée]dic\w*|sant[ée]|health|medical", ["medical", "biomedical", "med"]),
    "droit": (r"\bdroit\b|juridi\w*|legal|\blaw\b", ["legal", "law"]),
    "finance": (r"financ\w*|bourse|comptab\w*|trading", ["finance", "financial"]),
    "histoires": (r"jeu de r[ôo]le|role.?play|histoires?|roman|fiction", ["roleplay", "story", "creative"]),
    "maths": (r"\bmaths?\b|math[ée]mati\w*", ["math"]),
    "traduction": (r"tradu\w*|translat\w*", ["translation", "translate"]),
    "outils": (r"function.?calling|appel d'outils|\bagents?\b|tool.?use", ["function-calling", "tool"]),
    "education": (r"\bcours\b|[ée]duca\w*|enseign\w*|tuteur|tutor\w*|apprendre", ["education", "tutor"]),
    "sql": (r"\bsql\b|bases? de donn[ée]es", ["sql"]),
    "embarque": (r"embarqu\w*|arduino|esp32|robot\w*|embedded", ["embedded", "robot"]),
}
# mots d'une phrase qui ne désignent pas un modèle : mots de liaison, et critères déjà réglés ailleurs
IGNORES = set("""je j veux voudrais cherche chercher trouver besoin aide aider moi mon ma mes un une des les le la de du pour avec sans qui que quoi
dans sur en et ou est soit tres trop vraiment aussi quelque chose peu importe modele modèle modeles modèles model models llm ia ai
intelligence artificielle texte textes rapide rapidité vite leger léger petit gros intelligent precis précis meilleur puissant
français francais french anglais english arabe code coder programmer discuter discussion chat assistant résumer rediger rédiger
ecrire écrire document documents long longs generer génerer générer genere génère creer créer faire donne veux the for with and""".split())
FAMILLES = ("llama", "qwen", "gemma", "mistral", "phi", "smollm", "deepseek", "granite", "falcon")
LICENCES_LIBRES = {"apache-2.0", "mit", "bsd-3-clause", "bsd-2-clause", "cc0-1.0", "cc-by-4.0"}
MAX_PRECIS = 40


def termes(mots="", themes=()):
    """Ce qu'on cherche : [[variantes d'un même besoin]], d'après les thèmes cochés et la phrase libre."""
    texte = (mots or "").lower()[:300]
    groupes, vus = [], set()
    for nom, (motif, variantes) in THEMES.items():
        if nom in themes or re.search(motif, texte):
            groupes.append(variantes)
            vus.add(nom)
        texte = re.sub(motif, " ", texte)
    libres = [m for m in re.findall(r"[a-z0-9àâçéèêëîïôûù][a-z0-9àâçéèêëîïôûù.+-]{2,}", texte) if m not in IGNORES]
    groupes += [[m] for m in dict.fromkeys(libres)][:3]
    return groupes


def convient(d, besoin, ram_totale):
    """Filtres demandés (famille, licence, taille), appliqués avant de lire la fiche."""
    nom = d["depot"].split("/", 1)[1]
    famille, taille = besoin.get("famille"), taille_annoncee(nom)
    if famille in FAMILLES and famille not in d["depot"].lower():
        return False
    if besoin.get("licence") == "libre" and d.get("licence") not in LICENCES_LIBRES:
        return False
    if besoin.get("taille_max") and taille and taille > float(besoin["taille_max"]):
        return False
    return tient_peut_etre(nom, ram_totale)


async def candidats_precis(catalogue, groupes, besoin, ram_totale):
    """Cherche chaque mot par nom et par étiquette ; les dépôts qui répondent à plus de besoins passent devant."""
    mots = list(dict.fromkeys(m for g in groupes for m in g))[:8]
    demandes = [catalogue.rechercher(m, None, "downloads", 30, libre=True) for m in mots]
    demandes += [catalogue.rechercher("", None, "downloads", 30, etiquette=m, libre=True) for m in mots[:4]]
    trouves = {}
    for r in await asyncio.gather(*demandes, return_exceptions=True):
        if isinstance(r, BaseException):
            continue
        for d in r:
            if d.get("protege") and not getattr(catalogue, "a_jeton_hf", False):
                continue
            if d["depot"] not in trouves and convient(d, besoin, ram_totale):
                texte = " ".join([d["depot"].lower(), *d.get("etiquettes", [])])
                correspond = [next(m for m in g if m in texte) for g in groupes if any(m in texte for m in g)]
                if correspond:
                    trouves[d["depot"]] = {**d, "correspond": correspond}
    return sorted(trouves.values(), key=lambda d: (-len(d["correspond"]), -d.get("telechargements", 0)))[:MAX_PRECIS]


async def candidats(catalogue, usage, ram_totale, tri="downloads", proteges=None):
    """Dépôts trouvés sur Hugging Face pour cet usage et qui peuvent tenir : [{depot, telechargements}].
    Un dépôt protégé (licence à accepter) n'est lisible qu'avec un jeton Hugging Face : sans jeton il est mis dans
    `proteges` (s'il est fourni) pour être montré avec un cadenas, au lieu d'être caché."""
    a_jeton = getattr(catalogue, "a_jeton_hf", False)
    cfg = USAGES_LIVE[usage]
    reponses = await asyncio.gather(*(catalogue.rechercher(q, cfg["categorie"], tri, 40) for q in cfg["requetes"]),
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


async def fiches(catalogue, depots, usage, francais, budget=None, en_attente=None):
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
    if en_attente is not None:
        en_attente += [d for t, d in zip(taches, depots) if t in restantes]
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
    groupes = termes(besoin.get("mots"), besoin.get("themes") or ())
    langue = besoin.get("langue")

    def parle(m):
        return not langue or not m.get("langues") or langue in m["langues"] or "multilingual" in m["langues"]

    async def pour(a):
        ram = a["profil"]["ram_totale"] * (STREAMING_FACTEUR if besoin.get("streaming") else 1)   # streaming : on regarde plus gros que la RAM
        proteges, trouves, lus, attente = [], [], [], []
        if not rapide:        # rapide : la sélection de l'application seulement, sans réseau (réponse immédiate)
            try:
                recherche = (candidats_precis(catalogue, groupes, besoin, ram) if groupes else
                             candidats(catalogue, usage, ram, "trendingScore" if curseur == "rapidite" else "downloads", proteges))
                trouves = await asyncio.wait_for(recherche, budget)
            except asyncio.TimeoutError:
                trouves = []
            if not groupes:
                trouves = [d for d in trouves if convient(d, besoin, ram)]
            lus = [m for m in await fiches(catalogue, trouves, usage, besoin.get("francais"), budget, attente) if parle(m)]
            infos_dl = {d["depot"]: d.get("telechargements") or 0 for d in trouves}
            lus = [{**m, "telechargements": infos_dl.get(m["depot"], 0)} for m in lus]
        # dépôts trouvés dont la fiche n'est pas encore lue : l'interface redemande, la liste se complète
        etape = {"appareil": a["id"], "nom": a["nom"], "ram": a["profil"]["ram_totale"], "trouves": len(trouves), "lus": len(lus), "a_lire": len(attente)}
        deja = {m["depot"] for m in lus}
        # la sélection fixe complète une recherche générale (et marche hors ligne) ; jamais une recherche précise
        retenus = [] if groupes else [s for s in catalogue.selection() if usage in (s.get("usages") or []) and s["depot"] not in deja
                                      and convient({**s, "licence": s.get("licence")}, besoin, ram)]
        etape["selection"] = len(retenus)
        reco = AS.recommander({**besoin, "usage": usage, "priorite": priorite, "precis": bool(groupes)}, lus + retenus, [a], mesurees,
                              AS.GARDES_GUIDE)[0]
        infos = {d["depot"]: d for d in trouves}
        tous = [{**x, **{k: (infos.get(x["depot"]) or {}).get(k) for k in ("correspond", "telechargements", "licence")}}
                for x in reco["recommandes"] + reco["autres"]]
        tous.sort(key=lambda x: -len(x["correspond"] or []))          # tri stable : à égalité, la note d'origine
        reco = {**reco, "recommandes": tous[:AS.GARDES_GUIDE], "autres": tous[AS.GARDES_GUIDE:]}
        return etape, {**reco, "ram": a["profil"]["ram_totale"], "proteges": sorted(proteges, key=lambda p: -p["telechargements"])[:6]}

    resultats = await asyncio.gather(*(pour(a) for a in appareils))
    etapes, sortie = [r[0] for r in resultats], [r[1] for r in resultats]
    return {"usage": usage, "disponible": True, "curseur": curseur, "appareils": sortie, "etapes": etapes,
            "jeton_hf": bool(getattr(catalogue, "a_jeton_hf", False)), "termes": [g[0] for g in groupes]}


def groupe(appareils):
    """Plusieurs appareils vus comme un seul : les poids se répartissent, donc la mémoire s'additionne. Les couches
    s'enchaînent d'un appareil à l'autre : chaque token lit la part de chacun à la vitesse de chacun, donc la bande
    passante du groupe est la moyenne harmonique des bandes passantes, pondérée par la part de mémoire de chacun."""
    if len(appareils) < 2:
        return appareils
    profils = [a["profil"] for a in appareils]
    avec_bande = [p for p in profils if p.get("bande_passante_go_s")]
    ram = sum(p["ram_totale"] for p in avec_bande) or 1
    bande = (1 / sum(p["ram_totale"] / ram / p["bande_passante_go_s"] for p in avec_bande)) if avec_bande else None
    tete = max(appareils, key=lambda a: a["profil"]["ram_totale"])["profil"]
    return [{"id": "groupe", "nom": " + ".join(a["nom"] for a in appareils),
             "profil": {**tete, "ram_totale": sum(p["ram_totale"] for p in profils),
                        "ram_disponible": sum(p["ram_disponible"] or 0 for p in profils),
                        "bande_passante_go_s": round(bande, 2) if bande else None, "coeurs": None}}]


async def explorer_phrase(catalogue, phrase, filtres):
    """Recherche par phrase dans l'Explorer : chaque mot utile est cherché dans les noms et dans les étiquettes, avec les
    mêmes filtres que la recherche simple ; les dépôts qui répondent à plus de mots passent devant.
    -> (résultats triés, [[variantes]] cherchées). Sans mot utile, résultats vides."""
    groupes = termes(phrase)
    mots = list(dict.fromkeys(m for g in groupes for m in g))[:8]
    base = dict(filtres)
    etiquettes = list(base.pop("etiquettes", ()))
    demandes = [catalogue.explorer(q=m, tri="downloads", limite=30, etiquettes=etiquettes, **base) for m in mots]
    demandes += [catalogue.explorer(tri="downloads", limite=30, etiquettes=[*etiquettes, m], **base) for m in mots[:4]]
    trouves = {}
    for r in await asyncio.gather(*demandes, return_exceptions=True):
        if isinstance(r, BaseException):
            continue
        for d in r["resultats"]:
            if d["depot"] in trouves:
                continue
            texte = " ".join([d["depot"].lower(), *d.get("etiquettes", [])])
            correspond = [next(m for m in g if m in texte) for g in groupes if any(m in texte for m in g)]
            if correspond:
                trouves[d["depot"]] = {**d, "correspond": correspond}
    triees = sorted(trouves.values(), key=lambda d: (-len(d["correspond"]), -d.get("telechargements", 0)))
    return triees[:40], groupes
