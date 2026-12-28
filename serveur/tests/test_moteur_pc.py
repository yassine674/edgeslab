# Choix du moteur sur une même machine (Machines API) : chaque moteur qui sert le modèle est mesuré 3 fois, puis le
# plus rapide est gardé s'il écrit au moins 10 % plus vite (même règle que sur les edges).
import time

from edgeslab.connexions import Connexions, _cle_modele
from edgeslab.stockage import Stockage


def _base(tmp_path):
    s = Stockage(tmp_path / "t.db")
    s.ajouter_connexion(id="oll", nom="ce-pc-ollama", url="http://127.0.0.1:11434", type="ollama", cle=None, genre="pc",
                        infos={"moteur": "Ollama", "modeles": [{"id": "hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0"}]},
                        vu=time.time())
    s.ajouter_connexion(id="lcp", nom="ce-pc-llama.cpp", url="http://127.0.0.1:18484", type="openai", cle=None, genre="pc",
                        infos={"moteur": "llama.cpp", "modeles": [{"id": "bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0"}]},
                        vu=time.time())
    s.ajouter_connexion(id="loin", nom="autre", url="http://192.168.1.9:8080", type="openai", cle=None, genre="pc",
                        infos={"moteur": "llama.cpp", "modeles": [{"id": "SmolLM2-135M-Instruct-Q4_0.gguf"}]}, vu=time.time())
    return s, Connexions(s, None)


def _mesurer(s, cnx, modele, v, n=3):
    for _ in range(n):
        s.ajouter_requete_connexion(connexion=cnx, modele=modele, origine="discussion", ecriture=v)


def test_meme_modele_entre_moteurs():
    assert _cle_modele("hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0") == _cle_modele("bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0")


def test_essais_puis_le_plus_rapide(tmp_path):
    s, c = _base(tmp_path)
    m = "hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0"
    x, _, raison = c.choix_moteur("oll", m)
    assert x["id"] == "oll" and "1/3" in raison            # le moteur choisi d'abord mesuré
    _mesurer(s, "oll", m, 25)
    x, mod, raison = c.choix_moteur("oll", m)
    assert x["id"] == "lcp" and mod == "bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0" and "essai" in raison
    _mesurer(s, "lcp", mod, 110)
    x, _, raison = c.choix_moteur("oll", m)
    assert x["id"] == "lcp" and "plus rapide" in raison     # l'autre machine (192.168.1.9) n'entre pas en compte


def test_garde_le_choisi_sous_le_seuil(tmp_path):
    s, c = _base(tmp_path)
    m = "hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0"
    _mesurer(s, "oll", m, 100)
    _mesurer(s, "lcp", "bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0", 105)
    x, _, raison = c.choix_moteur("oll", m)
    assert x["id"] == "oll" and "gardé" in raison


def test_seul_moteur_sans_raison(tmp_path):
    s, c = _base(tmp_path)
    x, m, raison = c.choix_moteur("loin", "SmolLM2-135M-Instruct-Q4_0.gguf")
    assert x["id"] == "loin" and raison is None
