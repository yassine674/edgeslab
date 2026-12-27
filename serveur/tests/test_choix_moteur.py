"""Choix du moteur d'inférence selon la carte, le modèle et le mode (vidéo F18, base moteurs 03)."""
from edgeslab import choix_moteur as CM
from edgeslab import moteurs as MO

NANO = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": {"l4t": "32.6.1"}, "gpu": {"cuda": "10.2"}}
PI3 = {"os": "linux", "architecture": "arm64", "glibc": "2.41", "raspberry": True, "gpu": {"vulkan": True, "vulkan_nom": "asahi"}}
MAC = {"os": "darwin", "architecture": "arm64"}
RTX5090 = {"os": "linux", "architecture": "amd64", "gpu": {"cuda": "13.0", "capacite": "12.0"}}
RTX4090 = {"os": "linux", "architecture": "amd64", "gpu": {"cuda": "12.8", "capacite": "8.9"}}
QWEN3 = {"architecture": {"architecture": "qwen3", "num_kv_heads": 8}}
LFM2 = {"architecture": {"architecture": "lfm2", "num_kv_heads": 8}}


def test_pi3_sans_vulkan_utile():
    assert not MO.vulkan_utile(PI3)
    assert [o["variante"] for o in MO.options(PI3)] == ["ubuntu-arm64"]


def test_mode_normal_sur_les_edges_llama_cpp():
    for m in (NANO, PI3):
        assert CM.choisir([m], QWEN3)["moteur"] == "llama.cpp"


def test_decoupage_distributed_llama_ou_rpc():
    assert CM.choisir([PI3, PI3], QWEN3, "decoupage")["moteur"] == "distributed-llama"
    assert CM.choisir([PI3, PI3, PI3, PI3], QWEN3, "decoupage")["moteur"] == "distributed-llama"
    rpc = CM.choisir([PI3, PI3, PI3], QWEN3, "decoupage")                           # 3 n'est pas une puissance de 2
    assert rpc["moteur"] == "llama.cpp-rpc" and "1, 2, 4" in rpc["ecartes"][0]["raison"]
    assert CM.choisir([NANO, PI3], LFM2, "decoupage")["moteur"] == "llama.cpp-rpc"   # architecture non lue
    peu_kv = {"architecture": {"architecture": "qwen3", "num_kv_heads": 2}}
    assert CM.choisir([PI3] * 4, peu_kv, "decoupage")["moteur"] == "llama.cpp-rpc"   # 4 cartes pour 2 têtes KV


def test_trop_gros_strata_seulement_ou_il_tourne():
    moe = {**QWEN3, "moe": True}
    assert CM.choisir([RTX4090], moe, "streaming")["moteur"] == "strata"
    assert CM.choisir([MAC], moe, "streaming")["moteur"] == "strata"
    assert CM.choisir([NANO], moe, "streaming")["moteur"] == "llama.cpp"
    assert CM.choisir([RTX4090], QWEN3, "streaming")["moteur"] == "llama.cpp"        # dense : pas d'experts à lire


def test_materiel_dedie_et_plusieurs_utilisateurs():
    assert CM.choisir([RTX5090], QWEN3)["moteur"] == "basalt"
    assert CM.choisir([MAC], {**QWEN3, "mlx": True})["moteur"] == "mlx"
    assert CM.choisir([RTX4090], QWEN3, utilisateurs=4)["moteur"] == "vllm"
    nano = CM.choisir([NANO], QWEN3, utilisateurs=4)
    assert nano["moteur"] == "llama.cpp" and "7.5" in nano["ecartes"][0]["raison"]


def test_moteur_pas_encore_integre_annonce_son_repli():
    d = CM.choisir([PI3, PI3], QWEN3, "decoupage")
    assert d["integre"] is False and d["repli"] == "llama.cpp-rpc"
