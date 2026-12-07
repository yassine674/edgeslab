# routes d'un appareil : candidates, classement selon la politique, bascule avec hystérésis
from edgeslab import routes as R


def appareil(id_, adresses=(), cx=None):
    return {"id": id_, "materiel": {"reseau": {"adresses": list(adresses)}}, "connexion": cx or {}}


def test_routes_de_base_selon_la_connexion_enregistree():
    pont = appareil("p", cx={"hote": "pont", "pont": "p", "utilisateur": "u"})
    assert [r["type"] for r in R.possibles(pont, [pont], {})] == ["pont"]
    direct = appareil("d", cx={"hote": "192.168.1.9", "utilisateur": "u", "port": 22})
    r = R.possibles(direct, [direct], {})
    assert [(x["type"], x["hote"]) for x in r] == [("direct", "192.168.1.9")]
    par = appareil("j", cx={"hote": "10.42.0.7", "via": "pi", "utilisateur": "u"})
    pi = appareil("pi")
    assert [(x["type"], x["via"]) for x in R.possibles(par, [par, pi], {})] == [("via", "pi")]


def test_adresses_locales_annoncees_donnent_une_route_directe_sans_doublon():
    a = appareil("pi", ["192.168.1.20", "127.0.0.1", "8.8.8.8", "169.254.3.4"], {"hote": "pont", "pont": "pi", "utilisateur": "u"})
    ids = [r["id"] for r in R.possibles(a, [a], {})]
    assert ids == ["pont", "direct:192.168.1.20"]


def test_un_appareil_joint_qui_voit_la_cible_devient_un_relais():
    pi = appareil("pi", ["192.168.1.20"], {"hote": "pont", "pont": "pi", "utilisateur": "u"})
    jet = appareil("jet", ["10.42.0.7"], {"hote": "pont", "pont": "jet", "utilisateur": "u"})
    voisins = {"pi": {"10.42.0.7", "192.168.1.1"}}      # la Pi voit l'adresse de la Jetson
    ids = [r["id"] for r in R.possibles(jet, [pi, jet], voisins)]
    assert "via:pi:10.42.0.7" in ids and "pont" in ids and "direct:10.42.0.7" in ids
    # un appareil qui ne voit pas la cible n'est pas proposé, ni la cible comme son propre relais
    assert not [i for i in R.possibles(pi, [pi, jet], voisins) if i["type"] == "via"]


def _r(id_, type_):
    return {"id": id_, "type": type_}


def test_classement_rapide_sur_et_auto():
    routes = [_r("pont", "pont"), _r("direct:a", "direct"), _r("via:x:b", "via")]
    m = {"pont": {"ok": True, "latence_ms": 80}, "direct:a": {"ok": True, "latence_ms": 40}, "via:x:b": {"ok": True, "latence_ms": 5}}
    ids = lambda p: [r["id"] for r in R.classer(routes, m, p)]
    assert ids("rapide") == ["via:x:b", "direct:a", "pont"]
    assert ids("sur") == ["direct:a", "via:x:b", "pont"]          # le moins exposé d'abord
    assert ids("via:x:b")[0] == "via:x:b" and ids("pont")[0] == "pont"   # route forcée
    # auto : à vitesse proche (20 %), la moins exposée gagne
    m["direct:a"]["latence_ms"] = 5.5
    assert ids("auto")[0] == "direct:a"
    m["direct:a"]["latence_ms"] = 30
    assert ids("auto")[0] == "via:x:b"


def test_route_en_panne_ou_inconnue_passe_apres_les_routes_valides():
    routes = [_r("pont", "pont"), _r("direct:a", "direct"), _r("inconnue", "iroh")]
    m = {"pont": {"ok": True, "latence_ms": 80}, "direct:a": {"ok": False, "erreur": "refusé"}}
    assert [r["id"] for r in R.classer(routes, m, "rapide")] == ["inconnue", "pont", "direct:a"]   # le pont est un secours


def test_le_debit_compte_dans_le_cout():
    routes = [_r("a", "direct"), _r("b", "iroh")]
    m = {"a": {"ok": True, "latence_ms": 2, "debit_mbps": 1}, "b": {"ok": True, "latence_ms": 60, "debit_mbps": 400}}
    assert R.classer(routes, m, "rapide")[0]["id"] == "b"       # 1 Mbit/s : 8 s par Mo, bien pire


