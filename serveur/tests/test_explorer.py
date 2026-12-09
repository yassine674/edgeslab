# Explorer : la recherche de Hugging Face (filtres, pages, recherche par phrase), sans réseau.
import json

import httpx

from edgeslab import guide as GD
from edgeslab.catalogue import Catalogue


def catalogue_simule(reponses):
    """Catalogue dont les requêtes vers Hugging Face sont notées dans `vues` et reçoivent `reponses` (une par appel)."""
    vues = []

    def repondre(requete):
        vues.append(requete)
        corps, entetes = reponses[min(len(vues), len(reponses)) - 1]
        return httpx.Response(200, json=corps, headers=entetes)

    c = Catalogue()
    c._http = httpx.AsyncClient(transport=httpx.MockTransport(repondre))
    return c, vues


def depot(nom, **plus):
    return {"id": f"auteur/{nom}", "downloads": 10, "likes": 1, "pipeline_tag": "text-generation", "tags": ["gguf"], **plus}


async def test_filtres_envoyes_a_hugging_face_et_page_suivante():
    suite = '<https://huggingface.co/api/models?filter=gguf&cursor=ABC123_x>; rel="next"'
    c, vues = catalogue_simule([([depot("Granite-MoE-8B-GGUF", tags=["gguf", "moe", "license:apache-2.0"])], {"link": suite})])
    r = await c.explorer(q="mixtral", tache="text-generation", taille="s", licence="mit", langue="fr", etiquettes=["moe"], tri="downloads")
    p = vues[0].url.params
    assert p["search"] == "mixtral" and p["pipeline_tag"] == "text-generation" and p["sort"] == "downloads"
    assert p.get_list("filter") == ["gguf", "license:mit", "fr", "moe"]
    assert p["num_parameters"] == "min:1B,max:3B"
    assert r["suivant"] == "ABC123_x"
    x = r["resultats"][0]
    assert x["moe"] and x["licence"] == "apache-2.0" and x["auteur"] == "auteur"
    assert x["nb_param"] == 8e9                       # relevé dans le nom du dépôt


async def test_valeurs_douteuses_ignorees_et_derniere_page():
    c, vues = catalogue_simule([([depot("Petit-0.5B")], {})])
    r = await c.explorer(tache="x; drop", licence="a b", langue="fr/../..", taille="énorme", tri="nimporte", curseur="a b!")
    p = vues[0].url.params
    assert "pipeline_tag" not in p and "num_parameters" not in p and "cursor" not in p
    assert p.get_list("filter") == ["gguf"] and p["sort"] == "trendingScore"
    assert r["suivant"] is None and r["resultats"][0]["nb_param"] == 5e8


async def test_avatar_organisation_puis_utilisateur():
    def repondre(requete):
        if "/organizations/" in requete.url.path:
            return httpx.Response(404, json={"error": "non"})
        return httpx.Response(200, json={"avatarUrl": "https://cdn/x.png"})

    c = Catalogue()
    c._http = httpx.AsyncClient(transport=httpx.MockTransport(repondre))
    assert await c.avatar("bartowski") == "https://cdn/x.png"
    assert await c.avatar("../etc") is None


class FauxExplorer:
    def __init__(self):
        self.appels = []

    async def explorer(self, q="", tri="x", limite=0, etiquettes=(), **filtres):
        self.appels.append((q, tuple(etiquettes), filtres))
        tout = {"cyber": [("a/Cyber-7B-GGUF", 50)], "pentest": [("b/Pentest-3B-GGUF", 90), ("a/Cyber-7B-GGUF", 50)], "security": []}
        mot = q or etiquettes[-1]
        return {"resultats": [{"depot": d, "telechargements": n, "etiquettes": ["cybersecurity"] if "Cyber" in d else []} for d, n in tout.get(mot, [])],
                "suivant": None}


async def test_phrase_cherche_chaque_mot_avec_les_memes_filtres():
    c = FauxExplorer()
    res, groupes = await GD.explorer_phrase(c, "un assistant pour la cybersécurité", {"licence": "mit", "etiquettes": ["moe"]})
    assert groupes and "cyber" in groupes[0]
    assert all(f["licence"] == "mit" and "moe" in e for _, e, f in c.appels)
    assert [x["depot"] for x in res] == ["b/Pentest-3B-GGUF", "a/Cyber-7B-GGUF"]   # même besoin : le plus téléchargé d'abord
    assert res[1]["correspond"] == ["cybersecurity"]


async def test_une_phrase_de_capacites_sans_mot_connu_garde_les_capacites(monkeypatch):
    """« un assistant qui appelle des outils et lit des images » : les verbes ne sont dans aucun nom, mais les capacités
    comprises (outils, vision) doivent quand même filtrer. Avant : 0 résultat."""
    import edgeslab.app as A
    from edgeslab import guide as GD
    appels = []

    async def vide(catalogue, phrase, filtres):
        return [], [["appelle"], ["lit"]]

    class Cat:
        async def explorer(self, **k):
            appels.append(k)
            return {"resultats": [{"depot": "a/b"}], "suivant": None}
    monkeypatch.setattr(GD, "explorer_phrase", vide)
    monkeypatch.setattr(A.etat, "catalogue", Cat(), raising=False)
    r = await A.api_explorer(q="un assistant qui appelle des outils et lit des images")
    assert set(r["compris"]) == {"vision", "outils"} and r["resultats"]
    assert appels[0]["q"] == "" and set(appels[0]["capacites"]) == {"vision", "outils"}


async def test_cadenas_ferme_sans_jeton_et_ouvert_si_le_jeton_donne_acces():
    import httpx
    from edgeslab.catalogue import Catalogue

    def repondre(requete):
        ok = requete.headers.get("authorization") == "Bearer bon"
        return httpx.Response(200 if ok else 403)
    sans = Catalogue(transport=httpx.MockTransport(repondre))
    assert await sans.acces("meta-llama/Llama-3.2-1B") == "ferme"
    avec = Catalogue(transport=httpx.MockTransport(repondre), jeton_hf="bon")
    assert await avec.acces("meta-llama/Llama-3.2-1B") == "ouvert"
    mauvais = Catalogue(transport=httpx.MockTransport(repondre), jeton_hf="mauvais")
    assert await mauvais.acces("meta-llama/Llama-3.2-1B") == "ferme"
    assert await avec.acces("pas un depot") == "inconnu"
