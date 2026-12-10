import pytest
from edgeslab import diagnostic as D

MIO = 1024 ** 2


def serie(n=10, **variations):
    """n mesures, une par seconde ; une valeur est une constante ou une fonction de i."""
    base = {"ram_utilisee": 2_000 * MIO, "swap_utilise": 0, "cpu_pct": 60.0, "freq_mhz": 2400, "freq_max_mhz": 2400,
            "temp_c": 55.0, "coeurs_actifs": 4, "coeurs_total": 4, "swap_lu": 0, "swap_ecrit": 0,
            "moteur_defauts": 100, "moteur_cpu_s": 0.0}
    out = []
    for i in range(n):
        m = {"t": 1000.0 + i, **base}
        for k, v in variations.items():
            m[k] = v(i) if callable(v) else v
        out.append(m)
    return out


def codes(c):
    return [x["code"] for x in c]


def sain():
    # moteur à 2,2 cœurs sur 4 (55 %) pour 60 % de processeur au total
    return serie(moteur_cpu_s=lambda i: 2.2 * i)


def test_appareil_sain_aucun_constat():
    assert D.diagnostiquer(sain(), {"ecriture_tokens_s": 10, "tokens_generes": 64},
                           {"acceleration": "cpu", "vitesse_estimee": 12}) == []
    assert D.sante(sain(), {"etat": "pret"}) == []


