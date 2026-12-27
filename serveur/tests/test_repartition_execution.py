"""Découpage à l'exécution : ce qui est envoyé aux appareils, et le ménage autour."""
import asyncio

import pytest

from edgeslab import repartition as R
from edgeslab.execution import Execution

GIO = 1024 ** 3


def test_la_sortie_reste_sur_le_principal():
    # llama.cpp compte la couche de sortie parmi les couches déportées et la met sur le dernier aide
    a = R.arguments(["-m", "m.gguf", "-ngl", "0"], ["h:1", "h:2"], {"ngl": 5, "ts": [3, 2]})
    assert a[a.index("-ngl") + 1] == "6" and a[a.index("-ts") + 1] == "3,3"
    assert a[a.index("-ot") + 1] == R.SORTIE_SUR_LE_PRINCIPAL


def test_aucun_aide_utilisable_est_refuse():
    with pytest.raises(R.ErreurRepartition):
        R.arguments(["-m", "m.gguf"], [], {"ngl": 0, "ts": []})


def test_la_memoire_du_modele_deja_charge_est_comptee_libre():
    e = {"id": "n", "nom": "nano", "materiel": {"ram_totale": 4 * GIO}, "mesure": {"ram_disponible": GIO}, "fiche": {}}
    charge = {**e, "moteur": {"etat": "pret", "memoire_octets": GIO}}
    assert R.profil(charge)["utilisable"] - R.profil(e)["utilisable"] == GIO
    aide = {**e, "aide": {"actif": True, "memoire_octets": GIO}}
    assert R.profil(aide)["utilisable"] - R.profil(e)["utilisable"] == GIO


class Lien:
    def __init__(self, moteur=None, rpc=None):
        self.moteur, self.rpc = moteur or {"etat": "arret"}, rpc or {}


class Conc:
    def __init__(self, **liens):
        self.liens, self.appels = liens, []

    async def appeler(self, id_, action, params, delai=0):
        self.appels.append((id_, action))
        return {}


def execution(conc):
    x = Execution.__new__(Execution)
    x._essais_moteur, x._echec_recent = set(), set()
    x.c, x.repartitions = conc, {}
    return x


def test_un_serveur_d_aide_oublie_est_arrete():
    c = Conc(n=Lien(), p=Lien(rpc={"actif": True, "hote": "10.0.0.2", "port": 5000}))
    asyncio.run(execution(c).liberer("p"))
    assert ("p", "rpc.arreter") in c.appels


def test_un_serveur_d_aide_encore_utilise_est_garde():
    moteur = {"etat": "pret", "args": ["-m", "x", "--rpc", "10.0.0.2:5000"]}
    c = Conc(n=Lien(moteur), p=Lien(rpc={"actif": True, "hote": "10.0.0.2", "port": 5000}))
    asyncio.run(execution(c).liberer("n"))
    assert ("p", "rpc.arreter") not in c.appels


def test_un_aide_redemande_seul_arrete_d_abord_le_decoupage():
    c = Conc(n=Lien({"etat": "pret"}), p=Lien())
    x = execution(c)
    x.repartitions = {"n": {"aides": ["p"]}}
    asyncio.run(x.liberer("p"))
    assert ("n", "moteur.arreter") in c.appels and ("p", "rpc.arreter") in c.appels and "n" not in x.repartitions


def test_pas_de_fausse_alerte_gpu_pour_un_modele_decoupe():
    from edgeslab import diagnostic as D
    moteur = {"etat": "pret", "couches_gpu": [2, 25], "args": ["-ngl", "2", "--rpc", "h:1"]}
    assert not [c for c in D.sante([], moteur, "cuda") if c["code"] == "gpu_partiel"]
    assert [c for c in D.sante([], {**moteur, "args": ["-ngl", "2"]}, "cuda") if c["code"] == "gpu_partiel"]


def test_a_la_reconnexion_le_serveur_d_aide_reste_connu():
    from edgeslab.appareils import Lien as L
    rpc = {"type": "rpc", "actif": True, "hote": "h", "port": 1}
    assert L("p", None, None, {"aide": rpc}, "h").rpc == {"actif": True, "hote": "h", "port": 1}
    assert L("p", None, None, {}, "h").rpc == {}


def test_vitesse_predite_d_un_decoupage_sur_cortex_a57():
    # mesuré sur Nano + Pi 3 : Minnow 0.5B (515 Mo de poids) à 7,15 tokens/s, le moteur de groupe sur le processeur
    e = {"id": "n", "nom": "n", "acceleration": "cuda", "rendement": 0.7, "fiche": {"bande_passante_go_s": 25.6},
         "materiel": {"ram_totale": 4 * GIO, "os": "linux", "architecture": "arm64", "instructions": ["NEON"]}}
    v = R.vitesse([R.profil(e, groupe=True)], [24], 515e6 / 24)
    assert 6 < v["tokens_s"] < 9


async def _lire(x, flux):
    return [m async for m in x._surveiller_aides("n", flux)]


def test_un_aide_debranche_interrompt_une_reponse_bloquee():
    # vu avec llama.cpp : liaison gelée avec l'aide, llama-server ne répond plus et ne s'arrête pas
    async def bloque():
        yield {"type": "flux"}
        await asyncio.sleep(60)

    x = execution(Conc(n=Lien(), p=Lien(rpc={"actif": False})))
    x.c.etat = lambda id_: {"nom": "pi"}
    x.repartitions = {"n": {"aides": ["p"]}}
    with pytest.raises(Exception, match="pi s'est déconnecté"):
        asyncio.run(asyncio.wait_for(_lire(x, bloque()), 10))


def test_la_surveillance_laisse_passer_la_reponse():
    async def flux():
        for t in ("flux", "flux", "fin"):
            yield {"type": t}

    x = execution(Conc(n=Lien()))
    assert [m["type"] for m in asyncio.run(_lire(x, flux()))] == ["flux", "flux", "fin"]
