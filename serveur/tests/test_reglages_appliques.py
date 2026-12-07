# réglages optimisés appliqués par l'utilisateur, requêtes lancées depuis l'edge comptées dans la file
import pytest
from fastapi.testclient import TestClient

from edgeslab import app as A
from edgeslab.execution import Execution
from edgeslab.stockage import Stockage

REGLAGES = {"threads": 3, "micro_lot": 128, "type_k": "q8_0", "type_v": "q8_0", "flash": True, "couches_gpu": 0, "contexte": 4096}


@pytest.fixture
def appli(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("e1", nom="pi", statut="approuve", connexion={"hote": "x"})
    st.ajouter_modele(id="m1", depot="d", format="Q4_K_M", taille_octets=1000, fichiers=["m"], categorie="llm")

    class FauxConcentrateur:
        liens = {}

        def etat(self, i):
            return {"id": i} if i == "e1" else None
    monkeypatch.setattr(A.etat, "stockage", st, raising=False)
    monkeypatch.setattr(A.etat, "concentrateur", FauxConcentrateur(), raising=False)
    return TestClient(A.app, raise_server_exceptions=False), st


def test_appliquer_puis_retirer(appli):
    client, st = appli
    assert client.get("/api/appareils/e1/reglages-appliques").json() == []
    r = client.post("/api/appareils/e1/reglages-appliques", json={"modele": "m1", "reglages": REGLAGES, "gain_pct": 12})
    assert r.status_code == 200 and r.json()["reglages"] == REGLAGES
    liste = client.get("/api/appareils/e1/reglages-appliques").json()
    assert liste[0]["modele"] == "m1" and liste[0]["reglages"] == REGLAGES and liste[0]["gain_pct"] == 12
    client.post("/api/appareils/e1/reglages-appliques/retirer", json={"modele": "m1"})
    assert client.get("/api/appareils/e1/reglages-appliques").json() == []


def test_valeurs_refusees(appli):
    client, _ = appli
    pas = lambda reglages, modele="m1": client.post("/api/appareils/e1/reglages-appliques", json={"modele": modele, "reglages": reglages}).status_code  # noqa: E731
    assert pas({"threads": "beaucoup"}) == 422
    assert pas({"threads": True}) == 422                  # un booléen n'est pas un nombre de threads
    assert pas({"threads": -2}) == 422
    assert pas({"type_k": "q1_0"}) == 422
    assert pas({"inconnu": 5}) == 422                     # aucun réglage reconnu
    assert pas({}) == 422
    assert pas(REGLAGES, modele="absent") == 404
    assert client.post("/api/appareils/zz/reglages-appliques", json={"modele": "m1", "reglages": REGLAGES}).status_code == 404
    # une clé inconnue à côté de clés valides est ignorée, pas enregistrée
    r = client.post("/api/appareils/e1/reglages-appliques", json={"modele": "m1", "reglages": {"threads": 2, "commande": "rm -rf /"}})
    assert r.json()["reglages"] == {"threads": 2}


class _C:
    liens = {}
    activites = {}

    def __init__(self, locales):
        self.locales = locales

    def etat(self, i):
        return {"id": i, "nom": i, "en_ligne": True, "acceleration": "cpu", "fiche": {}, "mesure": {"requetes_locales": self.locales.get(i, 0)}}


def test_reglages_appliques_passent_avant_la_proposition_mais_pas_avant_la_demande(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    st.appliquer_reglages("e1", "m1", {"threads": 3, "micro_lot": 128})
    ex = Execution(st, _C({}), None, None)
    base = {"contexte": 2048, "type_k": "f16", "type_v": "f16", "couches_gpu": 0, "threads": 4, "micro_lot": 512, "flash": False}
    monkeypatch.setattr("edgeslab.execution.O.proposer", lambda *a, **k: {"proposition": dict(base)})
    monkeypatch.setattr(ex.c, "etat", lambda i: {"materiel": {"ram_totale": 8 * 2 ** 30}, "mesure": {}, "acceleration": "cpu", "fiche": {}})
    modele = {"id": "m1", "architecture": {}, "format": "Q4_K_M", "taille_octets": 1000}
    assert ex.reglages_complets("e1", modele, {})["threads"] == 3
    assert ex.reglages_complets("e1", modele, {})["micro_lot"] == 128
    assert ex.reglages_complets("e1", modele, {})["contexte"] == 2048                 # le reste vient de la proposition
    assert ex.reglages_complets("e1", modele, {"threads": 6})["threads"] == 6         # la demande passe avant
    assert ex.reglages_complets("e1", modele, {}, appliques=False)["threads"] == 4    # les essais de mesure repartent de la base


def test_requetes_de_l_edge_comptees_dans_la_file(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_groupe("g", "Salon", "repartir", ["a", "b"])
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", "taille_octets": 10 ** 9, "format": "Q4_K_M", "fichiers": ["m"]})
    ex = Execution(st, _C({"a": 2}), None, None)
    monkeypatch.setattr(ex, "reglages_complets", lambda *_a, **_k: {})
    cands = {c["id"]: c for c in ex.candidats_groupe("g", "m")}
    assert cands["a"]["file"] == 2 and cands["a"]["locales"] == 2 and cands["b"]["file"] == 0
