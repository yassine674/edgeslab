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


def test_distributed_llama_integre_pour_le_decoupage():
    d = CM.choisir([PI3, PI3], QWEN3, "decoupage")
    assert d["moteur"] == "distributed-llama" and d["integre"] is True and d["repli"] is None
    r = CM.remplacer(d, "llama.cpp-rpc", "mesuré plus rapide")
    assert r["moteur"] == "llama.cpp-rpc" and r["ecartes"][-1]["moteur"] == "distributed-llama"


def test_decoupage_choisi_par_la_mesure():
    from edgeslab import moteurs as MO
    v = lambda m, e: {"moteur": m, "ecriture": e, "reparti": 1}
    d, r = f"{MO.DLLAMA}:{MO.DLLAMA_VERSION}", "groupe-arm64-b13743:b13743"
    assert MO.choix_decoupage([], True)[0] == "dllama"                       # premier essai
    assert MO.choix_decoupage([v(d, 5)] * 3, True)[0] == "rpc"               # puis le RPC, pour comparer
    assert MO.choix_decoupage([v(d, 5)] * 3 + [v(r, 3)] * 3, True)[0] == "dllama"
    assert MO.choix_decoupage([v(d, 2)] * 3 + [v(r, 3)] * 3, True)[0] == "rpc"
    assert MO.choix_decoupage([], False) == ("rpc", None)                     # modèle sans version distributed-llama


def test_decoupage_trois_moteurs_mesures():
    from edgeslab import moteurs as MO
    v = lambda m, e: {"moteur": m, "ecriture": e, "reparti": 1}
    p, d, r = f"{MO.PRIMA}:{MO.PRIMA_VERSION}", f"{MO.DLLAMA}:{MO.DLLAMA_VERSION}", "groupe-arm64-b13743:b13743"
    assert MO.choix_decoupage([], True, True)[0] == "prima"                   # prima.cpp essayé d'abord
    assert MO.choix_decoupage([v(p, 15)] * 3, True, True)[0] == "dllama"      # puis distributed-llama
    assert MO.choix_decoupage([v(p, 15)] * 3 + [v(d, 3)] * 3, True, True)[0] == "rpc"
    g, raison = MO.choix_decoupage([v(p, 15.3)] * 3 + [v(d, 3.4)] * 3 + [v(r, 7.1)] * 3, True, True)
    assert g == "prima" and "15.3" in raison and "7.1" in raison
    assert MO.choix_decoupage([v(p, 2)] * 3 + [v(r, 7)] * 3, False, True)[0] == "rpc"
    assert MO.choix_decoupage([v(r, 7)] * 3, False, True)[0] == "prima"     # dllama impossible, prima pas mesuré
    assert MO.cle_decoupage(p) == "prima" and MO.moteur_de(MO.PRIMA) == "prima.cpp"


def test_arguments_anneau_prima():
    from edgeslab import moteurs as MO
    ips = ["192.168.1.99", "192.168.1.1"]
    tete = MO.arguments_prima("{MODELES}/m.gguf", 0, ips, [20, 10], 4, 2048)
    assert tete[tete.index("--next") + 1] == "192.168.1.1" and tete[tete.index("-lw") + 1] == "20,10"
    assert tete[tete.index("--host") + 1] == "127.0.0.1" and "--port" in tete
    aide = MO.arguments_prima("{MODELES}/m.gguf", 1, ips, [20, 10], 4)
    assert aide[aide.index("--next") + 1] == "192.168.1.99" and aide[aide.index("--master") + 1] == "192.168.1.99"
    assert "-lw" not in aide and "--port" not in aide
    assert aide[aide.index("--data-port") + 1] == str(MO.PORT_PRIMA_DONNEES)


def test_prima_possible():
    from edgeslab import choix_moteur as CM
    arm = {"os": "linux", "architecture": "arm64"}
    assert CM.prima_possible([arm, arm], "llama")[0] and CM.prima_possible([arm, arm], "qwen2")[0]
    assert not CM.prima_possible([arm, arm], "qwen3")[0]
    assert not CM.prima_possible([arm, {"os": "linux", "architecture": "amd64"}], "llama")[0]


