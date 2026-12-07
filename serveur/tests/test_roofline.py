# roofline : plafond mémoire en écriture, calcul en lecture, rendement recalé sur les mesures saines
from edgeslab import roofline as RL
from edgeslab.catalogue import SELECTION

GO = 1024 ** 3
M = next(m for m in SELECTION if m["depot"] == "unsloth/Qwen3-4B-GGUF")
Q4 = next(v for v in M["versions"] if v["format"] == "Q4_K_M")
MODELE = {"taille_octets": Q4["taille_octets"], "format": "Q4_K_M", "architecture": M["architecture"]}


def test_plafond_decodage_est_bande_passante_sur_octets_lus():
    p = RL.plafond_decodage(2 * GO, 20)
    assert abs(p - 20e9 / (2 * GO)) < 1e-6
    # un contexte rempli ajoute le cache KV aux octets lus : le plafond baisse
    long = RL.plafond_decodage(MODELE["taille_octets"], 20, arch=MODELE["architecture"], contexte=8192, type_kv="f16")
    court = RL.plafond_decodage(MODELE["taille_octets"], 20, arch=MODELE["architecture"], contexte=0)
    assert long < court
    assert RL.plafond_decodage(2 * GO, None) is None


def test_ecriture_limitee_par_la_memoire_pas_par_le_calcul():
    # 2 opérations par poids de 0,5 à 1 octet : quelques opérations par octet, très loin des dizaines d'une carte
    i = RL.intensite_arithmetique(Q4["taille_octets"], M["architecture"]["nb_param"])
    assert 1 < i < 6


def pts(vitesse, n=5, **kw):
    return [{"poids_octets": 2 * GO, "ecriture": vitesse, "format": "Q4_K_M", "n_gen": 64, **kw} for _ in range(n)]


def test_rendement_mesure_median_des_mesures_saines():
    plafond = 20e9 / (2 * GO)                                   # ≈ 9,3 tokens/s
    r = RL.rendement_mesure(pts(plafond * 0.6), 20)
    assert abs(r - 0.6) < 0.01
    # les mesures dégradées, réparties ou trop courtes ne comptent pas
    bruit = pts(plafond * 0.1, 3, degrade=1) + pts(plafond * 0.1, 3, reparti=1) + pts(plafond * 0.1, 3, n_gen=4)
    assert abs(RL.rendement_mesure(pts(plafond * 0.6) + bruit, 20) - 0.6) < 0.01
    assert RL.rendement_mesure(pts(plafond * 0.6, 2), 20) is None      # pas assez de mesures
    assert RL.rendement_mesure(pts(plafond * 5), 20) == RL.RENDEMENT_MAX


def test_analyser_dit_si_l_appareil_est_au_plafond():
    plafond = RL.plafond_decodage(MODELE["taille_octets"], 20)
    a = {"bande_passante_go_s": 20, "rendement": 0.6, "gflops_max": 100}
    r = RL.analyser(MODELE, a, {"ecriture_tokens_s": plafond * 0.9, "prefill_tokens_s": 20})
    assert r["ecriture"]["au_plafond"] and r["ecriture"]["limite"] == "bande passante mémoire"
    assert abs(r["ecriture"]["attendu"] - 0.6 * plafond) < 0.05
    assert r["lecture"]["gflops"] == round(2 * M["architecture"]["nb_param"] * 20 / 1e9, 1)
    lent = RL.analyser(MODELE, a, {"ecriture_tokens_s": plafond * 0.2})
    assert not lent["ecriture"]["au_plafond"] and lent["ecriture"]["efficacite"] == 0.2
    assert RL.analyser(MODELE, {"bande_passante_go_s": None}, {"ecriture_tokens_s": 5}) is None


def test_les_reponses_recalent_le_rendement_de_l_appareil(tmp_path, monkeypatch):
    from edgeslab.execution import Execution
    from edgeslab.stockage import Stockage
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("a", nom="a", statut="approuve", connexion={"hote": "x"})
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", **MODELE})

    class C:
        liens = {"a": type("L", (), {"moteur": {"modele": "m", "etat": "pret"}})()}
        derives = {}

        def etat(self, i):
            return {"fiche": {"bande_passante_go_s": 20}, "moteur_choisi": {}, "rendement": st.appareil(i).get("rendement")}
    ex = Execution(st, C(), None, None)
    plafond = RL.plafond_decodage(MODELE["taille_octets"], 20)
    for _ in range(2):
        ex._noter_vitesse("a", {"ecriture_tokens_s": plafond * 0.5, "tokens_generes": 64})
    assert st.appareil("a")["rendement"] is None                  # 2 mesures : pas encore
    ex._noter_vitesse("a", {"ecriture_tokens_s": plafond * 0.5, "tokens_generes": 64})
    assert abs(st.appareil("a")["rendement"] - 0.5) < 0.01
    # une réponse pendant un bridage est gardée dans l'historique mais ne change pas le rendement
    ex._noter_vitesse("a", {"ecriture_tokens_s": plafond * 0.05, "tokens_generes": 64, "bridage": True})
    assert abs(st.appareil("a")["rendement"] - 0.5) < 0.01 and st.vitesses("a")[0]["degrade"] == 1
