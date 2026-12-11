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
from . import optimisation as O
from .stock import VERSION_LLAMA

MIO = 1024 ** 2
SURCOUT_AIDE = 30 * MIO     # processus ggml-rpc-server (mesuré : 25 à 30 Mio sur le PC)
PART_RESEAU_ALERTE = 0.5    # au-delà, le réseau pèse plus que le calcul : ajouter un appareil ralentit
REMPLISSAGE = 0.85          # même marge que le verdict « tient » d'un seul appareil


# la couche de sortie (sa matrice est aussi grosse que les embeddings) : toujours sur le principal
SORTIE_SUR_LE_PRINCIPAL = r"token_embd\.weight=CPU,output\.weight=CPU,output_norm\.weight=CPU"


# part de la bande passante mémoire atteinte par un Cortex-A53/A57 qui calcule sur son processeur : mesuré sur la Nano
# en découpage avec la Pi 3 (3,7 Go/s lus sur 25,6) ; le calcul y limite bien avant la mémoire
RENDEMENT_CPU_SANS_DOTPROD = 0.15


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


def profil(e, groupe=False):
    """Mémoire utilisable d'un appareil (même budget que pour un seul appareil). groupe : il lancera le moteur de
    groupe, sur le processeur ; le rendement mesuré avec son GPU ne vaut plus."""
    # ce que l'appareil aura une fois arrêtés le modèle qu'il porte et son serveur d'aide : un nouveau lancement les remplace
    libre = E.ram_hors_moteur(e) + ((e.get("aide") or {}).get("memoire_octets") or 0)
    utilisable = E.budget((e.get("materiel") or {}).get("ram_totale") or 0, libre)["utilisable"]
    acceleration = e.get("acceleration", "cpu")
    rendement = None if groupe and acceleration != "cpu" else e.get("rendement")
    if rendement is None and (groupe or acceleration == "cpu") and O.sans_dotprod(e.get("materiel")):
        rendement = RENDEMENT_CPU_SANS_DOTPROD
    return {"id": e["id"], "nom": e["nom"], "utilisable": utilisable,
            "bande_passante_go_s": (e.get("fiche") or {}).get("bande_passante_go_s"), "rendement": rendement}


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


def plan(arch, poids_octets, contexte, type_kv, appareils, micro_lot=512, flash=True, compat=None, manuel=None, rtt_ms=None,
         disque_go_s=None):
    """appareils : [{id, nom, utilisable, bande_passante_go_s?, rendement?}], le principal en premier.
    manuel : couches voulues par appareil (même ordre, somme = nombre de couches) à la place de la répartition
    recommandée, qui est toujours calculée et renvoyée (« recommande »).
    rtt_ms : latence aller-retour mesurée du principal vers chaque aide (même ordre que les aides).
    disque_go_s : débit du disque du principal ; donné, un modèle trop gros pour la mémoire du groupe peut tourner en
    streaming : chaque aide garde en mémoire les couches qu'il peut porter, le principal lit les autres sur son disque.
    -> couches par appareil, -ngl et -ts pour llama-server, mémoire ≈ par appareil, verdicts, vitesse prédite."""
    L = arch["num_layers"]
    est = E.estimer(arch, poids_octets, contexte, type_kv, type_kv, micro_lot, flash, "cpu", 0, compat)
    nb_param = arch.get("nb_param") or 0
    octets_par_poids = poids_octets / nb_param if nb_param else 0
    # embeddings (et sortie si elle n'est pas liée) : restent sur le principal
    embeddings = min(int((arch.get("vocab") or 0) * (arch.get("embedding") or 0) * octets_par_poids), poids_octets // 3)
    par_couche = (poids_octets - embeddings) / L + est["cache_kv"] / L
    # octets relus par couche pour chaque token : un mélange d'experts n'en lit que sa part active
    actif = E.octets_lus_par_token(poids_octets, arch.get("experts"), arch.get("experts_actifs"), nb_param or None,
                                   E.nom_complet(arch)) / poids_octets if poids_octets else 1
    lus_couche = (poids_octets - embeddings) / L * actif + est["cache_kv"] / L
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

    # les couches se calculent l'une après l'autre : pour la vitesse seule, on remplit d'abord le plus rapide
    debits = [(a.get("bande_passante_go_s") or 0) * (a.get("rendement") or 0.45) for a in appareils]
    rapide = None
    if all(debits) and sum(maxi) >= L:
        rapide, reste = [0] * len(appareils), L
        for i in sorted(range(len(appareils)), key=lambda j: -debits[j]):
            rapide[i] = min(maxi[i], reste)
            reste -= rapide[i]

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
                       "fixe": int(fixes[i]), "maxi": maxi[i], "verdict": E.verdict(memoire, b)})
    possible = all(x["verdict"] != "trop_gros" for x in lignes) if manuel is not None else sum(maxi) >= L
    # trop gros pour la mémoire : le principal lit ses couches sur son disque (répartition choisie ou automatique)
    if not possible and disque_go_s and (manuel is None or manuel[0] >= 1):
        return _plan_streaming(arch, poids_octets, est, appareils, maxi, embeddings, fixes, par_couche, lus_couche, rtt_ms,
                               disque_go_s, manuel)
    if not possible and manuel is None:
        for x in lignes:
            x["verdict"] = "trop_gros"
    aides = couches[1:]
    return {"possible": possible, "couches": L, "par_couche": int(par_couche), "ngl": sum(aides), "ts": aides, "manuel": manuel is not None, "rapide": rapide,
            "total": sum(x["memoire"] for x in lignes), "seul": est["total"], "appareils": lignes,
            "vitesse": vitesse(appareils, couches, lus_couche, rtt_ms)}