def test_modele_dllama_par_le_nom():
    from edgeslab import moteurs as MO
    assert MO.modele_dllama({"depot": "unsloth/Qwen3-0.6B-GGUF"})[1] == "dllama_model_qwen3_0.6b_q40.m"
    assert MO.modele_dllama({"depot": "bartowski/Llama-3.2-1B-Instruct-GGUF"})[0].endswith("Llama-3_2-1B-Q40-Instruct-Distributed-Llama")
    assert MO.modele_dllama({"depot": "bartowski/SmolLM2-135M-Instruct-GGUF"}) is None
    args = MO.arguments_dllama("{MODELES}/a.m", "{MODELES}/a.t", ["10.0.0.2:9999"], 4, 2048)
    assert args[args.index("--workers") + 1] == "10.0.0.2:9999" and args[args.index("--host") + 1] == "127.0.0.1"


def test_tetes_kv_divisibles_par_le_nombre_de_cartes():
    d = CM.choisir([PI3, PI3], {"architecture": {"architecture": "llama", "num_kv_heads": 3}}, "decoupage")
    assert d["moteur"] == "llama.cpp-rpc" and "3 têtes KV" in d["ecartes"][0]["raison"]


def test_tableau_tous_les_moteurs_et_combinaison():
    nano = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": True,
            "gpu": {"cuda": "10.2", "vulkan": True, "vulkan_nom": "NVIDIA Tegra X1 (nvgpu)"},
            "processeur": {"instructions": ["NEON"]}}
    m = "a/SmolLM2-GGUF:Q4_0"
    v = ([{"modele": m, "ecriture": 24, "moteur": f"{MO.JETSON_CUDA10}:b5050"} for _ in range(3)]
         + [{"modele": m, "ecriture": 30, "moteur": f"{MO.GROUPE}:b13743"} for _ in range(3)]
         + [{"modele": m, "ecriture": 36, "moteur": f"{MO.GROUPE_VULKAN}:b13743"} for _ in range(3)]
         + [{"modele": m, "ecriture": 5.4, "reparti": 1, "moteur": f"{MO.GROUPE}:b13743"} for _ in range(3)]
         + [{"modele": m, "ecriture": 3.4, "reparti": 1, "moteur": f"{MO.DLLAMA}:v0.17.3"} for _ in range(3)])
    t = CM.tableau(nano, MO.JETSON_CUDA10, v)
    par = {l["cle"] + "|" + (l["variante"] or ""): l for l in t["moteurs"]}
    assert par[f"llama.cpp|{MO.JETSON_CUDA10}"]["etat"] == "en_service"
    assert par[f"llama.cpp|{MO.GROUPE}"]["mesures"][0]["tokens_s"] == 30
    vk = par[f"llama.cpp|{MO.GROUPE_VULKAN}"]
    assert vk["mesures"][0]["tokens_s"] == 36 and vk["mesures"][0]["retenu"]
    assert par["strata|"]["etat"] == "impossible" and "Jetson" in par["strata|"]["raison"]
    assert par[f"mistral.rs|{MO.variante_mistralrs('arm64')}"]["etat"] == "impossible"
    assert {l["cle"] for l in t["moteurs"]} >= {"basalt", "mlx", "splash", "omlx", "vllm", "distributed-llama", "llama.cpp-rpc"}
    modes = {c["mode"]: c for c in t["combinaison"]}
    assert set(modes) == {"normal", "streaming", "decoupage", "equilibrage", "plusieurs"}
    assert "Vulkan" in modes["normal"]["nom"]
    # prima.cpp n'a pas encore ses mesures sur cette carte : il est essayé contre le RPC déjà mesuré
    assert modes["decoupage"]["moteur"] == "prima.cpp" and "essai mesuré de prima.cpp" in modes["decoupage"]["raison"]
    assert par[f"prima.cpp|{MO.PRIMA}"]["etat"] == "possible"
