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

MIO = 1024 ** 2

# bits par poids effectifs des formats GGUF (quantifications mixtes comprises), d'après les
# tailles données par llama.cpp (tools/quantize/quantize.cpp, Llama-3-8B)
BITS_PAR_POIDS = {
    "F32": 32, "F16": 16, "BF16": 16, "Q8_0": 8.5, "Q6_K": 6.56, "Q5_K_M": 5.69, "Q5_K_S": 5.54,
    "Q5_1": 6.0, "Q5_0": 5.5, "Q4_K_M": 4.89, "Q4_K_S": 4.58, "Q4_1": 5.0, "Q4_0": 4.5, "IQ4_NL": 4.5,
    "IQ4_XS": 4.25, "Q3_K_L": 4.27, "Q3_K_M": 3.91, "Q3_K_S": 3.5, "IQ3_M": 3.66, "IQ3_XXS": 3.06,
    "Q2_K": 3.35, "IQ2_M": 2.7, "IQ2_XS": 2.31,
    # très basse précision : valeurs nominales de llama-quantize b13145 (les embeddings restent souvent plus précis,
    # le fichier réel est alors un peu plus gros)
    "IQ3_S": 3.44, "IQ3_XS": 3.3, "IQ2_S": 2.5, "IQ2_XXS": 2.06, "IQ1_M": 1.75, "IQ1_S": 1.56,
    "Q2_0": 2.25, "Q1_0": 1.125,
    # ternaires (BitNet b1.58) : des modèles entraînés pour ces poids, sans la perte d'une compression après coup
    "TQ2_0": 2.06, "TQ1_0": 1.69,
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
        # agent 1.10.7 et plus : ce que l'arrêt rendra vraiment (mémoire anonyme ou baisse de MemAvailable)
        liberable = moteur.get("memoire_liberable_octets")
        dispo += liberable if liberable is not None else moteur.get("memoire_octets") or 0
        # les poids lus en mmap sont des pages de fichier, déjà comptées comme récupérables dans MemAvailable : la
        # mémoire du moteur les recompte. Constaté le 28/12/2026 sur le Jetson Nano (4 Go) : 5,3 Go « utilisables »
        # annoncés, Qwen2.5-7B Q4_0 lancé dessus, llama-server tué par le noyau faute de mémoire. On borne à la RAM.
        totale = mesure.get("ram_totale") or (etat.get("materiel") or {}).get("ram_totale")
        if totale:
            dispo = min(dispo, totale)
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
# attention, embeddings, couches denses. Approximation, quand le nom ne donne pas les paramètres actifs.
PART_DENSE_MOE = 0.10
# Débit de lecture séquentielle typique par support, en Go/s, à défaut de mesure sur l'appareil.
DEBIT_DISQUE_DEFAUT = {"sd_emmc": 0.09, "emmc": 0.25, "usb": 0.35, "sata": 0.5, "nvme": 2.5}
# Mesuré le 10/12/2026 sur le PC (llama.cpp b13145, processeur, mmap, mémoire bridée à 3 Go, cache vidé,
# Qwen4-35B-A3B UD-IQ1_S, 21 Go) : 0,18 Go lus sur le disque par token écrit, là où une répartition uniforme
# des experts en prévoyait 0,99. Deux tokens qui se suivent réutilisent une bonne part des mêmes experts.
LOCALITE_MOE = 0.2
# Même essai : 15,8 Go lus (75 % du fichier) entre le lancement et la fin du premier message, le prompt
# touchant la plupart des experts. Un modèle dense relit tout son fichier.
PART_LUE_AU_DEBUT_MOE = 0.75


# Décodage spéculatif, mesuré le 10/12/2026 sur le PC (llama.cpp b13145, processeur, poids lus en mmap, Qwen4-35B-A3B
# UD-IQ1_S + brouillon dflash Q4_K_M, 96 tokens) : 3,2 mots écrits par passage du modèle (36 % des mots proposés
# acceptés), mais 1,85 token/s contre 2,66 sans brouillon. Dans un modèle à experts, chaque mot vérifié choisit ses
# propres experts : vérifier un bloc de mots lit bien plus de poids qu'un seul mot. Le gain ne vaut que pour un modèle
# dense, qui relit tous ses poids à chaque passage de toute façon.
MOTS_PAR_PASSE_SPECULATIF = 3.2


def est_moe(arch):
    a = arch or {}
    return bool(a.get("experts") and a.get("experts_actifs") and a["experts_actifs"] < a["experts"])


def gain_speculatif(arch):
    """Vitesse avec brouillon / vitesse sans, attendue pour un modèle dense (sa vitesse est celle de la lecture de ses
    poids, identique pour un mot ou pour un bloc). None pour un modèle à experts : chaque mot vérifié choisit ses
    propres experts, le gain dépend du modèle et de l'appareil ; il se mesure à la première réponse."""
    return None if est_moe(arch) else MOTS_PAR_PASSE_SPECULATIF


def mots_proposes(arch):
    """Mots proposés au plus par passage : peu pour un modèle à experts (un bloc rejeté y coûte cher), plus pour un dense."""
    return 4 if est_moe(arch) else 12


def brouillon_famille(modele, stock):
    """Brouillon pris dans le stock du PC : un petit modèle de la même famille (même vocabulaire, donc mêmes tokens,
    condition de llama.cpp), au plus 35 % des paramètres du modèle. Le plus petit est retenu : il propose plus vite."""
    a = modele.get("architecture") or {}
    if not a.get("vocab") or not a.get("nb_param"):
        return None
    famille = (a.get("architecture") or "")[:4]
    cands = [m for m in stock if m["id"] != modele["id"] and m.get("categorie") == "texte"
             and (b := m.get("architecture") or {}).get("vocab") == a["vocab"]
             and (b.get("architecture") or "")[:4] == famille and b.get("nb_param")
             and b["nb_param"] <= 0.35 * a["nb_param"] and not est_moe(b)]
    return min(cands, key=lambda m: m["architecture"]["nb_param"], default=None)


def lus_sur_disque(lus, en_cache, sur_disque, moe):
    """Octets lus sur le disque pour un token. lus : poids relus par token ; en_cache : cache de pages disponible ;
    sur_disque : poids qui ne sont pas en mémoire. Quand le cache ne tient pas les poids relus à chaque token,
    chaque passage chasse ce que le suivant relira : tout est relu sur le disque (mesuré le 10/12/2026 sur le
    Raspberry Pi 3, Qwen3.5-2B-MoE-A1.3B Q4_K_M, 0,4 Go de cache pour 0,74 Go relus par token : environ 70 à 90 s
    par token, soit la totalité des 0,74 Go au débit du disque, là où la réutilisation des experts en prévoyait 0,09)."""
    if not sur_disque:
        return 0.0
    if moe and en_cache < lus:
        return float(lus)
    return max(0.0, 1 - en_cache / sur_disque) * lus * (LOCALITE_MOE if moe else 1)


def actifs_depuis_nom(nom):
    """« Qwen4-35B-A3B » -> 3e9 : les modèles à experts donnent souvent leurs paramètres actifs dans leur nom."""
    import re
    m = re.search(r"(?:^|[-_ ])A(\d+(?:\.\d+)?)B(?:$|[-_ .])", nom or "")
    return float(m.group(1)) * 1e9 if m else None


def nom_complet(arch):
    """Nom du modèle et de son dépôt : les paramètres actifs sont écrits dans l'un ou l'autre
    (« Qwen4-35B-A3B », « bayliner1980/Qwen3.5-2B-MoE-A1.3B-GGUF »)."""
    return " ".join(x for x in ((arch or {}).get("nom"), (arch or {}).get("depot")) if x)


# Architectures hybrides : une partie des couches remplace l'attention par un mécanisme à mémoire fixe (état
# récurrent ou convolution courte). Le cache KV n'existe que pour les couches d'attention, donc il grossit bien moins
# avec le contexte. Clé : architecture GGUF (general.architecture) -> description courte.
ARCHS_HYBRIDES = {
    "granitehybrid": "Mamba-2 + attention", "nemotron_h": "Mamba-2 + attention", "falcon_h1": "Mamba-2 + attention",
    "jamba": "Mamba + attention", "plamo2": "Mamba + attention", "lfm2": "convolution + attention",
    "lfm2moe": "convolution + attention", "qwen3next": "Gated DeltaNet + attention", "qwen35": "Gated DeltaNet + attention",
    "qwen35moe": "Gated DeltaNet + attention", "mamba": "Mamba (sans attention)", "mamba2": "Mamba-2 (sans attention)",
    "rwkv6": "RWKV (sans attention)", "rwkv7": "RWKV (sans attention)",
}


def parametres_actifs(arch):
    """Paramètres utilisés pour chaque token : tous pour un modèle dense ; pour un mélange d'experts, la partie dense
    et les experts actifs (lus dans le nom quand il les donne, « 35B-A3B »)."""
    arch = arch or {}
    n = arch.get("nb_param")
    if not n:
        return None
    return int(n * octets_lus_par_token(10 ** 9, arch.get("experts"), arch.get("experts_actifs"), n, nom_complet(arch)) / 10 ** 9)


def octets_lus_par_token(poids_octets, experts=None, experts_actifs=None, nb_param=None, nom=None):
    """Octets de poids relus pour produire un token : tout pour un modèle dense ; pour un mélange d'experts, la
    part active (lue dans le nom quand il la donne, sinon partie dense + experts actifs)."""
    if experts and experts_actifs and experts_actifs < experts:
        actifs = actifs_depuis_nom(nom)
        if actifs and nb_param and actifs < nb_param:
            return int(poids_octets * actifs / nb_param)
        return int(poids_octets * (PART_DENSE_MOE + (1 - PART_DENSE_MOE) * experts_actifs / experts))
    return poids_octets


def streaming(arch, poids_octets, contexte, b, disque_go_s, experts=None, experts_actifs=None,
              bande_passante_go_s=None, rendement=None, **estim):
    """Un modèle trop gros pour la RAM peut tourner en lisant ses poids depuis le disque (mmap, le principe
    d'AirLLM) : seuls le cache KV, les tampons et le moteur restent en mémoire, le reste de la RAM sert de
    cache de pages. None si même cela ne tient pas (ou si le modèle tient en mémoire). Sinon le détail, une
    vitesse estimée (lectures disque + calcul par token) et le délai avant le premier mot."""
    e = estimer(arch, poids_octets, contexte, **estim)
    residents = e["total"] - e["poids"]
    reste = b["utilisable"] - residents
    if reste <= 0 or not disque_go_s:
        return None
    lus = octets_lus_par_token(e["poids"], experts, experts_actifs, arch.get("nb_param"), nom_complet(arch))
    moe = lus < e["poids"]
    en_cache = min(reste, e["poids"])
    if en_cache >= e["poids"]:
        return None
    # part des lectures déjà en mémoire (cache de pages) ; le reste vient du disque
    manque = lus_sur_disque(lus, en_cache, e["poids"], moe)
    disque_s = manque / (disque_go_s * 1e9)
    calcul_s = lus / (bande_passante_go_s * 1e9 * rendement) if bande_passante_go_s and rendement else 0.0
    debut = (PART_LUE_AU_DEBUT_MOE if moe else 1) * e["poids"]
    return {"residents": residents, "cache_poids": int(en_cache), "lus_par_token": lus,
            "lus_disque_par_token": int(manque), "tokens_s": 1 / (disque_s + calcul_s),
            "disque_s": disque_s, "calcul_s": calcul_s, "premier_mot_s": debut / (disque_go_s * 1e9), "moe": moe}