def _plan_streaming(arch, poids_octets, est, appareils, maxi, embeddings, fixes, par_couche, lus_couche, rtt_ms, disque_go_s,
                    manuel=None):
    """Le groupe ne porte pas le modèle en mémoire : chaque aide prend les couches qui tiennent dans sa mémoire, le
    principal garde les autres sur son disque (mmap) et ne tient en mémoire que son cache KV, ses tampons et le moteur ;
    le reste de sa RAM sert de cache aux poids qu'il lit. Les aides épargnent au disque du principal leurs couches."""
    L = arch["num_layers"]
    aides, reste = [], L - 1                      # le principal garde au moins une couche
    for m in maxi[1:]:
        n = max(0, min(m, reste))
        aides.append(n)
        reste -= n
    auto = [L - sum(aides)] + aides
    # choisie à la main : chaque aide garde en mémoire le nombre de couches voulu, le principal lit le reste sur son disque
    couches = list(manuel) if manuel is not None else auto
    aides = couches[1:]
    kv_couche = est["cache_kv"] / L
    poids_couche = (poids_octets - embeddings) / L
    # le principal : tampons et moteur en mémoire, ses couches et les embeddings lus sur le disque
    resident = int(fixes[0] - embeddings + couches[0] * kv_couche)
    lus_disque = embeddings + couches[0] * poids_couche
    lignes = []
    for i, a in enumerate(appareils):
        memoire = resident if i == 0 else int(fixes[i] + couches[i] * par_couche)
        lignes.append({"id": a["id"], "nom": a["nom"], "role": "principal" if i == 0 else "aide", "couches": couches[i],
                       "recommande": auto[i], "memoire": memoire, "utilisable": a["utilisable"], "fixe": int(fixes[i]),
                       "maxi": maxi[i], "verdict": E.verdict(memoire, {"utilisable": a["utilisable"]}),
                       "streaming": i == 0, "sur_disque": int(lus_disque) if i == 0 else 0})
    possible = all(x["verdict"] != "trop_gros" for x in lignes)
    # vitesse : lectures du disque du principal (part active, cache de pages) + calcul de chacun + réseau
    lus = E.octets_lus_par_token(lus_disque, arch.get("experts"), arch.get("experts_actifs"), arch.get("nb_param"),
                                 E.nom_complet(arch))
    moe = lus < lus_disque
    cache = max(0.0, REMPLISSAGE * appareils[0]["utilisable"] - resident)
    manque = E.lus_sur_disque(lus, cache, lus_disque, moe)
    disque_ms = manque / (disque_go_s * 1e9) * 1000
    v = vitesse(appareils, couches, lus_couche, rtt_ms) or {"calcul_ms": 0.0, "reseau_ms": 0.0, "reseau_mesure": False,
                                                             "part_reseau": 0.0, "reseau_domine": False, "etapes": []}
    total = disque_ms + v["calcul_ms"] + v["reseau_ms"]
    v = {**v, "disque_ms": round(disque_ms, 1), "tokens_s": round(1000 / total, 3) if total else None}
    return {"possible": possible, "couches": L, "par_couche": int(par_couche), "ngl": sum(aides), "ts": aides,
            "manuel": manuel is not None, "rapide": None, "total": sum(x["memoire"] for x in lignes), "seul": est["total"],
            "appareils": lignes, "vitesse": v, "streaming": True,
            "premier_mot_s": round((E.PART_LUE_AU_DEBUT_MOE if moe else 1) * lus_disque / (disque_go_s * 1e9))}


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


