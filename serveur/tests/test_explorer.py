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
    monkeypatch.setattr(A, "_noms_cibles", lambda: [])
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


# --- une recherche tapée librement devient des filtres visibles (recherche.py) ---

APPAREILS = [{"id": "nano1", "nom": "nano", "carte": "NVIDIA Jetson Nano"}, {"id": "pi1", "nom": "raspberrypi", "carte": "Raspberry Pi 3"},
             {"id": "groupe:g1", "nom": "groupe1"}]


def test_une_phrase_en_francais_devient_des_filtres_avec_leurs_mots():
    from edgeslab import recherche as R
    r = R.comprendre("petit modèle de code en français pour le pi", APPAREILS)
    assert r["filtres"] == {"capacites": ["code"], "parametres": (None, 3.0), "langue": "fr"}
    assert r["appareil"] == "pi1" and r["reste"] == ""
    # chaque critère garde le texte exact (accents compris) qui l'a déclenché : l'interface peut le retirer du champ
    assert {p["cle"]: p["mots"] for p in r["puces"]} == {"appareil": "pour le pi", "cap:code": "code", "parametres": "petit",
                                                       "langue": "en français"}


def test_tailles_en_chiffres_memoire_et_ce_qui_reste_a_chercher():
    from edgeslab import recherche as R
    assert R.comprendre("qwen 7b")["filtres"]["parametres"] == (5.95, 8.05)
    assert R.comprendre("qwen 7b")["reste"] == "qwen"
    assert R.comprendre("entre 1 et 4 milliards")["filtres"]["parametres"] == (1.0, 4.0)
    assert R.comprendre("gemma moins de 500M")["filtres"]["parametres"] == (None, 0.5)
    lit = R.comprendre("un modèle qui lit les images dans 4 Go")
    assert lit["filtres"]["memoire_max"] == 4 * 1024 ** 3 and lit["filtres"]["capacites"] == ["vision"] and lit["reste"] == ""
    # « 3.2 » dans « llama 3.2 » n'est pas une taille, et « qwen3 » non plus
    assert R.comprendre("llama 3.2 1b")["reste"] == "llama 3.2"
    assert "parametres" not in R.comprendre("qwen3 coder")["filtres"]
    assert R.parametres_hf(0.5, 3) == "min:500M,max:3B" and R.parametres_hf(32, None) == "min:32B"


def test_appareil_nomme_tri_licence_moe_et_adresse_de_depot():
    from edgeslab import recherche as R
    r = R.comprendre("un gros modèle moe sans censure sur la nano", APPAREILS)
    assert r["appareil"] == "nano1" and r["filtres"]["moe"] and r["filtres"]["capacites"] == ["sans_censure"]
    assert r["filtres"]["parametres"] == (8.0, None)
    r = R.comprendre("les plus téléchargés en arabe licence apache")
    assert r["filtres"] == {"langue": "ar", "licence": "apache-2.0", "tri": "downloads"}
    assert R.comprendre("mistral pour groupe1", APPAREILS)["appareil"] == "groupe:g1"
    r = R.comprendre("https://huggingface.co/unsloth/Qwen3-4B-GGUF")
    assert r["depot"] == "unsloth/Qwen3-4B-GGUF" and r["reste"] == "Qwen3-4B-GGUF"
    assert R.comprendre("Qwen/Qwen3-4B")["depot"] == "Qwen/Qwen3-4B"
    # des mots de liaison seuls ne lancent pas une recherche de nom vide de sens
    assert R.comprendre("je veux un assistant rapide pour discuter")["reste"] == ""


async def test_taille_libre_envoyee_a_hugging_face():
    c, vues = catalogue_simule([([depot("Qwen3-4B-GGUF")], {})])
    await c.explorer(q="qwen", parametres=(0.5, 4.0))
    assert ("num_parameters", "min:500M,max:4B") in list(vues[0].url.params.multi_items())


async def test_critere_du_texte_relache_si_rien_mais_jamais_un_filtre_choisi(monkeypatch):
    import edgeslab.app as A
    appels = []

    class Cat:
        async def explorer(self, **k):
            appels.append(k)
            # rien tant que la langue est exigée
            return {"resultats": [] if k.get("langue") else [{"depot": "a/b"}], "suivant": None}
    monkeypatch.setattr(A.etat, "catalogue", Cat(), raising=False)
    monkeypatch.setattr(A, "_noms_cibles", lambda: APPAREILS)
    r = await A.api_explorer(q="qwen en français pour le pi")
    assert r["resultats"] and r["relache"] == ["langue"] and r["appareil"] == "pi1"
    assert [p["relache"] for p in r["puces"] if p["cle"] == "langue"] == [True]
    assert appels[0]["q"] == "qwen" and appels[0]["langue"] == "fr" and appels[-1]["langue"] is None
    appels.clear()
    r = await A.api_explorer(q="qwen", langue="fr")
    assert r["resultats"] == [] and r["relache"] == [] and len(appels) == 1
    # le tri demandé dans la phrase s'applique si aucun tri n'est choisi
    r = await A.api_explorer(q="qwen les plus récents")
    assert appels[-1]["tri"] == "lastModified" and r["tri"] == "lastModified"
