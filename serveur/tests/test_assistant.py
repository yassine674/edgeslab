from edgeslab import assistant as A
from edgeslab.catalogue import SELECTION

GO = 1024 ** 3


def appareil(id_="pi5", ram=8, dispo=7, bp=17.0):
    return {"id": id_, "nom": id_, "profil": {"ram_totale": ram * GO, "ram_disponible": dispo * GO, "acceleration": "cpu",
                                               "coeurs": 4, "bande_passante_go_s": bp, "rendement": None,
                                               "surcout_moteur": None, "compat": None}}


def noms(r, cle="recommandes"):
    return [e["nom"] for e in r[0][cle]]


def test_selection_complete():
    for m in SELECTION:
        assert m["usages"] and set(m["usages"]) <= set(A.USAGES), m["depot"]
        assert m["francais"] in ("oui", "non_garanti", "anglais"), m["depot"]
        assert m["source_langues"], m["depot"]


def test_code_en_francais_qualite():
    r = A.recommander({"usage": "code", "francais": True, "priorite": "qualite"}, SELECTION, [appareil()])
    choisis = r[0]["recommandes"]
    assert choisis and all("code" in next(m for m in SELECTION if m["depot"] == e["depot"])["usages"] for e in choisis)
    assert all(e["nom"].startswith("Qwen") for e in choisis)
    # qualité d'abord : sur 8 Go, le plus gros passe devant le plus petit
    assert choisis[0]["nb_param"] > min(e["nb_param"] for e in choisis + r[0]["autres"])


def test_rapide_prefere_les_petits():
    besoin = {"usage": "discussion", "francais": True}
    lent = appareil(bp=4.0)
    qualite = A.recommander({**besoin, "priorite": "qualite"}, SELECTION, [lent])[0]["recommandes"][0]
    rapide = A.recommander({**besoin, "priorite": "rapide"}, SELECTION, [lent])[0]["recommandes"][0]
    assert rapide["nb_param"] < qualite["nb_param"]
    assert rapide["vitesse"] > qualite["vitesse"]


def test_francais_exclut_les_modeles_anglais():
    avec = A.recommander({"usage": "discussion", "francais": True}, SELECTION, [appareil()])
    sans = A.recommander({"usage": "discussion", "francais": False}, SELECTION, [appareil()])
    tous = lambda r: noms(r) + noms(r, "autres")  # noqa: E731
    assert "SmolLM2 1.7B" not in tous(avec) and any("SmolLM2" in n for n in tous(sans))


def test_images_en_francais():
    r = A.recommander({"usage": "images", "francais": True}, SELECTION, [appareil()])
    tous = r[0]["recommandes"] + r[0]["autres"]
    assert tous and not any("SmolVLM" in e["nom"] for e in tous)


def test_petit_appareil_trop_gros_liste_a_part():
    r = A.recommander({"usage": "discussion", "francais": True, "priorite": "qualite"}, SELECTION,
                      [appareil("pi-1go", ram=1, dispo=0.7)])
    assert any("4B" in n or "3B" in n for n in r[0]["trop_gros"])
    assert all(e["memoire"] <= e["utilisable"] for e in r[0]["recommandes"])


def test_mesure_remplace_l_estimation():
    a = appareil()
    besoin = {"usage": "discussion", "francais": True, "priorite": "rapide"}
    premier = A.recommander(besoin, SELECTION, [a])[0]["recommandes"][0]
    mesurees = {(a["id"], premier["modele"]): 1.0}
    apres = A.recommander(besoin, SELECTION, [a], mesurees)[0]
    e = next(x for x in apres["recommandes"] + apres["autres"] if x["modele"] == premier["modele"])
    assert e["vitesse_mesuree"] and e["vitesse"] == 1.0
    assert any("mesurés" in x for x in e["alertes"])


def test_vitesse_inconnue_sans_bande_passante():
    r = A.recommander({"usage": "discussion", "francais": True}, SELECTION, [appareil(bp=None)])
    assert any("Vitesse inconnue" in x for x in r[0]["recommandes"][0]["alertes"])


def test_vitesses_mesurees_mediane():
    t = [{"sous_type": "rapide", "etat": "termine", "appareil": "a", "modele": "m", "resultat": {"ecriture_tokens_s": v}}
         for v in (5, 9, 7)] + [{"sous_type": "chauffe", "etat": "termine", "appareil": "a", "modele": "m",
                                 "resultat": {"ecriture_tokens_s": 1}}]
    assert A.vitesses_mesurees(t) == {("a", "m"): 7}


def test_streaming_accepte_garde_les_modeles_trop_gros_en_ram():
    petit = appareil("pi-2go", ram=2, dispo=1.5)
    petit["profil"]["support_disque"] = "nvme"
    sans = A.recommander({"usage": "discussion", "priorite": "intelligence"}, SELECTION, [petit])[0]
    avec = A.recommander({"usage": "discussion", "priorite": "intelligence", "streaming": True}, SELECTION, [petit])[0]
    en_streaming = [e for e in avec["recommandes"] + avec["autres"] if e["verdict"] == "streaming"]
    assert not any(e["verdict"] == "streaming" for e in sans["recommandes"] + sans["autres"])
    assert en_streaming, "avec le streaming, un modèle trop gros pour la RAM doit être proposé"
    e = en_streaming[0]
    assert e["streaming"]["debit_disque_go_s"] > 0 and e["vitesse_mesuree"] is False
    assert any("disque" in r for r in e["raisons"])