def test_bascule_avec_hysteresis():
    routes = [_r("iroh", "iroh"), _r("direct:a", "direct")]
    m = {"iroh": {"ok": True, "latence_ms": 80}, "direct:a": {"ok": True, "latence_ms": 70}}
    # un gain de 12 % ne vaut pas une coupure
    assert R.meilleure_route(routes, m, "rapide", active="iroh") is None
    m["direct:a"]["latence_ms"] = 20
    assert R.meilleure_route(routes, m, "rapide", active="iroh") == "direct:a"
    # la route active tombe : on bascule tout de suite
    m["iroh"] = {"ok": False}
    m["direct:a"]["latence_ms"] = 79
    assert R.meilleure_route(routes, m, "rapide", active="iroh") == "direct:a"
    # politique « sûre » : on quitte iroh pour une route moins exposée même un peu plus lente
    m["iroh"] = {"ok": True, "latence_ms": 50}
    assert R.meilleure_route(routes, m, "sur", active="iroh") == "direct:a"
    # route forcée
    assert R.meilleure_route(routes, m, "iroh", active="direct:a") == "iroh"
    assert R.meilleure_route(routes, m, "iroh", active="iroh") is None


def test_politique_inconnue_revient_a_auto():
    assert R.politique_valide("n'importe quoi", ["pont"]) == "auto"
    assert R.politique_valide("rapide", []) == "rapide"
    assert R.politique_valide("x", ["pont", "x"]) == "x"
    assert R.politique_valide("pont", ["pont", "x"]) == "auto"


def test_route_iroh_proposee_seulement_avec_un_ticket():
    sans = appareil("a", cx={"hote": "pont", "pont": "a", "utilisateur": "u"})
    assert "iroh" not in [r["id"] for r in R.possibles(sans, [sans], {})]
    avec = appareil("a", cx={"hote": "pont", "pont": "a", "utilisateur": "u", "iroh": "endpointabc"})
    iroh = [r for r in R.possibles(avec, [avec], {}) if r["type"] == "iroh"]
    assert iroh == [{"id": "iroh", "type": "iroh", "ticket": "endpointabc"}]


def test_route_tailscale_proposee_avec_l_adresse_du_tailnet():
    a = appareil("a", cx={"hote": "pont", "pont": "a", "utilisateur": "u", "tailscale": "100.88.14.3"})
    ts = [r for r in R.possibles(a, [a], {}) if r["type"] == "tailscale"]
    assert ts == [{"id": "tailscale", "type": "tailscale", "hote": "100.88.14.3", "port": 22}]
    assert R.EXPOSITION["tailscale"] == R.EXPOSITION["iroh"] == 1     # pas d'adresse publique


def test_auto_prefere_tailscale_a_internet_et_au_relais_si_vitesse_proche():
    routes = [_r("pont", "pont"), _r("tailscale", "tailscale")]
    m = {"pont": {"ok": True, "latence_ms": 60}, "tailscale": {"ok": True, "latence_ms": 65}}
    assert R.classer(routes, m, "auto")[0]["id"] == "tailscale"


def test_une_adresse_100_x_est_reconnue_comme_une_route_tailscale():
    """Appareil ajouté à la main avec son adresse Tailscale : ce n'est pas une route « réseau local »."""
    a = {"id": "j", "connexion": {"hote": "100.88.14.3", "port": 22}, "materiel": {"reseau": {"adresses": ["192.168.1.30", "100.88.14.3"]}}}
    r = R.possibles(a, [a], {})
    types = {x["id"]: x["type"] for x in r}
    assert types["tailscale"] == "tailscale"
    assert "direct:100.88.14.3" not in types                         # plus classée « direct »
    assert types["direct:192.168.1.30"] == "direct"
    assert sum(1 for x in r if x["type"] == "tailscale") == 1        # annoncée aussi par l'appareil : une seule route


def test_est_tailscale():
    assert R.est_tailscale("100.64.0.1") and R.est_tailscale("100.127.255.254")
    assert not R.est_tailscale("100.128.0.1") and not R.est_tailscale("192.168.1.2") and not R.est_tailscale("pas une ip")
