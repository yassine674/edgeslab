# Modèle « roofline » : ce que le matériel permet, et la part que l'appareil en atteint vraiment.
#
# Écriture (decode) : chaque token relit tous les poids, donc la vitesse est bornée par la bande passante mémoire :
#     plafond = bande passante / octets lus par token.
# Lecture du prompt (prefill) : les tokens sont traités en lot, le calcul domine : 2 opérations par paramètre et par
#     token. Le plafond de calcul de la carte n'est pas connu (pas sur les fiches) : on mesure le meilleur débit déjà
#     atteint par l'appareil, et on dit où se situe la mesure par rapport à lui.
# Rendement = vitesse mesurée / plafond. Il est recalé par appareil sur les mesures, et sert à prédire (estimation.py).
import statistics

from . import estimation as E

MIN_POINTS = 3                 # mesures nécessaires avant de recaler le rendement d'un appareil
RENDEMENT_MIN, RENDEMENT_MAX = 0.05, 1.2
TOKENS_MIN = 16                # une mesure sur moins de tokens écrits est trop bruitée
SEUIL_PLAFOND_MEMOIRE = 0.85   # au-delà, l'appareil est collé au plafond mémoire : aucun réglage n'ira beaucoup plus vite


def octets_lus_par_token(poids_octets, arch=None, contexte=0, type_kv="f16"):
    """Poids + cache KV relus pour produire un token (le KV grossit avec le contexte déjà rempli)."""
    kv = E.cache_kv(arch, contexte, type_kv, type_kv, 1) if arch and contexte else 0
    return poids_octets + kv, kv


def plafond_decodage(poids_octets, bande_passante_go_s, format_=None, compat=None, arch=None, contexte=0, type_kv="f16"):
    """Tokens/s maximum permis par la bande passante (rendement 1)."""
    if not bande_passante_go_s or not poids_octets:
        return None
    lus, _ = octets_lus_par_token(poids_octets, arch, contexte, type_kv)
    return E.facteur_format(format_, compat) * bande_passante_go_s * 1e9 / lus


def intensite_arithmetique(poids_octets, nb_param):
    """Opérations par octet lu en écriture : 2 par paramètre, poids_octets lus. Bien sous celle des cartes (des
    dizaines), donc l'écriture est limitée par la mémoire, pas par le calcul."""
    if not poids_octets or not nb_param:
        return None
    return 2 * nb_param / poids_octets


def gflops_atteints(nb_param, prefill_tokens_s):
    if not nb_param or not prefill_tokens_s:
        return None
    return 2 * nb_param * prefill_tokens_s / 1e9


def rendement_mesure(points, bande_passante_go_s):
    """points : [{poids_octets, ecriture, format, compat, degrade}] -> rendement médian ou None (trop peu de mesures
    propres). Les mesures dégradées (swap, bridage) ne disent rien du matériel sain."""
    valeurs = []
    for p in points:
        if p.get("degrade") or p.get("reparti") or (p.get("n_gen") or TOKENS_MIN) < TOKENS_MIN or not p.get("ecriture"):
            continue
        plafond = plafond_decodage(p["poids_octets"], bande_passante_go_s, p.get("format"), p.get("compat"))
        if plafond:
            valeurs.append(p["ecriture"] / plafond)
    if len(valeurs) < MIN_POINTS:
        return None
    return round(min(RENDEMENT_MAX, max(RENDEMENT_MIN, statistics.median(valeurs))), 3)


def analyser(modele, appareil, mesure, contexte=0, type_kv="f16"):
    """Lecture roofline d'une mesure pour l'interface.
    modele : {taille_octets, format, architecture} ; appareil : {bande_passante_go_s, rendement, compat, gflops_max}
    mesure : {ecriture_tokens_s, prefill_tokens_s} -> dict, ou None si la bande passante est inconnue."""
    bp = appareil.get("bande_passante_go_s")
    arch = modele.get("architecture") or {}
    plafond = plafond_decodage(modele["taille_octets"], bp, modele.get("format"), appareil.get("compat"), arch, contexte, type_kv)
    if not plafond:
        return None
    lus, kv = octets_lus_par_token(modele["taille_octets"], arch, contexte, type_kv)
    ecriture = mesure.get("ecriture_tokens_s")
    efficacite = ecriture / plafond if ecriture else None
    rendement = appareil.get("rendement")
    attendu = E.vitesse_estimee(modele["taille_octets"], bp, rendement, modele.get("format"), appareil.get("compat")) if rendement else None
    gf = gflops_atteints(arch.get("nb_param"), mesure.get("prefill_tokens_s"))
    gmax = appareil.get("gflops_max")
    return {
        "ecriture": {"plafond": round(plafond, 2), "mesure": ecriture, "efficacite": round(efficacite, 2) if efficacite else None,
                     "attendu": round(attendu, 2) if attendu else None, "limite": "bande passante mémoire",
                     "au_plafond": bool(efficacite and efficacite >= SEUIL_PLAFOND_MEMOIRE),
                     "part_kv": round(kv / lus, 3) if lus else 0},
        "lecture": {"gflops": round(gf, 1) if gf else None, "gflops_max": round(gmax, 1) if gmax else None,
                    "efficacite": round(gf / gmax, 2) if gf and gmax else None, "limite": "calcul"},
        "intensite": intensite_arithmetique(modele["taille_octets"], arch.get("nb_param")),
        "octets_par_token": int(lus),
    }
