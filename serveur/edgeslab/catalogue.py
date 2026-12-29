# trouver un modèle : sélection pour les edges, catégories, recherche Hugging Face, fiche détaillée.
#
# Comme l'onglet "Découvrir" de LM Studio : une description longue (la fiche du modèle d'origine,
# pas celle du dépôt GGUF qui est souvent vide), les versions quantifiées avec leur taille exacte,
# et l'architecture lue dans l'en-tête GGUF (premier mégaoctet seulement).
import asyncio
import json
import re
import time
from pathlib import Path

from urllib.parse import parse_qs, urlparse

import httpx

from . import capacites as CAP
from . import gguf
from .recherche import parametres_hf

URL_HF = "https://huggingface.co"
DONNEES = Path(__file__).parent / "donnees"
SELECTION = json.loads((DONNEES / "selection.json").read_text()) if (DONNEES / "selection.json").exists() else []

# catégories (ce que llama.cpp sait faire) -> tâche Hugging Face
CATEGORIES = {
    "texte": "text-generation",
    "image": "image-text-to-text",
    "embeddings": "feature-extraction",
}
def categorie_de(depot, tache):
    """Catégorie d'un dépôt : par sa tâche Hugging Face, sinon par son nom (les dépôts GGUF de modèles d'embeddings,
    comme ggml-org/embeddinggemma-300M-GGUF, n'ont souvent pas de tâche)."""
    if tache in TACHE_VERS_CATEGORIE:
        return TACHE_VERS_CATEGORIE[tache]
    return "embeddings" if re.search(r"(?i)embed|bge-|e5-|minilm|nomic-embed|gte-", depot) else "texte"


TACHE_VERS_CATEGORIE = {"text-generation": "texte", "image-text-to-text": "image", "feature-extraction": "embeddings",
                        "sentence-similarity": "embeddings", "text2text-generation": "texte"}

# IQ : quantifications à matrice d'importance ; TQ : ternaires (BitNet b1.58, poids -1, 0, +1)
MOTIF_QUANT = re.compile(r"(?:^|[-_.])((?:UD-)?(?:[IT]?Q\d(?:_[A-Z0-9]+)*|MXFP4(?:_MOE)?|NVFP4|BF16|F16|FP16|F32))$", re.IGNORECASE)
# architectures des petits modèles brouillons livrés à côté du vrai modèle (décodage spéculatif)
ARCH_AUXILIAIRES = {"dflash", "dspark", "eagle", "eagle3", "mtp"}
MOTIF_AUXILIAIRE = re.compile(r"(?:^|[-_.])(dflash|dfly|dspark|draft|eagle\d*|mtp)(?:[-_.]|$)", re.IGNORECASE)
# brouillons que llama.cpp b13145 sait employer (type déduit de l'en-tête du brouillon) : dflash (et dspark, un dflash
# avec une tête de plus) propose un bloc de mots d'un coup, eagle3 prolonge la dernière couche du modèle.
# Pas mtp : des Go, autant que des couches entières.
BROUILLONS_UTILISABLES = ("dflash", "dspark", "eagle3")
MOTIF_FRAGMENT = re.compile(r"-(\d{5})-of-(\d{5})$", re.IGNORECASE)
MOTIF_DEPOT = re.compile(r"^[A-Za-z0-9][\w.\-]{0,95}/[\w.\-]{1,96}$")
TRIS_EXPLORER = ("trendingScore", "downloads", "likes", "createdAt", "lastModified")
# tranches de taille de l'Explorer : (minimum, maximum) en milliards de paramètres, comme le filtre de Hugging Face
TAILLES_EXPLORER = {"xs": (None, "1B"), "s": ("1B", "3B"), "m": ("3B", "8B"), "l": ("8B", "32B"), "xl": ("32B", None)}

# ce que llama-server sait lancer : architecture GGUF connue de llama.cpp, et pas une tâche audio ou image
ARCHITECTURES_LLAMA = frozenset(l.strip() for l in (Path(__file__).parent / "donnees" / "architectures_llama.txt")
                                .read_text().splitlines() if l.strip() and not l.startswith("#"))
TACHES_HORS_LLAMA = {"automatic-speech-recognition", "text-to-speech", "text-to-audio", "audio-to-audio",
                     "audio-classification", "voice-activity-detection", "text-to-image", "image-to-image",
                     "text-to-video", "image-to-video", "unconditional-image-generation"}


def lancable(m):
    """Un résultat de /api/models que llama-server peut faire tourner (sinon la fiche n'offrirait rien à faire)."""
    arch = (m.get("gguf") or {}).get("architecture")
    return m.get("pipeline_tag") not in TACHES_HORS_LLAMA and (not arch or arch in ARCHITECTURES_LLAMA)


