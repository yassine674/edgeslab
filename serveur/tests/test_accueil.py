# l'accueil : inscription, acceptation, jeton, script servi, pont de bout en bout (sans SSH)
import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from edgeslab.accueil import Accueil, application
from edgeslab.stockage import Stockage


class Evenements:
    def __init__(self):
        self.recus = []

    def publier(self, type_, donnees, bruyant=False):
        self.recus.append((type_, donnees))


@pytest.fixture
def accueil(tmp_path):
    agents = tmp_path / "agents"
    agents.mkdir()
    (agents / "install.sh").write_text("#!/usr/bin/env bash\n{\necho installe\n}\n")
    (agents / "edgeslab-agent-linux-arm64").write_bytes(b"binaire")
    stockage = Stockage(tmp_path / "t.db")
    a = Accueil(tmp_path, agents, "ssh-ed25519 AAAAcle pc", Evenements(), stockage)
    a.ouvrir_inscription()
    a.regler_acceptation_auto(False)   # les tests d'acceptation manuelle ; l'automatique a son propre test
    return a, application(a, agents)


def _corps(a, **plus):
    return {"jeton": a.jeton, "id": "7e6af7ec43a0f316", "secret": "s" * 32, "nom": "nano", "utilisateur": "jetson",
            "cle_hote": "ssh-ed25519 AAAAhote", "materiel": {"modele": "Jetson Nano"}, **plus}


def test_script_avec_les_reglages_du_pc(accueil):
    a, app = accueil
    c = TestClient(app)
    assert c.get("/i/mauvais").status_code == 404
    t = c.get(f"/i/{a.jeton}", headers={"x-forwarded-host": "pc.ts.net", "x-forwarded-proto": "https"}).text
    assert t.startswith("#!/usr/bin/env bash\nexport EDGESLAB_SANS_QUESTION=1")
    assert "--pont 'https://pc.ts.net'" in t and f"--jeton '{a.jeton}'" in t and "--cle-pc 'ssh-ed25519 AAAAcle pc'" in t
    assert "echo installe" in t and t.count("#!") == 1
    assert c.get("/a/linux-arm64").content == b"binaire"
    assert c.get("/a/../../etc/passwd").status_code == 404 and c.get("/a/linux-sparc").status_code == 404


def test_inscription_puis_acceptation(accueil):
    a, app = accueil
    c = TestClient(app)
    assert c.post("/inscrire", json=_corps(a, jeton="faux")).status_code == 403
    assert c.post("/inscrire", json=_corps(a, secret="court")).status_code == 400
    assert c.post("/inscrire", json=_corps(a)).json() == {"etat": "attente"}
    assert [x["nom"] for x in a.etat()["attente"]] == ["nano"]
    assert a.evenements.recus[-1][0] == "attente"
    assert c.get("/statut/7e6af7ec43a0f316", params={"secret": "x" * 32}).status_code == 404
    assert c.get("/statut/7e6af7ec43a0f316", params={"secret": "s" * 32}).json() == {"etat": "attente"}
    a.accepter("7e6af7ec43a0f316")
    assert c.get("/statut/7e6af7ec43a0f316", params={"secret": "s" * 32}).json() == {"etat": "accepte"}
    assert c.post("/inscrire", json=_corps(a)).json() == {"etat": "accepte"}
    cx = a.stockage.appareil("7e6af7ec43a0f316")["connexion"]
    assert cx["pont"] == "7e6af7ec43a0f316" and cx["utilisateur"] == "jetson" and "s" * 32 not in json.dumps(cx)


def test_refus(accueil):
    a, app = accueil
    c = TestClient(app)
    c.post("/inscrire", json=_corps(a))
    a.refuser("7e6af7ec43a0f316")
    assert c.get("/statut/7e6af7ec43a0f316", params={"secret": "s" * 32}).json() == {"etat": "refuse"}


def test_pont_refuse_un_secret_inconnu_et_signale_un_appareil_absent(accueil):
    a, app = accueil
    c = TestClient(app)
    c.post("/inscrire", json=_corps(a))
    a.accepter("7e6af7ec43a0f316")
    with pytest.raises(Exception):
        with c.websocket_connect("/pont/7e6af7ec43a0f316?secret=mauvais"):
            pass
    from edgeslab import ssh as S
    with pytest.raises(S.ErreurSSH) as e:
        asyncio.run(a.ouvrir("7e6af7ec43a0f316", delai=0.3))
    assert e.value.code == "injoignable"


def test_lien_long_cle_publique_et_code(accueil):
    a, app = accueil
    c = TestClient(app)
    assert len(a.jeton) >= 40
    assert c.get("/c/faux").status_code == 404
    assert c.get(f"/c/{a.jeton}").text == "ssh-ed25519 AAAAcle pc"
    c.post("/inscrire", json=_corps(a, code="k7m-2x9!"))
    assert a.etat()["attente"][0]["code"] == "K7M2X"
    ancien = a.jeton
    a.regenerer()
    assert a.jeton != ancien and c.get(f"/c/{ancien}").status_code == 404
    a.regler_url("https://pc.ts.net")
    assert a.etat()["lien"] == f"https://pc.ts.net/c/{a.jeton}"


def test_inscription_fermee_sauf_page_ajouter_ouverte(accueil):
    a, app = accueil
    c = TestClient(app)
    a.ouvert_jusqua = 0
    assert c.get(f"/c/{a.jeton}").status_code == 404 and c.get(f"/i/{a.jeton}").status_code == 404
    assert c.post("/inscrire", json=_corps(a)).status_code == 404
    a.ouvrir_inscription()
    assert c.post("/inscrire", json=_corps(a)).json() == {"etat": "attente"}
    a.ouvert_jusqua = 0   # déjà en attente : il peut continuer d'interroger son statut et se réinscrire
    assert c.post("/inscrire", json=_corps(a)).json() == {"etat": "attente"}
    assert c.get("/statut/7e6af7ec43a0f316", params={"secret": "s" * 32}).json() == {"etat": "attente"}


def test_acceptation_automatique_pendant_l_ajout(accueil):
    a, app = accueil
    c = TestClient(app)
    a.regler_acceptation_auto(True)
    assert c.post("/inscrire", json=_corps(a)).json() == {"etat": "accepte"}
    assert a.etat()["attente"] == [] and a.stockage.appareil("7e6af7ec43a0f316")["statut"] == "approuve"
    # sans clé SSH de l'appareil : reste en attente (rien à autoriser)
    r = c.post("/inscrire", json=_corps(a, id="aaaaaaaaaaaaaaaa", cle_hote="")).json()
    assert r == {"etat": "attente"}
    # réglage coupé : retour à l'acceptation manuelle
    a.regler_acceptation_auto(False)
    assert c.post("/inscrire", json=_corps(a, id="bbbbbbbbbbbbbbbb")).json() == {"etat": "attente"}
