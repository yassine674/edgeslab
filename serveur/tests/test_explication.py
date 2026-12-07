# assistant d'explication : le modèle ne reçoit que le diagnostic, et l'API refuse quand elle ne peut pas répondre
import pytest
from fastapi.testclient import TestClient

from edgeslab import app as A
from edgeslab import diagnostic as D
from edgeslab import explication as EX

SWAP = D.constat("swap", "probleme", "Le modèle déborde en swap", "812 Mo échangés par seconde.", "Réduisez le contexte.")
LENT = D.constat("lent", "attention", "Plus lent que prévu", "2,1 tokens/s pour 8,0 attendus.", "Essayez moins de threads.")


def test_le_prompt_ne_contient_que_le_diagnostic():
    causes = D.causes([LENT, SWAP], 2.1, 8.0)
    m = EX.messages("pi5", "Qwen3-4B", [LENT, SWAP], causes, {"ecriture": {"plafond": 9.3, "mesure": 2.1}})
    assert m[0]["role"] == "system" and "n'ajoute aucune cause" in m[0]["content"]
    texte = m[1]["content"]
    assert "pi5" in texte and "Cause principale : Le modèle déborde en swap" in texte
    assert "812 Mo" in texte and "Conseil : Réduisez le contexte." in texte and "x3.8" in texte
    assert "plafond permis par la bande passante mémoire : 9.3" in texte


def test_diagnostic_vide_et_limite_de_constats():
    assert "aucun constat" in EX.messages("a", "m", [])[1]["content"]
    beaucoup = [D.constat(f"c{i}", "attention", f"T{i}", "d", "c") for i in range(20)]
    assert EX.messages("a", "m", beaucoup)[1]["content"].count("\n- ") == EX.MAX_CONSTATS


@pytest.fixture
def api(monkeypatch):
    appareil = {"id": "a", "nom": "pi5", "moteur": {"etat": "pret", "modele": "org/Qwen3-4B-GGUF:Q4_K_M"}, "activite": None, "sante": [SWAP]}
    envoyes = []

    class C:
        def etat(self, i):
            return appareil if i == "a" else None

    class X:
        async def generer(self, id_, corps, morceau=None, discussion=None):
            envoyes.append(corps)
            return {"texte": "  Le modèle est trop gros pour la mémoire.  ", "raisonnement": "", "mesures": {}}
    monkeypatch.setattr(A.etat, "concentrateur", C(), raising=False)
    monkeypatch.setattr(A.etat, "execution", X(), raising=False)
    return TestClient(A.app), appareil, envoyes


def test_api_explique_la_sante_en_direct(api):
    c, _, envoyes = api
    r = c.post("/api/appareils/a/expliquer", json={})
    assert r.status_code == 200 and r.json()["texte"] == "Le modèle est trop gros pour la mémoire."
    assert "swap" in envoyes[0]["messages"][1]["content"] and envoyes[0]["max_tokens"] == 300


def test_api_refuse_sans_moteur_ou_appareil_occupe(api):
    c, appareil, envoyes = api
    assert c.post("/api/appareils/zz/expliquer", json={}).status_code == 404
    appareil["activite"] = {"type": "test"}
    assert c.post("/api/appareils/a/expliquer", json={}).status_code == 409
    appareil["activite"], appareil["moteur"] = None, {"etat": "arret"}
    assert c.post("/api/appareils/a/expliquer", json={}).status_code == 409
    assert envoyes == []                                    # rien n'a été envoyé au modèle


def test_chiffre_ajoute_par_le_modele_est_signale():
    msgs = EX.messages("Pi", "m", [{"titre": "Swap", "niveau": "probleme", "detail": "Le swap écrit 120 Mo/s.", "conseil": "Réduisez le contexte."}])
    assert EX.ecarts("Le swap écrit environ 120 Mo/s, réduisez le contexte.", msgs) == []
    assert EX.ecarts("Le swap écrit 120 Mo/s soit 45 % du temps.", msgs) == ["45"]
    assert EX.ecarts("Il y a 2,5 fois plus.", msgs) == ["2.5"]


def test_arrondi_d_un_chiffre_du_diagnostic_n_est_pas_signale():
    msgs = EX.messages("Pi", "m", [{"titre": "T", "niveau": "probleme", "detail": "Vitesse 2.1 tokens/s.", "conseil": "c"}])
    assert EX.ecarts("Environ 2 tokens/s.", msgs) == []
    assert "Vitesse 2.1" in EX.diagnostic_lisible(msgs)
