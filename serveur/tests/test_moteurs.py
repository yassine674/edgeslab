from edgeslab import moteurs as MO
from edgeslab import ssh as S

NANO = {"os": "linux", "architecture": "arm64", "glibc": "2.27", "modele": "NVIDIA Jetson Nano Developer Kit",
        "jetson": {"l4t": "32.7"}, "gpu": {"nom": "NVIDIA Tegra", "cuda": "10.2"}}
PI5 = {"os": "linux", "architecture": "arm64", "glibc": "2.36", "raspberry": True, "modele": "Raspberry Pi 5 Model B",
       "gpu": {"vulkan": True, "vulkan_nom": "broadcom"}}
PC_NVIDIA = {"os": "linux", "architecture": "amd64", "glibc": "2.39", "gpu": {"nom": "RTX 4060", "cuda": "12.9"}}


def test_jetson_nano_gpu_avec_cuda_10():
    o = {x["variante"]: x for x in MO.options(NANO)}
    # les versions officielles ne démarrent pas, et on dit pourquoi
    assert not o["ubuntu-arm64"]["possible"] and "glibc 2.27" in o["ubuntu-arm64"]["raison"]
    assert not o["ubuntu-cuda-13.5-arm64"]["possible"] and "CUDA 10.2" in o["ubuntu-cuda-13.5-arm64"]["raison"]
    # la version compilée pour CUDA 10.2 est proposée et recommandée : le GPU sert
    j = o[MO.JETSON_CUDA10]
    assert j["possible"] and j["recommande"] and j["acceleration"] == "cuda" and j["compat"] == "b5050"
    assert MO.archives(MO.JETSON_CUDA10) == [f"{MO.JETSON_CUDA10}.tar.gz"]
    # même sous Ubuntu 20.04 (glibc 2.31, comme la Jetson du stage)
    assert {x["variante"]: x for x in MO.options({**NANO, "glibc": "2.31"})}[MO.JETSON_CUDA10]["recommande"]


def test_arguments_ancienne_version():
    from edgeslab.optimisation import arguments_llama
    r = {"contexte": 4096, "type_k": "f16", "type_v": "f16", "micro_lot": 512, "threads": 4, "couches_gpu": 99, "flash": False}
    assert "-fa" not in arguments_llama(r, "m.gguf", compat="b5050")
    assert arguments_llama({**r, "flash": True}, "m.gguf", compat="b5050").count("on") == 0
    a = arguments_llama(r, "m.gguf")
    assert a[a.index("-fa") + 1] == "auto"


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



def test_nano_vulkan_recent():
    """Jetson Nano (glibc 2.31, CUDA 10.2, Vulkan 1.2) : le llama.cpp récent Vulkan compilé par EdgesLab est possible
    et devient un candidat mesuré, à côté du CUDA b5050 et du processeur récent."""
    nano = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": True,
            "gpu": {"cuda": "10.2", "vulkan": True, "vulkan_nom": "NVIDIA Tegra X1 (nvgpu)"}}
    o = {x["variante"]: x for x in MO.options(nano)}
    assert o[MO.GROUPE_VULKAN]["possible"] and o[MO.GROUPE_VULKAN]["acceleration"] == "vulkan"
    assert "ubuntu-vulkan-arm64" not in o
    assert MO.archives(MO.GROUPE_VULKAN) == [f"{MO.GROUPE_VULKAN}.tar.gz"]
    assert MO.GROUPE_VULKAN in MO.candidats(nano, MO.JETSON_CUDA10, True)
