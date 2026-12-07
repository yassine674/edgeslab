# radar : balayage du PC, appareils vus à travers un relais, appairage à travers un relais
import asyncio

import pytest

from edgeslab import appairage as AP
from edgeslab import radar as RA
from edgeslab.stockage import Stockage


def test_fabricant_par_adresse_mac():
    assert RA.fabricant("dc:a6:32:12:34:56") == "Raspberry Pi"
    assert RA.fabricant("48:B0:2D:00:00:01") == "NVIDIA"
    assert "aléatoire" in RA.fabricant("da:a1:19:00:00:01")        # bit « localement administrée » : téléphone probable
    assert RA.fabricant("00:11:22:33:44:55") is None and RA.fabricant(None) is None


def test_type_probable():
    assert RA.type_probable({"edgeslab": {"nom": "x"}, "ports": [47120]}) == "edge_attente"
    assert RA.type_probable({"ports": [22]}) == "ssh"
    assert RA.type_probable({"ports": []}) == "autre"


def test_un_serveur_local_est_vu_et_un_port_ferme_aussi():
    async def essai():
        srv = await asyncio.start_server(lambda r, w: w.close(), "127.0.0.1", 0)
        port = srv.sockets[0].getsockname()[1]
        assert await RA._essayer("127.0.0.1", port) == (True, True)
        srv.close()
        await srv.wait_closed()
        assert await RA._essayer("127.0.0.1", port) == (False, True)     # refusé : l'hôte répond
    asyncio.run(essai())


class FauxLien:
    conn = object()


class FauxConc:
    def __init__(self, ids):
        self.liens = {i: FauxLien() for i in ids}


