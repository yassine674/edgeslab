# envoi d'un modèle : direct depuis Hugging Face par l'appareil, sinon poussé par le PC (SSH)
import asyncio

import pytest

from edgeslab.appareils import ErreurAppareil
from edgeslab.execution import Execution


class Ctx:
    id = "t1"

    async def progression(self, *_a):
        pass


class Concentrateur:
    def __init__(self, direct_ok):
        self.liens = {"a1": type("L", (), {"modeles": []})()}
        self.direct_ok = direct_ok
        self.appels = []

    def etat(self, _id):
        return {"mesure": {"disque_libre": 10 ** 12}}

    def definir_activite(self, *_a):
        pass

    async def telecharger_direct(self, id_, relatif, taille, url, prog):
        self.appels.append(("direct", url))
        if not self.direct_ok:
            raise ErreurAppareil("pas d'Internet", "telechargement")

    async def envoyer_fichier(self, id_, local, relatif, prog):
        self.appels.append(("ssh", relatif))


class Stockage:
    def __init__(self):
        self.pose = []

    def modele(self, _id):
        return {"id": "org--m", "depot": "org/m", "origine": "huggingface", "fichiers": ["m.Q4.gguf"]}

    def installer(self, a, m):
        self.pose.append((a, m))


class Stock:
    def __init__(self, fichier):
        self.fichier = fichier

    def chemin(self, _m, _i=0):
        return self.fichier

    def chemin_projecteur(self, _m):
        return None


def lancer(tmp_path, direct_ok, mode="auto"):
    f = tmp_path / "m.Q4.gguf"
    f.write_bytes(b"x" * 100)
    c = Concentrateur(direct_ok)
    e = Execution(Stockage(), c, Stock(f), None)
    asyncio.run(e.envoyer(Ctx(), "a1", "org--m", mode))
    return c, e


def test_direct_quand_l_appareil_a_internet(tmp_path):
    c, e = lancer(tmp_path, True)
    assert [x[0] for x in c.appels] == ["direct"] and "huggingface.co/org/m/resolve/main/m.Q4.gguf" in c.appels[0][1]
    assert e.stockage.pose == [("a1", "org--m")]


def test_repli_ssh_sans_internet(tmp_path):
    c, _ = lancer(tmp_path, False)
    assert [x[0] for x in c.appels] == ["direct", "ssh"]


def test_mode_ssh_force_le_pc(tmp_path):
    c, _ = lancer(tmp_path, True, "ssh")
    assert [x[0] for x in c.appels] == ["ssh"]


def test_mode_direct_sans_repli(tmp_path):
    with pytest.raises(ErreurAppareil):
        lancer(tmp_path, False, "direct")


def test_reprise_ne_renvoie_ni_ne_recompte_les_fichiers_deja_complets(tmp_path):
    # Nano, 10/12/2026 : le 35B (21 Go) était entier sur la carte après une coupure, 5 Go libres : ne restait qu'à finir
    from edgeslab.execution import chemin_sur_appareil
    a, b = tmp_path / "a.gguf", tmp_path / "b.gguf"
    a.write_bytes(b"x" * 1000)
    b.write_bytes(b"y" * 100)
    modele = {"id": "org--m", "depot": "org/m", "origine": "huggingface",
              "fichiers": ["m-00001-of-00002.gguf", "m-00002-of-00002.gguf"]}
    c = Concentrateur(True)
    c.liens["a1"].modeles = [{"chemin": chemin_sur_appareil(modele, 0), "taille": 1000}]
    c.etat = lambda _id: {"mesure": {"disque_libre": 200}}      # assez pour le second fichier seulement
    stockage = Stockage()
    stockage.modele = lambda _id: modele
    stock = Stock(None)
    stock.chemin = lambda _m, i=0: [a, b][i]
    e = Execution(stockage, c, stock, None)
    asyncio.run(e.envoyer(Ctx(), "a1", "org--m"))
    assert len(c.appels) == 1 and c.appels[0][1].endswith("m-00002-of-00002.gguf")
    assert stockage.pose == [("a1", "org--m")]
