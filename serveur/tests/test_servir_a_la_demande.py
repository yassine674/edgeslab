# Chargement à la demande pour /v1 : quel edge, quel groupe, et jamais en écrasant un modèle qui sert quelqu'un
import pytest

from edgeslab.appareils import ErreurAppareil
from edgeslab.execution import Execution


class Lien:
    def __init__(self, moteur):
        self.moteur = moteur


class Stockage:
    def __init__(self, groupes=()):
        self._g = list(groupes)

    def modele(self, id_):
        return {"id": id_} if id_ == "m" else None

    def groupes(self):
        return self._g


class Concentrateur:
    def __init__(self, edges, liens):
        self._e, self.liens = edges, liens

    def etats(self):
        return self._e

    def etat(self, id_):
        return next((e for e in self._e if e["id"] == id_), None)


def edge(id_, nom, en_ligne=True):
    return {"id": id_, "nom": nom, "en_ligne": en_ligne, "statut": "approuve"}


def fabrique(edges, liens, groupes=(), ne_tient_pas=()):
    ex = Execution(Stockage(groupes), Concentrateur(edges, liens), None, None)
    ex.demarres = []

    def reglages(id_, modele, r, appliques=True):
        if id_ in ne_tient_pas:
            raise ErreurAppareil("trop gros", "memoire")
        return r
    ex.reglages_complets = reglages

    async def demarrer(ctx, id_, modele_id, r):
        ex.demarres.append((id_, modele_id, r))
    ex.demarrer = demarrer
    return ex


async def test_choisit_l_edge_qui_ne_sert_personne_d_autre():
    ex = fabrique([edge("a", "nano"), edge("b", "pi")], {"a": Lien({"etat": "pret", "modele": "autre"}), "b": Lien({"etat": "arret"})})
    r = await ex.servir_a_la_demande("m")
    assert r == {"appareil": "b", "nom": "pi", "modele": "m"} and ex.demarres == [("b", "m", {})]


async def test_ignore_les_edges_hors_ligne_ou_trop_petits_et_respecte_l_indice():
    ex = fabrique([edge("a", "nano"), edge("b", "pi"), edge("c", "gros", en_ligne=False)], {}, ne_tient_pas={"a"})
    assert (await ex.servir_a_la_demande("m"))["appareil"] == "b"
    with pytest.raises(ErreurAppareil, match="aucun edge en ligne"):
        await ex.servir_a_la_demande("m", "gros")


async def test_modele_absent_du_stock():
    ex = fabrique([edge("a", "nano")], {})
    with pytest.raises(ErreurAppareil, match="absent du stock"):
        await ex.servir_a_la_demande("inconnu")


async def test_un_groupe_decoupe_le_modele_entre_ses_membres():
    ex = fabrique([edge("a", "nano"), edge("b", "pi")], {}, groupes=[{"id": "g1", "nom": "groupe1", "membres": ["a", "b"]}])
    ex.decoupage_groupe = lambda g, m: ["a", "b"]
    r = await ex.servir_a_la_demande("m", "groupe1")
    assert r["appareil"] == "a" and ex.demarres == [("a", "m", {"aides": ["b"]})]
