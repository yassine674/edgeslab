# tests des calculs (sans réseau, sans appareil) : en-tête GGUF, estimation, optimisation.
import json
import struct
from pathlib import Path

from edgeslab import estimation as E
from edgeslab import gguf
from edgeslab import optimisation as O
from edgeslab.catalogue import quant_depuis_fichier, versions_depuis_arbre

SELECTION = {s["depot"]: s for s in json.loads((Path(__file__).parents[1] / "edgeslab" / "donnees" / "selection.json").read_text())}
GIO = 1024 ** 3
MIO = 1024 ** 2


def _chaine(s):
    b = s.encode()
    return struct.pack("<Q", len(b)) + b


def _gguf_minimal():
    meta = [("general.architecture", 8, _chaine("llama")), ("llama.block_count", 4, struct.pack("<I", 2)),
            ("llama.attention.head_count", 4, struct.pack("<I", 4)), ("llama.context_length", 4, struct.pack("<I", 2048)),
            ("llama.embedding_length", 4, struct.pack("<I", 64)), ("general.file_type", 4, struct.pack("<I", 15))]
    tenseurs = [("a", [64, 100]), ("b", [64, 64])]
    o = b"GGUF" + struct.pack("<I", 3) + struct.pack("<Q", len(tenseurs)) + struct.pack("<Q", len(meta))
    for cle, typ, val in meta:
        o += _chaine(cle) + struct.pack("<I", typ) + val
    for nom, dims in tenseurs:
        o += _chaine(nom) + struct.pack("<I", len(dims)) + b"".join(struct.pack("<Q", d) for d in dims)
        o += struct.pack("<I", 0) + struct.pack("<Q", 0)
    return o


def test_entete_gguf_et_parametres_exacts():
    meta, complet = gguf.lire_entete(_gguf_minimal())
    assert complet
    a = gguf.architecture(meta)
    assert a["num_layers"] == 2 and a["num_kv_heads"] == 4 and a["head_dim"] == 16
    assert a["nb_param"] == 64 * 100 + 64 * 64  # compté sur la liste des tenseurs
    assert a["format"] == "Q4_K_M"


def test_entete_coupe_ne_plante_pas():
    meta, complet = gguf.lire_entete(_gguf_minimal()[:40])
    assert not complet


def test_cache_kv_llama3_8b():
    # 2 x 32 couches x 8 têtes KV x 128 x 8192 tokens x 2 octets = 1 Gio (formule de llm_modelfit)
    arch = {"num_layers": 32, "num_kv_heads": 8, "head_dim": 128}
    assert E.cache_kv(arch, 8192) == 1 * GIO
    assert abs(E.cache_kv(arch, 8192, "q8_0", "q8_0") - GIO * 34 / 64) < 1


def test_fenetre_glissante_gemma3():
    arch = {"architecture": "gemma3", "num_layers": 18, "num_kv_heads": 1, "head_dim": 256, "sliding_window": 512}
    plein = {**arch, "architecture": "llama"}
    assert E.cache_kv(arch, 32768) < E.cache_kv(plein, 32768) / 4


def test_formats_arm_obsoletes_exclus():
    fichiers = [{"type": "file", "path": "m-Q4_0_4_4.gguf", "size": 1}, {"type": "file", "path": "m-Q4_K_M.gguf", "size": 2},
                {"type": "file", "path": "mmproj-m-f16.gguf", "size": 3}]
    v = versions_depuis_arbre(fichiers)
    assert [x["format"] for x in v] == ["Q4_K_M"]
    assert v[0]["projecteur_octets"] == 3
    assert quant_depuis_fichier("dossier/Llama-3.2-1B-Instruct-Q4_K_M.gguf") == ("Q4_K_M", None)


def _versions(depot):
    return [dict(v, exacte=True) for v in SELECTION[depot]["versions"]]


def test_pi3_trop_petit_pour_qwen_05b_mais_gemma_270m_tient():
    pi3 = {"ram_totale": 905 * MIO, "ram_disponible": 600 * MIO, "acceleration": "cpu", "coeurs": 4, "bande_passante_go_s": 3.6}
    q = SELECTION["Qwen/Qwen2.5-0.5B-Instruct-GGUF"]
    r = O.proposer(q["architecture"], _versions(q["depot"]), pi3, "equilibre", 4096)
    assert r["proposition"] is None or r["proposition"]["verdict"] != "ok"
    g = SELECTION["ggml-org/gemma-3-270m-it-GGUF"]
    r = O.proposer(g["architecture"], _versions(g["depot"]), pi3, "memoire", 2048)
    assert r["proposition"] is not None


