# Choix du moteur d'inférence (llama.cpp) pour un appareil, d'après le matériel détecté.
#
# Pour chaque version possible, on dit si elle peut marcher et pourquoi. Les versions toutes
# prêtes viennent des publications officielles de llama.cpp ; elles ont des exigences
# (glibc, version de CUDA). Le choix n'est qu'une proposition : à l'installation, le moteur
# est ESSAYÉ sur l'appareil (llama-server --version), et refusé s'il ne démarre pas.
import re

from .stock import VERSION_LLAMA

GLIBC_MIN = (2, 35)            # versions Linux toutes prêtes de llama.cpp (Ubuntu 22.04)
CUDA_MIN = {"x64": (12, 8), "arm64": (13, 5)}


def _version(texte):
    v = tuple(int(x) for x in re.findall(r"\d+", texte or "")[:2])
    return v if len(v) == 2 else None


def _texte(v):
    return ".".join(map(str, v))


def archives(variante):
    """Archives à envoyer pour une version toute prête (CUDA : moteur + bibliothèques CUDA)."""
    noms = [f"llama-{VERSION_LLAMA}-bin-{variante}.tar.gz"]
    if "-cuda-" in variante:
        noms.append(f"cudart-llama-{VERSION_LLAMA}-bin-{variante}.tar.gz")
    return noms


def options(materiel):
    """Liste des moteurs pour cet appareil : [{variante, acceleration, titre, possible, raison, recommande}]."""
    os_, arch = materiel.get("os"), materiel.get("architecture")
    gpu = materiel.get("gpu") or {}
    glibc = _version(materiel.get("glibc"))
    cuda = _version(gpu.get("cuda"))
    raspberry = bool(materiel.get("raspberry"))
    r = []

    def ajouter(variante, acceleration, titre, possible, raison, detail=None):
        r.append({"variante": variante, "acceleration": acceleration, "titre": titre, "possible": possible,
                  "raison": raison, "detail": detail, "recommande": False,
                  "archives": archives(variante) if variante != "systeme" else []})

    if os_ == "darwin":
        if arch == "arm64":
            ajouter("macos-arm64", "metal", "llama.cpp Metal (GPU Apple)", True, "version toute prête pour Mac Apple Silicon")
        else:
            ajouter("macos-x64", "cpu", "llama.cpp processeur", True, "version toute prête pour Mac Intel")
    elif os_ == "linux" and arch in ("arm64", "amd64"):
        a = "arm64" if arch == "arm64" else "x64"
        glibc_ok = glibc is not None and glibc >= GLIBC_MIN
        trop_vieux = (f"système trop ancien : glibc {_texte(glibc) if glibc else 'inconnue'}, "
                      f"il faut {_texte(GLIBC_MIN)} ou plus (Ubuntu 22.04, Raspberry Pi OS 12, JetPack 6)")
        # GPU NVIDIA (CUDA)
        if cuda or materiel.get("jetson"):
            minimum = CUDA_MIN[a]
            if cuda and cuda >= minimum and glibc_ok:
                ajouter(f"ubuntu-cuda-{_texte((13, 5) if cuda >= (13, 5) else minimum)}-{a}", "cuda",
                        "llama.cpp CUDA (GPU NVIDIA)", True, f"CUDA {_texte(cuda)} détecté")
            else:
                raison = (f"CUDA {_texte(cuda) if cuda else 'introuvable'} : la version toute prête demande CUDA "
                          f"{_texte(minimum)} ou plus") if not (cuda and cuda >= minimum) else trop_vieux
                ajouter(f"ubuntu-cuda-{_texte(minimum)}-{a}", "cuda", "llama.cpp CUDA (GPU NVIDIA)", False, raison)
        # GPU Vulkan (Raspberry Pi 4/5, Mali, AMD, Intel)
        if gpu.get("vulkan"):
            nom = gpu.get("vulkan_nom") or "GPU"
            detail = None if gpu.get("vulkan_verifie") else "pilote détecté sans vulkaninfo : sera confirmé à l'essai"
            if raspberry:
                detail = ((detail + " ; ") if detail else "") + "sur Raspberry Pi, le GPU n'est pas forcément plus rapide que le processeur : à comparer avec un test"
            ajouter(f"ubuntu-vulkan-{a}", "vulkan", f"llama.cpp Vulkan ({nom})", glibc_ok,
                    f"GPU Vulkan détecté : {nom}" if glibc_ok else trop_vieux, detail)
        # processeur seul
        ajouter(f"ubuntu-{a}", "cpu", "llama.cpp processeur", glibc_ok,
                "version toute prête, marche sur tout appareil " + ("arm64" if a == "arm64" else "x86-64")
                if glibc_ok else trop_vieux)
    # llama.cpp déjà présent sur l'appareil (compilé sur place)
    if materiel.get("moteur_systeme"):
        ajouter("systeme", None, "llama.cpp déjà installé sur l'appareil", True,
                f"trouvé : {materiel['moteur_systeme']}", "son accélération (CUDA, Vulkan...) est lue à l'essai")

    # recommandation : le plus rapide parmi ce qui peut marcher
    ordre = {"cuda": 0, "metal": 0, None: 1, "vulkan": 3 if raspberry else 2, "cpu": 2 if raspberry else 3}
    possibles = sorted((o for o in r if o["possible"]), key=lambda o: ordre.get(o["acceleration"], 4))
    if possibles:
        possibles[0]["recommande"] = True
    return r


def conseil(materiel, liste):
    """Phrase à afficher quand rien ne peut marcher tel quel."""
    if any(o["possible"] for o in liste):
        return None
    if materiel.get("os") == "linux" and materiel.get("architecture") == "arm":
        return "Système 32 bits : aucune version toute prête. Installez un système 64 bits, ou compilez llama.cpp sur l'appareil."
    return ("Aucune version toute prête de llama.cpp ne peut démarrer sur ce système. Compilez llama.cpp sur l'appareil "
            "(dans ~/llama.cpp) : EdgesLab le détectera et le proposera ici.")


def acceleration_lue(sortie):
    """Accélération d'un llama.cpp d'après « llama-server --list-devices »."""
    s = (sortie or "").lower()
    for motif, accel in (("cuda", "cuda"), ("metal", "metal"), ("vulkan", "vulkan")):
        if motif in s:
            return accel
    return "cpu"


# erreurs fréquentes quand un moteur ne démarre pas, et quoi faire
DIAGNOSTICS = [
    (r"GLIBC_(\d+\.\d+)' not found", "système trop ancien : cette version demande la glibc {0}",
     None),
    (r"libgomp\.so", "il manque la bibliothèque OpenMP (libgomp), utilisée par llama.cpp",
     "sudo apt install libgomp1"),
    (r"libvulkan\.so", "il manque la bibliothèque Vulkan", "sudo apt install libvulkan1 mesa-vulkan-drivers"),
    (r"libcuda\.so|CUDA driver version is insufficient", "pilote NVIDIA absent ou trop ancien pour cette version de CUDA",
     None),
    (r"libstdc\+\+\.so\.6: version `GLIBCXX", "bibliothèque C++ du système trop ancienne", None),
    (r"error while loading shared libraries: (\S+)", "bibliothèque manquante : {0}", None),
    (r"Exec format error|cannot execute binary file", "ce moteur n'est pas fait pour ce processeur", None),
]


def diagnostic(sortie):
    """Explique en clair pourquoi un moteur ne démarre pas : {explication, commande}."""
    for motif, explication, commande in DIAGNOSTICS:
        if m := re.search(motif, sortie or ""):
            return {"explication": explication.format(*m.groups()), "commande": commande}
    return None
