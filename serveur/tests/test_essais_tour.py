import asyncio

from edgeslab.essais import Essais


class Taches:
    def __init__(self):
        self.travaux = []

    def lancer(self, type_, travail, **k):
        self.travaux.append(travail)


class Ctx:
    def __init__(self, id_):
        self.id, self.etapes = id_, []

    async def progression(self, v, message=None, force=False):
        self.etapes.append(message["etape"])


class Conc:
    def definir_activite(self, *a):
        pass


class Exec:
    taches = Taches()


def test_deux_tests_sur_la_meme_carte_passent_l_un_apres_l_autre():
    x = Essais(None, Conc(), Exec())
    ordre = []

    async def mesure(ctx, a, m, r, o):
        ordre.append(f"début {ctx.id}")
        await asyncio.sleep(0.05)
        ordre.append(f"fin {ctx.id}")
        return {}

    x._t_rapide = mesure

    async def lancer():
        x.lancer("rapide", "pi", "m", {})
        x.lancer("rapide", "nano", "m", {"aides": ["pi"]})   # la Pi sert d'aide : elle est prise
        a, b = Ctx("a"), Ctx("b")
        await asyncio.gather(*(t(c) for t, c in zip(x.x.taches.travaux, (a, b))))
        return b.etapes

    assert asyncio.run(lancer()) == ["en attente"]
    assert ordre == ["début a", "fin a", "début b", "fin b"]


def test_le_redemarrage_a_froid_attend_que_la_memoire_revienne(monkeypatch):
    from edgeslab.appareils import ErreurAppareil
    x = Essais(None, Conc(), Exec())
    appels = []

    async def pret(ctx, a, m, r):
        appels.append(1)
        if len(appels) < 3:          # la mesure compte encore l'ancien moteur
            raise ErreurAppareil("ne tient pas", "trop_gros")
        return {"ok": True}

    async def sans_attendre(_):
        pass

    x._pret = pret
    monkeypatch.setattr(asyncio, "sleep", sans_attendre)
    assert asyncio.run(x._relancer(None, "pi", "m", {})) == {"ok": True}
    assert len(appels) == 3