def test_jetson_toutes_les_couches_sur_le_gpu_et_cache_q8():
    nano = {"ram_totale": int(3.9 * GIO), "ram_disponible": int(3.0 * GIO), "acceleration": "cuda", "coeurs": 4,
            "bande_passante_go_s": 25.6}
    s = SELECTION["bartowski/Llama-3.2-1B-Instruct-GGUF"]
    r = O.proposer(s["architecture"], _versions(s["depot"]), nano, "rapide", 4096)
    p = r["proposition"]
    assert p["couches_gpu"] == s["architecture"]["num_layers"] + 1
    assert p["type_k"] == "q8_0"
    assert E.BITS_PAR_POIDS[p["format"]] >= O.BITS_PLANCHER


def test_threads_egaux_aux_coeurs_physiques_sur_processeur():
    pc = {"ram_totale": 16 * GIO, "ram_disponible": 9 * GIO, "acceleration": "cpu", "coeurs": 4}
    s = SELECTION["Qwen/Qwen2.5-0.5B-Instruct-GGUF"]
    p = O.proposer(s["architecture"], _versions(s["depot"]), pc, "rapide", 4096)["proposition"]
    assert p["threads"] == 4 and p["couches_gpu"] == 0


def test_imposer_un_format_est_respecte():
    nano = {"ram_totale": int(3.9 * GIO), "ram_disponible": int(3.0 * GIO), "acceleration": "cuda", "coeurs": 4,
            "bande_passante_go_s": 25.6}
    s = SELECTION["bartowski/Llama-3.2-1B-Instruct-GGUF"]
    p = O.proposer(s["architecture"], _versions(s["depot"]), nano, "equilibre", 4096, imposer={"format": "Q8_0"})["proposition"]
    assert p["format"] == "Q8_0"


def test_arguments_llama():
    p = {"contexte": 4096, "type_k": "q8_0", "type_v": "q8_0", "micro_lot": 256, "threads": 4, "couches_gpu": 99, "flash": True}
    args = O.arguments_llama(p, "/m.gguf")
    assert args[args.index("-ctk") + 1] == "q8_0" and args[args.index("-fa") + 1] == "on" and args[args.index("-ub") + 1] == "256"


def test_entete_coupe_garde_la_taille_du_vocabulaire():
    """Le début de l'en-tête suffit : la taille du vocabulaire est annoncée avant ses mots."""
    def chaine(s):
        return struct.pack("<Q", len(s)) + s.encode()

    octets = b"GGUF" + struct.pack("<IQQ", 3, 1, 2) + chaine("general.architecture") + struct.pack("<I", 8) + chaine("llama")
    octets += chaine("tokenizer.ggml.tokens") + struct.pack("<IIQ", 9, 8, 32000) + chaine("a") * 10
    meta, complet = gguf.lire_entete(octets)
    assert not complet
    assert meta["tokenizer.ggml.tokens"] == {"taille": 32000}


def test_fichier_auxiliaire_n_est_pas_une_version():
    # le brouillon « dflash » d'un modèle n'est pas lisible seul : il ne doit pas passer pour le modèle
    assert quant_depuis_fichier("dflash-Qwen4-35B-A3B-Q4_K_M.gguf") is None
    assert quant_depuis_fichier("dspark-Inkling-2-Mini-Q8_0.gguf") is None
    assert quant_depuis_fichier("dspark/dspark-Inkling-2-Mini-BF16.gguf") is None
    assert quant_depuis_fichier("Qwen4-35B-A3B-draft-Q8_0.gguf") is None
    assert quant_depuis_fichier("Qwen4-35B-A3B-Q4_K_M.gguf") == ("Q4_K_M", None)