# --- choix intelligent : plancher, mélange d'experts, éditeur, spécialisation, vitesses mesurées en discussion ---

def candidat(depot, nb_param, taille, arch=None, telechargements=50_000, usages=("discussion",)):
    archi = {"architecture": "llama", "nom": depot.split("/")[-1], "nb_param": nb_param, "num_layers": 24, "num_heads": 16,
             "num_kv_heads": 8, "head_dim": 64, "embedding": 1024, "context_max": 32768, "sliding_window": None,
             "vocab": 32000, "experts": None, "experts_actifs": None, **(arch or {})}
    return {"depot": depot, "nom": depot.split("/")[-1], "nb_param": nb_param, "usages": list(usages), "francais": "oui",
            "source_langues": "Fiche officielle", "telechargements": telechargements, "architecture": archi,
            "versions": [{"format": "Q4_K_M", "taille_octets": taille, "fichiers": ["x.gguf"]}]}


def test_un_modele_minuscule_n_est_pas_propose_pour_discuter():
    petit = candidat("bartowski/Tiny-67M-GGUF", 67e6, 50_000_000)
    assert A.evaluer(petit, appareil(), {"usage": "discussion"}) is None
    assert A.evaluer(petit, appareil(), {"usage": "discussion", "precis": True}) is not None   # cherché par son nom


def test_un_melange_d_experts_ecrit_a_la_vitesse_de_ses_experts_actifs():
    dense = candidat("bartowski/Dense-7B-GGUF", 7e9, 4_300_000_000)
    moe = candidat("bartowski/Moe-7B-A1B-GGUF", 7e9, 4_300_000_000, {"experts": 32, "experts_actifs": 4})
    d, m = A.evaluer(dense, appareil(), {"usage": "discussion"}), A.evaluer(moe, appareil(), {"usage": "discussion"})
    assert m["moe"] and not d["moe"] and m["actifs"] < 2e9
    assert m["vitesse"] > 2.5 * d["vitesse"]
    assert any("Mélange d'experts" in r for r in m["raisons"])


def test_architecture_hybride_signalee():
    h = A.evaluer(candidat("ibm-granite/granite-4.0-h-1b-GGUF", 1.5e9, 1_000_000_000, {"architecture": "granitehybrid"}),
                  appareil(), {"usage": "discussion"})
    assert h["hybride"] and any("hybride" in r for r in h["raisons"])


def test_editeur_inconnu_et_peu_telecharge_passe_derriere():
    connu = A.evaluer(candidat("unsloth/Model-1B-GGUF", 1e9, 700_000_000), appareil(), {"usage": "discussion"})
    inconnu = A.evaluer(candidat("quidam/Model-1B-GGUF", 1e9, 700_000_000, telechargements=12), appareil(), {"usage": "discussion"})
    assert inconnu["note"] < connu["note"] and inconnu["alertes"]
    assert any("éditeur reconnu" in r for r in connu["raisons"])


def test_un_modele_specialise_passe_derriere_pour_discuter():
    general = A.evaluer(candidat("bartowski/Model-1B-GGUF", 1e9, 700_000_000), appareil(), {"usage": "discussion"})
    sql = A.evaluer(candidat("bartowski/Model-1B-SQL-GGUF", 1e9, 700_000_000), appareil(), {"usage": "discussion"})
    assert sql["note"] < general["note"] and any("tâche précise" in a for a in sql["alertes"])


def test_les_vitesses_des_discussions_comptent_comme_mesures():
    lignes = [{"appareil": "nano", "modele": "m:Q4", "ecriture": v, "degrade": 0, "reparti": 0} for v in (8, 9, 10)]
    lignes += [{"appareil": "nano", "modele": "m:Q4", "ecriture": 2, "degrade": 1, "reparti": 0},   # mémoire pleine : écartée
               {"appareil": "nano", "modele": "gros:Q4", "ecriture": 4, "degrade": 0, "reparti": 1}]
    r = A.vitesses_des_reponses(lignes, [{"id": "g1", "membres": ["nano", "pi"]}])
    assert r[("nano", "m:Q4")] == 9 and r[("groupe:g1", "gros:Q4")] == 4 and ("nano", "gros:Q4") not in r
    m = candidat("bartowski/Model-1B-GGUF", 1e9, 700_000_000)
    e = A.evaluer(m, appareil("nano"), {"usage": "discussion"}, {("nano", "bartowski/Model-1B-GGUF:Q4_K_M"): 7.5})
    assert e["vitesse"] == 7.5 and e["vitesse_mesuree"]
