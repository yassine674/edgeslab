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
