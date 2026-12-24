"""Bouton Connecter : réveil immédiat de la boucle de reconnexion."""
import asyncio

from edgeslab.appareils import Concentrateur


def _c():
    c = Concentrateur.__new__(Concentrateur)
    c.liens, c._reveil, c.surveillances, c.veilleurs = {}, {}, {}, {}
    c.surveiller = lambda id_: None
    return c


def test_un_reveil_demande_avant_l_attente_n_est_pas_perdu():
    c = _c()

    async def scenario():
        c.reveiller("a")                      # pas encore d'évènement : il doit être créé et gardé
        c._reveil.setdefault("a", asyncio.Event()).set()
        debut = asyncio.get_running_loop().time()
        await c._dormir("a", 5)
        return asyncio.get_running_loop().time() - debut

    assert asyncio.run(scenario()) < 1


def test_connecter_rend_vrai_des_que_la_liaison_existe():
    c = _c()

    async def scenario():
        async def joindre():
            await asyncio.sleep(0.3)
            c.liens["a"] = object()
        asyncio.get_running_loop().create_task(joindre())
        return await c.connecter("a", delai=3)

    assert asyncio.run(scenario()) is True


def test_connecter_rend_faux_apres_le_delai():
    assert asyncio.run(_c().connecter("a", delai=0.5)) is False