def annonces(p, variantes=None, accelerations=None, lents=(), format_=None):
    """Ce qu'il faut dire avant de lancer un découpage : qui ne prendra rien ou presque, et pourquoi ce sera plus lent."""
    textes, L = [], p["couches"]
    mo = lambda o: f"{round(o / MIO)} Mo"  # noqa: E731
    if p.get("streaming"):
        principal = p["appareils"][0]
        portees = sum(x["couches"] for x in p["appareils"][1:])
        textes.append(f"Le modèle dépasse la mémoire du groupe : {principal['nom']} lit {principal['couches']} couche(s) sur {L} "
                      f"sur son disque (streaming)" + (f", les aides en gardent {portees} en mémoire." if portees else "."))
    for i, a in enumerate(p["appareils"]):
        if i and not a["couches"]:
            textes.append(f"{a['nom']} ne peut prendre aucune couche : {mo(a['utilisable'])} utilisables, il en faut au moins "
                          f"{mo((a['fixe'] + p['par_couche']) / REMPLISSAGE)} (calcul {mo(a['fixe'])} et une couche {mo(p['par_couche'])}).")
        elif i and a["couches"] < 0.15 * L:
            textes.append(f"{a['nom']} ne prendra que {a['couches']} couche(s) sur {L} : peu de mémoire gagnée, et le réseau ralentit chaque token.")
        if (variantes or {}).get(a["id"]) == MO.GROUPE and (accelerations or {}).get(a["id"]) == "cuda":
            textes.append(f"{a['nom']} : le découpage utilise le moteur de groupe, sur le processeur et sans CUDA. "
                          f"Les réponses seront nettement plus lentes que sur {a['nom']} seul.")
    if lents and format_ and format_ not in O.FORMATS_ACCELERES_SANS_DOTPROD:
        textes.append(f"{', '.join(lents)} : processeur sans DotProd, llama.cpp n'y accélère pas le {format_}. "
                      "La version Q4_0 du même modèle devrait y calculer plus vite.")
    return textes


def arguments(args, adresses, p):
    """Arguments de llama-server pour le principal : -ngl remplacé, --rpc et -ts ajoutés. p : ngl et ts en couches
    réelles voulues sur les aides. llama.cpp compte en plus la couche de sortie et la donne au dernier aide : on la lui
    compte (ngl + 1) tout en gardant ses poids sur le principal (-ot), sinon l'aide reçoit des centaines de Mio en trop."""
    if not adresses:
        raise ErreurRepartition("aucun aide ne peut prendre de couche : libérez de la mémoire ou lancez le modèle sur un seul edge")
    sortie, i = [], 0
    while i < len(args):
        if args[i] in ("-ngl", "--n-gpu-layers", "--gpu-layers") and i + 1 < len(args):
            i += 2
            continue
        sortie.append(args[i])
        i += 1
    ts = [*p["ts"][:-1], p["ts"][-1] + 1]
    return sortie + ["-ngl", str(p["ngl"] + 1), "--rpc", ",".join(adresses), "-ts", ",".join(str(x) for x in ts),
                     "-ot", SORTIE_SUR_LE_PRINCIPAL]
