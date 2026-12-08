# répartir un modèle sur plusieurs appareils (mode RPC de llama.cpp).
#
# L'appareil principal fait tourner llama-server ; chaque aide fait tourner ggml-rpc-server. Avec
# --rpc, llama.cpp traite les aides comme des cartes graphiques : -ngl dit combien de couches partent
# sur les aides, -ts (tensor-split) comment elles se partagent entre aides, et les couches restantes
# restent sur le processeur du principal, avec les embeddings, la sortie et le tampon de calcul.
#
# Mesuré sur llama.cpp b12852 (CPU) : avec -ngl 99, tout part sur les aides ; le journal donne les
# tampons de chaque aide (« RPC0[ip:port] model buffer size »).
import re
import socket

from . import estimation as E
from . import moteurs as MO
from .stock import VERSION_LLAMA

MIO = 1024 ** 2
SURCOUT_AIDE = 30 * MIO     # processus ggml-rpc-server (mesuré : 25 à 30 Mio sur le PC)
PART_RESEAU_ALERTE = 0.5    # au-delà, le réseau pèse plus que le calcul : ajouter un appareil ralentit
REMPLISSAGE = 0.85          # même marge que le verdict « tient » d'un seul appareil


class ErreurRepartition(Exception):
    pass


def build_moteur(etat):
    """Numéro de build de llama.cpp du moteur choisi (lu dans sa sortie --version) : le protocole RPC
    change d'une version à l'autre, tous les appareils doivent avoir le même."""
    sortie = ((etat or {}).get("moteur_choisi") or {}).get("sortie") or ""
    m = re.search(r"build (\d+)", sortie) or re.search(r"version:\s*(\d+)\b", sortie)
    return m.group(1) if m else None


def adresse_ip(hote):
    try:
        return socket.gethostbyname(hote)
    except OSError:
        return None


def profil(e):
    """Mémoire utilisable d'un appareil (même budget que pour un seul appareil)."""
    mat, mesure = e.get("materiel") or {}, e.get("mesure") or {}
    utilisable = E.budget(mat.get("ram_totale") or 0, mesure.get("ram_disponible") or mat.get("ram_disponible") or 0)["utilisable"]
    return {"id": e["id"], "nom": e["nom"], "utilisable": utilisable,
            "bande_passante_go_s": (e.get("fiche") or {}).get("bande_passante_go_s"), "rendement": e.get("rendement")}


def _variante(e):
    return (e.get("moteur_choisi") or {}).get("variante")


def moteurs_du_groupe(appareils):
    """({id: variante à lancer}, problèmes). Si tous les moteurs choisis ont le RPC et la même version, chacun garde le
    sien. Sinon ceux qui diffèrent de la version du PC prennent le moteur de groupe (arm64 Linux seulement)."""
    builds = {e["id"]: build_moteur(e) for e in appareils}
    if all(_variante(e) not in MO.SANS_RPC for e in appareils) and None not in builds.values() and len(set(builds.values())) == 1:
        return {e["id"]: _variante(e) for e in appareils}, []
    version = VERSION_LLAMA.lstrip("b")
    choix, refus = {}, []
    for e in appareils:
        mat = e.get("materiel") or {}
        if _variante(e) not in MO.SANS_RPC and builds[e["id"]] == version:
            choix[e["id"]] = _variante(e)
        elif mat.get("os") == "linux" and mat.get("architecture") == "arm64":
            choix[e["id"]] = MO.GROUPE
        else:
            refus.append(e["nom"])
    if not refus:
        return choix, []
    detail = ", ".join(f"{e['nom']} : {'b' + builds[e['id']] if builds[e['id']] else 'inconnue'}" for e in appareils)
    return choix, [f"llama.cpp doit être de la même version sur tous les appareils ({detail})"]


def verifier(principal, aides):
    """Liste des raisons qui empêchent la répartition (vide si tout va bien)."""
    problemes = []
    if not aides:
        return ["choisissez au moins un appareil aide"]
    tous = [principal] + list(aides)
    for e in tous:
        if not e.get("en_ligne"):
            problemes.append(f"{e['nom']} est hors ligne")
        elif not (e.get("moteur_choisi") or {}).get("ok"):
            problemes.append(f"{e['nom']} n'a pas de moteur llama.cpp installé")
    return problemes + moteurs_du_groupe(tous)[1]


def modeles_du_groupe(candidats, appareils, contexte=4096):
    """Quels modèles le groupe peut faire tourner. candidats : [{depot, nom, architecture, versions:[{format,
    taille_octets}], stock: bool}] ; appareils : profils, le principal en premier. Pour chaque modèle, la plus grosse
    version qui tient dans le groupe ; « seul » dit si elle tient déjà sur le principal."""
    sortie = []
    for c in candidats:
        for v in sorted(c["versions"], key=lambda v: -v["taille_octets"]):
            p = plan(c["architecture"], v["taille_octets"], contexte, "q8_0", appareils)
            if not p["possible"]:
                continue
            seul = E.verdict(p["seul"], {"utilisable": appareils[0]["utilisable"]}) != "trop_gros"
            sortie.append({"depot": c["depot"], "nom": c["nom"], "format": v["format"], "taille_octets": v["taille_octets"],
                           "memoire": p["total"], "seul": seul, "dans_stock": bool(c.get("stock"))})
            break
    # d'abord ce que seul le groupe permet, du plus gros au plus petit
    return sorted(sortie, key=lambda m: (m["seul"], -m["memoire"]))


