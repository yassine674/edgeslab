# /api/explorer/compat : une pastille par appareil et par groupe, calculée sur la fiche du dépôt (sans réseau).
from types import SimpleNamespace

from edgeslab import app as A

ARCH = {"architecture": "qwen3", "nom": "x", "nb_param": 1_700_000_000, "num_layers": 28, "num_heads": 16, "num_kv_heads": 8,
        "head_dim": 128, "embedding": 2048, "context_max": 40960, "sliding_window": None, "vocab": 151936, "experts": None,
        "experts_actifs": None, "format": None}
VERSIONS = [{"format": "Q4_K_M", "taille_octets": 1_100_000_000, "fichiers": ["a.gguf"]},
            {"format": "Q8_0", "taille_octets": 1_900_000_000, "fichiers": ["b.gguf"]}]


def appareil(id_, ram_libre_go):
    return {"id": id_, "nom": id_, "profil": {"ram_totale": ram_libre_go * 1.4 * 1024 ** 3, "ram_disponible": ram_libre_go * 1024 ** 3,
            "acceleration": "cpu", "coeurs": 4, "bande_passante_go_s": 25.6, "rendement": None, "surcout_moteur": None, "compat": None}}


class FauxCatalogue:
    async def fiche(self, depot):
        if depot == "org/sans-gguf":
            raise A.ErreurCatalogue("ce dépôt ne contient pas de fichier GGUF utilisable", "gguf")
        return {"depot": depot, "architecture": ARCH, "versions": VERSIONS}


async def test_compat_par_appareil(monkeypatch):
    monkeypatch.setattr(A, "etat", SimpleNamespace(catalogue=FauxCatalogue(), stockage=SimpleNamespace(modeles=lambda: [], installations=lambda _a=None: [])))
    monkeypatch.setattr(A, "_appareils_de_recherche", lambda choisi=None: [appareil("nano", 3), appareil("pi", 0.5)])
    r = await A.api_explorer_compat({"depots": ["org/Qwen3-1.7B-GGUF", "org/sans-gguf"]})
    c = r["compat"]["org/Qwen3-1.7B-GGUF"]
    assert c["nano"]["verdict"] in ("ok", "juste") and c["nano"]["format"] and c["nano"]["total"] > 1_000_000_000
    # rien ne tient en RAM, mais le modèle peut tourner en lisant ses poids depuis le disque
    assert c["pi"]["verdict"] == "streaming" and c["pi"]["streaming"]["tokens_s"] > 0 and not c["pi"]["streaming"]["debit_mesure"]
    assert r["indisponibles"] == ["org/sans-gguf"] and r["a_lire"] == []
    assert [a["id"] for a in r["appareils"]] == ["nano", "pi"]


async def test_cibles_de_pour_mes_appareils(monkeypatch):
    nano = appareil("nano", 3)
    nano["profil"]["support_disque"] = "sd_emmc"
    monkeypatch.setattr(A, "_appareils_de_recherche", lambda choisi=None: [nano, appareil("groupe:g", 6)])
    r = await A.api_guide_appareils()
    assert [c["id"] for c in r] == ["nano", "groupe:g"] and [c["groupe"] for c in r] == [False, True]
    assert r[0]["budget"]["utilisable"] > 0 and r[0]["disque"] == {"debit_go_s": 0.09, "mesure": False, "support": "sd_emmc"}
