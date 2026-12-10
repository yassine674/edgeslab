"""La proposition tient compte du processeur : sans DotProd, llama.cpp n'accélère que Q4_0 et Q8_0."""
from edgeslab import optimisation as O, repartition as R
from edgeslab.catalogue import SELECTION

GIO = 1024 ** 3
ARCH = next(m for m in SELECTION if m["depot"] == "unsloth/Qwen3-4B-GGUF")["architecture"]
VERSIONS = [{"format": f, "taille_octets": int(ARCH["nb_param"] * b / 8), "exacte": True, "source": "publiee"}
            for f, b in (("Q4_0", 4.8), ("Q4_K_M", 4.7))]       # Q4_0 un peu plus gros : sans le processeur, il perdrait
PI = {"os": "linux", "architecture": "arm64", "instructions": ["NEON"]}


def proposer(materiel, objectif):
    a = {"ram_totale": 8 * GIO, "ram_disponible": 7 * GIO, "acceleration": "cpu", "coeurs": 4, "bande_passante_go_s": 8,
         "sans_dotprod": O.sans_dotprod(materiel)}
    return O.proposer(ARCH, VERSIONS, a, objectif, 4096)


def test_quels_processeurs():
    assert O.sans_dotprod(PI)
    assert not O.sans_dotprod({**PI, "instructions": ["NEON", "DotProd"]})
    assert not O.sans_dotprod({**PI, "os": "darwin"})
    assert not O.sans_dotprod({**PI, "architecture": "amd64"})
    assert not O.sans_dotprod({"os": "linux", "architecture": "arm64"})     # processeur non lu : on ne suppose rien


def test_le_plus_rapide_prend_q4_0_sans_dotprod():
    r = proposer(PI, "rapide")
    assert r["proposition"]["format"] == "Q4_0"
    assert any(x["code"] == "processeur_q4_0" for x in r["raisons"])
    assert proposer({**PI, "instructions": ["NEON", "DotProd"]}, "rapide")["proposition"]["format"] == "Q4_K_M"


def test_les_autres_objectifs_signalent_q4_0_sans_l_imposer():
    r = proposer(PI, "memoire")
    assert r["proposition"]["format"] == "Q4_K_M" and any(x["code"] == "processeur_comparer_q4_0" for x in r["raisons"])


def test_le_decoupage_annonce_le_format_a_preferer():
    p = {"couches": 24, "appareils": [{"id": "n", "nom": "nano", "couches": 24}]}
    assert any("Q4_0" in x and "nano" in x for x in R.annonces(p, lents=["nano"], format_="Q4_K_M"))
    assert not R.annonces(p, lents=["nano"], format_="Q4_0")
