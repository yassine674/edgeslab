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
    assert a.count("-ngl") == 1 and a[a.index("-ngl") + 1] == "21"
    assert a[a.index("--rpc") + 1] == "10.0.0.2:5000,10.0.0.3:5001" and a[a.index("-ts") + 1] == "12,9"
    auto = R.arguments(["-m", "m.gguf", "-fitt", "512", "-t", "4"], ["10.0.0.2:5000"], {"ngl": 20, "ts": [20]})
    assert "-fitt" not in auto and auto[auto.index("-ngl") + 1] == "21"     # placement automatique remplacé par le plan


def etat(nom, build="12852", en_ligne=True, via=None):
    return {"id": nom, "nom": nom, "en_ligne": en_ligne, "connexion": {"via": via},
            "moteur_choisi": {"ok": True, "sortie": f"version: 1.1.0-dev (build {build}, commit bb5aacd61)"}}


def test_verifier():
    assert R.verifier(etat("p"), [etat("a")]) == []
    assert any("même version" in x for x in R.verifier(etat("p"), [etat("a", build="5050")]))
    assert any("hors ligne" in x for x in R.verifier(etat("p"), [etat("a", en_ligne=False)]))
    assert R.verifier(etat("p"), []) == ["choisissez au moins un appareil aide"]


def test_build_ancienne_version_jetson():
    e = {"moteur_choisi": {"sortie": "version: 5050 (3e0be1ca)\nbuilt with gcc 8.4.0 for aarch64-linux-gnu"}}
    assert R.build_moteur(e) == "5050"


def test_repartition_manuelle_remplace_la_recommandee_sans_la_perdre():
    appareils = [ap("pi8", 6.0), ap("pi4", 2.0)]
    rec = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", appareils)
    L = rec["couches"]
    p = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "q8_0", appareils, manuel=[L - 4, 4])
    assert p["manuel"] and [x["couches"] for x in p["appareils"]] == [L - 4, 4]
    assert [x["recommande"] for x in p["appareils"]] == [x["couches"] for x in rec["appareils"]]
    assert p["ngl"] == 4 and p["ts"] == [4]


