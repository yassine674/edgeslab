# envoi d'un modèle : direct depuis Hugging Face par l'appareil, sinon poussé par le PC (SSH)
import asyncio

import pytest

from edgeslab.appareils import ErreurAppareil
from edgeslab.execution import Execution
from edgeslab.stock import identifiant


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

    async def telecharger_direct(self, id_, relatif, taille, url, prog, jeton=None):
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


# --- installation en une fois : le PC et l'appareil téléchargent en même temps --------------------------------

def installer(tmp_path, direct_ok):
    ordre = []
    version = {"format": "Q4", "fichiers": ["m.Q4.gguf"], "tailles": [100], "taille_octets": 100}
    stockage = Stockage()
    present = {}
    stockage.modele = lambda _id: present.get("m")

    class StockPC(Stock):
        jeton_hf = "hf_x"

        async def telecharger(self, _ctx, depot, v, fiche):
            ordre.append("pc-debut")
            await asyncio.sleep(0.05)
            f = tmp_path / "m.Q4.gguf"
            f.write_bytes(b"x" * 100)
            present["m"] = {"id": identifiant("org/m", "Q4"), "depot": "org/m", "origine": "huggingface", "fichiers": ["m.Q4.gguf"]}
            ordre.append("pc-fin")

    c = Concentrateur(direct_ok)
    jetons = []

    async def direct(id_, relatif, taille, url, prog, jeton=None):
        ordre.append("edge")
        jetons.append(jeton)
        if not direct_ok:
            raise ErreurAppareil("pas d'Internet", "telechargement")
        c.liens["a1"].modeles = [{"chemin": relatif, "taille": taille}]
    c.telecharger_direct = direct
    e = Execution(stockage, c, StockPC(tmp_path / "m.Q4.gguf"), None)
    asyncio.run(e.installer(Ctx(), "a1", "org/m", version, {}))
    return ordre, c, stockage, jetons


def test_installer_telecharge_sur_le_pc_et_l_edge_en_meme_temps(tmp_path):
    ordre, c, stockage, jetons = installer(tmp_path, True)
    # l'edge commence pendant que le PC télécharge, et rien n'est renvoyé par SSH ensuite
    assert ordre.index("edge") < ordre.index("pc-fin") and jetons == ["hf_x"]
    assert not [x for x in c.appels if x[0] == "ssh"] and stockage.pose == [("a1", identifiant("org/m", "Q4"))]


def test_installer_sans_internet_sur_l_edge_envoie_depuis_le_pc(tmp_path):
    _, c, stockage, _ = installer(tmp_path, False)
    assert [x[0] for x in c.appels][-1] == "ssh" and stockage.pose == [("a1", identifiant("org/m", "Q4"))]


# --- suivi d'un téléchargement tenu par l'agent ----------------------------------------------------------------

def test_telechargement_survit_a_une_coupure_et_au_redemarrage_de_l_agent(monkeypatch):
    from edgeslab import appareils as AP
    from edgeslab.appareils import Concentrateur as Vrai
    dormir = asyncio.sleep
    monkeypatch.setattr(AP.asyncio, "sleep", lambda *_a: dormir(0))
    c = Vrai.__new__(Vrai)
    reponses = iter([ConnectionError("coupé"), {"etat": "absent"}, {"etat": "en_cours", "fait": 50, "debit": 5e6},
                     {"etat": "fini", "fait": 100}])
    appels, progres = [], []

    async def appeler(_id, action, params=None, **_k):
        appels.append(action)
        if action == "telechargement.etat":
            r = next(reponses)
            if isinstance(r, Exception):
                raise r
            return r
        return {"etat": "en_cours"}
    c.appeler = appeler

    async def prog(fait, total, debit):
        progres.append((fait, debit))
    assert asyncio.run(c.telecharger_direct("a1", "d/m.gguf", 100, "https://huggingface.co/o/m/resolve/main/m.gguf", prog)) == 100
    assert appels.count("telechargement") == 2        # relancé après le redémarrage de l'agent
    assert progres == [(50, 5e6), (100, None)] and appels[-1] == "modeles"


def test_erreur_definitive_de_l_agent_remonte(monkeypatch):
    from edgeslab import appareils as AP
    from edgeslab.appareils import Concentrateur as Vrai
    dormir = asyncio.sleep
    monkeypatch.setattr(AP.asyncio, "sleep", lambda *_a: dormir(0))
    c = Vrai.__new__(Vrai)

    async def appeler(_id, action, params=None, **_k):
        return {"etat": "erreur", "erreur": "modèle protégé (401)"} if action == "telechargement.etat" else {}
    c.appeler = appeler
    with pytest.raises(ErreurAppareil, match="protégé"):
        asyncio.run(c.telecharger_direct("a1", "d/m.gguf", 100, "https://huggingface.co/o/m/resolve/main/m.gguf"))


def test_les_versions_en_plusieurs_morceaux_donnent_la_taille_de_chaque_fichier():
    from edgeslab.catalogue import versions_depuis_arbre
    arbre = [{"type": "file", "path": "m-Q4_K_M-00002-of-00002.gguf", "size": 30},
             {"type": "file", "path": "m-Q4_K_M-00001-of-00002.gguf", "lfs": {"size": 70}},
             {"type": "file", "path": "m-Q8_0.gguf", "size": 200}]
    v = {x["format"]: x for x in versions_depuis_arbre(arbre)}
    assert v["Q4_K_M"]["fichiers"] == ["m-Q4_K_M-00001-of-00002.gguf", "m-Q4_K_M-00002-of-00002.gguf"]
    assert v["Q4_K_M"]["tailles"] == [70, 30] and v["Q8_0"]["tailles"] == [200]
