# GPU du PC vus par le serveur. L'application de bureau les détecte à chaque ouverture, les donne au conteneur
# (docker-compose.override.yml) et passe son résumé dans EDGESLAB_GPU (nom lisible, marque, nœud de rendu, ce qui
# manque). Ici on vérifie ce que le conteneur a vraiment reçu : un nœud de rendu ouvrable, ou la carte NVIDIA.
import json
import os
from pathlib import Path

DRI = Path("/dev/dri")
SYS_DRM = Path("/sys/class/drm")
NVIDIA = Path("/dev/nvidiactl")
MARQUES = {"0x8086": "intel", "0x1002": "amd", "0x1022": "amd", "0x10de": "nvidia"}


def _lire(p):
    try:
        return Path(p).read_text().strip()
    except OSError:
        return ""


def noeuds_rendu(dri=DRI):
    """Nœuds de rendu du conteneur qu'on peut ouvrir (lecture et écriture)."""
    try:
        noms = sorted(p.name for p in dri.iterdir() if p.name.startswith("renderD"))
    except OSError:
        return []
    return [n for n in noms if os.access(dri / n, os.R_OK | os.W_OK)]


def nvidia_present(chemin=NVIDIA):
    return chemin.exists()


def vulkan_possible(dri=DRI, nvidia=NVIDIA):
    """Un GPU est utilisable par llama.cpp Vulkan : Mesa sur un nœud de rendu, ou le pilote Vulkan NVIDIA."""
    return bool(noeuds_rendu(dri)) or nvidia_present(nvidia)


def etat(env=None, dri=DRI, sys_drm=SYS_DRM, nvidia=NVIDIA):
    """GPU du PC : ce que l'application de bureau a détecté, et si le conteneur l'a bien reçu."""
    env = os.environ if env is None else env
    try:
        bureau = json.loads(env.get("EDGESLAB_GPU") or "{}")
    except ValueError:
        bureau = {}
    ouverts = set(noeuds_rendu(dri))
    gpus = []
    for g in bureau.get("gpus") or []:
        noeud = g.get("noeud")
        recu = noeud in ouverts if noeud and g.get("marque") != "nvidia" else nvidia_present(nvidia)
        gpus.append({"nom": g.get("nom") or "GPU", "marque": g.get("marque") or "autre", "noeud": noeud, "recu": recu})
    # lancé sans l'application de bureau (docker compose à la main) : ce que le conteneur voit quand même
    if not gpus:
        for n in ouverts:
            v = _lire(sys_drm / n / "device" / "vendor")
            gpus.append({"nom": f"{v}:{_lire(sys_drm / n / 'device' / 'device')}", "marque": MARQUES.get(v, "autre"),
                         "noeud": n, "recu": True})
        if nvidia_present(nvidia):
            gpus.append({"nom": "NVIDIA", "marque": "nvidia", "noeud": None, "recu": True})
    return {"gpus": gpus, "detecte_par_bureau": bool(bureau), "manque": bureau.get("manque"),
            "vulkan": vulkan_possible(dri, nvidia)}
