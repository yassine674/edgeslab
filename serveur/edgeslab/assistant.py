# assistant de choix de modèle : à partir du besoin (usage, français, priorité, longueur des textes),
# classe les modèles de la sélection pour chaque appareil et dit pourquoi.
#
# Ce qui sert à classer :
#   - l'usage et la langue viennent des fiches officielles des modèles (selection.json : usages,
#     francais, source_langues) ;
#   - la version, le contexte et la mémoire viennent de optimisation.proposer (mêmes calculs que la
#     page Exécuter) ;
#   - la vitesse est mesurée si un test rapide ou général a déjà tourné sur l'appareil avec cette
#     version, sinon estimée (≈) à partir de la bande passante mémoire de la carte.
import math

from . import estimation as E
from . import optimisation as O

USAGES = {
    "discussion": {"nom": "discuter", "seuil": 8},
    "redaction": {"nom": "rédiger, résumer, traduire", "seuil": 5},
    "code": {"nom": "écrire du code", "seuil": 8},
    "raisonnement": {"nom": "raisonner (logique, maths)", "seuil": 12},   # le mode réflexion écrit beaucoup
    "images": {"nom": "comprendre des images", "seuil": 4},
    "documents": {"nom": "chercher dans des documents", "seuil": None},   # embeddings : pas d'écriture
}
PRIORITES = {
    "intelligence": {"objectif": "equilibre", "vitesse": 0.15, "qualite": 0.85, "legerete": 0.0},
    "equilibre": {"objectif": "equilibre", "vitesse": 0.5, "qualite": 0.5, "legerete": 0.0},
    "rapide": {"objectif": "rapide", "vitesse": 0.65, "qualite": 0.35, "legerete": 0.0},
    "qualite": {"objectif": "equilibre", "vitesse": 0.3, "qualite": 0.7, "legerete": 0.0},
    "economie": {"objectif": "memoire", "vitesse": 0.35, "qualite": 0.25, "legerete": 0.4},
}
CONTEXTE_COURT, CONTEXTE_LONG = 4096, 16384
GARDES = 3
GARDES_GUIDE = 8


def _n(v, d=1):
    return f"{v:.{d}f}".replace(".", ",")


def _o(n):
    return f"{n / 1024 ** 3:.1f} Go".replace(".", ",") if n >= 1024 ** 3 else f"{n / 1024 ** 2:.0f} Mo"


def note_qualite(nb_param):
    """100 M de paramètres -> 0, 4 Md -> 1 (échelle logarithmique) : sur ces petites tailles, un
    modèle plus gros comprend et écrit nettement mieux."""
    if not nb_param:
        return 0.0
    return max(0.0, min(1.0, math.log10(nb_param / 1e8) / math.log10(40)))


def facteur_compression(bits):
    """Une version très compressée garde la taille du modèle mais perd en qualité : un 4 Md en
    1,8 bit par poids répond moins bien qu'un 1,7 Md en 6 bits."""
    if bits is None or bits >= O.BITS_PLANCHER:
        return 1.0
    return 0.85 if bits >= 3.5 else 0.6 if bits >= 2.5 else 0.35


