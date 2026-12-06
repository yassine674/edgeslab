# interface de l'edge vue par le PC : la requête est rejouée sur l'appareil, la réponse revient en morceaux
import base64

import pytest
from fastapi.testclient import TestClient

from edgeslab import app as A
from edgeslab.appareils import ErreurAppareil


class Stock:
    def appareil(self, id_):
        return {"id": id_} if id_ == "pi" else None


class FauxConcentrateur:
    def __init__(self, messages=None, erreur=None):
        self.messages, self.erreur, self.appels = messages or [], erreur, []

    async def appeler_flux(self, id_, action, params=None, delai_silence=180):
        self.appels.append((id_, action, params))
        if self.erreur:
            raise self.erreur
        for m in self.messages:
            yield m
        yield {"type": "fin"}


def flux(donnees):
    return {"type": "flux", "donnees": donnees}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(A.etat, "stockage", Stock(), raising=False)
    return TestClient(A.app, raise_server_exceptions=False)


def test_la_requete_est_rejouee_et_la_reponse_revient_en_morceaux(client, monkeypatch):
    faux = FauxConcentrateur([flux({"statut": 200, "type_contenu": "application/json", "csp": "default-src 'none'"}),
                              flux({"octets": base64.b64encode(b'{"a":').decode()}),
                              flux({"octets": base64.b64encode(b'1}').decode()})])
    monkeypatch.setattr(A.etat, "concentrateur", faux, raising=False)
    r = client.get("/api/appareils/pi/interface/api/etat?theme=light")
    assert r.status_code == 200 and r.content == b'{"a":1}'
    assert r.headers["content-type"].startswith("application/json")
    assert r.headers["content-security-policy"] == "default-src 'none'"
    assert faux.appels == [("pi", "interface.http", {"methode": "GET", "chemin": "/api/etat?theme=light", "corps": ""})]


def test_le_corps_d_un_envoi_est_transmis(client, monkeypatch):
    faux = FauxConcentrateur([flux({"statut": 409, "type_contenu": "application/json"})])
    monkeypatch.setattr(A.etat, "concentrateur", faux, raising=False)
    r = client.post("/api/appareils/pi/interface/api/chat", content='{"message":"salut"}')
    assert r.status_code == 409
    assert faux.appels[0][2]["corps"] == '{"message":"salut"}' and faux.appels[0][2]["methode"] == "POST"


def test_appareil_inconnu_ou_hors_ligne(client, monkeypatch):
    assert client.get("/api/appareils/zzz/interface/").status_code == 404
    monkeypatch.setattr(A.etat, "concentrateur", FauxConcentrateur(erreur=ErreurAppareil("l'appareil est hors ligne", "hors_ligne")), raising=False)
    assert client.get("/api/appareils/pi/interface/").status_code == 503
