# API compatible OpenAI : choix de l'edge, format des réponses, flux, erreurs (sans réseau ni appareil).
import json
from types import SimpleNamespace

import pytest

from edgeslab import api_openai as OA
from edgeslab import app as A

M = "org/Llama-3.2-1B-Instruct-GGUF:Q4_K_M"


def edge(id_, nom, modele=M, etat_moteur="pret", en_ligne=True):
    return {"id": id_, "nom": nom, "en_ligne": en_ligne, "statut": "approuve", "moteur": {"etat": etat_moteur, "modele": modele}}


def test_modeles_charges_seulement_edges_en_ligne_et_prets():
    etats = [edge("a", "nano"), edge("b", "pi", etat_moteur="arret"), edge("c", "autre", en_ligne=False)]
    assert OA.liste_modeles(etats)["data"] == [{"id": f"{M}@nano", "object": "model", "created": 0, "owned_by": "nano"}]


def test_choisir_par_nom_complet_court_ou_avec_edge():
    etats = [edge("a", "nano"), edge("b", "pi")]
    assert OA.choisir(etats, M)["appareil"] == "a"
    assert OA.choisir(etats, "llama-3.2-1b-instruct-gguf")["appareil"] == "a"
    assert OA.choisir(etats, f"{M}@pi")["appareil"] == "b"
    assert OA.choisir(etats, f"{M}@b")["appareil"] == "b"


def test_choisir_prend_l_edge_le_moins_occupe():
    assert OA.choisir([edge("a", "nano"), edge("b", "pi")], M, {"a": 2, "b": 0})["appareil"] == "b"


def test_choisir_erreurs_disent_ce_qui_est_disponible():
    with pytest.raises(OA.ErreurApi, match="aucun modèle n'est chargé"):
        OA.choisir([edge("a", "nano", etat_moteur="arret")], M)
    with pytest.raises(OA.ErreurApi) as e:
        OA.choisir([edge("a", "nano")], "autre-modele")
    assert e.value.statut == 404 and f"{M}@nano" in str(e.value)


def test_corps_moteur_garde_les_champs_connus():
    assert OA.corps_moteur({"messages": [{"role": "user", "content": "x"}], "temperature": 0.2, "n": 3, "tools": [1]}) == {
        "messages": [{"role": "user", "content": "x"}], "cache_prompt": True, "temperature": 0.2}
    with pytest.raises(OA.ErreurApi):
        OA.corps_moteur({"messages": []})


class FauxExecution:
    def __init__(self, erreur=None):
        self.file, self.erreur, self.requetes = {}, erreur, []

    async def generer(self, appareil, corps, sur_morceau=None):
        self.requetes.append((appareil, corps))
        if self.erreur:
            raise self.erreur
        for m in ("Bon", "jour"):
            if sur_morceau:
                await sur_morceau(m, "")
        return {"texte": "Bonjour", "raisonnement": "", "mesures": {"tokens_prompt": 5, "tokens_generes": 2, "ecriture_tokens_s": 7.5, "ttft_s": 0.4}}


STOCK = "org/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M"


@pytest.fixture
def faux(monkeypatch):
    def installer(execution, edges=None, stock=(), groupes=()):
        monkeypatch.setattr(A, "etat", SimpleNamespace(
            execution=execution, concentrateur=SimpleNamespace(etats=lambda: edges if edges is not None else [edge("a", "nano")]),
            stockage=SimpleNamespace(groupes=lambda: list(groupes), modeles=lambda: [{"id": i} for i in stock])))
    return installer


async def test_chat_sans_flux_format_openai(faux):
    ex = FauxExecution()
    faux(ex)
    r = await A.v1_chat({"model": M, "messages": [{"role": "user", "content": "Salut"}]})
    assert r["object"] == "chat.completion" and r["choices"][0]["message"]["content"] == "Bonjour"
    assert r["usage"] == {"prompt_tokens": 5, "completion_tokens": 2, "total_tokens": 7}
    assert r["edgeslab"]["edge"] == "nano" and ex.requetes[0][0] == "a" and ex.file["a"] == 0


