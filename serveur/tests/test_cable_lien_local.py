"""Câble direct sans DHCP : les appareils n'ont qu'une adresse de lien local (fe80::, ou 169.254.x.x)."""
from edgeslab import pc as PC
from edgeslab import routes as R


def _app(id_, interfaces, adresses=(), **cx):
    return {"id": id_, "connexion": {"hote": cx.pop("hote", "10.0.0.9"), "port": 22, **cx},
            "materiel": {"reseau": {"adresses": list(adresses), "interfaces": interfaces}}}


NANO = _app("nano", [{"nom": "eth0", "type": "ethernet", "lien_local": "fe80::1", "branche": True}])
PI = _app("pi", [{"nom": "eth0", "type": "ethernet", "lien_local": "fe80::2", "branche": True},
                 {"nom": "wlan0", "type": "wifi", "adresse": "192.168.0.20"}], ["192.168.0.20"])


def test_cibles_cable_avec_la_zone_du_relais():
    assert R.cibles_cable(NANO, ["eth0"]) == ["fe80::1%eth0"]
    assert R.cibles_cable(_app("x", [], ["169.254.3.4"]), ["eth0"]) == ["169.254.3.4"]


def test_un_wifi_n_a_pas_de_lien_local_de_cable():
    a = _app("x", [{"nom": "wlan0", "type": "wifi", "lien_local": "fe80::9"}])
    assert R.liens_locaux(a) == set()


def test_la_nano_derriere_la_pi_par_lien_local():
    routes = R.possibles(NANO, [NANO, PI], {"pi": {"fe80::1%eth0"}})
    via = [r for r in routes if r["type"] == "via"]
    assert via == [{"id": "via:pi:fe80::1%eth0", "type": "via", "via": "pi", "hote": "fe80::1%eth0", "port": 22, "cable": "eth0"}]


def test_un_voisin_inconnu_ne_donne_pas_de_route():
    routes = R.possibles(NANO, [NANO, PI], {"pi": {"fe80::77%eth0"}})
    assert not [r for r in routes if r["type"] == "via"]


def test_cable_sur_le_pc_sans_ipv4():
    routes = R.possibles(NANO, [NANO], {}, cables_pc=[{"nom": "enx0", "type": "usb"}])
    r = next(r for r in routes if r["id"] == "direct:fe80::1%enx0")
    assert r["cable"] == "enx0" and r["hote"] == "fe80::1%enx0"


def test_cables_pc_lit_carrier(tmp_path):
    for nom, carrier in (("enp0s1", "1"), ("enp0s2", "0")):
        d = tmp_path / nom
        d.mkdir()
        (d / "device").symlink_to(tmp_path)
        (d / "carrier").write_text(carrier + "\n")
    assert PC.cables_pc(str(tmp_path)) == [{"nom": "enp0s1", "type": "ethernet"}]


def test_une_route_via_est_un_cable_seulement_par_une_interface_filaire():
    nano = _app("nano", [{"nom": "eth0", "type": "ethernet", "adresse": "192.168.1.98", "branche": True},
                         {"nom": "wlan0", "type": "wifi", "adresse": "10.233.50.9"}])
    assert R.cable_du_relais(nano, "192.168.1.1") == "eth0"
    assert R.cable_du_relais(nano, "10.233.50.221") is None
    assert R.cable_du_relais(nano, "fe80::2%eth0") == "eth0"
    assert R.cable_du_relais(nano, "fe80::2%wlan0") is None


def test_possibles_marque_le_cable_du_relais():
    nano = _app("nano", [{"nom": "eth0", "type": "ethernet", "adresse": "192.168.1.98", "branche": True}])
    pi = _app("pi", [{"nom": "eth0", "type": "ethernet", "adresse": "192.168.1.1", "branche": True}],
              ["192.168.1.1", "10.233.50.221"])
    routes = {r["id"]: r for r in R.possibles(pi, [nano, pi], {"nano": {"192.168.1.1", "10.233.50.221"}})}
    assert routes["via:nano:192.168.1.1"]["cable"] == "eth0"
    assert "cable" not in routes["via:nano:10.233.50.221"]
