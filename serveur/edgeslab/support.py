# Ce que chaque version de llama.cpp sait lire : architectures (src/llama-arch.cpp) et découpeurs de mots
# (« pre-tokenizer », src/llama-vocab.cpp). Les deux fichiers sources de chaque version sont téléchargés à la
# construction de l'image (Dockerfile) pour les versions connues, et à la demande pour une autre version rencontrée
# sur un appareil : on sait AVANT de lancer, et même avant de télécharger un modèle, si le moteur d'un appareil le
# connaît. Un modèle trop récent pour le moteur échouait sinon au chargement (« unknown pre-tokenizer type: 'qwen4' »),
# après des dizaines de Go de téléchargement.
import os
import re
import urllib.request
from functools import lru_cache
from pathlib import Path

DOSSIER = Path(os.environ.get("EDGESLAB_SUPPORT_LLAMA", "/opt/llama-support"))
# versions téléchargées à la demande (dossier des données, inscriptible) ; désactivé hors de l'image (tests)
CACHE = Path(os.environ.get("EDGESLAB_DONNEES", "donnees")) / "llama-support"
TELECHARGER = os.environ.get("EDGESLAB_SUPPORT_TELECHARGER") == "1"
SOURCE = "https://raw.githubusercontent.com/ggml-org/llama.cpp/{version}/src/{fichier}"

MOTIF_ARCH = re.compile(r'\{\s*LLM_ARCH_[A-Z0-9_]+\s*,\s*"([^"]+)"\s*\}')
MOTIF_PRE = re.compile(r'tokenizer_pre\s*==\s*"([^"]+)"')


def lire(arch_cpp, vocab_cpp):
    """Textes des deux sources -> {"architectures": {...}, "pre": {...}}."""
    return {"architectures": set(MOTIF_ARCH.findall(arch_cpp)), "pre": set(MOTIF_PRE.findall(vocab_cpp)) | {"default"}}


@lru_cache(maxsize=8)
def connus(version):
    """Ce que connaît llama.cpp « b13145 » (ou « 13145 »), ou None si ses sources ne sont pas là."""
    if not version:
        return None
    v = version if str(version).startswith("b") else f"b{version}"
    textes = [_source(v, f) for f in ("llama-arch.cpp", "llama-vocab.cpp")]
    return lire(*textes) if all(textes) else None


def _source(version, fichier):
    for d in (DOSSIER / version, CACHE / version):
        try:
            return (d / fichier).read_text(errors="replace")
        except OSError:
            pass
    if not TELECHARGER or not re.fullmatch(r"b\d+", version):
        return None
    try:
        with urllib.request.urlopen(SOURCE.format(version=version, fichier=fichier), timeout=10) as r:
            texte = r.read().decode(errors="replace")
    except (OSError, ValueError):
        return None
    try:
        (CACHE / version).mkdir(parents=True, exist_ok=True)
        (CACHE / version / fichier).write_text(texte)
    except OSError:
        pass
    return texte


def manque(version, arch):
    """Ce que le moteur de cette version ne connaît pas dans ce modèle : None (connu, ou impossible à dire),
    sinon une phrase."""
    c = connus(version)
    if not c or not arch:
        return None
    nom, pre = arch.get("architecture"), arch.get("pre")
    if nom and nom not in c["architectures"]:
        return f"architecture « {nom} » inconnue de llama.cpp {version}"
    if pre and pre not in c["pre"]:
        return f"découpeur de mots « {pre} » inconnu de llama.cpp {version}"
    return None
