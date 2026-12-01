from edgeslab import repartition as R
from edgeslab.catalogue import SELECTION

GO = 1024 ** 3
QWEN3_4B = next(m for m in SELECTION if m["depot"] == "unsloth/Qwen3-4B-GGUF")
Q4 = next(v for v in QWEN3_4B["versions"] if v["format"] == "Q4_K_M")


def ap(id_, utilisable):
    return {"id": id_, "nom": id_, "utilisable": int(utilisable * GO)}


def test_trop_gros_seul_mais_tient_a_deux():
    seul = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", [ap("pi-a", 2.0)])
    assert not seul["possible"]
    p = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", [ap("pi-a", 2.0), ap("pi-b", 2.0)])
    assert p["possible"]
    assert sum(x["couches"] for x in p["appareils"]) == p["couches"] == QWEN3_4B["architecture"]["num_layers"]
    assert p["ngl"] == p["appareils"][1]["couches"] and p["ts"] == [p["appareils"][1]["couches"]]
    assert all(x["memoire"] <= x["utilisable"] for x in p["appareils"])


def test_au_prorata_de_la_memoire():
    p = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", [ap("pi8", 6.0), ap("pi4", 2.0), ap("pi2", 1.0)])
    c = [x["couches"] for x in p["appareils"]]
    assert p["possible"] and c[0] > c[1] > c[2]
    assert p["ts"] == c[1:] and p["ngl"] == c[1] + c[2]


def test_impossible_meme_a_plusieurs():
    p = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", [ap("a", 0.6), ap("b", 0.6)])
    assert not p["possible"] and all(x["verdict"] == "trop_gros" for x in p["appareils"])


def test_arguments_remplacent_ngl():
    args = ["-m", "m.gguf", "-c", "4096", "-ngl", "0", "-t", "4"]
    p = {"ngl": 20, "ts": [12, 8]}
    a = R.arguments(args, ["10.0.0.2:5000", "10.0.0.3:5001"], p)
    assert a.count("-ngl") == 1 and a[a.index("-ngl") + 1] == "20"
    assert a[a.index("--rpc") + 1] == "10.0.0.2:5000,10.0.0.3:5001" and a[a.index("-ts") + 1] == "12,8"


def etat(nom, build="12852", en_ligne=True, via=None):
    return {"nom": nom, "en_ligne": en_ligne, "connexion": {"via": via},
            "moteur_choisi": {"ok": True, "sortie": f"version: 1.1.0-dev (build {build}, commit bb5aacd61)"}}


def test_verifier():
    assert R.verifier(etat("p"), [etat("a")]) == []
    assert any("même version" in x for x in R.verifier(etat("p"), [etat("a", build="5050")]))
    assert any("passerelle" in x for x in R.verifier(etat("p"), [etat("a", via="x")]))
    assert any("hors ligne" in x for x in R.verifier(etat("p"), [etat("a", en_ligne=False)]))
    assert R.verifier(etat("p"), []) == ["choisissez au moins un appareil aide"]


def test_build_ancienne_version_jetson():
    e = {"moteur_choisi": {"sortie": "version: 5050 (3e0be1ca)\nbuilt with gcc 8.4.0 for aarch64-linux-gnu"}}
    assert R.build_moteur(e) == "5050"