def vitesses_mesurees(taches):
    """Tests rapides et généraux terminés -> {(appareil, modèle): tokens/s (médiane)}."""
    par_cle = {}
    for t in taches:
        r = t.get("resultat") or {}
        if t.get("sous_type") in ("rapide", "general") and t.get("etat") == "termine" and r.get("ecriture_tokens_s"):
            par_cle.setdefault((t.get("appareil"), t.get("modele")), []).append(r["ecriture_tokens_s"])
    return {k: sorted(v)[len(v) // 2] for k, v in par_cle.items()}


def evaluer(modele, appareil, besoin, mesurees=None):
    """Un modèle sur un appareil -> candidat noté, ou {"trop_gros": True}, ou None (hors besoin)."""
    usage = besoin.get("usage", "discussion")
    francais = bool(besoin.get("francais"))
    prio = PRIORITES.get(besoin.get("priorite"), PRIORITES["qualite"])
    if usage not in (modele.get("usages") or []):
        return None
    if francais and modele.get("francais") == "anglais":
        return None
    contexte = CONTEXTE_LONG if besoin.get("textes_longs") else CONTEXTE_COURT
    versions = [{**v, "exacte": True, "source": "huggingface"} for v in modele["versions"]]
    p = O.proposer(modele["architecture"], versions, appareil["profil"], prio["objectif"], contexte)["proposition"]
    if not p:
        return {"depot": modele["depot"], "nom": modele["nom"], "trop_gros": True}

    id_modele = f"{modele['depot']}:{p['format']}"
    mesuree = (mesurees or {}).get((appareil["id"], id_modele))
    vitesse = mesuree or p["vitesse_estimee"]
    seuil = USAGES[usage]["seuil"]
    utilisable = E.budget(appareil["profil"]["ram_totale"], appareil["profil"]["ram_disponible"])["utilisable"]
    total = p["estimation"]["total"]

    bits = E.bits(p["format"], p["version"]["taille_octets"], modele.get("nb_param"))
    q = note_qualite(modele.get("nb_param")) * facteur_compression(bits)
    v = 0.5 if not seuil or not vitesse else min(1.0, vitesse / seuil)
    leger = max(0.0, 1 - total / utilisable) if utilisable else 0.0
    note = prio["vitesse"] * v + prio["qualite"] * q + prio["legerete"] * leger
    if not seuil:   # recherche dans des documents : on lit, on n'écrit pas
        note = 0.6 * q + 0.4 * leger

    raisons, alertes = [], []
    if usage == "raisonnement":
        raisons.append("Mode réflexion : le modèle raisonne avant de répondre.")
    if francais and modele.get("francais") == "oui":
        src = modele.get("source_langues") or ""
        raisons.append(f"Parle français d'après la {src[0].lower() + src[1:]}" if src else "Parle français.")
    if francais and modele.get("francais") == "non_garanti":
        note *= 0.8
        alertes.append(f"Français non garanti. {modele.get('source_langues', '')}".strip())
    if bits is not None and bits < 3.5:
        alertes.append(f"Version très compressée ({_n(bits)} bits par poids) pour tenir en mémoire : réponses dégradées.")
    if seuil and vitesse:
        texte = f"{_n(vitesse)} tokens/s mesurés sur cet appareil" if mesuree else f"≈ {_n(vitesse)} tokens/s attendus"
        if vitesse < seuil / 2:
            note *= 0.7
            alertes.append(f"{texte} : lent pour {USAGES[usage]['nom']} (confortable à partir de {seuil}).")
        else:
            raisons.append(texte + ".")
    elif seuil:
        alertes.append("Vitesse inconnue : la bande passante mémoire de cette carte n'est pas répertoriée ; "
                       "lancez un test rapide pour la mesurer.")
    if p["verdict"] == "juste":
        note *= 0.85
        alertes.append("Juste en mémoire : fermez les autres programmes de l'appareil.")
    if p["contexte"] < contexte:
        alertes.append(f"Contexte ramené à {p['contexte']} tokens pour tenir en mémoire.")

    return {"depot": modele["depot"], "nom": modele["nom"], "format": p["format"], "modele": id_modele,
            "note": round(100 * note), "vitesse": vitesse if seuil else None, "vitesse_mesuree": bool(mesuree), "memoire": total,
            "utilisable": utilisable, "verdict": p["verdict"], "contexte": p["contexte"], "nb_param": modele.get("nb_param"),
            "raisons": raisons, "alertes": alertes}


def recommander(besoin, selection, appareils, mesurees=None, gardes=GARDES):
    """besoin : {usage, francais, priorite, textes_longs} ; appareils : [{id, nom, profil}].
    -> pour chaque appareil : les meilleurs modèles (notés), les autres possibles, ceux qui ne tiennent pas."""
    sortie = []
    for a in appareils:
        evalues = [e for m in selection if (e := evaluer(m, a, besoin, mesurees))]
        candidats = sorted((e for e in evalues if not e.get("trop_gros")), key=lambda e: (-e["note"], -(e["nb_param"] or 0)))
        sortie.append({"appareil": a["id"], "nom": a["nom"], "recommandes": candidats[:gardes],
                       "autres": candidats[gardes:], "trop_gros": [e["nom"] for e in evalues if e.get("trop_gros")]})
    return sortie
