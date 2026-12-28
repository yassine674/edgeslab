# lecture de l'en-tête d'un fichier GGUF (repris d'edgefit/registre.py).
#
# Un fichier GGUF commence par ses métadonnées (architecture, nombre de couches, têtes KV,
# contexte...) avant les poids. En ne téléchargeant que le premier mégaoctet (requête HTTP
# "Range"), on a tout ce qu'il faut pour le calcul de mémoire, sans télécharger des Go.
import struct


class ErreurGGUF(Exception):
    pass


class _Fin(Exception):
    """L'en-tête continue au-delà des octets déjà lus."""


_FORMATS = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}
TYPE_CHAINE, TYPE_TABLEAU = 8, 9

# numéro "general.file_type" -> nom du format (énumération de llama.cpp)
TYPES_FICHIER = {0: "F32", 1: "F16", 2: "Q4_0", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1", 10: "Q2_K", 11: "Q3_K_S",
                 12: "Q3_K_M", 13: "Q3_K_L", 14: "Q4_K_S", 15: "Q4_K_M", 16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K",
                 19: "IQ2_XXS", 20: "IQ2_XS", 23: "IQ3_XXS", 25: "IQ4_NL", 26: "IQ3_S", 27: "IQ3_M", 28: "IQ2_S",
                 29: "IQ2_M", 30: "IQ4_XS", 32: "BF16"}


class _Lecteur:
    def __init__(self, octets):
        self.octets, self.pos = octets, 0
        self.vocab = None          # taille du vocabulaire, connue dès le début de son tableau

    def lire(self, n):
        if self.pos + n > len(self.octets):
            raise _Fin
        morceau = self.octets[self.pos:self.pos + n]
        self.pos += n
        return morceau

    def nombre(self, fmt):
        return struct.unpack(fmt, self.lire(struct.calcsize(fmt)))[0]

    def chaine(self):
        return self.lire(self.nombre("<Q")).decode("utf-8", "replace")

    def valeur(self, type_valeur):
        if type_valeur == TYPE_CHAINE:
            return self.chaine()
        if type_valeur == TYPE_TABLEAU:
            type_elements, n = self.nombre("<I"), self.nombre("<Q")
            if type_elements in _FORMATS:
                # tableaux de nombres (scores du tokenizer...) : sautés, sauf les petits
                # (certains modèles donnent un nombre de têtes KV par couche)
                if n <= 512:
                    fmt = _FORMATS[type_elements]
                    return [self.nombre(fmt) for _ in range(n)]
                self.lire(struct.calcsize(_FORMATS[type_elements]) * n)
                return None
            if type_elements == TYPE_CHAINE and n > 512:
                # vocabulaire : on ne garde que sa taille
                self.vocab = n
                for _ in range(n):
                    self.lire(self.nombre("<Q"))
                return {"taille": n}
            return [self.valeur(type_elements) for _ in range(n)]
        if type_valeur not in _FORMATS:
            raise ErreurGGUF(f"type de métadonnée GGUF inconnu : {type_valeur}")
        return self.nombre(_FORMATS[type_valeur])


def lire_entete(octets):
    """Métadonnées lisibles dans `octets` -> (dict, complet). Tolère un en-tête coupé."""
    lecteur = _Lecteur(octets)
    try:
        if lecteur.lire(4) != b"GGUF":
            raise ErreurGGUF("ce fichier n'est pas un modèle GGUF")
        lecteur.nombre("<I")  # version du format
        nb_tenseurs = lecteur.nombre("<Q")
        nb_meta = lecteur.nombre("<Q")
    except _Fin:
        return {}, False
    meta, cle = {}, None
    try:
        for _ in range(nb_meta):
            cle = lecteur.chaine()
            lecteur.vocab = None
            meta[cle] = lecteur.valeur(lecteur.nombre("<I"))
    except _Fin:
        if lecteur.vocab:
            meta[cle] = {"taille": lecteur.vocab}
        return meta, False
    # liste des tenseurs (nom, dimensions, type, position) : leur nombre total de valeurs
    # donne le nombre EXACT de paramètres, souvent absent des métadonnées
    try:
        total = 0
        for _ in range(nb_tenseurs):
            lecteur.chaine()
            n_dims = lecteur.nombre("<I")
            produit = 1
            for _ in range(n_dims):
                produit *= lecteur.nombre("<Q")
            lecteur.nombre("<I")
            lecteur.nombre("<Q")
            total += produit
        meta["_nb_param_tenseurs"] = total
    except _Fin:
        return meta, False
    return meta, True


def _premier(v):
    # certains modèles donnent une valeur par couche : on garde le maximum (cas le plus lourd)
    if isinstance(v, list):
        nombres = [x for x in v if isinstance(x, (int, float))]
        return max(nombres) if nombres else None
    return v


def architecture_complete(meta):
    arch = meta.get("general.architecture")
    return bool(arch) and all(f"{arch}.{c}" in meta for c in ("block_count", "attention.head_count", "context_length"))


def architecture(meta):
    """Métadonnées GGUF -> les grandeurs utiles au calcul de mémoire."""
    arch = meta.get("general.architecture")

    def champ(nom):
        return _premier(meta.get(f"{arch}.{nom}"))

    nb_tetes = champ("attention.head_count")
    dim = champ("embedding_length")
    vocab = meta.get("tokenizer.ggml.tokens")
    return {
        "architecture": arch,
        "nom": meta.get("general.name"),
        "nb_param": meta.get("general.parameter_count") or meta.get("_nb_param_tenseurs"),
        "num_layers": champ("block_count"),
        "num_heads": nb_tetes,
        "num_kv_heads": champ("attention.head_count_kv") or nb_tetes,
        "head_dim": champ("attention.key_length") or (dim // nb_tetes if dim and nb_tetes else None),
        "head_dim_v": champ("attention.value_length"),
        # largeur du réseau feed-forward (pour un mélange d'experts : celle des experts actifs)
        "ffn": (champ("expert_feed_forward_length") * (champ("expert_used_count") or 1)
                if champ("expert_feed_forward_length") else champ("feed_forward_length")),
        "embedding": dim,
        "context_max": champ("context_length"),
        "sliding_window": champ("attention.sliding_window"),
        "vocab": vocab.get("taille") if isinstance(vocab, dict) else (len(vocab) if isinstance(vocab, list) else None),
        "experts": champ("expert_count"),
        "experts_actifs": champ("expert_used_count"),
        # tête de prédiction multi-tokens (MTP) rangée dans le fichier : décodage spéculatif sans brouillon
        "mtp": bool(champ("nextn_predict_layers")),
        # block_count compte aussi ces couches MTP (llama.cpp les range après les couches du modèle) : la fiche les
        # affiche à part, sinon « 65 couches » contre 64 dans le schéma
        "couches_mtp": champ("nextn_predict_layers") or 0,
        "format": TYPES_FICHIER.get(meta.get("general.file_type")),
        # découpeur de mots : un llama.cpp trop ancien refuse le modèle s'il ne le connaît pas (voir support.py)
        "pre": meta.get("tokenizer.ggml.pre"),
    }
