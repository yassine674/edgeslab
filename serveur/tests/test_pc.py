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


def _fausse_racine(tmp_path, specs):
    """specs : {nom: (fichiers/dossiers, lien device ou None)}"""
    for nom, (dossiers, lien) in specs.items():
        base = tmp_path / nom
        base.mkdir()
        for d in dossiers:
            (base / d).mkdir()
        if lien:
            (base / "device").symlink_to(lien)
    return str(tmp_path)


def test_type_d_interface_comme_l_agent(tmp_path):
    r = _fausse_racine(tmp_path, {"wlp1s0": (["wireless"], None), "enp0s31f6": ([], "../../devices/pci0000:00/0000:00:1f.6"),
                                  "enx00e04c": ([], "../../devices/pci0000:00/usb1/1-2/1-2:1.0"), "docker0": ([], None),
                                  "tailscale0": ([], None), "dummy0": ([], None)})
    attendu = {"wlp1s0": "wifi", "enp0s31f6": "ethernet", "enx00e04c": "usb", "docker0": "", "tailscale0": "tunnel", "dummy0": ""}
    assert {n: PC.type_interface(r, n) for n in attendu} == attendu


def test_un_cable_direct_n_a_pas_de_passerelle_et_porte_l_adresse():
    ifaces = [{"nom": "enx00e04c", "type": "usb", "adresse": "169.254.10.1", "reseau": "169.254.0.0/16", "passerelle": False},
              {"nom": "wlp1s0", "type": "wifi", "adresse": "192.168.1.5", "reseau": "192.168.1.0/24", "passerelle": True}]
    assert PC.cable_vers("169.254.77.2", ifaces) == "enx00e04c"
    assert PC.cable_vers("169.254.10.1", ifaces) is None            # c'est l'adresse du PC lui-même
    assert PC.cable_vers("192.168.1.20", ifaces) is None            # Wi-Fi : un réseau local, pas un câble
    assert PC.cable_vers("pas une ip", ifaces) is None
    filaire_routeur = [{"nom": "enp0s31f6", "type": "ethernet", "adresse": "192.168.1.5", "reseau": "192.168.1.0/24", "passerelle": True}]
    assert PC.cable_vers("192.168.1.20", filaire_routeur) is None   # un routeur au milieu : pas un câble direct


def test_la_route_directe_branchee_au_pc_est_marquee_cable():
    from edgeslab import routes as R
    ifaces = [{"nom": "enx00e04c", "type": "usb", "adresse": "10.42.0.1", "reseau": "10.42.0.0/24", "passerelle": False}]
    a = {"id": "jet", "connexion": {"hote": "10.42.0.77", "port": 22}, "materiel": {"reseau": {"adresses": ["10.42.0.77"]}}}
    routes = R.possibles(a, [a], {}, ifaces)
    assert routes[0]["type"] == "direct" and routes[0]["cable"] == "enx00e04c"
    assert "cable" not in R.possibles(a, [a], {})[0]               # sans interface connue : une route directe ordinaire
