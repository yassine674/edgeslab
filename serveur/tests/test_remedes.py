# diagnostic.remedes : une erreur de réponse -> sa cause et la réparation en un clic.
from edgeslab import diagnostic as D

NANO = {"id": "nano", "nom": "nano", "en_ligne": True, "moteur": {"etat": "arrete"}, "aide": None}
PI = {"id": "pi", "nom": "raspberrypi", "en_ligne": True, "moteur": {"etat": "arrete"}, "aide": {"actif": True, "memoire_octets": 600e6}}


def types(r):
    return [c["action"]["type"] for c in r["corrections"]]


def test_memoire_tenue_par_un_decoupage_proposer_de_l_arreter_d_abord():
    r = D.remedes("ce modèle ne tient pas dans la mémoire de l'appareil", "trop_gros", [PI], "org/Qwen3-0.6B-GGUF:Q4_K_M",
                  {"pi": "unsloth/granite-4.0-h-1b-GGUF:Q4_K_M"})
    premiere = r["corrections"][0]
    assert premiere["action"] == {"type": "appel", "methode": "POST", "url": "/api/appareils/pi/moteur/arreter", "relancer": True}
    assert "granite-4.0-h-1b" in premiere["pourquoi"] and "572 Mo" in premiere["pourquoi"]
    assert r["cause"] == premiere["pourquoi"]
    assert any(c["action"].get("url") == "/api/appareils/pi/memoire/liberer" for c in r["corrections"])


def test_un_autre_modele_charge_est_propose_au_dechargement():
    autre = {**NANO, "moteur": {"etat": "pret", "modele": "bartowski/Llama-3.2-3B-GGUF:Q4_K_M", "memoire_octets": 2.1e9}}
    r = D.remedes("pas assez de mémoire pour charger le modèle", "erreur", [autre], "org/x:Q4")
    assert r["corrections"][0]["titre"] == "Décharger Llama-3.2-3B de nano"


def test_streaming_propose_quand_le_message_le_dit():
    r = D.remedes("ce modèle ne tient pas dans la mémoire de l'appareil ; il peut tourner en lisant ses poids sur le disque "
                  "(streaming, ≈ 0.40 token/s) : lancez-le en streaming", "trop_gros", [NANO])
    assert "streaming" in types(r) and types(r)[-1] == "lien"


def test_appareil_hors_ligne_dit_de_le_rebrancher_sans_bouton():
    r = D.remedes("pas de réponse à temps", "erreur", [{**NANO, "en_ligne": False}])
    assert types(r) == ["conseil"] and "Rebrancher nano" == r["corrections"][0]["titre"]


def test_fichier_abime_supprime_puis_renvoye():
    r = D.remedes("le fichier du modèle est incomplet ou abîmé : supprimez-le de l'appareil puis renvoyez-le", "erreur", [NANO], "org/x:Q4")
    a = r["corrections"][0]["action"]
    assert a["url"] == "/api/appareils/nano/supprimer_modele" and a["corps"] == {"modele": "org/x:Q4"} and a["relancer"]


def test_moteur_trop_ancien_mene_a_la_page_de_l_appareil():
    r = D.remedes("le moteur de nano ne sait pas lire ce modèle (architecture lfm2) : mettez son moteur à jour", "moteur", [NANO])
    assert r["corrections"][0]["action"] == {"type": "lien", "url": "/appareils/nano"}


def test_coupure_passagere_reposer_la_question():
    assert types(D.remedes("la connexion avec le moteur s'est coupée (moteur arrêté ou carte redémarrée) : réessayez", "erreur", [NANO])) == ["relancer"]


def test_erreur_inconnue_rien_a_proposer():
    assert D.remedes("quelque chose d'imprévu", "erreur", [NANO]) == {"cause": None, "corrections": []}


def test_la_memoire_d_un_serveur_d_aide_compte_comme_libre_pour_un_lancement_seul(tmp_path, monkeypatch):
    """La Pi aide un modèle découpé (600 Mo) : la lancer seule arrête ce découpage, donc ces 600 Mo sont libres."""
    from edgeslab.execution import Execution
    from edgeslab.stockage import Stockage
    vu = {}

    class C:
        liens, activites = {}, {}

        def etat(self, i):
            return {"materiel": {"ram_totale": 1e9}, "mesure": {"ram_disponible": 200e6}, "acceleration": "cpu", "fiche": {},
                    "moteur": {"etat": "arrete"}, "aide": {"actif": True, "memoire_octets": 600e6}}

    def proposer(arch, versions, appareil, *a, **k):
        vu["dispo"] = appareil["ram_disponible"]
        return {"proposition": {"contexte": 2048, "type_k": "f16", "type_v": "f16", "couches_gpu": 0, "threads": 4,
                                "micro_lot": 512, "flash": False}}
    ex = Execution(Stockage(tmp_path / "t.db"), C(), None, None)
    monkeypatch.setattr("edgeslab.execution.O.proposer", proposer)
    monkeypatch.setattr(ex, "moteur_pour", lambda *a, **k: (None, None))
    monkeypatch.setattr(ex, "present", lambda *a, **k: False)
    ex.reglages_complets("pi", {"id": "m1", "architecture": {}, "format": "Q4_K_M", "taille_octets": 1000}, {})
    assert vu["dispo"] == 800e6


def test_gpu_inutilise_detecte_et_corrige():
    c = D.diagnostiquer([], {}, {"acceleration": "cuda", "gpu_inutilise": True})
    assert c and c[0]["code"] == "gpu_inutilise"
    corr = D.corrections(c, "nano", "org/x-GGUF:Q4")
    assert corr[0]["action"]["url"] == "/modeles/rechercher?pour=nano"


def test_gpu_partiel_propose_un_essai_mesure_puis_les_versions():
    c = D.diagnostiquer([], {}, {"acceleration": "cuda", "couches_gpu": [10, 24]})
    tests = [x["action"].get("test") for x in D.corrections(c, "nano", "org/x-GGUF:Q4")]
    assert tests[:2] == ["optimisation", "quantification"]


def test_l_optimiseur_essaie_plus_de_couches_gpu():
    from edgeslab import autoptimiseur as AO
    base = {"threads": 4, "micro_lot": 512, "type_k": "f16", "flash": False, "couches_gpu": 10}
    assert AO.dimensions(base, 4, "cuda")[0] == ("couches_gpu", [32, 99, "auto"])           # auto : -fit de llama.cpp
    assert AO.dimensions(base, 4, "cuda", compat="b5050")[0] == ("couches_gpu", [32, 99])   # b5050 n'a pas -fit
    assert all(n != "couches_gpu" for n, _ in AO.dimensions(base, 4, "cpu"))