def test_repartition_manuelle_invalide_ou_trop_chargee():
    appareils = [ap("a", 6.0), ap("b", 0.8)]
    arch = QWEN3_4B["architecture"]
    L = arch["num_layers"]
    for faux in ([L], [L - 1, 2], [-1, L + 1], [L // 2, L - L // 2, 0]):
        try:
            R.plan(arch, Q4["taille_octets"], 4096, "q8_0", appareils, manuel=faux)
        except R.ErreurRepartition:
            continue
        raise AssertionError(faux)
    # tout sur l'aide de 0,8 Go : ne tient pas, et c'est dit appareil par appareil
    p = R.plan(arch, Q4["taille_octets"], 4096, "q8_0", appareils, manuel=[0, L])
    assert not p["possible"] and p["appareils"][1]["verdict"] == "trop_gros" and p["appareils"][0]["verdict"] != "trop_gros"


def test_vitesse_predite_et_alerte_reseau():
    a = [{"id": "m", "bande_passante_go_s": 20, "rendement": 0.5}, {"id": "x", "bande_passante_go_s": 10, "rendement": 0.5}]
    par_couche = 100 * 1024 ** 2
    v = R.vitesse(a, [20, 10], par_couche, rtt_ms=[2.0])
    # 20 couches à 10 Go/s effectifs + 10 couches à 5 Go/s effectifs, puis un aller-retour de 2 ms
    assert abs(v["calcul_ms"] - (20 * par_couche / 10e9 * 1000 + 10 * par_couche / 5e9 * 1000)) < 0.2
    assert v["reseau_ms"] == 2.0 and not v["reseau_domine"]
    lent = R.vitesse(a, [20, 10], par_couche, rtt_ms=[900.0])
    assert lent["reseau_domine"] and lent["tokens_s"] < v["tokens_s"]
    assert R.vitesse(a, [30, 0], par_couche, rtt_ms=[900.0])["reseau_ms"] == 0       # aide sans couche : pas de trajet
    assert R.vitesse([{"id": "m"}, a[1]], [20, 10], par_couche) is None              # bande passante inconnue
    assert not R.vitesse(a, [20, 10], par_couche)["reseau_mesure"]


def test_api_repartition_curseurs_et_trajet_mesure(monkeypatch):
    from fastapi.testclient import TestClient
    from edgeslab import app as A

    def e(id_, nom, ram):
        return {"id": id_, "nom": nom, "en_ligne": True, "connexion": {}, "compat": None, "rendement": 0.5,
                "fiche": {"bande_passante_go_s": 20}, "materiel": {"ram_totale": int(ram * GO), "ram_disponible": int(ram * GO)},
                "mesure": {}, "moteur_choisi": {"ok": True, "sortie": "version: 1 (build 12852)"}}
    tous = {"p": e("p", "pi8", 8), "a": e("a", "pi4", 4)}

    class Faux:
        def etat(self, id_):
            return tous.get(id_)

        async def joindre_depuis(self, principal, aide):
            return {"ip": "192.168.1.5", "ms": 1.5}

    class Cat:
        async def fiche(self, depot):
            return {"architecture": QWEN3_4B["architecture"], "versions": [{"format": "Q4_K_M", "taille_octets": Q4["taille_octets"]}]}

    class St:
        def modele(self, _):
            return None
    monkeypatch.setattr(A.etat, "concentrateur", Faux(), raising=False)
    monkeypatch.setattr(A.etat, "catalogue", Cat(), raising=False)
    monkeypatch.setattr(A.etat, "stockage", St(), raising=False)
    c = TestClient(A.app)
    corps = {"depot": "x/y", "format": "Q4_K_M", "principal": "p", "aides": ["a"], "contexte": 4096}
    base = c.post("/api/repartition", json=corps).json()
    L = base["plan"]["couches"]
    assert base["plan"]["possible"] and not base["plan"]["manuel"] and base["plan"]["vitesse"]["reseau_ms"] == 1.5
    r = c.post("/api/repartition", json={**corps, "couches": [L - 3, 3]}).json()
    assert r["plan"]["manuel"] and r["plan"]["ts"] == [3]
    assert c.post("/api/repartition", json={**corps, "couches": [1, 1]}).status_code == 422


def test_moteur_de_groupe_pour_la_jetson_nano():
    arm = {"os": "linux", "architecture": "arm64"}
    nano = {**etat("n", build="5050"), "materiel": arm}
    nano["moteur_choisi"] = {**nano["moteur_choisi"], "variante": "jetson-cuda10-b5050"}
    pi = {**etat("p", build=R.VERSION_LLAMA.lstrip("b")), "materiel": arm}
    pi["moteur_choisi"] = {**pi["moteur_choisi"], "variante": "ubuntu-arm64"}
    variantes, problemes = R.moteurs_du_groupe([nano, pi])
    assert problemes == [] and variantes == {"n": R.MO.GROUPE, "p": "ubuntu-arm64"}
    assert R.verifier(nano, [pi]) == []


def test_groupe_decoupe_le_modele_entre_ses_edges():
    from edgeslab.execution import Execution
    gio = 1024 ** 3
    arch = {"num_layers": 28, "num_heads": 16, "num_kv_heads": 2, "head_dim": 128, "embedding": 2048, "vocab": 150000,
            "context_max": 32768, "nb_param": 3_000_000_000}
    ram = {"n": 4 * gio, "p": 4 * gio}

    class C:
        def etat(self, id_):
            return {"id": id_, "nom": id_, "materiel": {"ram_totale": ram[id_], "ram_disponible": ram[id_]}, "mesure": None, "fiche": {},
                    "en_ligne": True, "moteur_choisi": {"ok": True, "variante": "ubuntu-arm64", "sortie": "version: " + R.VERSION_LLAMA.lstrip("b")}}

    class S:
        def __init__(self, taille):
            self.taille = taille

        def modele(self, id_):
            return {"architecture": arch, "taille_octets": self.taille}

    def decoupage(taille, tient):
        x = Execution.__new__(Execution)
        x._essais_moteur, x._echec_recent = set(), set()
        x.c, x.stockage, x.repartitions = C(), S(taille), {}
        x.candidats_groupe = lambda g, m: [{"id": i, "en_ligne": True, "tient": tient} for i in ("n", "p")]
        return x.decoupage_groupe("g", "m")

    assert sorted(decoupage(gio, True)) == ["n", "p"]      # un groupe est un seul appareil : découpé même si un edge suffirait
    assert sorted(decoupage(4 * gio, False)) == ["n", "p"]  # trop gros pour chacun : découpé
    assert decoupage(30 * gio, False) is None              # ne tient pas, même réuni


def test_annonce_l_edge_qui_ne_peut_prendre_aucune_couche():
    arch = {"num_layers": 24, "num_heads": 16, "num_kv_heads": 2, "head_dim": 128, "embedding": 2048, "vocab": 150000,
            "context_max": 32768, "nb_param": 2_000_000_000}
    ap = [{"id": "n", "nom": "nano", "utilisable": 2 * 1024 ** 3}, {"id": "p", "nom": "pi", "utilisable": 40 * 1024 ** 2}]
    p = R.plan(arch, 1_300_000_000, 4096, "q8_0", ap)
    assert p["appareils"][1]["couches"] == 0
    textes = R.annonces(p)
    assert len(textes) == 1 and textes[0].startswith("pi ne peut prendre aucune couche")


def test_annonce_le_moteur_de_groupe_sans_cuda():
    p = {"couches": 10, "par_couche": 1, "appareils": [{"id": "n", "nom": "nano", "couches": 5, "fixe": 0, "utilisable": 1},
                                                     {"id": "p", "nom": "pi", "couches": 5, "fixe": 0, "utilisable": 1}]}
    textes = R.annonces(p, {"n": R.MO.GROUPE, "p": "ubuntu-arm64"}, {"n": "cuda", "p": "cpu"})
    assert len(textes) == 1 and "sans CUDA" in textes[0]