def test_swap_actif():
    c = D.diagnostiquer(serie(swap_lu=lambda i: i * 5 * MIO, swap_utilise=lambda i: 300 * MIO,
                              moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["swap"]
    assert c[0]["niveau"] == "probleme"
    assert "5 Mo/s" in c[0]["detail"]


def test_swap_qui_grossit_sans_compteurs():
    c = D.diagnostiquer(serie(swap_lu=None, swap_ecrit=None, swap_utilise=lambda i: i * 10 * MIO,
                              moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["swap"]


def test_vieux_swap_immobile_ne_compte_pas():
    # 500 Mo dans le swap depuis longtemps, mais rien n'y entre ni n'en sort
    assert D.diagnostiquer(serie(swap_utilise=500 * MIO, moteur_cpu_s=lambda i: 2.2 * i)) == []


def test_modele_relu_depuis_le_disque():
    c = D.diagnostiquer(serie(moteur_defauts=lambda i: 100 + 400 * i, moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["relecture_modele"]


def test_compteur_du_moteur_remis_a_zero():
    # moteur relancé au milieu de la fenêtre : pas de débit négatif ni d'alerte
    assert D.debit(serie(moteur_defauts=lambda i: 9000 if i < 5 else 10), "moteur_defauts") is None


def test_bridage_signale_par_la_raspberry():
    c = D.diagnostiquer(serie(alertes=["bride", "limite_temperature"], temp_c=82.0, moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["bridage"]
    assert c[0]["niveau"] == "probleme"


def test_sous_tension():
    c = D.diagnostiquer(serie(alertes=["sous_tension"], moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["alimentation"]


def test_bridage_probable_chaleur_et_frequence_basse():
    c = D.diagnostiquer(serie(temp_c=85.0, freq_mhz=1500, moteur_cpu_s=lambda i: 2.2 * i))
    assert codes(c) == ["bridage"]
    assert c[0]["niveau"] == "attention"


def test_chaud_sans_bridage():
    assert codes(D.diagnostiquer(serie(temp_c=81.0, moteur_cpu_s=lambda i: 2.2 * i))) == ["temperature"]


def test_coeurs_eteints_jetson_5w():
    c = D.sante(serie(coeurs_actifs=2))
    assert codes(c) == ["coeurs_eteints"]
    assert "nvpmodel" in c[0]["commande"]


def test_gouverneur_powersave():
    assert codes(D.sante(serie(gouverneur="powersave"))) == ["gouverneur"]


def test_gpu_partiel():
    c = D.diagnostiquer(sain(), {}, {"acceleration": "cuda", "couches_gpu": [12, 23]})
    assert codes(c) == ["gpu_partiel"]
    assert D.diagnostiquer(sain(), {}, {"acceleration": "cpu", "couches_gpu": [0, 23]}) == []
    assert D.diagnostiquer(sain(), {}, {"acceleration": "cuda", "couches_gpu": [23, 23]}) == []


def test_autre_programme_occupe_le_processeur():
    # 90 % de processeur, le moteur n'en prend que 1 cœur sur 4 (25 %)
    c = D.diagnostiquer(serie(cpu_pct=90.0, moteur_cpu_s=lambda i: 1.0 * i))
    assert codes(c) == ["processeur_occupe"]


def test_lent_sans_cause():
    c = D.diagnostiquer(sain(), {"ecriture_tokens_s": 3, "tokens_generes": 64}, {"vitesse_estimee": 10})
    assert codes(c) == ["lent"]
    # trop peu de tokens pour juger
    assert D.diagnostiquer(sain(), {"ecriture_tokens_s": 3, "tokens_generes": 4}, {"vitesse_estimee": 10}) == []


def test_lent_explique_par_le_swap_ne_double_pas():
    c = D.diagnostiquer(serie(swap_lu=lambda i: i * 5 * MIO, moteur_cpu_s=lambda i: 2.2 * i),
                        {"ecriture_tokens_s": 1, "tokens_generes": 64}, {"vitesse_estimee": 10})
    assert codes(c) == ["swap"]


def test_moteur_tue_faute_de_memoire():
    c = D.sante([], {"etat": "erreur", "arret": "memoire"})
    assert codes(c) == ["moteur_tue"]


def test_fusion_garde_le_plus_grave_et_trie():
    a = D.constat("bridage", "attention", "t", "d", "c")
    b = D.constat("bridage", "probleme", "t", "d", "c")
    s = D.constat("swap", "probleme", "t", "d", "c")
    t = D.constat("temperature", "attention", "t", "d", "c")
    f = D.fusionner([[a, t], [b], [s]])
    assert codes(f)[:2] in (["bridage", "swap"], ["swap", "bridage"])
    assert [x["niveau"] for x in f] == ["probleme", "probleme", "attention"]


def test_pression_memoire_ne_compte_pas_comme_processeur_occupe():
    # mesuré sur l'appareil simulé limité à 190 Mo : moteur à 14 %, processeur à 65 %, modèle relu
    c = D.diagnostiquer(serie(cpu_pct=65.0, moteur_cpu_s=lambda i: 1.1 * i, moteur_defauts=lambda i: 106 * i,
                              swap_lu=lambda i: 450_000 * i))
    assert codes(c) == ["swap", "relecture_modele"]


def test_score_plafonne_seulement_si_la_memoire_deborde():
    from edgeslab.essais import memoire_pleine, score
    rapide = {"ecriture_tokens_s": 20, "ttft_s": 0.5}
    assert score({**rapide, "swap_max_octets": 2 << 30}) == 100        # vieux swap immobile : pas de plafond
    assert score({**rapide, "memoire_pleine": True}) == 60
    assert memoire_pleine({"diagnostic": [D.constat("relecture_modele", "probleme", "t", "d", "c")]})
    assert not memoire_pleine({"diagnostic": [D.constat("temperature", "attention", "t", "d", "c")]})


def test_reparti_pas_de_processeur_occupe():
    fen = serie(cpu_pct=90.0, moteur_cpu_s=lambda i: 1.0 * i)
    assert D.diagnostiquer(fen, {}, {"reparti": True}) == []


def test_cause_racine_et_gain_attendu():
    swap = D.constat("swap", "probleme", "Swap", "d", "c")
    cpu = D.constat("processeur_occupe", "attention", "CPU", "d", "c")
    lent = D.constat("lent", "attention", "Lent", "d", "c")
    r = D.causes([lent, cpu, swap], vitesse=2.0, attendue=8.0)
    assert r["racine"]["code"] == "swap" and r["consequences"] == ["processeur_occupe", "lent"]
    assert r["gain"] == {"de": 2.0, "vers": 8.0, "facteur": 4.0}
    # proche de l'attendu : pas de gain à promettre ; cause non chiffrable : pas de gain non plus
    assert D.causes([swap], vitesse=7.5, attendue=8.0)["gain"] is None
    assert D.causes([D.constat("gpu_partiel", "attention", "GPU", "d", "c")], 2.0, 8.0)["gain"] is None
    assert D.causes([], 2.0, 8.0) is None


def test_reseau_qui_domine_est_une_cause():
    ctx = {"reparti": True, "reseau_domine": True, "part_reseau": 0.7, "reseau_ms": 280.0, "calcul_ms": 120.0, "vitesse_estimee": 2.5}
    c = D.diagnostiquer([], {"ecriture_tokens_s": 2.4, "tokens_generes": 40}, ctx)
    assert [x["code"] for x in c] == ["reseau"] and "70" in c[0]["detail"]
    assert D.causes(c, 2.4, 2.5)["racine"]["code"] == "reseau"


def test_part_du_moteur_dans_la_puissance_rapl():
    from edgeslab.execution import part_cpu_moteur, resume_mesures
    # 10 s, 4 cœurs occupés à 50 % = 20 s de processeur ; le moteur en a pris 15 s : part 0,75
    fen = [{"t": 100 + i, "cpu_pct": 50, "coeurs_actifs": 4, "moteur_cpu_s": 3.0 + 15 * i / 10,
            "puissance_w": 8.0, "source_puissance": "rapl"} for i in range(11)]
    assert part_cpu_moteur(fen) == pytest.approx(0.75)
    r = resume_mesures(fen, 100, 110)
    assert r["source_puissance"] == "rapl" and r["puissance_moteur_w"] == pytest.approx(6.0)
    # une carte entière (Jetson) : pas de part, la mesure est celle de la carte
    fen2 = [{**m, "source_puissance": "carte"} for m in fen]
    assert "puissance_moteur_w" not in resume_mesures(fen2, 100, 110)
    assert part_cpu_moteur(fen[:1]) is None


# --- dépannage ---------------------------------------------------------------------------------------------------
def _c(code, niveau="probleme", conseil="Faites ceci.", commande=None):
    return D.constat(code, niveau, f"Titre {code}", f"Détail {code}", conseil, commande)


def test_depannage_sans_constat_dit_ce_qui_a_ete_verifie():
    r = D.depannage(True, [], "a1", "org/Llama-GGUF:Q4_K_M")
    assert r["verdict"] == "ok" and r["corrections"] == []
    assert [v["titre"] for v in r["verifie"]] == ["Connexion", "Mémoire", "Chaleur et alimentation", "Processeur", "Vitesse"]
    assert all(v["etat"] == "ok" for v in r["verifie"])


def test_depannage_lent_sans_cause_propose_l_auto_optimisation():
    r = D.depannage(True, [], "a1", "org/Llama-GGUF:Q4_K_M", vitesse=2.0, attendue=6.0)
    assert "auto-optimisation" in r["resume"]
    assert r["corrections"][0]["action"] == {"type": "test", "test": "optimisation", "modele": "org/Llama-GGUF:Q4_K_M"}


def test_depannage_memoire_cause_racine_et_liens():
    r = D.depannage(True, [_c("lent", "attention"), _c("swap")], "a1", "org/Llama-GGUF:Q4_K_M", vitesse=1.6, attendue=6.0)
    assert r["verdict"] == "probleme"
    assert r["cause"]["racine"]["code"] == "swap" and r["cause"]["gain"]["vers"] == 6.0
    assert "Cause principale" in r["resume"] and "6.0" in r["resume"]
    memoire = next(v for v in r["verifie"] if v["titre"] == "Mémoire")
    assert memoire["etat"] == "probleme"
    liens = [c["action"]["url"] for c in r["corrections"] if c["action"]["type"] == "lien"]
    assert liens[0] == "/modeles/optimiser?depot=org/Llama-GGUF&appareil=a1&objectif=memoire"
    assert liens[1] == "/modeles/catalogue?appareil=a1&tient=1"
    assert r["corrections"][-1]["action"]["type"] == "test"          # la cause racine d'abord, l'auto-optimisation après


def test_depannage_commande_a_copier_et_conseil_physique():
    r = D.depannage(True, [_c("gouverneur", "attention", commande="sudo cpufreq-set -g performance"), _c("alimentation")], "a1")
    types = {c["code"]: c["action"] for c in r["corrections"]}
    assert types["gouverneur"] == {"type": "commande", "commande": "sudo cpufreq-set -g performance"}
    assert types["alimentation"] == {"type": "conseil"}
    assert r["corrections"][0]["code"] == "alimentation"             # même ordre que la cause racine


def test_depannage_hors_ligne():
    r = D.depannage(False, [], "a1")
    assert r["verdict"] == "probleme" and r["verifie"][0]["etat"] == "probleme" and "ne répond pas" in r["resume"]


def test_depannage_dit_ce_qui_a_ete_lu():
    mesure = {"ram_disponible": 1.2e9, "swap_utilise": 3e8, "pression_memoire": 12.0, "temp_c": 61.0, "alertes": [],
              "coeurs_actifs": 4, "coeurs_total": 4, "gouverneur": "performance"}
    r = D.depannage(True, [], "a1", mesure=mesure, vitesse=5.0, attendue=6.0)
    par = {v["titre"]: v for v in r["verifie"]}
    assert {"nom": "Mémoire vive libre", "valeur": "1,2 Go"} in par["Mémoire"]["lectures"]
    assert {"nom": "Swap utilisé", "valeur": "0,3 Go"} in par["Mémoire"]["lectures"]
    assert {"nom": "Cœurs actifs", "valeur": "4 sur 4"} in par["Processeur"]["lectures"]
    assert par["Vitesse"]["lectures"][0]["valeur"] == "5.0 tokens/s"
    # sans mesure : rien d'inventé
    assert D.depannage(True, [], "a1")["verifie"][1]["lectures"] == []
