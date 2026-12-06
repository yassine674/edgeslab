# routes dans le concentrateur : sondage, ordre d'essai, repli, bascule, politique
import asyncio

import pytest

from edgeslab import ssh as S
from edgeslab.appareils import Concentrateur, ErreurAppareil
from edgeslab.stockage import Stockage


class Evenements:
    def publier(self, *a, **k):
        pass


class Faux:
    """Faux lien : l'appareil joint qui sert de relais."""
    def __init__(self):
        self.conn = type("C", (), {"close": lambda s: setattr(s, "ferme", True), "ferme": False})()
        self.mesures, self.moteur, self.modeles, self.rpc = [], {"etat": "arret"}, [], {}


@pytest.fixture
def c(tmp_path):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("pi", nom="pi", statut="approuve", materiel={"reseau": {"adresses": ["192.168.1.20"]}},
                            connexion={"hote": "pont", "pont": "pi", "utilisateur": "u", "cle_hote": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM+u1oQozxu9nwPrFYU2wP608+bsMuOl0iOFOPFespvL", "port": 22})
    st.enregistrer_appareil("jet", nom="jet", statut="approuve", materiel={"reseau": {"adresses": ["10.42.0.7"]}},
                            connexion={"hote": "pont", "pont": "jet", "utilisateur": "u", "cle_hote": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM+u1oQozxu9nwPrFYU2wP608+bsMuOl0iOFOPFespvL", "port": 22})
    return Concentrateur(st, Evenements(), None)


async def serveur_ssh():
    async def rep(lecteur, ecrivain):
        ecrivain.write(b"SSH-2.0-test\r\n")
        await ecrivain.drain()
        ecrivain.close()
    s = await asyncio.start_server(rep, "127.0.0.1", 0)
    return s, s.sockets[0].getsockname()[1]


async def test_sonde_une_route_directe_reelle_et_une_en_panne(c):
    s, port = await serveur_ssh()
    async with s:
        ok = await c.sonder_route("pi", {"id": "direct:x", "type": "direct", "hote": "127.0.0.1", "port": port})
        assert ok["ok"] and ok["latence_ms"] >= 0
    ko = await c.sonder_route("pi", {"id": "direct:y", "type": "direct", "hote": "127.0.0.1", "port": port})
    assert not ko["ok"] and ko["erreur"]


async def test_un_relais_joint_devient_une_route_et_sa_mesure_s_ajoute(c):
    pi = Faux()
    c.liens["pi"] = pi
    c.voisins["pi"] = {"10.42.0.7"}
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=True, latence_ms=40)

    async def fausse_commande(conn, demande, **k):
        assert demande == "sonder 10.42.0.7 22"
        return {"ok": True, "ms": 1.5}
    import edgeslab.appareils as A
    A.commande_json, vieux = fausse_commande, A.commande_json
    try:
        ids = [r["id"] for r in c.routes_de("jet")]
        assert "via:pi:10.42.0.7" in ids
        m = await c.sonder_route("jet", next(r for r in c.routes_de("jet") if r["type"] == "via"))
        assert m["ok"] and m["latence_ms"] == 41.5      # PC -> Pi (40) + Pi -> Jetson (1,5)
    finally:
        A.commande_json = vieux


async def test_joindre_essaie_la_meilleure_puis_se_replie(c, monkeypatch):
    c.mesures_routes["pi"] = {"direct:192.168.1.20": {"ok": True, "latence_ms": 3}, "pont": {"ok": True, "latence_ms": 90}}
    essais = []

    async def faux(cx, route, interdits=frozenset()):
        essais.append(route["id"])
        if route["id"].startswith("direct"):
            raise S.ErreurSSH("coupé", "injoignable")
        return "connexion"
    monkeypatch.setattr(c, "connexion_route", faux)
    conn, route = await c.joindre("pi")
    assert (conn, route["id"]) == ("connexion", "pont") and essais == ["direct:192.168.1.20", "pont"]
    assert c.mesures_routes["pi"]["direct:192.168.1.20"]["ok"] is False      # notée en panne


async def test_une_empreinte_differente_sur_une_adresse_apprise_ecarte_la_route_sans_bloquer(c, monkeypatch):
    async def faux(cx, route, interdits=frozenset()):
        if route["type"] == "direct":
            raise S.ErreurSSH("autre appareil", "empreinte")       # une autre machine a cette adresse chez eux
        return "ok"
    monkeypatch.setattr(c, "connexion_route", faux)
    assert (await c.joindre("pi"))[1]["id"] == "pont"


async def test_empreinte_de_la_route_d_origine_reste_une_erreur(c, monkeypatch):
    async def faux(cx, route, interdits=frozenset()):
        raise S.ErreurSSH("empreinte changée", "empreinte")
    monkeypatch.setattr(c, "connexion_route", faux)
    with pytest.raises(S.ErreurSSH) as e:
        await c.joindre("pi")
    assert e.value.code == "empreinte"


async def test_un_relais_ne_passe_jamais_par_la_cible(c, monkeypatch):
    c.voisins["jet"] = {"192.168.1.20"}
    c.voisins["pi"] = {"10.42.0.7"}
    vus = []

    async def faux(cx, route, interdits=frozenset()):
        vus.append((route["id"], set(interdits)))
        raise S.ErreurSSH("x", "injoignable")
    monkeypatch.setattr(c, "connexion_route", faux)
    with pytest.raises(S.ErreurSSH):
        await c.joindre("jet")
    assert all(i == "jet" or True for i, _ in vus)
    assert all("jet" in interdits for _, interdits in vus)   # la cible est interdite comme relais de ses relais


def test_politique_enregistree_et_bascule(c):
    lien = Faux()
    c.liens["pi"] = lien
    c.route_active["pi"] = "pont"
    c.mesures_routes["pi"] = {"pont": {"ok": True, "latence_ms": 90}, "direct:192.168.1.20": {"ok": True, "latence_ms": 3}}
    c.regler_politique("pi", "rapide")
    assert c.stockage.appareil("pi")["connexion"]["politique"] == "rapide"
    assert c._changer["pi"] == "direct:192.168.1.20" and lien.conn.ferme      # liaison coupée pour changer de route
    assert c.journal_routes["pi"][-1]["vers"] == "direct:192.168.1.20"
    with pytest.raises(ErreurAppareil):
        c.regler_politique("pi", "route-inventee")
    e = c.etat_routes("pi")
    assert e["politique"] == "rapide" and e["routes"][0]["id"] == "direct:192.168.1.20"


def test_route_forcee_disparue_revient_a_auto(c):
    c.regler_politique("pi", "pont")
    assert c.politique("pi") == "pont"
    c.stockage.enregistrer_appareil("pi", connexion={**c.stockage.appareil("pi")["connexion"], "politique": "direct:1.2.3.4"})
    assert c.politique("pi") == "auto"


FAUX_DUMBPIPE = """#!{python}
import asyncio, sys
port = int(sys.argv[sys.argv.index("--addr") + 1].rsplit(":", 1)[1])
async def rep(l, e):
    e.write(b"SSH-2.0-via-iroh\\r\\n"); await e.drain(); e.close()
async def main():
    s = await asyncio.start_server(rep, "127.0.0.1", port)
    async with s:
        await s.serve_forever()
asyncio.run(main())
"""


def test_route_iroh_mesuree_par_un_tunnel(c, tmp_path, monkeypatch):
    import sys
    exe = tmp_path / "dumbpipe"
    exe.write_text(FAUX_DUMBPIPE.format(python=sys.executable))
    exe.chmod(0o755)
    monkeypatch.setenv("EDGESLAB_DUMBPIPE", str(exe))
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "iroh": "endpointabc"})

    async def essai():
        route = next(r for r in c.routes_de("pi") if r["type"] == "iroh")
        return await c.sonder_route("pi", route)
    m = asyncio.run(essai())
    assert m["ok"] and m["latence_ms"] >= 0


def test_route_iroh_sans_dumbpipe_est_en_panne_pas_une_erreur(c, tmp_path, monkeypatch):
    monkeypatch.setenv("EDGESLAB_DUMBPIPE", str(tmp_path / "absent"))
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "iroh": "endpointabc"})

    async def essai():
        route = next(r for r in c.routes_de("pi") if r["type"] == "iroh")
        return await c.sonder_route("pi", route)
    m = asyncio.run(essai())
    assert not m["ok"] and "dumbpipe" in m["erreur"]
