# comptes et clés : enregistrement masqué, Tailscale (faux serveur), jeton Hugging Face
import httpx
import pytest
from fastapi.testclient import TestClient

from edgeslab import app as A
from edgeslab import comptes as CO
from edgeslab.catalogue import Catalogue
from edgeslab.stock import Stock
from edgeslab.stockage import Stockage


def test_nettoyer_refuse_les_jetons_douteux():
    assert CO.nettoyer("hugginface" if False else "huggingface", " hf_abcdefghij1234 ") == "hf_abcdefghij1234"
    for service, jeton in (("huggingface", "tskey-api-abcdefghij"), ("tailscale", "hf_abcdefghij"), ("tailscale", "tskey- avec espace"),
                           ("tailscale", "court"), ("inconnu", "hf_abcdefghij"), ("huggingface", "hf_" + "a" * 500)):
        with pytest.raises(CO.ErreurCompte):
            CO.nettoyer(service, jeton)
    assert CO.fin("hf_abcdefghij1234") == "1234"


@pytest.fixture
def appli(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    monkeypatch.setattr(A.etat, "stockage", st, raising=False)
    monkeypatch.setattr(A.etat, "catalogue", Catalogue(), raising=False)
    monkeypatch.setattr(A.etat, "stock", Stock(tmp_path / "s", st, None), raising=False)

    def fausse_api(requete: httpx.Request):
        assert requete.headers["authorization"] == "Bearer tskey-api-secret1234"
        if requete.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [
                {"name": "jetson.tail3db437.ts.net", "hostname": "jetson", "addresses": ["100.88.14.3", "fd7a::1"], "connectedToControl": True, "os": "linux"},
                {"name": "portable.tail3db437.ts.net", "hostname": "portable", "addresses": ["100.70.1.9"], "connectedToControl": False, "os": "windows"}]})
        if requete.url.path.endswith("/keys"):
            return httpx.Response(200, json={"key": "tskey-auth-abc123"})
        return httpx.Response(404)
    monkeypatch.setattr(A.etat, "transport_tailscale", httpx.MockTransport(fausse_api), raising=False)
    st.enregistrer_appareil("e1", nom="jetson", statut="approuve", connexion={"hote": "x", "utilisateur": "u"})
    return TestClient(A.app, raise_server_exceptions=False), st


def test_le_jeton_n_est_jamais_renvoye(appli):
    client, st = appli
    r = client.put("/api/comptes/tailscale", json={"jeton": "tskey-api-secret1234"})
    assert r.status_code == 200 and r.json()["configure"] and r.json()["fin"] == "1234"
    assert "secret" not in r.text
    assert "secret" not in client.get("/api/comptes").text
    assert st.jeton_compte("tailscale") == "tskey-api-secret1234"
    assert client.put("/api/comptes/tailscale", json={"jeton": "n'importe quoi"}).status_code == 400
    client.delete("/api/comptes/tailscale")
    assert st.jeton_compte("tailscale") is None


def test_appareils_du_tailnet_rapproches_des_edges(appli):
    client, _ = appli
    assert client.get("/api/tailscale/appareils").status_code == 409        # pas de jeton
    client.put("/api/comptes/tailscale", json={"jeton": "tskey-api-secret1234"})
    machines = client.get("/api/tailscale/appareils").json()["appareils"]
    jet = next(m for m in machines if m["nom"] == "jetson")
    assert jet["ip"] == "100.88.14.3" and jet["en_ligne"] and jet["edge"] == {"id": "e1", "nom": "jetson"}
    assert next(m for m in machines if m["nom"] == "portable")["edge"] is None
    assert client.post("/api/comptes/tailscale/tester").json() == {"ok": True, "detail": "2 appareil(s) dans le tailnet"}


def test_cle_d_appairage(appli):
    client, _ = appli
    client.put("/api/comptes/tailscale", json={"jeton": "tskey-api-secret1234"})
    r = client.post("/api/tailscale/cle").json()
    assert r["options"] == "--tailscale --cle-tailscale tskey-auth-abc123" and r["expire_s"] == 3600


def test_jeton_huggingface_applique_au_catalogue_et_au_stock(appli):
    client, _ = appli
    client.put("/api/comptes/huggingface", json={"jeton": "hf_abcdefghij1234"})
    assert A.etat.catalogue._http.headers["authorization"] == "Bearer hf_abcdefghij1234"
    assert A.etat.stock.jeton_hf == "hf_abcdefghij1234"
    client.delete("/api/comptes/huggingface")
    assert "authorization" not in A.etat.catalogue._http.headers and A.etat.stock.jeton_hf is None


def test_parametres_politique_par_defaut(appli, monkeypatch):
    c, st = appli

    class Faux:
        def etats(self):
            return [{"id": "e1"}]

        def _reveil_routes(self, id_):
            pass
    monkeypatch.setattr(A.etat, "concentrateur", Faux(), raising=False)
    r = c.get("/api/parametres").json()
    assert r["politique_defaut"] == "auto" and "rapide" in r["politiques"] and r["dossier_stock"]
    assert c.put("/api/parametres", json={"politique_defaut": "sur"}).json()["politique_defaut"] == "sur"
    assert st.reglage("politique_defaut") == "sur"
    assert c.put("/api/parametres", json={"politique_defaut": "n'importe quoi"}).status_code == 422
