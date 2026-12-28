# proposition automatique de réglages : "quelle est la meilleure combinaison pour CET appareil ?"
#
# EdgesLab essaie toutes les combinaisons raisonnables (version quantifiée, type du cache KV,
# taille du contexte, taille du micro-lot), garde celles qui tiennent dans la mémoire mesurée
# de l'appareil, puis choisit selon l'objectif :
#   rapide    : le plus de tokens/s, sans descendre sous ~4,5 bits par poids (qualité) ;
#   memoire   : le moins de mémoire, même plancher de qualité ;
#   energie   : sur un même appareil, finir plus vite = moins d'énergie par token, et toutes les
#               couches sur le GPU quand il existe (bien plus efficace que le processeur) ;
#   equilibre : la meilleure qualité qui garde au moins 60 % de la vitesse maximale et 15 % de marge.
# Chaque choix est accompagné de sa raison (codes traduits par l'interface).
from . import estimation as E

OBJECTIFS = ("equilibre", "rapide", "memoire", "energie")
BITS_PLANCHER = 4.5
CONTEXTES = [32768, 16384, 8192, 4096, 2048, 1024]
RENDEMENT_DEFAUT = {"cpu": 0.45, "cuda": 0.6, "vulkan": 0.5, "metal": 0.65}


def versions_possibles(arch, versions):
    """Versions téléchargeables + versions que le PC peut fabriquer (si une source F16/BF16 existe)."""
    liste = [dict(v, source=v.get("source", "huggingface")) for v in versions]
    presents = {v["format"] for v in liste}
    source = next((v for v in liste if v["format"] in ("BF16", "F16", "F32")), None)
    nb = arch.get("nb_param") or (source and source["taille_octets"] * 8 / E.BITS_PAR_POIDS[source["format"]])
    if source and nb:
        # llama.cpp garde certains tenseurs (embeddings, sortie) en plus haute précision : sur un petit modèle les vrais
        # fichiers dépassent la formule de 20 à 30 %. On recale sur ce que le dépôt montre déjà, jamais à la baisse.
        rapports = sorted(v["taille_octets"] / E.taille_estimee(nb, v["format"]) for v in liste
                          if v["format"] in E.BITS_PAR_POIDS and v["format"] not in ("F32", "F16", "BF16") and v.get("exacte", True))
        k = min(1.6, max(1.0, rapports[len(rapports) // 2])) if rapports else 1.0
        for f in E.FORMATS_FABRICABLES:
            if f not in presents:
                liste.append({"format": f, "taille_octets": int(E.taille_estimee(nb, f) * k), "exacte": False,
                              "source": "fabriquer", "depuis": source["format"]})
    return liste


def _perte(format_, qualite):
    if qualite and format_ in qualite:
        return qualite[format_], "mesuree"
    return E.PERTE_PPL_REFERENCE.get(format_), "reference"


def proposer(arch, versions, appareil, objectif="equilibre", contexte_souhaite=4096, qualite=None, imposer=None):
    """appareil : {ram_totale, ram_disponible, acceleration, coeurs, bande_passante_go_s, rendement}
    imposer : réglages fixés par l'utilisateur (ex. {"format": "Q8_0"}) ; le reste est recalculé autour."""
    imposer = imposer or {}
    objectif = objectif if objectif in OBJECTIFS else "equilibre"
    accel = appareil.get("acceleration") or "cpu"
    b = E.budget(appareil["ram_totale"], appareil["ram_disponible"])
    rendement = appareil.get("rendement") or RENDEMENT_DEFAUT.get(accel, 0.45)
    bp = appareil.get("bande_passante_go_s")
    ctx_max = arch.get("context_max") or 4096
    souhaite = min(int(imposer.get("contexte") or contexte_souhaite), ctx_max)
    nb_param = arch.get("nb_param")

    candidats_versions = versions_possibles(arch, versions)
    if imposer.get("format"):
        candidats_versions = [v for v in candidats_versions if v["format"] == imposer["format"]] or candidats_versions

    types_kv = [imposer["type_kv"]] if imposer.get("type_kv") else (["q8_0", "f16", "q4_0"] if objectif == "memoire" else ["q8_0", "f16"])
    contextes = [souhaite] + [c for c in CONTEXTES if c < souhaite]
    micro_lots = [int(imposer["micro_lot"])] if imposer.get("micro_lot") else [512, 256, 128]
    # Jetson Nano (moteur b5050, GPU Maxwell), mesuré : l'attention flash fait planter le moteur dès qu'un
    # prompt dépasse quelques dizaines de tokens (erreur CUDA), et sans elle le cache KV ne peut pas être
    # quantifié ; un micro-lot de 128 remplit le prompt 1,8 fois plus vite que 512 (16,6 contre 9,3 tokens/s).
    ancien_cuda = appareil.get("compat") == "b5050"
    lent = appareil.get("acceleration", "cpu") == "cpu" and appareil.get("sans_dotprod")
    if ancien_cuda:
        types_kv = ["f16"]
        if not imposer.get("micro_lot"):
            micro_lots = [128]
    lot_prefere = micro_lots[0]

    essais = []
    for v in candidats_versions:
        bpp = E.bits(v["format"], v["taille_octets"], nb_param)
        perte, source_perte = _perte(v["format"], qualite)
        # un mélange d'experts ne relit que ses experts actifs à chaque token
        lus = E.octets_lus_par_token(v["taille_octets"], arch.get("experts"), arch.get("experts_actifs"), nb_param, E.nom_complet(arch))
        vitesse = E.vitesse_estimee(lus, bp, rendement, v["format"], appareil.get("compat"))
        for kv in types_kv:
            flash = (kv != "f16" or accel != "cpu") and not ancien_cuda
            for ctx in contextes:
                for ub in micro_lots:
                    est = E.estimer(arch, v["taille_octets"], ctx, kv, kv, ub, flash, accel, v.get("projecteur_octets", 0),
                                    appareil.get("compat"), appareil.get("surcout_moteur"))
                    essais.append({"version": v, "format": v["format"], "bits": bpp, "perte_ppl": perte,
                                   "source_perte": source_perte, "type_kv": kv, "contexte": ctx, "micro_lot": ub,
                                   "flash": flash, "estimation": est, "vitesse": vitesse,
                                   "verdict": E.verdict(est["total"], b)})

    tiennent = [e for e in essais if e["verdict"] != "trop_gros"]
    raisons = []

    def qualite_ok(e):
        return e["bits"] is None or e["bits"] >= BITS_PLANCHER

    def cle_vitesse(e):
        # une version à fabriquer demande un téléchargement et une quantification en plus :
        # elle ne passe devant une version publiée que si elle apporte plus de 5 %
        v = e["vitesse"] or 1e12 / e["version"]["taille_octets"]
        return v * (0.95 if e["version"]["source"] == "fabriquer" else 1)

    def cle_memoire(e):
        return e["estimation"]["total"] * (1.05 if e["version"]["source"] == "fabriquer" else 1)

    # on préfère d'abord le contexte demandé, un micro-lot de 512 (préremplissage plus rapide),
    # un cache KV en q8_0 (moitié moins de mémoire qu'en f16, perte négligeable)
    def preferences(e):
        return (e["contexte"] == souhaite, e["micro_lot"] == lot_prefere, e["type_kv"] == "q8_0")

    choix = None
    pool = [e for e in tiennent if qualite_ok(e)] or tiennent
    if pool and pool is tiennent and any(not qualite_ok(e) for e in pool):
        raisons.append({"code": "sous_plancher_qualite"})
    if pool:
        if objectif in ("rapide", "energie"):
            # sans DotProd, Q4_0 passe devant tant que sa vitesse estimée (qui ignore le processeur) reste proche
            vmax = max(cle_vitesse(e) for e in pool)
            accelere = lambda e: lent and e["format"] == "Q4_0" and cle_vitesse(e) >= 0.8 * vmax  # noqa: E731
            choix = max(pool, key=lambda e: (e["contexte"] == souhaite, accelere(e), round(cle_vitesse(e), 1), *preferences(e)[1:],
                                             -(e["perte_ppl"] or 0)))
            raisons.append({"code": "objectif_" + objectif})
        elif objectif == "memoire":
            au_contexte = [e for e in pool if e["contexte"] == souhaite] or pool
            choix = min(au_contexte, key=lambda e: (cle_memoire(e), e["perte_ppl"] or 0))
            raisons.append({"code": "objectif_memoire"})
        else:
            au_contexte = [e for e in pool if e["contexte"] == souhaite] or pool
            plus_rapide = max(cle_vitesse(e) for e in au_contexte)
            confortables = [e for e in au_contexte if cle_vitesse(e) >= 0.6 * plus_rapide
                            and e["estimation"]["total"] <= 0.85 * b["utilisable"]] or au_contexte
            choix = min(confortables, key=lambda e: (e["perte_ppl"] if e["perte_ppl"] is not None else 1,
                                                     tuple(not p for p in preferences(e))))
            raisons.append({"code": "objectif_equilibre"})

    proposition = None
    if choix and lent:
        if choix["format"] == "Q4_0":
            raisons.append({"code": "processeur_q4_0"})
        elif choix["format"] not in FORMATS_ACCELERES_SANS_DOTPROD and any(v["format"] == "Q4_0" for v in candidats_versions):
            raisons.append({"code": "processeur_comparer_q4_0", "params": {"format": choix["format"]}})
    if choix:
        couches = (arch["num_layers"] + 1) if accel != "cpu" else 0
        coeurs = appareil.get("coeurs") or 4
        threads = coeurs if (accel == "cpu" or objectif != "energie") else max(1, min(2, coeurs))
        proposition = {
            "format": choix["format"], "version": choix["version"], "contexte": choix["contexte"],
            "type_k": choix["type_kv"], "type_v": choix["type_kv"], "couches_gpu": couches,
            "threads": int(imposer.get("threads") or threads), "micro_lot": choix["micro_lot"],
            "flash": choix["flash"], "estimation": choix["estimation"], "vitesse_estimee": choix["vitesse"],
            "perte_ppl": choix["perte_ppl"], "source_perte": choix["source_perte"], "verdict": choix["verdict"],
        }
        if choix["version"]["source"] == "fabriquer":
            raisons.append({"code": "version_a_fabriquer", "params": {"format": choix["format"],
                                                                        "depuis": choix["version"]["depuis"]}})
        if choix["contexte"] < souhaite:
            raisons.append({"code": "contexte_reduit", "params": {"demande": souhaite, "retenu": choix["contexte"]}})
        if choix["type_kv"] != "f16":
            raisons.append({"code": "kv_quantifie", "params": {"type": choix["type_kv"]}})
        if choix["micro_lot"] < 512:
            raisons.append({"code": "micro_lot_reduit", "params": {"valeur": choix["micro_lot"]}})
        if accel != "cpu":
            raisons.append({"code": "gpu_complet", "params": {"acceleration": accel, "couches": couches}})
        else:
            raisons.append({"code": "cpu_seul", "params": {"threads": proposition["threads"]}})
        if objectif == "energie" and accel != "cpu":
            raisons.append({"code": "energie_threads", "params": {"threads": proposition["threads"]}})
    else:
        raisons.append({"code": "rien_ne_tient"})

    # tableau des versions au contexte demandé (le meilleur réglage de chacune)
    options = []
    for v in candidats_versions:
        siens = [e for e in essais if e["version"] is v and e["contexte"] == souhaite]
        if not siens:
            continue
        # mêmes réglages que la proposition (cache KV, micro-lot) pour comparer les versions à l'identique
        if choix:
            pareils = [e for e in siens if e["type_kv"] == choix["type_kv"] and e["micro_lot"] == choix["micro_lot"]]
            siens = pareils or siens
        meilleur = min(siens, key=lambda e: e["estimation"]["total"])
        options.append({"format": v["format"], "source": v["source"], "taille_octets": v["taille_octets"],
                        "exacte": v.get("exacte", True), "bits": meilleur["bits"], "total": meilleur["estimation"]["total"],
                        "verdict": meilleur["verdict"], "vitesse": meilleur["vitesse"], "perte_ppl": meilleur["perte_ppl"],
                        "source_perte": meilleur["source_perte"]})
    options.sort(key=lambda o: o["taille_octets"])
    streaming = None if proposition else _streaming(arch, candidats_versions, appareil, b, souhaite, ancien_cuda)
    return {"objectif": objectif, "proposition": proposition, "raisons": raisons, "options": options, "budget": b,
            "rendement": rendement, "contexte_souhaite": souhaite, "streaming": streaming,
            "refus_streaming": None if proposition or streaming else refus_streaming(candidats_versions, appareil)}


# llama.cpp (ggml-cpu/repack.cpp) réorganise les poids pour calculer plus vite ; sur un arm64 sans DotProd (Cortex-A53,
# A57, A72), il ne le fait qu'en Q4_0 et Q8_0, pas en Q4_K_M ni Q4_K_S
FORMATS_ACCELERES_SANS_DOTPROD = ("Q4_0", "Q8_0")


def sans_dotprod(materiel):
    """Processeur arm64 Linux dont les jeux d'instructions ont été lus et ne contiennent pas DotProd."""
    m = materiel or {}
    return m.get("os") == "linux" and m.get("architecture") == "arm64" and bool(m.get("instructions")) \
        and "DotProd" not in m["instructions"]


# streaming : en dessous, l'interface prévient que c'est lent (une discussion fluide demande plusieurs tokens/s)
VITESSE_LENTE_STREAMING = 1.0
# streaming : une version plus fidèle est préférée si elle ne coûte pas plus que cette part de vitesse
ECART_VITESSE_ACCEPTE = 0.15
# part du disque à laisser libre (journal, mises à jour) : même marge que l'envoi d'un modèle
MARGE_DISQUE = 1.05
# Cortex-A53/A57 sans DotProd qui calcule sur le processeur (mesuré sur la Nano, voir repartition.py)
RENDEMENT_CPU_SANS_DOTPROD = 0.15


def place_disque(appareil, v):
    """Octets à trouver sur le disque de l'appareil pour cette version (rien si elle y est déjà)."""
    if v["format"] in (appareil.get("formats_presents") or ()):
        return 0
    return int((v["taille_octets"] + (v.get("projecteur_octets") or 0)) * MARGE_DISQUE)


def _streaming(arch, versions, appareil, b, souhaite, ancien_cuda):
    """Rien ne tient en RAM : le modèle peut tourner en lisant ses poids sur le disque (mmap), sur le processeur,
    avec le moteur récent. Parmi les versions dont le fichier tient sur le disque de l'appareil : la plus rapide,
    ou une plus fidèle si elle ne coûte pas plus de 15 % de vitesse. None si aucune ne convient ; la raison (disque
    trop petit) est donnée par refus_streaming()."""
    mesure = appareil.get("debit_disque_go_s")
    disque = mesure or E.DEBIT_DISQUE_DEFAUT.get(appareil.get("support_disque"), E.DEBIT_DISQUE_DEFAUT["emmc"])
    kv = "q8_0"         # le streaming passe par le moteur récent, où le cache KV quantifié marche
    ctx = min(souhaite, 4096)
    libre = appareil.get("disque_libre")
    rendement = RENDEMENT_CPU_SANS_DOTPROD if appareil.get("sans_dotprod") else RENDEMENT_DEFAUT["cpu"]
    possibles = []
    for v in sorted(versions, key=lambda v: v["taille_octets"]):
        if libre is not None and place_disque(appareil, v) > libre:
            continue
        s = E.streaming(arch, v["taille_octets"], ctx, b, disque, arch.get("experts"), arch.get("experts_actifs"),
                        bande_passante_go_s=appareil.get("bande_passante_go_s"), rendement=rendement,
                        type_k=kv, type_v=kv, micro_lot=128, flash=True, acceleration="cpu",
                        projecteur_octets=0, compat=None, surcout=appareil.get("surcout_moteur"))
        if s:
            possibles.append((v, s))
    if not possibles:
        return None
    plus_rapide = max(s["tokens_s"] for _, s in possibles)
    v, s = max((x for x in possibles if x[1]["tokens_s"] >= (1 - ECART_VITESSE_ACCEPTE) * plus_rapide),
               key=lambda x: x[0]["taille_octets"])
    # recalage sur ce que l'appareil a réellement fait en streaming (lectures dispersées sur une carte SD bien plus
    # lentes que son débit continu, voir Execution.calibrage_streaming)
    k = appareil.get("calibrage_streaming")
    if k:
        s = {**s, "tokens_s_brut": s["tokens_s"], "premier_mot_s_brut": s["premier_mot_s"],
             "tokens_s": s["tokens_s"] * k["vitesse"], "premier_mot_s": s["premier_mot_s"] * k["premier_mot"],
             "calibre": k["mesures"]}
    return {**s, "format": v["format"], "contexte": ctx, "type_kv": kv, "taille_octets": v["taille_octets"],
            "debit_disque_go_s": disque, "debit_mesure": bool(mesure), "lent": s["tokens_s"] < VITESSE_LENTE_STREAMING,
            "disque_libre": libre, "place_disque": place_disque(appareil, v)}


def refus_streaming(versions, appareil):
    """Pourquoi le streaming n'est pas proposé, quand c'est le disque : {requis, libre} pour la plus petite version."""
    libre = appareil.get("disque_libre")
    if libre is None or not versions:
        return None
    petite = min(versions, key=lambda v: v["taille_octets"])
    requis = place_disque(appareil, petite)
    return {"raison": "disque", "requis": requis, "libre": libre, "format": petite["format"]} if requis > libre else None


# poids lus sur le disque à la demande : projetés en mémoire (mmap), jamais recopiés (pas de réorganisation), sans tour
# de chauffe qui lirait tout le fichier, sans ajustement automatique à la mémoire (llama.cpp récent)
# --cache-ram 0 : pas de copie des conversations en mémoire (llama.cpp en réserve jusqu'à 8 Go par défaut)
DRAPEAUX_STREAMING = ["-lm", "mmap", "--no-repack", "--no-warmup", "-fit", "off", "--cache-ram", "0"]


def drapeaux_speculatif(chemin_brouillon, n_max=12):
    """Décodage spéculatif : le type (dflash, eagle3, ou modèle ordinaire de la même famille) est lu par llama.cpp
    dans l'en-tête du brouillon. n_max mots proposés au plus par passage (estimation.mots_proposes)."""
    return ["-md", chemin_brouillon, "--spec-draft-n-max", str(n_max)]


# décodage spéculatif sans fichier en plus (llama.cpp récent) :
#   mtp   : la tête de prédiction rangée dans le modèle propose 2 tokens (au-delà, plus de propositions refusées :
#           +60 % à 2 contre +32 % à 5 mesurés sur RTX 3090, voir knowledge_base/inference_optimisation F06) ;
#   ngram : propositions tirées du texte déjà écrit, sans mémoire en plus (code, texte répétitif).
SPECULATIFS_SANS_FICHIER = ("mtp", "ngram")


def drapeaux_speculatif_sans_fichier(sorte):
    if sorte == "mtp":
        return ["--spec-type", "draft-mtp", "--spec-draft-n-max", "2"]
    return ["--spec-type", "ngram-simple"]


# requêtes servies en même temps par un llama-server récent ; avec un cache KV unifié (-kvu) elles se partagent le
# contexte -c, donc la mémoire ne change pas, et une lecture des poids sert plusieurs réponses (débit total x2 pour 4
# requêtes, knowledge_base/inference_optimisation F10)
PARALLELE = 4
# marge laissée libre sur chaque carte quand llama.cpp place lui-même les couches (-fit)
MARGE_FIT_MIO = 512


def en_streaming(args):
    """Une ligne de commande passée au streaming : drapeaux ajoutés, projecteur d'images retiré (il serait chargé en
    mémoire, qui sert ici de cache aux poids)."""
    sortie, i = [], 0
    while i < len(args):
        if args[i] == "--mmproj":
            i += 2
            continue
        sortie.append(args[i])
        i += 1
    return sortie if "-lm" in sortie else sortie + DRAPEAUX_STREAMING


def arguments_llama(p, chemin_modele, port=8080, compat=None, journal_detaille=True):
    """Réglages -> ligne de commande de llama-server (affichée telle quelle dans l'interface).
    compat="b5050" : llama.cpp d'avril 2025 (Jetson à CUDA 10), où -fa est un simple interrupteur
    (et qui écrit déjà la taille de ses tampons dans son journal).
    journal_detaille : -lv 4, pour que llama.cpp récent écrive la taille de chaque tampon (poids,
    cache KV, calcul, sortie), comparée ensuite à l'estimation. Pas pour un llama.cpp "systeme"
    de version inconnue, qui pourrait ne pas connaître l'option."""
    args = ["-m", chemin_modele, "--host", "127.0.0.1", "--port", str(port), "-c", str(p["contexte"]),
            "-ctk", p["type_k"], "-ctv", p["type_v"], "-ub", str(p["micro_lot"]), "-b", str(max(p["micro_lot"], 512)),
            "-t", str(p["threads"])]
    # « auto » : llama.cpp place lui-même couches et experts selon la mémoire libre réelle (-fit, llama.cpp >= b6895),
    # avec une marge ; sinon le nombre de couches calculé par l'estimation
    args += ["-fitt", str(MARGE_FIT_MIO)] if p["couches_gpu"] == "auto" else ["-ngl", str(p["couches_gpu"])]
    if compat == "b5050":
        args += ["-fa"] if p["flash"] else []
    else:
        args += ["-fa", "on" if p["flash"] else "auto"]
    args += ["--metrics", "--no-webui"]
    # llama.cpp d'avril 2025 ou de version inconnue : une requête à la fois, contexte réservé par requête
    args += ["-np", str(p.get("parallele") or PARALLELE), "-kvu"] if compat != "b5050" and journal_detaille else ["-np", "1"]
    if p.get("streaming"):
        args += DRAPEAUX_STREAMING
    if journal_detaille and compat != "b5050":
        args += ["-lv", "4"]
    return args
