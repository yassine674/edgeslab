# guide.py : chercher pour mon besoin (Hugging Face en direct + sélection de l'application), noté sur l'appareil.
import pytest

from edgeslab import guide as GD
from edgeslab.catalogue import SELECTION

ARCH = {"architecture": "llama", "nom": "x", "nb_param": 1_000_000_000, "num_layers": 16, "num_heads": 16, "num_kv_heads": 8,
        "head_dim": 64, "embedding": 1024, "context_max": 8192, "sliding_window": None, "vocab": 32000, "experts": None,
        "experts_actifs": None, "format": "Q4_K_M"}
APPAREIL = {"id": "a1", "nom": "jetson", "profil": {"ram_totale": 4 * 1024 ** 3, "ram_disponible": 3 * 1024 ** 3, "acceleration": "cpu",
            "coeurs": 4, "bande_passante_go_s": 25, "rendement": None, "surcout_moteur": None, "compat": None}}


class FauxCatalogue:
    def __init__(self, depots, fiches):
        self.depots, self._fiches = depots, fiches
        self.requetes = []

    def selection(self, categorie=None):
        return [s for s in SELECTION if not categorie or s.get("categorie") == categorie]

    async def rechercher(self, q, categorie, tri, limite):
        self.requetes.append((q, categorie, tri))
        return [{"depot": d, "telechargements": n, "protege": False} for d, n in self.depots]

    async def fiche(self, depot):
        return self._fiches[depot]


def fiche(depot, langues=("en", "fr")):
    return {"depot": depot, "categorie": "texte", "langues": list(langues), "architecture": ARCH, "vision": False,
            "versions": [{"format": "Q4_K_M", "taille_octets": 700_000_000, "fichiers": ["x.gguf"]}]}


def test_taille_annoncee_dans_le_nom():
    assert GD.taille_annoncee("Qwen3-4B-GGUF") == 4
    assert GD.taille_annoncee("SmolLM2-135M-Instruct-GGUF") == pytest.approx(0.135)
    assert GD.taille_annoncee("Llama-3.1-8B") == 8
    assert GD.taille_annoncee("gemma-3-it-GGUF") is None


def test_un_modele_trop_gros_est_ecarte_sans_appel_reseau():
    assert not GD.tient_peut_etre("Llama-3.1-70B-GGUF", 4 * 1024 ** 3)
    assert GD.tient_peut_etre("Qwen3-1.7B-GGUF", 4 * 1024 ** 3)
    assert GD.tient_peut_etre("gemma-3-it-GGUF", 4 * 1024 ** 3)       # taille inconnue : on garde, la fiche tranchera


async def test_la_recherche_en_direct_donne_plus_que_la_selection():
    cat = FauxCatalogue([("org/Petit-1B-Instruct-GGUF", 900), ("org/Enorme-70B-Instruct-GGUF", 5000)],
                        {"org/Petit-1B-Instruct-GGUF": fiche("org/Petit-1B-Instruct-GGUF")})
    r = await GD.guider(cat, {"usage": "discussion", "curseur": "equilibre", "francais": True}, [APPAREIL], {})
    noms = [m["nom"] for m in r["appareils"][0]["recommandes"] + r["appareils"][0]["autres"]]
    assert "Petit-1B-Instruct-GGUF" in noms
    assert "Enorme-70B-Instruct-GGUF" not in noms                      # écarté d'avance : 70 Md dans 4 Go
    assert r["etapes"][0]["trouves"] == 1 and r["etapes"][0]["lus"] == 1
    assert len(noms) > 1                                               # la sélection de l'application complète


async def test_hors_ligne_la_selection_de_l_application_reste_proposee():
    class Hors(FauxCatalogue):
        async def rechercher(self, *a):
            raise OSError("pas de réseau")
    r = await GD.guider(Hors([], {}), {"usage": "discussion", "curseur": "rapidite"}, [APPAREIL], {})
    assert r["appareils"][0]["recommandes"], "la sélection fixe doit répondre même sans Internet"


async def test_voix_vers_voix_est_declaree_non_disponible():
    r = await GD.guider(FauxCatalogue([], {}), {"usage": "parole_vers_parole"}, [APPAREIL], {})
    assert r["disponible"] is False and "Pas encore disponible" in r["message"] and r["appareils"] == []


async def test_dictee_renvoie_les_modeles_whisper_du_media():
    media = [{"id": "w:tiny", "categorie": "parole"}, {"id": "sd", "categorie": "generation"}]
    r = await GD.guider(FauxCatalogue([], {}), {"usage": "dictee"}, [APPAREIL], {}, media)
    assert r["disponible"] and [m["id"] for m in r["media"]] == ["w:tiny"]


async def test_le_curseur_change_les_requetes_de_tri():
    cat = FauxCatalogue([], {})
    await GD.guider(cat, {"usage": "code", "curseur": "rapidite"}, [APPAREIL], {})
    assert all(tri == "trendingScore" for _, _, tri in cat.requetes) and {q for q, _, _ in cat.requetes} == {"coder", "code"}
