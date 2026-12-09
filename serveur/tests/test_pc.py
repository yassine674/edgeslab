# ce que le PC a de configuré, détecté seul
from edgeslab import pc as PC


def test_tailscale_detecte_par_l_interface(monkeypatch):
    monkeypatch.setattr(PC.socket, "if_nameindex", lambda: [(1, "lo"), (2, "wlan0"), (3, "tailscale0")])
    ips = {"lo": "127.0.0.1", "wlan0": "192.168.1.5", "tailscale0": "100.78.205.97"}
    monkeypatch.setattr(PC, "adresse_interface", lambda n: ips.get(n))
    r = PC.tailscale_local()
    assert r == {"actif": True, "ip": "100.78.205.97", "interface": "tailscale0"}


def test_pas_de_tailscale_si_aucune_interface_100(monkeypatch):
    monkeypatch.setattr(PC.socket, "if_nameindex", lambda: [(1, "lo"), (2, "wlan0")])
    monkeypatch.setattr(PC, "adresse_interface", lambda n: {"lo": "127.0.0.1", "wlan0": "192.168.1.5"}.get(n))
    assert PC.tailscale_local()["actif"] is False


def test_etat_dit_quels_edges_sont_dans_le_tailnet(monkeypatch):
    monkeypatch.setattr(PC, "tailscale_local", lambda: {"actif": True, "ip": "100.1.1.1", "interface": "tailscale0"})
    r = PC.etat("SHA256:x", True, None, [{"nom": "nano", "connexion": {"route": "tailscale"}}, {"nom": "pi", "connexion": {"route": "iroh"}}])
    assert r["tailscale"]["edges"] == ["nano"] and r["tailscale"]["cle_api"] is False
    assert r["huggingface"]["jeton"] is True and r["ssh"]["empreinte"] == "SHA256:x"
