# capacités d'un modèle : détection depuis Hugging Face, et compréhension d'une phrase de recherche
from edgeslab import capacites as C


def test_le_modele_de_conversation_trahit_les_outils_et_le_raisonnement():
    r = C.detecter("Foo-8B", ["gguf"], "text-generation", {"chat_template": "{% if tools %}<tool_call>{% endif %}<think>", "context_length": 131072})
    assert {"outils", "raisonnement", "contexte_long"} <= set(r["capacites"])
    assert r["contexte"] == 131072


def test_un_modele_de_base_sans_signal_n_a_aucune_capacite():
    assert C.detecter("Foo-8B", ["gguf", "conversational"], "text-generation", {"context_length": 4096})["capacites"] == []


def test_la_tache_et_le_nom_donnent_vision_et_code():
    assert "vision" in C.detecter("Qwen3-VL-8B", [], "image-text-to-text")["capacites"]
    assert "code" in C.detecter("Qwen2.5-Coder-7B", [], "text-generation")["capacites"]
    assert "sans_censure" in C.detecter("Llama-abliterated", [], None)["capacites"]


def test_une_phrase_active_les_capacites_et_garde_le_reste():
    ids, reste = C.comprendre("un assistant qui appelle des outils et lit des images")
    assert ids == ["vision", "outils"] or set(ids) == {"vision", "outils"}
    assert "assistant" in reste and "outils" not in reste


def test_sans_censure_n_est_pas_coupe_en_deux():
    ids, reste = C.comprendre("un modèle sans censure")
    assert ids == ["sans_censure"] and "censure" not in reste


def test_un_nom_de_modele_n_est_pas_pris_pour_une_capacite():
    assert C.comprendre("llama 3.2 1b")[0] == []
    assert C.comprendre("mistral")[0] == []


def test_les_filtres_ne_melangent_pas_vision_et_etiquettes():
    etiquettes, tache = C.filtres(["vision", "outils", "inconnue"])
    assert etiquettes == ["function-calling"] and tache == "image-text-to-text"


async def test_la_recherche_simple_etiquette_aussi_sans_planter():
    """Régression : `rechercher` utilisait `nom`, variable qui n'existe que dans `explorer`."""
    import httpx
    from edgeslab.catalogue import Catalogue
    corps = [{"id": "x/Qwen2.5-Coder-7B-GGUF", "pipeline_tag": "text-generation", "tags": ["gguf"], "downloads": 5, "likes": 1}]
    c = Catalogue(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=corps)))
    r = await c.rechercher("qwen")
    assert r and "code" in r[0]["capacites"]
