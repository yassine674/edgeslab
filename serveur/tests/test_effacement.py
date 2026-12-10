import asyncio

from edgeslab import effacement as EF
from edgeslab.appareils import ErreurAppareil


class Stockage:
    d = {}

    def reglage(self, cle, defaut=None):
        import copy
        return copy.deepcopy(self.d.get(cle, defaut))

    def definir_reglage(self, cle, valeur):
        self.d[cle] = valeur


class Conc:
    def __init__(self):
        self.en_ligne, self.effaces = {"nano"}, []

    async def appeler_flux(self, id_, action, params, delai_silence=0):
        if id_ not in self.en_ligne:
            raise ErreurAppareil("hors ligne", "hors_ligne")
        self.effaces.append((id_, params["chemin"]))
        yield {"type": "fin"}


def test_la_copie_est_effacee_tout_de_suite_ou_a_la_reconnexion():
    s, c = Stockage(), Conc()
    EF.demander(s, ["nano", "pi"], "d1")
    for a in ("nano", "pi"):
        asyncio.run(EF.appliquer(s, c, a))
    assert c.effaces == [("nano", "/api/discussions/d1")]
    assert s.reglage(EF.CLE) == {"pi": ["d1"]}
    c.en_ligne.add("pi")
    asyncio.run(EF.appliquer(s, c, "pi"))
    assert c.effaces[-1] == ("pi", "/api/discussions/d1") and s.reglage(EF.CLE) == {}
