from fastapi import FastAPI
from fastapi.testclient import TestClient

from edgeslab.securite import SeulementAgents, certificat, empreinte, empreinte_courte


def test_certificat_cree_une_fois(tmp_path):
    cert, cle, e = certificat(tmp_path)
    assert e.startswith("sha256//") and len(e) == len("sha256//") + 44
    assert oct(cle.stat().st_mode & 0o777) == "0o600"
    # deuxième lancement : même certificat, même empreinte
    assert certificat(tmp_path)[2] == e == empreinte(cert)
    assert len(empreinte_courte(e)) == 19 and empreinte_courte(e).count("-") == 3


def test_port_des_appareils_ne_sert_que_les_agents():
    app = FastAPI()

    @app.get("/api/agent/sante")
    def sante():
        return {"ok": True}

    @app.get("/api/etat")
    def etat():
        return {"secret": True}

    @app.get("/installer.sh")
    def installeur():
        return "script"

    client = TestClient(SeulementAgents(app))
    assert client.get("/api/agent/sante").status_code == 200
    assert client.get("/installer.sh").status_code == 200
    assert client.get("/api/etat").status_code == 404
    assert client.get("/").status_code == 404