LECTURE_INITIALE = 1024 * 1024
LECTURE_MAX = 16 * 1024 * 1024


class ErreurCatalogue(Exception):
    def __init__(self, message, code="indisponible"):
        super().__init__(message)
        self.code = code


def depot_valide(depot):
    return bool(MOTIF_DEPOT.match(depot or "")) and ".." not in depot


def quant_depuis_fichier(chemin, auxiliaires=True):
    """'dossier/Llama-3.2-1B-Instruct-Q4_K_M.gguf' -> ('Q4_K_M', n° de morceau ou None)."""
    nom = chemin.rsplit("/", 1)[-1]
    if not nom.lower().endswith(".gguf") or "mmproj" in nom.lower() or (auxiliaires and MOTIF_AUXILIAIRE.search(nom[:-5])):
        return None
    base = nom[:-5]
    m_frag = MOTIF_FRAGMENT.search(base)
    base = MOTIF_FRAGMENT.sub("", base)
    m = MOTIF_QUANT.search(base)
    dossier = chemin.rsplit("/", 1)[0] if "/" in chemin else ""
    if not m and dossier:
        m = MOTIF_QUANT.search(dossier.rsplit("/", 1)[-1])     # « Q4_K_M/modele-00001-of-00002.gguf »
    if not m:
        # nom hors convention (« loyal-6gb », « …-2.5bpw », « …-Mix-12G ») : le fichier reste téléchargeable, comme
        # dans Jan qui propose chaque .gguf ; le format affiché est la fin du nom, la taille vient du dépôt.
        fin = re.split(r"[-_]", base)
        q = "-".join(fin[-2:]) if len(fin) > 1 and re.fullmatch(r"(?i)mix|v\d+", fin[-2]) else fin[-1] or base
        return q[:24], (int(m_frag.group(1)) if m_frag else None)
    q = m.group(1).upper().replace("FP16", "F16")
    return q, (int(m_frag.group(1)) if m_frag else None)


def versions_depuis_arbre(fichiers, auxiliaires=True):
    """Fichiers d'un dépôt -> versions (une par format), de la plus légère à la plus lourde.
    Un dépôt dont tous les fichiers portent « MTP » ou « draft » est un modèle complet avec sa tête intégrée
    (ex. « …-MTP-GGUF ») : sans autre version, on relit ses fichiers comme le modèle lui-même."""
    return _versions(fichiers, auxiliaires) or (_versions(fichiers, False) if auxiliaires else [])


def _versions(fichiers, auxiliaires):
    versions, projecteurs, brouillons = {}, [], []
    for f in fichiers:
        if f.get("type") != "file":
            continue
        taille = (f.get("lfs") or {}).get("size") or f.get("size", 0)
        chemin = f["path"]
        if "mmproj" in chemin.lower() and chemin.lower().endswith(".gguf"):
            projecteurs.append({"fichier": chemin, "taille_octets": taille})
            continue
        if auxiliaires and (m_aux := MOTIF_AUXILIAIRE.search(chemin.rsplit("/", 1)[-1])):
            # brouillon pour le décodage spéculatif : ce n'est pas le modèle, mais il peut l'accélérer
            genre = m_aux.group(1).lower()
            if chemin.lower().endswith(".gguf") and genre in BROUILLONS_UTILISABLES and not MOTIF_FRAGMENT.search(chemin[:-5]):
                brouillons.append({"fichier": chemin, "taille_octets": taille, "genre": genre})
            continue
        q = quant_depuis_fichier(chemin, auxiliaires)
        if q is None:
            continue
        fmt, morceau = q
        if re.fullmatch(r"Q4_0_\d_\d", fmt):
            continue  # anciens formats ARM (Q4_0_4_4...) que llama.cpp ne lit plus
        v = versions.setdefault(fmt, {"format": fmt, "taille_octets": 0, "fichiers": [], "exacte": True,
                                      "source": "huggingface"})
        v["taille_octets"] += taille
        v["fichiers"].append(chemin)
        v.setdefault("_tailles", {})[chemin] = taille
    projecteur = min(projecteurs, key=lambda p: p["taille_octets"], default=None)
    # le plus léger : il reste en mémoire pendant que le modèle, lui, peut être lu sur le disque
    brouillon = min(brouillons, key=lambda p: p["taille_octets"], default=None)
    for v in versions.values():
        v["brouillon"] = brouillon
        v["fichiers"].sort()
        tailles = v.pop("_tailles")
        v["tailles"] = [tailles[f] for f in v["fichiers"]]
        v["projecteur"] = projecteur
        v["projecteur_octets"] = projecteur["taille_octets"] if projecteur else 0
    return sorted(versions.values(), key=lambda v: v["taille_octets"])


