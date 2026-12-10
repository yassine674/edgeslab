"""Les erreurs affichées disent quoi faire ; les journaux bruts restent dans le journal du serveur."""
from edgeslab.erreurs import clair


def test_journal_du_moteur():
    brut = "le moteur n'a pas pu charger le modèle : print_info: file size = 1.24 GiB | llama_model_load: error loading model: error loading model architecture"
    assert "trop récent" in clair(brut) and "print_info" not in clair(brut)
    m = "le moteur n'a pas pu charger le modèle : ggml_backend_alloc: failed to allocate buffer"
    assert "mémoire" in clair(m) and "ggml" not in clair(m)
    inconnu = "le moteur n'a pas pu charger le modèle : ligne une | ligne deux | la vraie raison"
    assert clair(inconnu) == "le moteur n'a pas pu charger le modèle (détail : la vraie raison)"


def test_noms_d_exception():
    assert clair("TimeoutError") == "pas de réponse à temps"
    assert clair("connexion impossible à 10.0.0.2:22 (TimeoutError)") == "connexion impossible à 10.0.0.2:22 (pas de réponse à temps)"
    assert clair("unexpected EOF").startswith("la connexion avec le moteur")


def test_un_message_deja_clair_ne_change_pas():
    assert clair("ce modèle ne tient pas dans la mémoire de l'appareil") == "ce modèle ne tient pas dans la mémoire de l'appareil"
    assert clair("") == ""


def test_l_historique_des_tests_ne_disparait_pas_sous_les_discussions(tmp_path):
    from edgeslab.stockage import Stockage
    s = Stockage(tmp_path / "b.db")
    s.creer_tache("test", "rapide")
    for _ in range(40):
        s.creer_tache("discussion")
    assert any(t["type"] == "test" for t in s.taches_recentes())