@pytest.fixture
def banc(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("jet", nom="Jetson", statut="approuve", connexion={"hote": "192.168.43.7"},
                            materiel={"reseau": {"adresses": ["192.168.43.7", "10.42.0.1"]}})
    pc = [{"adresse": "192.168.43.7", "ports": [22], "vivant": True, "mac": "48:b0:2d:00:00:01"},
          {"adresse": "192.168.43.20", "ports": [], "vivant": True, "mac": "da:a1:19:00:00:02"}]    # un téléphone muet
    monkeypatch.setattr(RA, "balayer_pc", lambda profond, mdns, ultime=False: _rendre(pc))

    async def pas_de_mdns(_d=1.5):
        return []
    monkeypatch.setattr(RA.S, "chercher_appareils", pas_de_mdns)
    monkeypatch.setattr(RA.S, "chercher_annonces", pas_de_mdns)
    monkeypatch.setattr(RA, "adresses_propres", lambda: {"192.168.43.2"})
    return st


async def _rendre(x):
    return x


def test_la_pi_derriere_la_jetson_apparait_via_la_jetson(banc, monkeypatch):
    pi = {"adresse": "10.42.0.5", "ports": [47120, 22], "mac": "dc:a6:32:00:00:09", "edgeslab": {"nom": "raspberrypi", "edgeslab": True}}
    jet_voit = [pi, {"adresse": "10.42.0.1", "ports": [22]}]        # la Jetson se voit elle-même sur son autre interface

    async def par_relais(conc, id_, profond):
        return jet_voit
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    r = asyncio.run(RA.radar(FauxConc(["jet"]), banc, profond=False))
    pi_vue = next(h for h in r["hotes"] if h["adresse"] == "10.42.0.5")
    assert pi_vue["via"] == {"id": "jet", "nom": "Jetson"} and pi_vue["type"] == "edge_attente" and pi_vue["fabricant"] == "Raspberry Pi"
    assert r["relais"] == [{"id": "jet", "nom": "Jetson", "ok": True, "vus": 2}]
    # le balayage simple ne montre pas le téléphone muet, le profond oui
    assert not any(h["adresse"] == "192.168.43.20" for h in r["hotes"])
    r2 = asyncio.run(RA.radar(FauxConc(["jet"]), banc, profond=True))
    assert any(h["adresse"] == "192.168.43.20" and h["type"] == "autre" for h in r2["hotes"])


def test_un_appareil_deja_vu_par_le_pc_n_est_pas_repete_via_un_relais(banc, monkeypatch):
    async def par_relais(conc, id_, profond):
        return [{"adresse": "192.168.43.7", "ports": [22], "mac": "48:b0:2d:00:00:01"}]
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    r = asyncio.run(RA.radar(FauxConc(["jet"]), banc))
    assert [h["adresse"] for h in r["hotes"]].count("192.168.43.7") == 1
    assert r["hotes"][0]["via"] is None and r["hotes"][0]["deja_ajoute"] == "Jetson"


def test_meme_adresse_sur_deux_reseaux_differents_reste_deux_appareils(banc, monkeypatch):
    # le PC voit 192.168.43.20 chez lui ; la Jetson (autre réseau, 10.42.0.x) voit aussi « 192.168.43.20 » : autre machine
    banc.enregistrer_appareil("jet", materiel={"reseau": {"adresses": ["10.42.0.1"]}})

    async def par_relais(conc, id_, profond):
        return [{"adresse": "192.168.43.20", "ports": [22], "mac": "dc:a6:32:00:00:77"}]
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    r = asyncio.run(RA.radar(FauxConc(["jet"]), banc, profond=True))
    memes = [h for h in r["hotes"] if h["adresse"] == "192.168.43.20"]
    assert len(memes) == 2 and {bool(h["via"]) for h in memes} == {True, False}


def test_un_relais_en_panne_n_arrete_pas_le_radar(banc, monkeypatch):
    async def par_relais(conc, id_, profond):
        raise RuntimeError("le relais ne répond pas")
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    r = asyncio.run(RA.radar(FauxConc(["jet"]), banc))
    assert r["relais"][0]["ok"] is False and "ne répond pas" in r["relais"][0]["erreur"]
    assert r["hotes"]                                       # ce que le PC voit reste affiché


def test_appairer_a_travers_un_relais_ouvre_la_connexion_par_le_tunnel():
    appels = []

    class Tunnel:
        async def open_connection(self, adresse, port):
            appels.append((adresse, port))
            raise OSError("fin du test")
    with pytest.raises(AP.ErreurAppairage):
        asyncio.run(AP.appairer("10.42.0.5", "ABCDE", "cle", tunnel=Tunnel()))
    assert appels == [("10.42.0.5", AP.PORT)]


def test_nbstat_est_une_requete_valide():
    """12 octets d'en-tête, un nom de 32 caractères encodés, puis type NBSTAT (0x21) et classe IN."""
    assert len(RA.NBSTAT) == 12 + 1 + 32 + 1 + 4
    assert RA.NBSTAT[13:15] == b"CK" and RA.NBSTAT[-4:] == b"\x00\x21\x00\x01"


async def test_ultime_ajoute_les_appareils_qui_ne_repondent_qu_au_ping(monkeypatch):
    async def rien(ip, port):
        return False, False

    async def sondes(cibles):
        return {"192.168.1.9": "IMPRIMANTE"}, {"192.168.1.7": "Linux UPnP/1.0"}, {"192.168.1.5"}

    monkeypatch.setattr(RA.AP, "adresses_locales", lambda: {"192.168.1.5", "192.168.1.7", "192.168.1.9", "192.168.1.11"})
    monkeypatch.setattr(RA, "_essayer", rien)
    monkeypatch.setattr(RA, "macs_arp", lambda: {})
    monkeypatch.setattr(RA, "sondes_ultimes", sondes)
    vus = {h["adresse"]: h for h in await RA.balayer_pc(profond=True, ultime=True)}
    assert set(vus) == {"192.168.1.5", "192.168.1.7", "192.168.1.9"}      # le .11 ne répond à rien : absent
    assert vus["192.168.1.9"]["nom"] == "IMPRIMANTE" and vus["192.168.1.9"]["sources"] == ["netbios"]
    assert vus["192.168.1.5"]["sources"] == ["ping"]


async def test_funnel_non_configure_est_signale():
    class Accueil:
        reglages = {}
    r = await RA.etat_funnel(Accueil())
    assert r["ok"] is False and "adresse publique" in r["detail"] and r["conseil"]


def test_le_balayage_simple_montre_une_carte_edge_sans_ssh_ni_nom_mais_pas_un_telephone(banc, monkeypatch):
    async def par_relais(conc, id_, profond):
        return []
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    pc = [{"adresse": "192.168.43.30", "ports": [], "vivant": True, "mac": "dc:a6:32:00:00:05"},     # Raspberry Pi muette
          {"adresse": "192.168.43.31", "ports": [], "vivant": True, "mac": "da:a1:19:00:00:06"}]     # téléphone muet
    monkeypatch.setattr(RA, "balayer_pc", lambda profond, mdns, ultime=False: _rendre(pc))
    r = asyncio.run(RA.radar(FauxConc([]), banc))
    assert [h["adresse"] for h in r["hotes"]] == ["192.168.43.30"]
    assert r["appareils"][0]["categorie"] == "edge"


def test_un_relais_trop_lent_ne_bloque_pas_le_pc(banc, monkeypatch):
    async def par_relais(conc, id_, profond):
        await asyncio.sleep(30)
    monkeypatch.setattr(RA, "_par_relais", par_relais)
    import edgeslab.radar as mod
    vrai_wait_for = asyncio.wait_for

    async def court(coro, delai):
        return await vrai_wait_for(coro, 0.05 if delai in (15, 45) else delai)
    monkeypatch.setattr(mod.asyncio, "wait_for", court)
    r = asyncio.run(RA.radar(FauxConc(["jet"]), banc))
    assert r["relais"][0]["ok"] is False and "pas de réponse" in r["relais"][0]["erreur"]
    assert r["hotes"] and r["appareils"]