def test_streaming_modele_trop_gros_pour_la_ram():
    from edgeslab import estimation as E
    arch = {"num_layers": 32, "num_kv_heads": 8, "head_dim": 128, "num_heads": 32, "embedding": 4096, "ffn": 14336, "vocab": 128000}
    b = E.budget(4 * 1024**3, 3 * 1024**3)
    poids = 18 * 10**9
    s = E.streaming(arch, poids, 2048, b, 0.09)
    assert s and s["tokens_s"] < 0.02 and not s["moe"]
    # un mélange d'experts (8 actifs sur 128) relit bien moins par token, donc va plus vite
    m = E.streaming(arch, poids, 2048, b, 0.09, experts=128, experts_actifs=8)
    assert m["moe"] and m["tokens_s"] > 4 * s["tokens_s"]
    # sans RAM pour le cache KV ni les tampons, pas de streaming possible
    assert E.streaming(arch, poids, 2048, E.budget(4 * 1024**3, 100 * 1024**2), 0.09) is None


def test_streaming_prend_le_debit_mesure_ou_celui_du_support():
    from edgeslab import optimisation as O
    arch = {"num_layers": 32, "num_kv_heads": 8, "head_dim": 128, "num_heads": 32, "embedding": 4096, "ffn": 14336, "vocab": 128000}
    versions = [{"format": "Q4_K_M", "taille_octets": 18 * 10**9, "source": "huggingface"}]
    base = {"ram_totale": 4 * 1024**3, "ram_disponible": 3 * 1024**3, "acceleration": "cpu", "coeurs": 4}
    mesure = O.proposer(arch, versions, {**base, "debit_disque_go_s": 1.5}, "equilibre", 2048)["streaming"]
    assert mesure["debit_mesure"] and mesure["debit_disque_go_s"] == 1.5
    sd = O.proposer(arch, versions, {**base, "support_disque": "sd_emmc"}, "equilibre", 2048)["streaming"]
    assert not sd["debit_mesure"] and sd["debit_disque_go_s"] == 0.09
    assert mesure["tokens_s"] > 10 * sd["tokens_s"]


def test_fichiers_de_brouillon_speculatif_ignores():
    fichiers = [{"type": "file", "path": "dflash-M-Q4_K_M.gguf", "size": 1}, {"type": "file", "path": "mtp-M-Q4_K_M.gguf", "size": 1},
                {"type": "file", "path": "M-Q4_K_M.gguf", "size": 100}]
    v = versions_depuis_arbre(fichiers)
    assert v[0]["fichiers"] == ["M-Q4_K_M.gguf"] and v[0]["taille_octets"] == 100


def test_tout_gguf_du_depot_est_telechargeable():
    """Cas réels de Hugging Face (2026-12-27) qui donnaient une fiche sans aucune version."""
    from edgeslab.catalogue import versions_depuis_arbre
    def arbre(*chemins):
        return [{"type": "file", "path": c, "size": 10} for c in chemins]
    assert [v["format"] for v in versions_depuis_arbre(arbre("loyal-6gb.gguf"))] == ["6gb"]
    assert {v["format"] for v in versions_depuis_arbre(arbre("M-30B-Ora-2.5bpw.gguf", "M-30B-Ora-3.1bpw.gguf"))} == {"2.5bpw", "3.1bpw"}
    v = versions_depuis_arbre(arbre("Mix-128G/D-Mix-128G-00001-of-00002.gguf", "Mix-128G/D-Mix-128G-00002-of-00002.gguf"))
    assert v[0]["format"] == "Mix-128G" and len(v[0]["fichiers"]) == 2
    assert versions_depuis_arbre(arbre("Q4_K_M/m-00001-of-00002.gguf"))[0]["format"] == "Q4_K_M"
    assert versions_depuis_arbre(arbre("gpt-oss-20b-MXFP4.gguf"))[0]["format"] == "MXFP4"
    assert versions_depuis_arbre(arbre("Tiel-Coder-35B-A3B-MTP-Q4_K_M.gguf"))[0]["format"] == "Q4_K_M"
    # un vrai brouillon à côté du modèle reste un brouillon
    v = versions_depuis_arbre(arbre("M-Q4_K_M.gguf", "M-dflash-Q8_0.gguf"))
    assert [x["format"] for x in v] == ["Q4_K_M"] and v[0]["brouillon"]["fichier"] == "M-dflash-Q8_0.gguf"


