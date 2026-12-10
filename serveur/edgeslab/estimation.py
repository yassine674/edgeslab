# mémoire et vitesse d'un modèle avec llama.cpp, AVANT de le lancer.
#
# Reprend les formules de llm_modelfit (cache KV) et d'edgefit (taille exacte du fichier,
# cache KV quantifié). Les tampons que llama.cpp réserve en plus ont été recalés le 01/12/2026
# sur 21 chargements réels (llama.cpp b12852, processeur, gemma-3-270m, SmolLM2-135M,
# Qwen2.5-0.5B ; contextes 2048 et 8192, micro-lots 128 et 512, flash attention ou non,
# cache f16 ou q8_0) : écart inférieur à 3 % sur chaque tampon.
#   - le cache KV : cellules arrondies à 256, fenêtre + micro-lot pour les couches glissantes ;
#   - le tampon de sortie : les logits d'un seul token (vocabulaire x 4 octets, avec -np 1) ;
#   - le tampon de calcul : les masques d'attention, plus le plus gros des deux moments du
#     calcul (attention ou réseau feed-forward) ;
#   - le surcoût du moteur (processus, tokenizer, contexte CUDA sur une Jetson), recalé ensuite
#     sur chaque appareil par ses propres mesures.
# Tout ce qui sort de ce module est une ESTIMATION : l'interface l'affiche avec "≈",
# et la compare ensuite à ce que llama.cpp rapporte et à la mémoire mesurée sur l'appareil.

GIO = 1024 ** 3
MIO = 1024 ** 2

# bits par poids effectifs des formats GGUF (quantifications mixtes comprises), d'après les
# tailles données par llama.cpp (tools/quantize/quantize.cpp, Llama-3-8B)
BITS_PAR_POIDS = {
    "F32": 32, "F16": 16, "BF16": 16, "Q8_0": 8.5, "Q6_K": 6.56, "Q5_K_M": 5.69, "Q5_K_S": 5.54,
    "Q5_1": 6.0, "Q5_0": 5.5, "Q4_K_M": 4.89, "Q4_K_S": 4.58, "Q4_1": 5.0, "Q4_0": 4.5, "IQ4_NL": 4.5,
    "IQ4_XS": 4.25, "Q3_K_L": 4.27, "Q3_K_M": 3.91, "Q3_K_S": 3.5, "IQ3_M": 3.66, "IQ3_XXS": 3.06,
    "Q2_K": 3.35, "IQ2_M": 2.7, "IQ2_XS": 2.31,
}

# perte de qualité de référence : hausse de perplexité mesurée par llama.cpp sur Llama-3-8B
# (même fichier). Plus c'est bas, plus la version est fidèle au modèle d'origine.
# Utilisée tant qu'EdgesLab n'a pas mesuré lui-même la qualité de la version (sur le PC).
PERTE_PPL_REFERENCE = {
    "F16": 0.002, "BF16": 0.0, "Q8_0": 0.0026, "Q6_K": 0.0217, "Q5_K_M": 0.0569, "Q5_K_S": 0.1049,
    "Q5_1": 0.1062, "Q5_0": 0.1316, "Q4_1": 0.4511, "Q4_0": 0.4685, "Q4_K_M": 0.1754, "Q4_K_S": 0.2689, "Q3_K_L": 0.5562,
    "Q3_K_M": 0.6569, "Q3_K_S": 1.6321, "Q2_K": 3.5199,
}

# formats que le PC sait fabriquer lui-même avec llama-quantize, du plus fidèle au plus léger
FORMATS_FABRICABLES = ["Q8_0", "Q6_K", "Q5_K_M", "Q4_K_M", "Q4_K_S", "Q3_K_M"]

# octets par valeur du cache KV (blocs de 32 valeurs + une échelle en f16)
OCTETS_KV = {"f16": 2.0, "q8_0": 34 / 32, "q4_0": 18 / 32}

# couches à attention glissante : llama.cpp ne garde pour elles que la fenêtre (sauf --swa-full).
# motif = 1 couche globale toutes les N couches
MOTIF_GLISSANT = {"gemma3": 6, "gemma2": 2, "cohere2": 4, "gemma3n": 5}

# surcoût fixe du moteur selon l'accélération, tant que l'appareil n'a pas de mesure.
# Processeur : 21 à 68 Mio mesurés (processus llama-server, tokenizer). CUDA, Vulkan, Metal :
# contexte du pilote, estimé ; remplacé par la médiane mesurée sur l'appareil dès le premier lancement.
SURCOUT_MOTEUR = {"cpu": 50 * MIO, "cuda": 350 * MIO, "vulkan": 120 * MIO, "metal": 80 * MIO}

# llama.cpp arrondit le nombre de cellules du cache KV à un multiple de 256
PAS_CELLULES = 256


