"""Diagnostic d'un edge coupé : ce qui s'est passé, ce qui a été essayé, quoi faire."""
from edgeslab import connexion as C

ROUTES = [{"id": "direct:10.0.0.2", "type": "direct", "hote": "10.0.0.2", "mesure": {"ok": False, "erreur": "délai dépassé"}},
          {"id": "iroh", "type": "iroh", "mesure": {"ok": False, "erreur": "x"}}]


def bilan(**k):
    base = {"nom": "pi", "en_ligne": False, "probleme": {"code": "injoignable", "message": "m"}, "vu": 1000.0,
            "routes": ROUTES, "avant": [], "noms": {}, "maintenant": 1000.0 + 3 * 60}
    return C.bilan(**{**base, **k})


def test_rien_ne_repond():
    r = bilan()
    assert r["resume"].startswith("pi ne répond sur aucun chemin depuis 3 min")
    assert [e["ok"] for e in r["essais"]] == [False, False] and r["essais"][0]["titre"] == "Réseau local (10.0.0.2)"
    assert "alimenté" in r["conseils"][0] and not any("quelques secondes" in c for c in r["conseils"])


def test_un_chemin_repond():
    r = bilan(routes=[ROUTES[0], {**ROUTES[1], "mesure": {"ok": True, "latence_ms": 150}}])
    assert "répond par Internet (iroh)" in r["resume"] and "reconnexion" in r["conseils"][0]


def test_la_cause_connue_avant_la_coupure_passe_en_premier():
    r = bilan(avant=["alimentation"])
    assert "alimentation" in r["conseils"][0].lower() and "Avant la coupure" in r["resume"]


def test_un_refus_n_est_pas_une_coupure_reseau():
    r = bilan(probleme={"code": "empreinte", "message": "m"})
    assert "retirez-le" in r["conseils"][0]


def test_connecte():
    r = bilan(en_ligne=True, probleme=None, routes=[{**ROUTES[1], "active": True, "mesure": {"ok": True, "latence_ms": 150}}])
    assert r["resume"] == "pi est connecté par Internet (iroh)." and r["conseils"] == []