def plan(arch, poids_octets, contexte, type_kv, appareils, micro_lot=512, flash=True, compat=None, manuel=None, rtt_ms=None):
    """appareils : [{id, nom, utilisable, bande_passante_go_s?, rendement?}], le principal en premier.
    manuel : couches voulues par appareil (même ordre, somme = nombre de couches) à la place de la répartition
    recommandée, qui est toujours calculée et renvoyée (« recommande »).
    rtt_ms : latence aller-retour mesurée du principal vers chaque aide (même ordre que les aides).
    -> couches par appareil, -ngl et -ts pour llama-server, mémoire ≈ par appareil, verdicts, vitesse prédite."""
    L = arch["num_layers"]
    est = E.estimer(arch, poids_octets, contexte, type_kv, type_kv, micro_lot, flash, "cpu", 0, compat)
    nb_param = arch.get("nb_param") or 0
    octets_par_poids = poids_octets / nb_param if nb_param else 0
    # embeddings (et sortie si elle n'est pas liée) : restent sur le principal
    embeddings = min(int((arch.get("vocab") or 0) * (arch.get("embedding") or 0) * octets_par_poids), poids_octets // 3)
    par_couche = (poids_octets - embeddings) / L + est["cache_kv"] / L
    fixes = [embeddings + est["calcul"] + est["sortie"] + est["moteur"]] + [est["calcul"] + SURCOUT_AIDE] * (len(appareils) - 1)
    capacites = [max(0.0, REMPLISSAGE * a["utilisable"] - f) for a, f in zip(appareils, fixes)]
    maxi = [int(c // par_couche) for c in capacites]

    recommande = [0] * len(appareils)
    if sum(maxi) >= L:
        total = sum(capacites)
        voulu = [L * c / total for c in capacites]
        recommande = [min(m, int(v)) for m, v in zip(maxi, voulu)]
        # les couches qui restent vont là où il reste le plus de place
        while sum(recommande) < L:
            i = max((j for j in range(len(recommande)) if recommande[j] < maxi[j]), key=lambda j: voulu[j] - recommande[j])
            recommande[i] += 1

    if manuel is not None:
        if len(manuel) != len(appareils) or any(not isinstance(x, int) or isinstance(x, bool) or x < 0 for x in manuel):
            raise ErreurRepartition("répartition manuelle invalide : un nombre de couches par appareil")
        if sum(manuel) != L:
            raise ErreurRepartition(f"la somme des couches doit faire {L} (elle fait {sum(manuel)})")
        couches = list(manuel)
    else:
        couches = recommande

    lignes = []
    for i, a in enumerate(appareils):
        memoire = int(fixes[i] + couches[i] * par_couche)
        b = {"utilisable": a["utilisable"]}
        lignes.append({"id": a["id"], "nom": a["nom"], "role": "principal" if i == 0 else "aide", "couches": couches[i],
                       "recommande": recommande[i], "memoire": memoire, "utilisable": a["utilisable"],
                       "maxi": maxi[i], "verdict": E.verdict(memoire, b)})
    possible = all(x["verdict"] != "trop_gros" for x in lignes) if manuel is not None else sum(maxi) >= L
    if not possible and manuel is None:
        for x in lignes:
            x["verdict"] = "trop_gros"
    aides = couches[1:]
    return {"possible": possible, "couches": L, "ngl": sum(aides), "ts": aides, "manuel": manuel is not None,
            "total": sum(x["memoire"] for x in lignes), "seul": est["total"], "appareils": lignes,
            "vitesse": vitesse(appareils, couches, par_couche, rtt_ms)}


def vitesse(appareils, couches, octets_par_couche, rtt_ms=None):
    """Vitesse d'écriture prédite d'un modèle réparti en pipeline (une couche après l'autre, d'un appareil à l'autre).
    Chaque token relit les poids de chaque appareil : temps = octets lus / (bande passante × rendement), puis un
    aller-retour réseau par aide. Renvoie None si une bande passante manque. L'écart au mesuré dit si le réseau pèse."""
    etapes, calcul_ms = [], 0.0
    for a, n in zip(appareils, couches):
        bp, rend = a.get("bande_passante_go_s"), a.get("rendement") or 0.45
        if not bp:
            return None
        ms = n * octets_par_couche / (bp * 1e9 * rend) * 1000
        etapes.append({"id": a["id"], "ms": round(ms, 1)})
        calcul_ms += ms
    reseau_ms, connu = 0.0, rtt_ms is not None
    if connu:
        reseau_ms = sum(float(r) for r, n in zip(rtt_ms, couches[1:]) if n)
    total = calcul_ms + reseau_ms
    part = reseau_ms / total if total else 0.0
    return {"tokens_s": round(1000 / total, 2) if total else None, "calcul_ms": round(calcul_ms, 1),
            "reseau_ms": round(reseau_ms, 1), "reseau_mesure": connu, "part_reseau": round(part, 2),
            "reseau_domine": connu and part > PART_RESEAU_ALERTE, "etapes": etapes}


def arguments(args, adresses, p):
    """Arguments de llama-server pour le principal : -ngl remplacé, --rpc et -ts ajoutés."""
    sortie, i = [], 0
    while i < len(args):
        if args[i] in ("-ngl", "--n-gpu-layers", "--gpu-layers") and i + 1 < len(args):
            i += 2
            continue
        sortie.append(args[i])
        i += 1
    return sortie + ["-ngl", str(p["ngl"]), "--rpc", ",".join(adresses), "-ts", ",".join(str(x) for x in p["ts"])]