def _tableau_html(m):
    """<table> HTML -> tableau Markdown (GFM) : sinon chaque cellule finit sur sa propre ligne."""
    lignes = []
    for tr in re.findall(r"<tr[^>]*>([\s\S]*?)</tr>", m.group(0), flags=re.IGNORECASE):
        cellules = [re.sub(r"<[^>]+>", "", c).strip().replace("|", "/").replace("\n", " ")
                    for c in re.findall(r"<t[hd][^>]*>([\s\S]*?)</t[hd]>", tr, flags=re.IGNORECASE)]
        if cellules:
            lignes.append(cellules)
    if not lignes:
        return "\n"
    n = max(len(x) for x in lignes)
    lignes = [x + [""] * (n - len(x)) for x in lignes]
    md = ["| " + " | ".join(lignes[0]) + " |", "|" + " --- |" * n] + ["| " + " | ".join(x) + " |" for x in lignes[1:]]
    return "\n\n" + "\n".join(md) + "\n\n"


def _desindenter(texte):
    """Le HTML retiré laisse ses indentations : 4 espaces en tête de ligne, et Markdown en fait un bloc de code.
    Hors des blocs ``` et des listes, on les enlève."""
    sortie, dans_code, liste = [], False, False
    for ligne in texte.split("\n"):
        if ligne.lstrip().startswith("```"):
            dans_code = not dans_code
            sortie.append(ligne.lstrip() if not dans_code or not ligne.startswith("    ") else ligne)
            continue
        if dans_code:
            sortie.append(ligne)
            continue
        if not ligne.strip():
            sortie.append("")
            continue
        est_liste = bool(re.match(r"\s*([-*+]|\d+[.)])\s", ligne))
        if est_liste or (liste and ligne.startswith(" ")):
            liste = True
            sortie.append(ligne.rstrip())
        else:
            liste = False
            sortie.append(ligne.strip())
    return "\n".join(sortie)


