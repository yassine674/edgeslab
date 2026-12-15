# connaissances sur les cartes : bande passante mémoire (le facteur qui limite la vitesse
# d'écriture d'un LLM) et accélération utilisable par llama.cpp.
#
# Les bandes passantes sont THÉORIQUES (fiches techniques) : le "rendement" mesuré sur chaque
# appareil corrige ensuite l'écart avec la réalité.
import re

# (motif sur le nom de la carte lu dans /proc/device-tree/model, nom court, Go/s, type de mémoire)
CARTES = [
    (r"Raspberry Pi 5", "Raspberry Pi 5", 17.1, "LPDDR4X"),
    (r"Raspberry Pi 4|Raspberry Pi 400|Compute Module 4", "Raspberry Pi 4", 12.8, "LPDDR4"),
    (r"Raspberry Pi 3", "Raspberry Pi 3", 3.6, "LPDDR2"),
    (r"Raspberry Pi Zero 2", "Raspberry Pi Zero 2", 3.6, "LPDDR2"),
    (r"Orin AGX|AGX Orin", "Jetson AGX Orin", 204.8, "LPDDR5"),
    (r"Orin NX", "Jetson Orin NX", 102.4, "LPDDR5"),
    (r"Orin Nano", "Jetson Orin Nano", 68.0, "LPDDR5"),
    (r"Xavier NX", "Jetson Xavier NX", 59.7, "LPDDR4X"),
    (r"AGX Xavier|Jetson-AGX", "Jetson AGX Xavier", 136.5, "LPDDR4X"),
    (r"Jetson Nano|NVIDIA Jetson Nano|p3450|p3541", "Jetson Nano", 25.6, "LPDDR4"),
    (r"Jetson TX2", "Jetson TX2", 59.7, "LPDDR4"),
    (r"Rock ?5|RK3588", "RK3588", 34.0, "LPDDR4X"),
    (r"Orange Pi 5", "Orange Pi 5", 34.0, "LPDDR4X"),
]

# Mac (puce Apple) : bande passante selon la puce
PUCES_APPLE = [
    (r"M4 Max", 546), (r"M4 Pro", 273), (r"M4", 120), (r"M3 Max", 400), (r"M3 Pro", 150), (r"M3", 100),
    (r"M2 Ultra", 800), (r"M2 Max", 400), (r"M2 Pro", 200), (r"M2", 100), (r"M1 Ultra", 800),
    (r"M1 Max", 400), (r"M1 Pro", 200), (r"M1", 68),
]

# famille d'appareil -> icône et libellé de l'interface
FAMILLES = ("raspberry", "jetson", "pro", "portable", "mac", "telephone", "sbc", "pc")

# stations IA compactes (« edge pro ») : DGX Spark (GB10), Mac Studio / Mac mini, Ryzen AI Max
PRO = r"DGX Spark|GB10|Grace|Mac ?Studio|Mac ?mini|Mac\d+,\d+|AI Max|Strix Halo"
# types de boîtier DMI d'un portable (SMBIOS) : portable, notebook, sous-notebook, convertible, détachable...
CHASSIS_PORTABLE = {"8", "9", "10", "14", "30", "31", "32"}


def identifier(materiel):
    """Rapport de détection de l'agent -> fiche enrichie (nom court, famille, bande passante)."""
    modele = materiel.get("modele") or ""
    fiche = {"nom_carte": modele or materiel.get("processeur") or "Appareil", "famille": "sbc",
             "bande_passante_go_s": None, "type_memoire": None, "source_bande_passante": None}
    for motif, nom, bp, mem in CARTES:
        if re.search(motif, modele, re.IGNORECASE):
            fiche.update(nom_carte=nom, bande_passante_go_s=bp, type_memoire=mem, source_bande_passante="fiche")
            fiche["famille"] = "jetson" if "Jetson" in nom else ("raspberry" if "Raspberry" in nom else "sbc")
            break
    if materiel.get("os") == "darwin":
        fiche["famille"] = "mac"
        puce = materiel.get("processeur") or ""
        for motif, bp in PUCES_APPLE:
            if re.search(motif, puce):
                fiche.update(bande_passante_go_s=bp, type_memoire="unifiée", source_bande_passante="fiche")
                break
    if fiche["source_bande_passante"] is None and materiel.get("os") == "linux" and materiel.get("architecture") == "amd64":
        fiche["famille"] = "pc"
    if re.search(PRO, f"{modele} {materiel.get('processeur') or ''}", re.IGNORECASE):
        fiche["famille"] = "pro"
    elif fiche["famille"] in ("pc", "mac") and (materiel.get("batterie") or str(materiel.get("chassis") or "") in CHASSIS_PORTABLE
                                               or re.search(r"MacBook", modele)):
        fiche["famille"] = "portable"
    if materiel.get("os") == "android":
        fiche["famille"] = "telephone"
    return fiche


def acceleration(materiel):
    """Accélération que llama.cpp peut utiliser : cuda, vulkan, metal, ou cpu (processeur seul)."""
    gpu = materiel.get("gpu") or {}
    if materiel.get("os") == "darwin":
        return "metal"
    if gpu.get("cuda"):
        return "cuda"
    if gpu.get("vulkan"):
        return "vulkan"
    return "cpu"


def memoire_unifiee(materiel):
    # Jetson, Mac, Raspberry Pi : le GPU (s'il y en a un) partage la RAM du processeur
    gpu = materiel.get("gpu") or {}
    return not gpu.get("vram_octets")
