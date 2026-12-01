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

MIO = 1024 ** 2
SURCOUT_AIDE = 30 * MIO     # processus ggml-rpc-server (mesuré : 25 à 30 Mio sur le PC)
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
    return {"id": e["id"], "nom": e["nom"], "utilisable": utilisable}


def verifier(principal, aides):
    """Liste des raisons qui empêchent la répartition (vide si tout va bien)."""
    problemes = []
    if not aides:
        problemes.append("choisissez au moins un appareil aide")
    tous = [principal] + list(aides)
    for e in tous:
        if not e.get("en_ligne"):
            problemes.append(f"{e['nom']} est hors ligne")
        elif not (e.get("moteur_choisi") or {}).get("ok"):
            problemes.append(f"{e['nom']} n'a pas de moteur llama.cpp installé")
    for e in aides:
        if (e.get("connexion") or {}).get("via"):
            problemes.append(f"{e['nom']} est derrière une passerelle : le principal ne peut pas le joindre directement")
    builds = {e["nom"]: build_moteur(e) for e in tous}
    if None in builds.values():
        inconnus = [n for n, b in builds.items() if b is None]
        problemes.append(f"version de llama.cpp inconnue sur {', '.join(inconnus)}")
    elif len(set(builds.values())) > 1:
        detail = ", ".join(f"{n} : b{b}" for n, b in builds.items())
        problemes.append(f"llama.cpp doit être de la même version sur tous les appareils ({detail})")
    return problemes


def plan(arch, poids_octets, contexte, type_kv, appareils, micro_lot=512, flash=True, compat=None):
    """appareils : [{id, nom, utilisable}], le principal en premier.
    -> couches par appareil, -ngl et -ts pour llama-server, mémoire ≈ par appareil, verdicts."""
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

    couches = [0] * len(appareils)
    if sum(maxi) >= L:
        total = sum(capacites)
        voulu = [L * c / total for c in capacites]
        couches = [min(m, int(v)) for m, v in zip(maxi, voulu)]
        # les couches qui restent vont là où il reste le plus de place
        while sum(couches) < L:
            i = max((j for j in range(len(couches)) if couches[j] < maxi[j]), key=lambda j: voulu[j] - couches[j])
            couches[i] += 1
        possible = True
    else:
        possible = False

    lignes = []
    for i, a in enumerate(appareils):
        memoire = int(fixes[i] + couches[i] * par_couche)
        b = {"utilisable": a["utilisable"]}
        lignes.append({"id": a["id"], "nom": a["nom"], "role": "principal" if i == 0 else "aide", "couches": couches[i],
                       "memoire": memoire, "utilisable": a["utilisable"],
                       "verdict": E.verdict(memoire, b) if possible else "trop_gros"})
    aides = couches[1:]
    return {"possible": possible, "couches": L, "ngl": sum(aides), "ts": aides,
            "total": sum(x["memoire"] for x in lignes), "seul": est["total"], "appareils": lignes}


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