def _resume_readme(texte, depot=None, limite=80000):
    """README Markdown -> description complète : sans l'en-tête YAML ni les balises HTML lourdes, images HTML gardées
    (en Markdown, adresses relatives rendues absolues), tableaux HTML remis en tableaux Markdown."""
    if texte.startswith("---"):
        fin = texte.find("\n---", 3)
        if fin != -1:
            texte = texte[fin + 4:]
    texte = re.sub(r"<(script|style)[\s\S]*?</\1>", "", texte, flags=re.IGNORECASE)
    texte = re.sub(r"<!--[\s\S]*?-->", "", texte)
    texte = re.sub(r"<table[\s\S]*?</table>", _tableau_html, texte, flags=re.IGNORECASE)

    def image(m):
        src = re.search(r'src=["\']([^"\']+)', m.group(0))
        alt = re.search(r'alt=["\']([^"\']*)', m.group(0))
        return f"\n\n![{alt.group(1) if alt else ''}]({src.group(1)})\n\n" if src else ""
    texte = re.sub(r"<img[^>]*>", image, texte, flags=re.IGNORECASE)
    # liens HTML -> liens Markdown (sinon le texte reste sans son adresse)
    texte = re.sub(r"<a\s[^>]*href=[\"']([^\"']+)[\"'][^>]*>([\s\S]*?)</a>",
                   lambda m: f"[{' '.join(re.sub(r'<[^>]+>', ' ', m.group(2)).split())}]({m.group(1)})"
                   if re.sub(r"<[^>]+>", "", m.group(2)).strip() and "![" not in m.group(2) else m.group(2),
                   texte, flags=re.IGNORECASE)
    texte = re.sub(r"</?(div|p|span|a|br|center|h\d|picture|source|details|summary|sup|sub|b|i|em|strong)[^>]*>", "\n", texte,
                   flags=re.IGNORECASE)
    if depot:   # images et liens relatifs -> adresses Hugging Face
        texte = re.sub(r"(!?\[[^\]]*\]\()(?!https?:|#|mailto:)([^)\s]+)", lambda m: f"{m.group(1)}https://huggingface.co/{depot}/resolve/main/{m.group(2).lstrip('./')}", texte)
    texte = _desindenter(texte)
    texte = re.sub(r"\n\s*([•·|])\s*\n", r" \1 ", texte)          # barres de liens « A • B • C » sur une ligne
    texte = re.sub(r"\n{3,}", "\n\n", texte).strip()
    if len(texte) > limite:
        coupe = texte.rfind("\n\n", 0, limite)
        texte = texte[:coupe if coupe > limite // 2 else limite].rstrip() + "\n\n…"
    return texte



# types de couche, ramenés à cinq noms : full_attention (KV cache complet), sliding_attention (KV cache limité à la
# fenêtre), linear_attention (Gated DeltaNet, état fixe), ssm (Mamba, état fixe), conv (convolution courte, LFM2)
_TYPES_COUCHE = {"full_attention": "full_attention", "attention": "full_attention", "global": "full_attention",
                 "sliding_attention": "sliding_attention", "sliding": "sliding_attention", "local": "sliding_attention",
                 "chunked_attention": "sliding_attention",
                 "linear_attention": "linear_attention", "linear": "linear_attention",
                 "mamba": "ssm", "mamba2": "ssm", "ssm": "ssm", "conv": "conv", "shortconv": "conv"}


def disposition_couches(t):
    """Type de chaque couche d'après config.json, ou None si le fichier ne permet pas de le savoir (on ne devine pas).
    Conventions lues : layer_types (Gemma 3, Qwen3-Next, LFM2), sliding_window_pattern (Gemma 2/3),
    layers_block_type (Jamba, Zamba), hybrid_override_pattern (Nemotron-H), attn_layer_period/offset (Jamba),
    full_attention_interval (Qwen3-Next), use_sliding_window (Qwen2)."""
    n = t.get("num_hidden_layers") or t.get("n_layer") or t.get("num_layers")
    if isinstance(t.get("layer_types"), list) and t["layer_types"]:
        return [_TYPES_COUCHE.get(str(x).lower(), str(x).lower()) for x in t["layer_types"]]
    if isinstance(t.get("layers_block_type"), list) and t["layers_block_type"]:
        return [_TYPES_COUCHE.get(str(x).lower(), str(x).lower()) for x in t["layers_block_type"] if str(x).lower() != "mlp"]
    if isinstance(t.get("hybrid_override_pattern"), str):
        return [{"M": "ssm", "*": "full_attention"}[c] for c in t["hybrid_override_pattern"] if c in "M*"]
    if not n:
        return None
    if t.get("full_attention_interval"):
        k = t["full_attention_interval"]
        return ["full_attention" if (i + 1) % k == 0 else "linear_attention" for i in range(n)]
    if t.get("attn_layer_period"):
        k, o = t["attn_layer_period"], t.get("attn_layer_offset", 0)
        return ["full_attention" if i % k == o else "ssm" for i in range(n)]
    fenetre = t.get("sliding_window")
    if fenetre and t.get("sliding_window_pattern"):
        k = t["sliding_window_pattern"]
        return ["full_attention" if (i + 1) % k == 0 else "sliding_attention" for i in range(n)]
    if not fenetre or t.get("use_sliding_window") is False:
        return ["full_attention"] * n
    if t.get("model_type") in ("mistral", "mixtral"):
        return ["sliding_attention"] * n          # Mistral 7B : fenêtre sur toutes les couches
    return None

def cle_modele(x):
    """Même modèle publié par plusieurs auteurs (Qwen, unsloth, bartowski…) : même clé."""
    if x.get("base"):
        return x["base"].split("/", 1)[-1].lower()
    nom = x["depot"].split("/", 1)[-1].lower()
    nom = re.sub(r"[-_.](i1-)?gguf$|^gguf[-_.]", "", nom)
    return re.sub(r"^[a-z0-9]+_(?=[a-z])", "", nom)       # « mistralai_Mistral-Small… » (bartowski)


def regrouper(resultats):
    """Une ligne par modèle, à la place de sa première apparition ; on montre le dépôt le plus téléchargé,
    les autres deviennent ses `copies` (comme la page Hub de Jan)."""
    groupes = {}
    for x in resultats:
        groupes.setdefault(cle_modele(x), []).append(x)
    sortie = []
    for membres in groupes.values():
        tete = max(membres, key=lambda m: m.get("telechargements") or 0)
        tete["copies"] = [{"depot": m["depot"], "auteur": m["auteur"], "telechargements": m.get("telechargements") or 0}
                          for m in sorted(membres, key=lambda m: -(m.get("telechargements") or 0)) if m is not tete]
        sortie.append(tete)
    return sortie


class Catalogue:
    DUREE_CACHE_S = 15 * 60

    def __init__(self, transport=None, jeton_hf=None):
        entetes = {"User-Agent": "edgeslab/0.1"}
        if jeton_hf:
            entetes["Authorization"] = f"Bearer {jeton_hf}"
        self._http = httpx.AsyncClient(transport=transport, timeout=10, follow_redirects=True, headers=entetes)
        self._cache = {}
        self._en_cours = {}

    @property
    def a_jeton_hf(self) -> bool:
        return "Authorization" in self._http.headers

    def definir_jeton_hf(self, jeton):
        """Jeton Hugging Face saisi dans l'interface (None : le retirer)."""
        if jeton:
            self._http.headers["Authorization"] = f"Bearer {jeton}"
        else:
            self._http.headers.pop("Authorization", None)
        self._cache.clear()

    def _lire_cache(self, cle):
        t = self._cache.get(cle)
        if t and time.monotonic() - t[0] < self.DUREE_CACHE_S:
            return t[1]
        return None

    def _garder(self, cle, valeur):
        if len(self._cache) > 800:
            self._cache.pop(next(iter(self._cache)))
        self._cache[cle] = (time.monotonic(), valeur)
        return valeur

    async def _get(self, chemin, params=None, entetes=None, brut=False):
        try:
            r = await self._http.get(f"{URL_HF}{chemin}", params=params, headers=entetes)
        except httpx.TransportError as e:
            raise ErreurCatalogue("Hugging Face injoignable : le PC a-t-il accès à Internet ?", "hors_ligne") from e
        if r.status_code in (401, 403):
            raise ErreurCatalogue("modèle protégé : acceptez sa licence sur Hugging Face", "protege")
        if r.status_code == 404:
            raise ErreurCatalogue("modèle introuvable", "introuvable")
        if r.status_code == 429:
            raise ErreurCatalogue("Hugging Face est saturé : réessayez dans une minute", "sature")
        if r.status_code >= 400:
            raise ErreurCatalogue(f"Hugging Face a répondu {r.status_code}")
        return r if brut else r.json()

    # --- recherche ---------------------------------------------------------------------

    def selection(self, categorie=None):
        return [s for s in SELECTION if not categorie or s.get("categorie") == categorie]

    async def rechercher(self, q="", categorie=None, tri="downloads", limite=30, etiquette=None, libre=False):
        """libre : garder aussi les dépôts sans tâche annoncée (beaucoup de GGUF spécialisés n'en ont pas)."""
        cle = ("recherche", q, categorie, tri, limite, etiquette, libre)
        if (c := self._lire_cache(cle)) is not None:
            return c
        params = [("filter", "gguf"), ("sort", tri), ("direction", "-1"), ("limit", str(limite)),
                  ("expand[]", "downloads"), ("expand[]", "likes"), ("expand[]", "pipeline_tag"),
                  ("expand[]", "gated"), ("expand[]", "lastModified"), ("expand[]", "tags"), ("expand[]", "gguf")]
        if q:
            params.append(("search", q))
        if categorie in CATEGORIES:
            params.append(("pipeline_tag", CATEGORIES[categorie]))
        if etiquette:
            params.append(("filter", etiquette))
        donnees = await self._get("/api/models", params)
        resultats = []
        for m in donnees:
            if (m.get("gguf") or {}).get("architecture") not in (None, *ARCHITECTURES_LLAMA):
                continue
            cat = TACHE_VERS_CATEGORIE.get(m.get("pipeline_tag"))
            if categorie is None and cat is None and not (libre and not m.get("pipeline_tag")):
                continue  # synthèse vocale, diffusion... : pas pour llama.cpp
            tags = m.get("tags") or []
            resultats.append({
                "depot": m["id"], "auteur": m["id"].split("/")[0], "categorie": cat or categorie,
                "telechargements": m.get("downloads", 0), "likes": m.get("likes", 0),
                "protege": bool(m.get("gated")), "modifie": m.get("lastModified"),
                "base": next((t.split(":", 2)[-1] for t in tags if t.startswith("base_model:quantized:")), None),
                "licence": next((t.split(":", 1)[1] for t in tags if t.startswith("license:")), None),
                "etiquettes": [t.lower() for t in tags if ":" not in t],
                **CAP.detecter(m["id"].split("/", 1)[-1], tags, m.get("pipeline_tag"), m.get("gguf")),
            })
        return self._garder(cle, resultats)

    async def explorer(self, q="", tache=None, taille=None, licence=None, langue=None, etiquettes=(), tri="trendingScore",
                       curseur=None, limite=24, capacites=(), parametres=None):
        """Recherche complète, comme sur Hugging Face : tous les dépôts GGUF (ce que llama.cpp sait lire), avec filtres
        de tâche, taille, licence, langue et étiquettes. -> {resultats, suivant} ; `suivant` sert à demander la page d'après."""
        propre = re.compile(r"[A-Za-z0-9._:+-]{1,48}")
        tri = tri if tri in TRIS_EXPLORER else "trendingScore"
        etiquettes_cap, tache_cap = CAP.filtres(capacites)
        etiquettes = [*etiquettes, *etiquettes_cap]
        tache = tache or tache_cap
        params = [("filter", "gguf"), ("sort", tri), ("direction", "-1"), ("limit", str(max(1, min(limite, 50)))),
                  *[("expand[]", x) for x in ("downloads", "likes", "pipeline_tag", "gated", "lastModified", "createdAt", "tags", "gguf")]]
        if q:
            params.append(("search", q[:80]))
        if tache and propre.fullmatch(tache):
            params.append(("pipeline_tag", tache))
        if licence and propre.fullmatch(licence):
            params.append(("filter", f"license:{licence}"))
        if langue and propre.fullmatch(langue):
            params.append(("filter", langue))
        params += [("filter", e) for e in etiquettes if propre.fullmatch(e)]
        if parametres and any(x is not None for x in parametres):
            params.append(("num_parameters", parametres_hf(*parametres)))
        elif taille in TAILLES_EXPLORER:
            bas, haut = TAILLES_EXPLORER[taille]
            params.append(("num_parameters", ",".join(x for x in (bas and f"min:{bas}", haut and f"max:{haut}") if x)))
        if curseur and len(curseur) < 3000 and re.fullmatch(r"[A-Za-z0-9_=%.-]+", curseur):
            params.append(("cursor", curseur))
        cle = ("explorer", tuple(params))
        if (c := self._lire_cache(cle)) is not None:
            return c
        r = await self._get("/api/models", params, brut=True)
        suivant = None
        if m := re.search(r'<([^>]+)>;\s*rel="next"', r.headers.get("link", "")):
            suivant = (parse_qs(urlparse(m.group(1)).query).get("cursor") or [None])[0]
        resultats = []
        for m in r.json():
            if not lancable(m):
                continue      # ASR (parakeet, asr), diffusion… : GGUF pour d'autres programmes que llama.cpp
            tags = m.get("tags") or []
            nom = m["id"].split("/", 1)[-1]
            taille_nom = re.search(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s?([BM])(?![A-Za-z])", nom.replace("-", " ").replace("_", " "), re.I)
            nb_param = float(taille_nom[1]) * (1e9 if taille_nom[2].upper() == "B" else 1e6) if taille_nom else (m.get("gguf") or {}).get("total")
            nb_param = nb_param if nb_param and nb_param >= 1e8 else None    # métadonnée GGUF parfois fausse (bien trop petite)
            # l'en-tête GGUF lu par Hugging Face peut être celui d'un brouillon du dépôt (115 M « paramètres » pour
            # DeepSeek-V4.1-Flash, 763 Md en vrai) ; un tel en-tête n'a pas de context_length : on demande alors le
            # nombre au modèle d'origine (base_model), plus bas.
            douteux = bool(nb_param and not taille_nom and not (m.get("gguf") or {}).get("context_length"))
            resultats.append({
                "depot": m["id"], "auteur": m["id"].split("/")[0], "nom": nom, "tache": m.get("pipeline_tag"),
                "telechargements": m.get("downloads", 0), "likes": m.get("likes", 0), "protege": bool(m.get("gated")),
                "modifie": m.get("lastModified"), "cree": m.get("createdAt"), "nb_param": nb_param,
                "moe": "moe" in tags or bool(re.search(r"-A\d+(\.\d+)?B", nom)),
                "licence": next((t.split(":", 1)[1] for t in tags if t.startswith("license:")), None),
                "base": next((t.split(":", 2)[-1] for t in tags if t.startswith("base_model:quantized:")), None),
                "_douteux": douteux,
                "etiquettes": [t.lower() for t in tags if ":" not in t],
                **CAP.detecter(nom, tags, m.get("pipeline_tag"), m.get("gguf")),
            })
        async def corriger(x):
            if x.pop("_douteux") and x.get("base"):
                n = await self.parametres_origine(x["base"])
                if n:
                    x["nb_param"] = n
        await asyncio.gather(*(corriger(x) for x in resultats))
        return self._garder(cle, {"resultats": resultats, "suivant": suivant})

    async def parametres_origine(self, base):
        """Nombre de paramètres du modèle d'origine (safetensors), gardé en cache ; None si inconnu."""
        cle = ("parametres", base)
        if (c := self._lire_cache(cle)) is not None:
            return c or None
        try:
            n = ((await self._get(f"/api/models/{base}", [("expand[]", "safetensors")])).get("safetensors") or {}).get("total")
        except ErreurCatalogue:
            n = None
        return self._garder(cle, n or 0) or None

    async def avatar(self, auteur):
        """Adresse de l'image de profil d'un auteur (organisation ou utilisateur), ou None."""
        if not re.fullmatch(r"[A-Za-z0-9._-]{1,96}", auteur or ""):
            return None
        cle = ("avatar", auteur)
        if (c := self._lire_cache(cle)) is not None:
            return c or None
        url = ""
        for genre in ("organizations", "users"):
            try:
                url = (await self._get(f"/api/{genre}/{auteur}/avatar")).get("avatarUrl") or ""
            except ErreurCatalogue:
                continue
            if url:
                break
        self._garder(cle, url)
        return url or None

    # --- fiche d'un dépôt --------------------------------------------------------------

    async def fiche(self, depot):
        if not depot_valide(depot):
            raise ErreurCatalogue("nom de dépôt invalide", "introuvable")
        cle = ("fiche", depot)
        if (c := self._lire_cache(cle)) is not None:
            return c
        if depot not in self._en_cours:
            self._en_cours[depot] = asyncio.ensure_future(self._lire_fiche(depot))
        try:
            fiche = await asyncio.shield(self._en_cours[depot])
        finally:
            t = self._en_cours.get(depot)
            if t is not None and t.done():
                del self._en_cours[depot]
        return self._garder(cle, fiche)

    async def _lire_fiche(self, depot):
        infos, arbre = await asyncio.gather(
            self._get(f"/api/models/{depot}", [("expand[]", x) for x in
                                               ("downloads", "likes", "pipeline_tag", "gated", "cardData", "lastModified",
                                                "tags", "author", "gguf")]),
            self._get(f"/api/models/{depot}/tree/main", {"recursive": "true"}),
        )
        versions = versions_depuis_arbre(arbre)
        if not versions:
            raise ErreurCatalogue("ce dépôt ne contient pas de fichier GGUF utilisable", "gguf")
        carte = infos.get("cardData") or {}
        tags = infos.get("tags") or []
        base = carte.get("base_model")
        if isinstance(base, list):
            base = base[0] if base else None
        base = base or next((t.split(":", 2)[-1] for t in tags if t.startswith("base_model:quantized:")), None)

        # la version la plus légère suffit pour lire l'architecture (identique pour toutes)
        legere = versions[0]
        arch, erreur_arch = None, None
        connu = next((s for s in SELECTION if s["depot"] == depot and s.get("architecture")), None)

        async def lire_arch():
            if connu:
                return connu["architecture"]
            return await self.architecture(depot, legere["fichiers"][0], infos.get("gguf"))

        # la description (README) est lue à part (description()) : la fiche et les estimations n'attendent pas
        resultats = await asyncio.gather(lire_arch(), return_exceptions=True)
        if isinstance(resultats[0], ErreurCatalogue):
            erreur_arch = resultats[0].code
        elif isinstance(resultats[0], BaseException):
            raise resultats[0]
        else:
            arch = resultats[0]
        return {
            "depot": depot, "auteur": depot.split("/")[0], "base": base,
            "categorie": categorie_de(depot, infos.get("pipeline_tag")),
            "telechargements": infos.get("downloads", 0), "likes": infos.get("likes", 0),
            "protege": bool(infos.get("gated")), "modifie": infos.get("lastModified"),
            "licence": carte.get("license") or next((t.split(":", 1)[1] for t in tags if t.startswith("license:")), None),
            "langues": carte.get("language") if isinstance(carte.get("language"), list) else
                       ([carte["language"]] if carte.get("language") else []),
            "versions": versions, "architecture": {**arch, "depot": depot} if arch else arch, "erreur_architecture": erreur_arch,
            "vision": bool(legere.get("projecteur")), "etiquettes": tags, "tache": infos.get("pipeline_tag"),
        }

    async def description(self, depot, base):
        cle = ("description", depot)
        if (c := self._lire_cache(cle)) is not None:
            return c or None
        return self._garder(cle, await self._description(depot, base) or {}) or None

    async def infos_hf(self, depot, base):
        """Tout ce que la page Hugging Face montre : dates, bibliothèque, paramètres et précision des poids d'origine,
        datasets, articles arXiv, Spaces, fournisseurs d'inférence, nombre de fine-tunes et de quantifications."""
        cle = ("infos_hf", depot)
        if (c := self._lire_cache(cle)) is not None:
            return c
        champs = [("expand[]", x) for x in ("createdAt", "lastModified", "library_name", "safetensors", "spaces", "cardData",
                                           "tags", "downloads", "downloadsAllTime", "likes", "trendingScore", "usedStorage",
                                           "inferenceProviderMapping", "gated", "pipeline_tag", "author", "sha")]

        async def lire(d):
            try:
                return await self._get(f"/api/models/{d}", champs)
            except ErreurCatalogue:
                return {}

        async def compter(filtre):
            try:
                r = await self._get("/api/models", [("filter", filtre), ("limit", "1000"), ("expand[]", "pipeline_tag")])
                return len(r)
            except ErreurCatalogue:
                return None

        def resume(i):
            if not i:
                return None
            carte = i.get("cardData") or {}
            tags = i.get("tags") or []
            st = i.get("safetensors") or {}
            ds = carte.get("datasets") or [t.split(":", 1)[1] for t in tags if t.startswith("dataset:")]
            return {"id": i.get("id"), "auteur": i.get("author"), "cree": i.get("createdAt"), "modifie": i.get("lastModified"),
                    "bibliotheque": i.get("library_name"), "tache": i.get("pipeline_tag"),
                    "telechargements": i.get("downloads"), "telechargements_total": i.get("downloadsAllTime"),
                    "likes": i.get("likes"), "tendance": i.get("trendingScore"), "stockage": i.get("usedStorage"),
                    "parametres": st.get("total"), "precision": st.get("parameters"),
                    "datasets": ds if isinstance(ds, list) else [ds],
                    "arxiv": [t.split(":", 1)[1] for t in tags if t.startswith("arxiv:")],
                    "spaces": [s if isinstance(s, str) else s.get("id") for s in (i.get("spaces") or [])][:12],
                    "nb_spaces": len(i.get("spaces") or []),
                    "fournisseurs": sorted({p.get("provider") if isinstance(p, dict) else p for p in
                                            (i.get("inferenceProviderMapping") or [])} - {None})
                                    if isinstance(i.get("inferenceProviderMapping"), list)
                                    else sorted((i.get("inferenceProviderMapping") or {}).keys()),
                    "licence": carte.get("license"), "licence_nom": carte.get("license_name"), "licence_lien": carte.get("license_link"),
                    "protege": bool(i.get("gated")), "commit": (i.get("sha") or "")[:7],
                    "regions": [t.split(":", 1)[1] for t in tags if t.startswith("region:")]}

        d, b = await asyncio.gather(lire(depot), lire(base) if base and depot_valide(base) else asyncio.sleep(0, {}))
        racine = base or depot
        arbre = await asyncio.gather(*(compter(f"base_model:{k}:{racine}") for k in ("finetune", "quantized", "adapter", "merge")))
        return self._garder(cle, {"depot": resume(d), "base": resume(b),
                                  "arbre": dict(zip(("finetunes", "quantifications", "adapters", "merges"), arbre))})

    async def _description(self, depot, base):
        """Fiche du modèle d'origine (plus complète), sinon celle du dépôt GGUF."""
        for d in [x for x in (base, depot) if x and depot_valide(x)]:
            try:
                r = await self._get(f"/{d}/raw/main/README.md", brut=True)
            except ErreurCatalogue:
                continue
            texte = _resume_readme(r.text, d)
            if len(texte) > 200:
                return {"source": d, "texte": texte}
        return None

    async def config(self, depot):
        """config.json du modèle d'origine : la disposition des couches (attention complète, linéaire, fenêtre glissante)
        quand le modèle la donne. None si absent."""
        cle = ("config", depot)
        if (c := self._lire_cache(cle)) is not None:
            return c or None
        try:
            r = await self._get(f"/{depot}/resolve/main/config.json", brut=True)
            cfg = r.json()
        except (ErreurCatalogue, ValueError):
            return self._garder(cle, {}) or None
        t = cfg.get("text_config") or cfg
        couches = disposition_couches(t)
        return self._garder(cle, {"couches": couches, "type": t.get("model_type") or cfg.get("model_type"),
                                  "fenetre": t.get("sliding_window"), "mtp": bool(t.get("mtp_num_hidden_layers") or t.get("num_nextn_predict_layers"))})

    async def architecture(self, depot, fichier, resume=None):
        """resume : le champ « gguf » de Hugging Face (architecture, nombre de paramètres). Avec lui, le premier Mo de
        l'en-tête suffit : le reste n'est que le vocabulaire, des dizaines de Mo par modèle."""
        cle = ("arch", depot, fichier)
        if (c := self._lire_cache(cle)) is not None:
            return c
        n = LECTURE_INITIALE
        while True:
            r = await self._get(f"/{depot}/resolve/main/{fichier}", entetes={"Range": f"bytes=0-{n - 1}"}, brut=True)
            octets = r.content
            try:
                meta, complet = gguf.lire_entete(octets)
            except gguf.ErreurGGUF as e:
                raise ErreurCatalogue(str(e), "gguf") from e
            if complet or n >= LECTURE_MAX or len(octets) < n:
                break
            r_ = resume or {}
            if r_.get("total") and r_.get("architecture") == meta.get("general.architecture") \
                    and gguf.architecture_complete(meta) and "tokenizer.ggml.tokens" in meta:
                meta["_nb_param_tenseurs"] = r_["total"]
                break
            n *= 4
        if not gguf.architecture_complete(meta):
            raise ErreurCatalogue("architecture absente de l'en-tête GGUF", "gguf")
        if str(meta.get("general.architecture", "")).lower() in ARCH_AUXILIAIRES:
            raise ErreurCatalogue("fichier auxiliaire (modèle brouillon), pas le modèle lui-même", "gguf")
        return self._garder(cle, gguf.architecture(meta))

    async def fermer(self):
        await self._http.aclose()
