from edgeslab import moteurs as MO
from edgeslab import ssh as S

NANO = {"os": "linux", "architecture": "arm64", "glibc": "2.27", "modele": "NVIDIA Jetson Nano Developer Kit",
        "jetson": {"l4t": "32.7"}, "gpu": {"nom": "NVIDIA Tegra", "cuda": "10.2"}}
PI5 = {"os": "linux", "architecture": "arm64", "glibc": "2.36", "raspberry": True, "modele": "Raspberry Pi 5 Model B",
       "gpu": {"vulkan": True, "vulkan_nom": "broadcom"}}
PC_NVIDIA = {"os": "linux", "architecture": "amd64", "glibc": "2.39", "gpu": {"nom": "RTX 4060", "cuda": "12.9"}}


def test_jetson_nano_rien_de_tout_pret():
    o = {x["variante"]: x for x in MO.options(NANO)}
    assert not o["ubuntu-arm64"]["possible"] and "glibc 2.27" in o["ubuntu-arm64"]["raison"]
    assert not o["ubuntu-cuda-13.5-arm64"]["possible"] and "CUDA 10.2" in o["ubuntu-cuda-13.5-arm64"]["raison"]
    assert MO.conseil(NANO, list(o.values()))   # explique quoi faire
    # llama.cpp compilé sur la Nano : il est proposé et recommandé
    o2 = MO.options({**NANO, "moteur_systeme": "/home/jetson/llama.cpp/build/bin/llama-server"})
    assert [x["variante"] for x in o2 if x["recommande"]] == ["systeme"]


def test_raspberry_pi_5_processeur_recommande():
    o = MO.options(PI5)
    assert {x["variante"] for x in o if x["possible"]} == {"ubuntu-arm64", "ubuntu-vulkan-arm64"}
    assert [x["variante"] for x in o if x["recommande"]] == ["ubuntu-arm64"]


def test_pc_nvidia_cuda_et_bibliotheques():
    o = MO.options(PC_NVIDIA)
    reco = next(x for x in o if x["recommande"])
    assert reco["variante"] == "ubuntu-cuda-12.8-x64"
    assert any(a.startswith("cudart-") for a in reco["archives"])


def test_mac_apple_silicon_metal():
    o = MO.options({"os": "darwin", "architecture": "arm64"})
    assert o[0]["variante"] == "macos-arm64" and o[0]["recommande"]


def test_diagnostic_en_clair():
    d = MO.diagnostic("llama-server: error while loading shared libraries: libgomp.so.1: cannot open shared object file")
    assert d["commande"] == "sudo apt install libgomp1"
    assert "glibc 2.38" in MO.diagnostic("version `GLIBC_2.38' not found")["explication"]


def test_cle_du_pc_bridee():
    cle = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBbxyIlw6WV2XbEb4EFt30oalkBDpNZyfIQI8CTHVxlt edgeslab@pc"
    ligne = S.ligne_autorisee(cle, "/home/pi/.local/bin/edgeslab-agent", "SSH-2.0-OpenSSH_9.2p1")
    assert ligne.startswith("restrict,port-forwarding,") and 'command="/home/pi/.local/bin/edgeslab-agent ssh"' in ligne
    assert 'permitopen="127.0.0.1:5900"' in ligne and ligne.endswith(cle)
    ancien = S.ligne_autorisee(cle, "/x/edgeslab-agent", "SSH-2.0-OpenSSH_6.6")
    assert ancien.startswith("no-pty,") and "restrict" not in ancien


def test_route_reseau_avant_route_appareil():
    from edgeslab.app import app
    chemins = [r.path for r in app.routes if getattr(r, "methods", None) and "GET" in r.methods]
    assert chemins.index("/api/appareils/reseau") < chemins.index("/api/appareils/{id_}")