def test_disposition_des_couches_lue_sans_deviner():
    from edgeslab.catalogue import disposition_couches as d
    assert d({"num_hidden_layers": 6, "sliding_window": 512, "sliding_window_pattern": 6}) == ["sliding_attention"] * 5 + ["full_attention"]
    assert d({"num_hidden_layers": 4, "sliding_window": 4096, "use_sliding_window": False}) == ["full_attention"] * 4   # Qwen2
    assert d({"layer_types": ["conv", "conv", "full_attention"]}) == ["conv", "conv", "full_attention"]                # LFM2
    assert d({"hybrid_override_pattern": "M-M*-M-"}) == ["ssm", "ssm", "full_attention", "ssm"]                       # Nemotron-H
    assert d({"num_hidden_layers": 4, "attn_layer_period": 2, "attn_layer_offset": 1}) == ["ssm", "full_attention"] * 2  # Jamba
    assert d({"num_hidden_layers": 4, "full_attention_interval": 4}) == ["linear_attention"] * 3 + ["full_attention"]
    assert d({"num_hidden_layers": 4, "sliding_window": 4096, "model_type": "inconnu"}) is None                        # on ne devine pas


def test_recherche_ne_montre_que_ce_que_llama_cpp_lance():
    from edgeslab.catalogue import lancable
    assert lancable({"pipeline_tag": "text-generation", "gguf": {"architecture": "qwen35"}})
    assert lancable({"pipeline_tag": None})                                                            # métadonnées absentes : on garde
    assert not lancable({"pipeline_tag": "automatic-speech-recognition", "gguf": {"architecture": "nemotron"}})
    assert not lancable({"pipeline_tag": None, "gguf": {"architecture": "parakeet"}})


def test_brouillon_dfly_n_est_pas_le_modele():
    """ISTA-DASLab/Hy4.1-flash-GSQ-RCO-GGUF (2026-12-27) : dfly-…Q8_0 (0,9 Go) était pris pour le modèle de 44 à 69 Go."""
    from edgeslab.catalogue import versions_depuis_arbre
    arbre = [{"type": "file", "path": p, "size": s} for p, s in [
        ("Hy4.1-flash-Engram-BF16.gguf", 126), ("Hy4.1-flash-GSQ-RCO-IQ2_XXS.gguf", 44),
        ("dfly-Hy4.1-flash-BF16.gguf", 2), ("dfly-Hy4.1-flash-Q8_0.gguf", 1), ("mmproj-Hy4.1-flash-Q8_0.gguf", 1)]]
    assert {v["format"] for v in versions_depuis_arbre(arbre)} == {"IQ2_XXS", "BF16"}
    assert all("dfly" not in f for v in versions_depuis_arbre(arbre) for f in v["fichiers"])


def test_discussions_jamais_commencees(tmp_path):
    import time
    from edgeslab.stockage import Stockage
    s = Stockage(tmp_path / "x.db")
    vide = s.creer_discussion("a", "m", {})
    pleine = s.creer_discussion("a", "m", {})
    s.ajouter_message(pleine, "user", "salut")
    assert {d["id"] for d in s.discussions(vides_depuis=time.time() - 120)} == {vide, pleine}   # celle qu'on vient d'ouvrir
    assert {d["id"] for d in s.discussions(vides_depuis=time.time() + 1)} == {pleine}
    s.supprimer_discussions_vides(time.time() + 1)
    assert [d["id"] for d in s.discussions()] == [pleine]


def test_copies_d_un_meme_modele_regroupees():
    from edgeslab.catalogue import regrouper
    r = regrouper([
        {"depot": "Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF", "auteur": "Qwen", "telechargements": 50, "base": "Qwen/Qwen2.5-Coder-0.5B-Instruct"},
        {"depot": "AJ/coder-lfm3", "auteur": "AJ", "telechargements": 5},
        {"depot": "unsloth/Qwen2.5-Coder-0.5B-Instruct-GGUF", "auteur": "unsloth", "telechargements": 90, "base": "Qwen/Qwen2.5-Coder-0.5B-Instruct"},
        {"depot": "bartowski/Qwen2.5-Coder-0.5B-Instruct-GGUF", "auteur": "bartowski", "telechargements": 70},
    ])
    assert [x["depot"] for x in r] == ["unsloth/Qwen2.5-Coder-0.5B-Instruct-GGUF", "AJ/coder-lfm3"]
    assert [c["auteur"] for c in r[0]["copies"]] == ["bartowski", "Qwen"]