async def test_chat_flux_envoie_les_morceaux_puis_done(faux):
    ex = FauxExecution()
    faux(ex)
    rep = await A.v1_chat({"model": M, "stream": True, "messages": [{"role": "user", "content": "Salut"}]})
    lignes = [x async for x in rep.body_iterator]
    donnees = [json.loads(x[6:]) for x in lignes if x.startswith("data: {")]
    assert donnees[0]["choices"][0]["delta"] == {"role": "assistant", "content": ""}
    assert "".join(d["choices"][0]["delta"].get("content", "") for d in donnees) == "Bonjour"
    assert donnees[-1]["choices"][0]["finish_reason"] == "stop" and lignes[-1] == "data: [DONE]\n\n"
    assert ex.file["a"] == 0                                  # la place dans la file est rendue


async def test_chat_modele_absent_donne_404_openai(faux):
    faux(FauxExecution())
    r = await A.v1_chat({"model": "inconnu", "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 404 and json.loads(r.body)["error"]["code"] == "model_not_found"


async def test_chat_erreur_de_l_edge(faux):
    faux(FauxExecution(erreur=A.ErreurAppareil("moteur arrêté", "memoire")))
    r = await A.v1_chat({"model": M, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 502 and "moteur arrêté" in json.loads(r.body)["error"]["message"]


class ExecutionACharger(FauxExecution):
    """Le modèle du stock n'est chargé nulle part : l'API doit le faire charger, puis y répondre."""
    def __init__(self, erreur=None):
        super().__init__()
        self.charges, self.erreur_chargement = [], erreur

    async def servir_a_la_demande(self, modele, indice=""):
        if self.erreur_chargement:
            raise self.erreur_chargement
        self.charges.append((modele, indice))
        return {"appareil": "a", "nom": "nano", "modele": modele}


async def test_chat_charge_a_la_demande_un_modele_du_stock(faux):
    ex = ExecutionACharger()
    faux(ex, stock=[STOCK])
    r = await A.v1_chat({"model": "qwen2.5-0.5b-instruct-gguf@nano", "messages": [{"role": "user", "content": "Salut"}]})
    assert ex.charges == [(STOCK, "nano")]
    assert r["choices"][0]["message"]["content"] == "Bonjour" and r["model"] == f"{STOCK}@nano"


async def test_chat_modele_inconnu_du_stock_reste_404_et_ne_charge_rien(faux):
    ex = ExecutionACharger()
    faux(ex, stock=[STOCK])
    r = await A.v1_chat({"model": "pas-ce-modele", "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 404 and ex.charges == []


async def test_chat_echec_de_chargement_donne_503(faux):
    faux(ExecutionACharger(erreur=A.ErreurAppareil("ne tient pas", "memoire")), stock=[STOCK])
    r = await A.v1_chat({"model": STOCK, "messages": [{"role": "user", "content": "x"}]})
    assert r.status_code == 503 and json.loads(r.body)["error"]["code"] == "model_load_failed"


async def test_un_modele_charge_ne_declenche_aucun_chargement(faux):
    ex = ExecutionACharger()
    faux(ex, stock=[M])
    await A.v1_chat({"model": M, "messages": [{"role": "user", "content": "x"}]})
    assert ex.charges == []


def test_modeles_liste_aussi_le_stock_et_un_groupe_se_nomme_avec_arobase():
    etats = [edge("a", "nano")]
    ids = [m["id"] for m in OA.liste_modeles(etats, [M, STOCK])["data"]]
    assert ids == [f"{M}@nano", STOCK]                     # le modèle déjà chargé n'est pas listé deux fois
    assert OA.choisir(etats, f"{M}@groupe1", groupes={"groupe1": {"a", "b"}})["appareil"] == "a"
    with pytest.raises(OA.ErreurApi):
        OA.choisir(etats, f"{M}@groupe1", groupes={"groupe1": {"b"}})
