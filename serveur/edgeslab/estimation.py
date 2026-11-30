# mémoire et vitesse d'un modèle avec llama.cpp, AVANT de le lancer.
#
# Reprend les formules de llm_modelfit (cache KV) et d'edgefit (taille exacte du fichier,
# cache KV quantifié), et ajoute ce que llama.cpp réserve en plus :
#   - le tampon de calcul ("compute buffer") : dominé par les logits d'un lot de tokens
#     (taille du vocabulaire x taille du micro-lot), ce qui pèse lourd sur les petits modèles
#     à grand vocabulaire (Qwen : 152 000 tokens -> ~300 Mo avec un micro-lot de 512) ;
#   - le surcoût fixe du moteur (processus, contexte CUDA sur une Jetson).
# Tout ce qui sort de ce module est une ESTIMATION : l'interface l'affiche avec "≈",
# et la compare ensuite à la mémoire mesurée sur l'appareil.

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

# surcoût fixe du moteur selon l'accélération (estimé : processus llama-server, bibliothèques,
# contexte du pilote). À recaler par les mesures de chaque appareil.
SURCOUT_MOTEUR = {"cpu": 60 * MIO, "cuda": 350 * MIO, "vulkan": 120 * MIO, "metal": 80 * MIO}


def couches_glissantes(arch):
    motif = MOTIF_GLISSANT.get(arch.get("architecture"))
    if not motif or not arch.get("sliding_window"):
        return 0
    return arch["num_layers"] - arch["num_layers"] // motif


def cache_kv(arch, contexte, type_k="f16", type_v="f16", micro_lot=512):
    """Octets du cache KV : 2 (K et V) x couches x têtes KV x dimension x tokens x octets."""
    n_glissantes = couches_glissantes(arch)
    fenetre = arch.get("sliding_window") or contexte
    # llama.cpp garde la fenêtre + un micro-lot pour les couches glissantes
    tokens_glissants = min(contexte, fenetre + micro_lot)
    tokens = (arch["num_layers"] - n_glissantes) * contexte + n_glissantes * tokens_glissants
    par_token = arch["num_kv_heads"] * arch["head_dim"]
    return tokens * par_token * (OCTETS_KV[type_k] + OCTETS_KV[type_v])


def tampon_calcul(arch, contexte, micro_lot=512, flash=False):
    """Tampon de calcul de llama.cpp (pire cas réservé au chargement), estimé :
    logits du micro-lot (vocabulaire x micro-lot x 4 octets) + activations, et sans
    flash attention la matrice d'attention (contexte x micro-lot x têtes x 4 octets)."""
    vocab = arch.get("vocab") or 32000
    dim = arch.get("embedding") or (arch.get("num_heads", 32) * (arch.get("head_dim") or 128))
    t = micro_lot * vocab * 4 + micro_lot * dim * 4 * 6
    if not flash:
        t += contexte * micro_lot * (arch.get("num_heads") or 32) * 4 // 4  # par morceaux : ~1/4 du pire cas
    return t


def estimer(arch, poids_octets, contexte, type_k="f16", type_v="f16", micro_lot=512, flash=False,
            acceleration="cpu", projecteur_octets=0):
    poids = poids_octets + projecteur_octets
    kv = cache_kv(arch, contexte, type_k, type_v, micro_lot)
    calcul = tampon_calcul(arch, contexte, micro_lot, flash)
    moteur = SURCOUT_MOTEUR.get(acceleration, SURCOUT_MOTEUR["cpu"])
    return {"poids": poids, "cache_kv": kv, "calcul": calcul, "moteur": moteur,
            "total": poids + kv + calcul + moteur}


def bits(format_, poids_octets=None, nb_param=None):
    if format_ in BITS_PAR_POIDS:
        return BITS_PAR_POIDS[format_]
    if poids_octets and nb_param:
        return poids_octets * 8 / nb_param
    return None


def taille_estimee(nb_param, format_):
    """Taille d'une version pas encore fabriquée / téléchargée, à partir des bits par poids."""
    return int(nb_param * BITS_PAR_POIDS[format_] / 8)


def vitesse_estimee(poids_octets, bande_passante_go_s, rendement):
    """Tokens/s en écriture : chaque token relit tous les poids, la mémoire est le goulot.
    plafond = bande passante / taille des poids ; rendement = part du plafond atteinte en vrai
    (0,6 par défaut, recalée par les mesures de l'appareil)."""
    if not bande_passante_go_s or not poids_octets:
        return None
    return rendement * bande_passante_go_s * 1e9 / poids_octets


def marge_systeme(totale):
    """Mémoire à laisser au système (et au partage d'écran) : 8 % de la RAM, au moins 100 Mio."""
    return int(max(100 * MIO, 0.08 * totale))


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