def _arrondi(n, pas=PAS_CELLULES):
    return -(-int(n) // pas) * pas


def couches_glissantes(arch):
    motif = MOTIF_GLISSANT.get(arch.get("architecture"))
    if not motif or not arch.get("sliding_window"):
        return 0
    return arch["num_layers"] - arch["num_layers"] // motif


def cellules_kv(arch, contexte, micro_lot=512):
    """(cellules des couches globales, cellules des couches glissantes) réservées par llama.cpp.
    Couches glissantes : la fenêtre + un micro-lot suffisent (une seule conversation, -np 1)."""
    n_ctx = _arrondi(contexte)
    if not couches_glissantes(arch):
        return n_ctx, 0
    return n_ctx, min(n_ctx, _arrondi(arch["sliding_window"] + micro_lot))


def cache_kv(arch, contexte, type_k="f16", type_v="f16", micro_lot=512):
    """Octets du cache KV : couches x cellules x têtes KV x (dimension K + dimension V) x octets."""
    n_glissantes = couches_glissantes(arch)
    n_ctx, glissantes = cellules_kv(arch, contexte, micro_lot)
    cellules = (arch["num_layers"] - n_glissantes) * n_ctx + n_glissantes * glissantes
    dim_k = arch["head_dim"]
    dim_v = arch.get("head_dim_v") or dim_k
    return int(cellules * arch["num_kv_heads"] * (dim_k * OCTETS_KV[type_k] + dim_v * OCTETS_KV[type_v]))


def tampon_sortie(arch):
    """Logits du token produit : vocabulaire x 4 octets (llama-server lancé avec -np 1)."""
    return (arch.get("vocab") or 32000) * 4


def flash_effective(flash, compat=None):
    """llama.cpp récent lancé avec -fa auto active la flash attention partout où elle existe
    (processeur compris). Le llama.cpp de la Jetson (b5050) ne l'active qu'avec -fa."""
    return bool(flash) or compat != "b5050"


def tampon_calcul(arch, contexte, micro_lot=512, flash=True):
    """Tampon de calcul de llama.cpp (réservé au chargement pour le pire micro-lot) :
    masques d'attention + le plus gros des deux moments du calcul.
      attention : sans flash attention, la matrice des scores (cellules x micro-lot x têtes x 4 o),
                  plus les projections (environ 6 vecteurs de la largeur du modèle par token) ;
      feed-forward : environ 3,2 x largeur FFN + 4,6 x largeur du modèle, en float32, par token."""
    tetes = arch.get("num_heads") or 32
    dim = arch.get("embedding") or tetes * (arch.get("head_dim") or 128)
    ffn = arch.get("ffn") or int(3.5 * dim)    # anciens modèles du stock : largeur FFN non relevée
    n_ctx, glissantes = cellules_kv(arch, contexte, micro_lot)
    masques = micro_lot * (n_ctx + glissantes) * (2 if flash else 4)
    attention = 6 * max(dim, tetes * (arch.get("head_dim") or 128)) * micro_lot * 4
    if not flash:
        attention += n_ctx * micro_lot * tetes * 4
    feed_forward = int(micro_lot * (3.2 * ffn + 4.6 * dim) * 4)
    return masques + max(attention, feed_forward)


def estimer(arch, poids_octets, contexte, type_k="f16", type_v="f16", micro_lot=512, flash=False,
            acceleration="cpu", projecteur_octets=0, compat=None, surcout=None):
    """surcout : surcoût du moteur mesuré sur l'appareil (Stockage.surcout_moteur), sinon la constante."""
    fa = flash_effective(flash, compat)
    poids = poids_octets + projecteur_octets
    kv = cache_kv(arch, contexte, type_k, type_v, micro_lot)
    calcul = tampon_calcul(arch, contexte, micro_lot, fa)
    sortie = tampon_sortie(arch)
    moteur = int(surcout) if surcout else SURCOUT_MOTEUR.get(acceleration, SURCOUT_MOTEUR["cpu"])
    return {"poids": poids, "cache_kv": kv, "calcul": calcul, "sortie": sortie, "moteur": moteur,
            "moteur_mesure": bool(surcout), "flash": fa, "total": poids + kv + calcul + sortie + moteur}


def bits(format_, poids_octets=None, nb_param=None):
    if format_ in BITS_PAR_POIDS:
        return BITS_PAR_POIDS[format_]
    if poids_octets and nb_param:
        return poids_octets * 8 / nb_param
    return None


def taille_estimee(nb_param, format_):
    """Taille d'une version pas encore fabriquée / téléchargée, à partir des bits par poids."""
    return int(nb_param * BITS_PAR_POIDS[format_] / 8)


# Vitesse relative de certains formats sur certains moteurs, mesurée sur appareil : les noyaux CUDA de
# Q2_K sont lents sur le GPU Maxwell de la Jetson Nano (moteur b5050). Qwen2.5 en Q2_K (1,38 Go) y donne
# 2,15 t/s, soit 3,0 Go/s lus, contre 5,71 t/s pour Qwen2.5-1.5B en Q4_0 (1,07 Go), soit 6,1 Go/s.
VITESSE_FORMAT_PAR_MOTEUR = {"b5050": {"Q2_K": 0.5}}


def facteur_format(format_, compat):
    return VITESSE_FORMAT_PAR_MOTEUR.get(compat, {}).get(format_, 1.0)


def vitesse_estimee(poids_octets, bande_passante_go_s, rendement, format_=None, compat=None):
    """Tokens/s en écriture : chaque token relit tous les poids, la mémoire est le goulot.
    plafond = bande passante / taille des poids ; rendement = part du plafond atteinte en vrai
    (0,6 par défaut, recalée par les mesures de l'appareil)."""
    if not bande_passante_go_s or not poids_octets:
        return None
    return rendement * facteur_format(format_, compat) * bande_passante_go_s * 1e9 / poids_octets


def marge_systeme(totale):
    """Mémoire à laisser au système (et au partage d'écran) : 8 % de la RAM, au moins 100 Mio."""
    return int(max(100 * MIO, 0.08 * totale))


def ram_hors_moteur(etat):
    """RAM qu'aura l'appareil une fois le moteur d'EdgesLab arrêté : un nouveau lancement remplace
    le moteur en cours, donc la mémoire qu'il occupe est à compter comme libre (sinon un modèle
    ne « tient » jamais à côté de lui-même)."""
    mesure = etat.get("mesure") or {}
    dispo = mesure.get("ram_disponible") or (etat.get("materiel") or {}).get("ram_disponible") or 0
    moteur = etat.get("moteur") or {}
    if moteur.get("etat") == "pret":
        dispo += moteur.get("memoire_octets") or 0
    return dispo


def budget(totale, disponible):
    """Mémoire utilisable par un nouveau modèle. `disponible` = MemAvailable mesuré sur
    l'appareil (ce que le système peut donner sans swap ; le bureau graphique est déjà déduit)."""
    marge = marge_systeme(totale)
    return {"totale": totale, "disponible": disponible, "marge": marge, "utilisable": max(0, disponible - marge)}


def verdict(total, b):
    if total <= b["utilisable"] * 0.85:
        return "ok"
    if total <= b["utilisable"]:
        return "juste"
    return "trop_gros"


# Part des poids lue à chaque token dans un modèle à experts qui n'est pas dans les experts :
# attention, embeddings, couches denses. Approximation : la répartition réelle se lit dans le fichier.
PART_DENSE_MOE = 0.10
# Débit de lecture séquentielle typique par support, en Go/s, à défaut de mesure sur l'appareil.
DEBIT_DISQUE_DEFAUT = {"sd_emmc": 0.09, "emmc": 0.25, "usb": 0.35, "sata": 0.5, "nvme": 2.5}


def octets_lus_par_token(poids_octets, experts=None, experts_actifs=None):
    """Octets de poids relus pour produire un token : tout pour un modèle dense, la partie dense plus
    les experts actifs pour un mélange d'experts."""
    if experts and experts_actifs and experts_actifs < experts:
        return int(poids_octets * (PART_DENSE_MOE + (1 - PART_DENSE_MOE) * experts_actifs / experts))
    return poids_octets


def streaming(arch, poids_octets, contexte, b, disque_go_s, experts=None, experts_actifs=None, **estim):
    """Un modèle trop gros pour la RAM peut tourner en lisant ses poids depuis le disque (mmap) : seuls
    le cache KV, les tampons et le moteur doivent rester en mémoire. Les poids qui tiennent encore dans
    la RAM restante servent de cache de pages. Renvoie None si même cela ne tient pas, sinon le détail
    et une vitesse estimée : débit du disque / octets réellement relus par token."""
    e = estimer(arch, poids_octets, contexte, **estim)
    residents = e["total"] - e["poids"]
    reste = b["utilisable"] - residents
    lus = octets_lus_par_token(e["poids"], experts, experts_actifs)
    if reste <= 0 or not disque_go_s:
        return None
    en_cache = min(reste, e["poids"])
    # part des lectures déjà en mémoire (cache de pages) ; le reste vient du disque
    manque = max(0.0, 1 - en_cache / e["poids"]) * lus
    if manque <= 0:
        return None
    return {"residents": residents, "cache_poids": int(en_cache), "lus_par_token": lus,
            "lus_disque_par_token": int(manque), "tokens_s": disque_go_s * 1e9 / manque, "moe": lus < e["poids"]}
