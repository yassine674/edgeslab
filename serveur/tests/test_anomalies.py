# dérives : une baisse qui dure est une anomalie, une mesure isolée ou dégradée n'en est pas une
from edgeslab import anomalies as AN


def serie(recentes, avant, temp_r=60, temp_a=60, nr=5, na=10, **kw):
    """Liste la plus récente en premier : nr mesures récentes puis na plus anciennes."""
    f = lambda v, t: {"modele": "m", "ecriture": v, "n_gen": 64, "temp_c": t, "degrade": 0, "reparti": 0, **kw}  # noqa: E731
    return [f(recentes, temp_r) for _ in range(nr)] + [f(avant, temp_a) for _ in range(na)]


def test_baisse_durable_de_vitesse():
    c = AN.deriver(serie(5.0, 8.0))
    assert [x["code"] for x in c] == ["derive_vitesse"] and c[0]["niveau"] == "attention"
    assert "5,0" in c[0]["detail"].replace(".", ",") or "5.0" in c[0]["detail"]
    assert AN.deriver(serie(3.0, 8.0))[0]["niveau"] == "probleme"


def test_vitesse_stable_ou_mesure_isolee_ne_declenche_rien():
    assert AN.deriver(serie(7.8, 8.0)) == []
    une_mesure_basse = serie(8.0, 8.0)
    une_mesure_basse[0]["ecriture"] = 2.0                     # un seul point bas : la médiane des 5 tient
    assert AN.deriver(une_mesure_basse) == []


def test_pas_assez_d_historique_ou_mesures_degradees_ignorees():
    assert AN.deriver(serie(3.0, 8.0, na=4)) == []
    assert AN.deriver(serie(3.0, 8.0, degrade=1)) == []        # swap / bridage : déjà expliqué par le diagnostic
    assert AN.deriver(serie(3.0, 8.0, reparti=1)) == []


def test_la_chaleur_est_donnee_comme_piste():
    c = AN.deriver(serie(5.0, 8.0, temp_r=78, temp_a=62))
    assert "16 °C" in c[0]["detail"] and "ventilation" in c[0]["detail"]
    seule = AN.deriver(serie(8.0, 8.0, temp_r=75, temp_a=60))
    assert [x["code"] for x in seule] == ["derive_temperature"]


def test_seul_le_modele_en_cours_est_compare():
    autre = [{"modele": "autre", "ecriture": 1.0, "n_gen": 64, "temp_c": 60, "degrade": 0, "reparti": 0}] * 20
    assert AN.deriver(serie(8.0, 8.0) + autre) == []
