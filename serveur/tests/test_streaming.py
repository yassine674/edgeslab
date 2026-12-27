"""Streaming (poids lus sur le disque, mmap) : vitesse honnête, version qui tient sur le disque, plan de groupe, ligne
de commande, et moteur qui sait lire le modèle avant de lancer quoi que ce soit."""
import pytest

from edgeslab import estimation as E
from edgeslab import execution as X
from edgeslab import moteurs as MO
from edgeslab import optimisation as O
from edgeslab import repartition as R
from edgeslab import support as SU
from edgeslab.appareils import ErreurAppareil

GO = 10 ** 9
GIO = 1024 ** 3
# Qwen4-35B-A3B : 40 couches, 256 experts dont 8 actifs, 3 milliards de paramètres actifs
MOE = {"architecture": "qwen4exp", "nom": "Qwen4-35B-A3B", "num_layers": 40, "num_heads": 16, "num_kv_heads": 2,
       "head_dim": 128, "embedding": 2048, "vocab": 151936, "context_max": 262144, "nb_param": 35e9,
       "experts": 256, "experts_actifs": 8}
DENSE = {"architecture": "llama", "nom": "Dense-8B", "num_layers": 32, "num_heads": 32, "num_kv_heads": 8,
         "head_dim": 128, "embedding": 4096, "vocab": 128256, "context_max": 131072, "nb_param": 8e9}
NANO = {"ram_totale": 4 * GIO, "ram_disponible": int(3.2 * GIO), "acceleration": "cpu", "coeurs": 4,
        "bande_passante_go_s": 25.6, "debit_disque_go_s": 0.092, "disque_libre": 40 * GO}


def test_actifs_lus_dans_le_nom():
    assert E.actifs_depuis_nom("Qwen4-35B-A3B") == 3e9
    assert E.actifs_depuis_nom("Qwen3-30B-A3.3B-Instruct") == 3.3e9
    assert E.actifs_depuis_nom("Llama-3.1-8B") is None
    # un mélange d'experts ne relit que sa part active ; un modèle dense relit tout
    assert E.octets_lus_par_token(21 * GO, 256, 8, 35e9, "Qwen4-35B-A3B") == int(21 * GO * 3 / 35)
    assert E.octets_lus_par_token(5 * GO) == 5 * GO


def test_streaming_vitesse_limitee_par_le_disque():
    b = E.budget(NANO["ram_totale"], NANO["ram_disponible"])
    s = E.streaming(MOE, 22 * GO, 4096, b, 0.092, MOE["experts"], MOE["experts_actifs"], 25.6, 0.15,
                    type_k="q8_0", type_v="q8_0", micro_lot=128, flash=True)
    assert s and s["moe"]
    # ≈ 1,8 Go actifs par token, 20 % lus sur le disque (localité mesurée), la RAM libre servant de cache
    assert 0.05 < s["tokens_s"] < 0.6
    assert s["disque_s"] > s["calcul_s"]
    assert s["premier_mot_s"] == pytest.approx(0.75 * s["lus_par_token"] / s["lus_par_token"] * 22 * GO / 0.092e9, rel=0.01)
    # un modèle qui tient en mémoire n'a pas besoin du streaming
    assert E.streaming(DENSE, 1 * GO, 4096, b, 0.092) is None
    # sans disque mesuré ni connu : rien
    assert E.streaming(MOE, 22 * GO, 4096, b, None) is None


def test_streaming_choisit_une_version_qui_tient_sur_le_disque():
    versions = [{"format": "BF16", "taille_octets": 70 * GO}, {"format": "Q4_K_M", "taille_octets": 21 * GO},
                {"format": "UD-IQ1_S", "taille_octets": 11 * GO}]
    o = O.proposer(MOE, versions, NANO, contexte_souhaite=4096)
    assert o["proposition"] is None
    st = o["streaming"]
    assert st and st["format"] != "BF16" and st["place_disque"] <= NANO["disque_libre"]
    assert st["lent"] == (st["tokens_s"] < O.VITESSE_LENTE_STREAMING)
    # la plus rapide, ou une plus fidèle à moins de 15 % de vitesse
    seul = lambda f: O.proposer(MOE, [v for v in versions if v["format"] == f], NANO)["streaming"]  # noqa: E731
    assert st["tokens_s"] >= (1 - O.ECART_VITESSE_ACCEPTE) * max(seul("Q4_K_M")["tokens_s"], seul("UD-IQ1_S")["tokens_s"])
    # une version déjà sur l'appareil ne demande pas de place
    assert O.place_disque({**NANO, "formats_presents": ["Q4_K_M"]}, versions[1]) == 0


def test_streaming_refuse_quand_le_disque_est_trop_petit():
    versions = [{"format": "Q4_K_M", "taille_octets": 21 * GO}]
    o = O.proposer(MOE, versions, {**NANO, "disque_libre": 8 * GO})
    assert o["proposition"] is None and o["streaming"] is None
    assert o["refus_streaming"] == {"raison": "disque", "requis": int(21 * GO * O.MARGE_DISQUE), "libre": 8 * GO, "format": "Q4_K_M"}


def test_ligne_de_commande_du_streaming():
    p = {"contexte": 4096, "type_k": "q8_0", "type_v": "q8_0", "micro_lot": 128, "threads": 4, "couches_gpu": 0, "flash": True}
    assert "-lm" not in O.arguments_llama(p, "m.gguf")
    a = O.arguments_llama({**p, "streaming": True}, "m.gguf")
    assert a[a.index("-lm") + 1] == "mmap" and "--no-repack" in a and "--no-warmup" in a and a[a.index("--cache-ram") + 1] == "0"
    assert a[a.index("-fit") + 1] == "off" and a[a.index("-ngl") + 1] == "0"


def ap(id_, utilisable_gio, bp=25.6):
    return {"id": id_, "nom": id_, "utilisable": int(utilisable_gio * GIO), "bande_passante_go_s": bp, "rendement": 0.15}


def test_groupe_en_streaming_les_aides_portent_ce_qu_ils_peuvent():
    poids = 22 * GO
    sans = R.plan(MOE, poids, 4096, "q8_0", [ap("nano", 2.8), ap("pi", 0.25)])
    assert not sans["possible"] and not sans.get("streaming")
    p = R.plan(MOE, poids, 4096, "q8_0", [ap("nano", 2.8), ap("jetson", 6.0)], disque_go_s=0.092)
    assert p["possible"] and p["streaming"]
    principal, aide = p["appareils"]
    assert principal["couches"] >= 1 and aide["couches"] > 0
    assert principal["couches"] + aide["couches"] == MOE["num_layers"] and p["ngl"] == aide["couches"]
    assert aide["memoire"] <= aide["utilisable"] and principal["sur_disque"] > 0
    assert p["vitesse"]["tokens_s"] and p["vitesse"]["disque_ms"] > 0
    # un aide trop petit pour une couche n'en prend aucune : le principal lit tout sur son disque
    q = R.plan(MOE, poids, 4096, "q8_0", [ap("nano", 2.8), ap("pi", 0.25)], disque_go_s=0.092)
    assert q["possible"] and q["appareils"][1]["couches"] == 0 and q["ngl"] == 0
    # l'aide épargne au disque du principal ses couches : plus rapide qu'à un seul
    assert p["vitesse"]["tokens_s"] > q["vitesse"]["tokens_s"]


def test_support_des_moteurs(tmp_path, monkeypatch):
    arch_cpp = '{ LLM_ARCH_LLAMA, "llama" },\n{ LLM_ARCH_QWEN4EXP, "qwen4exp" },'
    vocab_cpp = 'tokenizer_pre == "llama3" ||\n tokenizer_pre == "qwen4"'
    vieux = '{ LLM_ARCH_LLAMA, "llama" },'
    for v, a, t in (("b13145", arch_cpp, vocab_cpp), ("b5050", vieux, 'tokenizer_pre == "llama3"')):
        (tmp_path / v).mkdir()
        (tmp_path / v / "llama-arch.cpp").write_text(a)
        (tmp_path / v / "llama-vocab.cpp").write_text(t)
    monkeypatch.setattr(SU, "DOSSIER", tmp_path)
    monkeypatch.setattr(SU, "TELECHARGER", False)
    SU.connus.cache_clear()
    try:
        assert SU.manque("b13145", {"architecture": "qwen4exp", "pre": "qwen4"}) is None
        assert "qwen4exp" in SU.manque("b5050", {"architecture": "qwen4exp", "pre": "qwen4"})
        assert "qwen4" in SU.manque("b5050", {"architecture": "llama", "pre": "qwen4"})
        assert SU.manque("b5050", {"architecture": "llama", "pre": "default"}) is None
        assert SU.manque("b9999", {"architecture": "qwen4exp"}) is None          # version inconnue : on ne bloque pas
    finally:
        SU.connus.cache_clear()


class _Conc:
    liens, activites = {}, {}

    def __init__(self, etat):
        self._etat = etat

    def etat(self, _i):
        return self._etat


def _execution(etat):
    x = X.Execution.__new__(X.Execution)
    x.c, x.stock, x._pre, x.streaming, x.repartitions = _Conc(etat), None, {}, {}, {}

    class Stockage:
        def reglages_appliques(self, *a):
            return None

        def observations(self, *a):
            return []
    x.stockage = Stockage()
    return x


NANO_ETAT = {"id": "nano", "nom": "nano", "acceleration": "cuda", "compat": "b5050", "fiche": {"bande_passante_go_s": 25.6},
             "materiel": {"ram_totale": 4 * GIO, "coeurs": 4, "os": "linux", "architecture": "arm64",
                          "disque": {"debit_lecture_go_s": 0.092, "support": "sd_emmc"}},
             "mesure": {"ram_disponible": int(3.2 * GIO), "disque_libre": 40 * GO},
             "moteur_choisi": {"ok": True, "variante": "jetson-cuda10-b5050", "compat": "b5050"}}
MODELE = {"id": "q", "format": "UD-IQ1_S", "taille_octets": 11 * GO, "fichiers": ["q.gguf"],
          "architecture": {**MOE, "pre": "qwen4"}}


def test_moteur_recent_quand_le_moteur_de_l_appareil_ne_connait_pas_le_modele(monkeypatch):
    connus = {"b5050": {"architectures": {"llama"}, "pre": {"default"}},
              X.VERSION_LLAMA: {"architectures": {"llama", "qwen4exp"}, "pre": {"default", "qwen4"}}}
    monkeypatch.setattr(SU, "connus", lambda v: connus.get(v))
    x = _execution(NANO_ETAT)
    variante, raison = x.moteur_pour("nano", MODELE)
    assert variante == MO.GROUPE and "qwen4exp" in raison
    # streaming : toujours le moteur récent (chargement mmap) sur un appareil dont le moteur est ancien
    assert x.moteur_pour("nano", {**MODELE, "architecture": {**DENSE, "pre": "default"}}, streaming=True)[0] == MO.GROUPE
    assert x.moteur_pour("nano", {**MODELE, "architecture": {**DENSE, "pre": "default"}}) == (None, None)
    # aucun moteur ne le connaît : refusé avant tout téléchargement
    monkeypatch.setattr(SU, "connus", lambda v: connus["b5050"])
    with pytest.raises(ErreurAppareil) as e:
        x.moteur_pour("nano", MODELE)
    assert e.value.code == "moteur"


def test_reglages_en_streaming_seulement_si_demande(monkeypatch):
    monkeypatch.setattr(SU, "connus", lambda v: None)
    x = _execution(NANO_ETAT)
    x.present = lambda *a, **k: False
    with pytest.raises(ErreurAppareil) as e:
        x.reglages_complets("nano", MODELE, {})
    assert e.value.code == "trop_gros" and "streaming" in str(e.value)
    r = x.reglages_complets("nano", MODELE, {"streaming": True})
    assert r["streaming"] and r["couches_gpu"] == 0 and r["type_k"] == "q8_0" and r["contexte"] <= 4096
    assert 0 < r["vitesse_streaming"] < O.VITESSE_LENTE_STREAMING and r["premier_mot_s"] > 60


def test_passer_une_ligne_de_commande_en_streaming():
    p = {"contexte": 4096, "type_k": "q8_0", "type_v": "q8_0", "micro_lot": 128, "threads": 4, "couches_gpu": 0, "flash": True}
    args = O.arguments_llama(p, "m.gguf") + ["--mmproj", "p.gguf"]
    s = O.en_streaming(args)
    assert "--mmproj" not in s and "p.gguf" not in s and s[s.index("-lm") + 1] == "mmap"
    assert O.en_streaming(s) == s          # déjà en streaming : inchangée


def test_formats_tres_compresses_et_ternaires_reconnus():
    from edgeslab.catalogue import quant_depuis_fichier
    assert quant_depuis_fichier("bitnet-b1.58-2B-4T-TQ2_0.gguf") == ("TQ2_0", None)
    assert quant_depuis_fichier("bitnet-2b4t-tq1_0.gguf") == ("TQ1_0", None)
    assert quant_depuis_fichier("Qwen4-35B-A3B-UD-IQ1_S.gguf") == ("UD-IQ1_S", None)
    assert quant_depuis_fichier("Qwen4-35B-A3B-dflash-Q4_K_M.gguf") is None      # fichier annexe, pas un modèle
    assert E.bits("TQ2_0") == 2.06 and E.bits("IQ1_S") == 1.56 and E.bits("Q1_0") == 1.125


def test_cache_trop_petit_pour_les_poids_relus_tout_est_relu():
    # Pi 3 : 0,4 Go de cache pour 0,74 Go relus par token, la réutilisation des experts ne joue plus
    from edgeslab.estimation import lus_sur_disque, LOCALITE_MOE
    assert lus_sur_disque(737e6, 397e6, 1.07e9, True) == 737e6
    # cache assez grand pour les poids relus (PC bridé à 3 Go, 35B) : la localité des experts s'applique
    assert lus_sur_disque(1e9, 3e9, 21e9, True) == (1 - 3e9 / 21e9) * 1e9 * LOCALITE_MOE
    assert lus_sur_disque(1e9, 0, 0, True) == 0.0


def test_streaming_demande_la_reponse_sans_reflexion():
    from edgeslab.execution import Execution
    vu = {}
    x = Execution.__new__(Execution)
    x._essais_moteur, x._echec_recent = set(), set()
    x.streaming = {"pi": {}}
    x.c = type("C", (), {"appeler_flux": lambda self, a, m, p, delai_silence: vu.update(p=p, d=delai_silence)})()
    x._flux("pi", {"messages": []})
    assert vu["p"]["corps"]["return_progress"] is True
    assert vu["p"]["corps"]["chat_template_kwargs"] == {"enable_thinking": False}
    assert vu["d"] == 1800
    x._flux("autre", {"messages": []})
    assert "chat_template_kwargs" not in vu["p"]["corps"]


def test_streaming_en_groupe_avec_couches_choisies():
    # 35B sur Nano + Pi : l'utilisateur veut 2 couches sur le Pi, la Nano lit les 38 autres sur son disque
    from edgeslab.repartition import plan
    arch = {"num_layers": 40, "num_heads": 16, "num_kv_heads": 2, "head_dim": 256, "embedding": 2048, "vocab": 151936,
            "nb_param": 35e9, "experts": 256, "experts_actifs": 8, "nom": "Qwen4-35B-A3B"}
    appareils = [{"id": "nano", "nom": "nano", "utilisable": 3.2e9}, {"id": "pi", "nom": "pi", "utilisable": 0.55e9}]
    p = plan(arch, 21.3e9, 4096, "q8_0", appareils, manuel=[38, 2], disque_go_s=0.09)
    assert p["streaming"] and p["manuel"] and [x["couches"] for x in p["appareils"]] == [38, 2]
    assert p["appareils"][1]["recommande"] >= 0 and p["vitesse"]["tokens_s"] > 0


def test_brouillon_publie_retenu_pour_le_decodage_speculatif():
    from edgeslab.catalogue import versions_depuis_arbre
    arbre = [{"type": "file", "path": p, "size": t} for p, t in (
        ("MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf", 240), ("MTP/dflash-Qwen4-35B-A3B-Q8_0.gguf", 431),
        ("MTP/mtp-Qwen4-35B-A3B-Q4_K.gguf", 1578), ("Qwen4-35B-A3B-UD-IQ1_S.gguf", 21000))]
    v = versions_depuis_arbre(arbre)
    assert [x["format"] for x in v] == ["UD-IQ1_S"]                       # les brouillons ne sont pas des versions
    assert v[0]["brouillon"] == {"fichier": "MTP/dflash-Qwen4-35B-A3B-Q4_K_M.gguf", "taille_octets": 240, "genre": "dflash"}


def test_drapeaux_du_decodage_speculatif():
    from edgeslab.optimisation import drapeaux_speculatif, en_streaming
    a = en_streaming(["-m", "x.gguf", "-ngl", "0"] + drapeaux_speculatif("{MODELES}/m/dflash.gguf"))
    assert a[a.index("-md") + 1] == "{MODELES}/m/dflash.gguf" and a[a.index("--spec-draft-n-max") + 1] == "12"
    assert a[a.index("-lm") + 1] == "mmap"


def test_gain_du_brouillon_selon_le_modele():
    from edgeslab.estimation import gain_speculatif
    assert gain_speculatif({"experts": 256, "experts_actifs": 8}) is None    # experts : gain mesuré, pas supposé
    assert gain_speculatif({"experts": None}) > 3                              # dense : plusieurs mots par lecture


def test_streaming_recale_sur_les_mesures_de_l_appareil():
    # Nano : 0,022 token/s mesuré pour 0,41 estimé, premier mot 262 s pour 173 s
    x = _execution(NANO_ETAT)
    x.stockage.observations = lambda *a: [{"vitesse_estimee": 0.41, "vitesse_mesuree": 0.022,
                                           "detail": {"streaming": True, "premier_mot_brut": 173, "premier_mot_s": 262}}]
    k = x.calibrage_streaming("nano")
    assert round(k["vitesse"], 3) == round(0.022 / 0.41, 3) and round(k["premier_mot"], 2) == round(262 / 173, 2)
    from edgeslab.optimisation import _streaming
    from edgeslab import estimation as E
    arch = {"num_layers": 40, "num_heads": 16, "num_kv_heads": 2, "head_dim": 256, "embedding": 2048, "vocab": 151936,
            "nb_param": 35e9, "experts": 256, "experts_actifs": 8, "nom": "Qwen4-35B-A3B"}
    appareil = {"debit_disque_go_s": 0.092, "disque_libre": 30e9, "bande_passante_go_s": 25.6}
    b = E.budget(4 * GIO, 3.3 * GIO)
    brut = _streaming(arch, [{"format": "UD-IQ1_S", "taille_octets": 21.3e9}], appareil, b, 4096, False)
    recale = _streaming(arch, [{"format": "UD-IQ1_S", "taille_octets": 21.3e9}], {**appareil, "calibrage_streaming": k}, b, 4096, False)
    assert abs(recale["tokens_s"] - brut["tokens_s"] * k["vitesse"]) < 1e-9 and recale["tokens_s_brut"] == brut["tokens_s"]


def test_brouillon_de_la_meme_famille():
    from edgeslab.estimation import brouillon_famille, mots_proposes
    a = lambda nom, n, vocab=65536, **k: {"architecture": nom, "nb_param": n, "vocab": vocab, **k}  # noqa: E731
    grand = {"id": "g", "categorie": "texte", "architecture": a("lfm2", 1.2e9)}
    petit = {"id": "p", "categorie": "texte", "architecture": a("lfm2", 3.5e8)}
    autre = {"id": "o", "categorie": "texte", "architecture": a("llama", 1.3e8, vocab=49152)}
    assert brouillon_famille(grand, [grand, petit, autre])["id"] == "p"      # même vocabulaire, assez petit
    assert brouillon_famille(petit, [grand, petit]) is None                   # pas plus petit que lui
    assert mots_proposes({"experts": 128, "experts_actifs": 8}) < mots_proposes({})


def test_auto_optimiseur_essaie_brouillon_et_version_legere():
    from edgeslab.autoptimiseur import dimensions
    base = {"couches_gpu": 10, "threads": 4, "micro_lot": 512, "type_k": "f16", "flash": False}
    noms = [n for n, _v in dimensions(base, 4, "cuda", brouillon=True, legere="d:Q4_0")]
    assert noms[0] == "couches_gpu" and noms[1] == "speculatif" and noms[-1] == "modele"
    assert dict(dimensions(base, 4, "cpu"))["speculatif"] == ["ngram"]        # sans brouillon : n-grammes seulement


def test_derive_par_modele_et_mise_a_jour_du_moteur():
    from edgeslab.anomalies import deriver
    def v(m, e, moteur):
        return {"modele": m, "ecriture": e, "n_gen": 64, "moteur": moteur}
    a = [v("x/A-GGUF:Q4", 5.0, "cuda:b6000")] * 5 + [v("x/A-GGUF:Q4", 10.0, "cuda:b5050")] * 8
    b = [v("x/B-GGUF:Q4", 20.0, "cuda:b5050")] * 13
    c = deriver(a + b)
    assert [k["code"] for k in c] == ["derive_moteur"]                        # B est stable, A ralentit
    assert c[0]["preuves"]["moteur_avant"] == "cuda:b5050" and c[0]["preuves"]["moteur_apres"] == "cuda:b6000"


def test_explication_suivi_et_verifications():
    from edgeslab.explication import messages, ecarts
    v = [{"titre": "Carte graphique", "etat": "attention", "detail": "0 couche sur 16", "lectures": [{"nom": "couches", "valeur": "0/16"}]}]
    m = messages("nano", "LFM2", [], verifie=v, speculatif={"avec": 9.0, "sans": 12.0, "retire": True},
                 question="pourquoi le GPU ne sert pas ?", historique=[{"role": "assistant", "content": "Le GPU ne sert pas."}])
    assert "suivi" not in m[0]["content"] and "question" in m[0]["content"]          # consigne des questions de suivi
    assert "Carte graphique : à surveiller" in m[1]["content"] and "retiré car plus lent" in m[1]["content"]
    assert m[-1] == {"role": "user", "content": "pourquoi le GPU ne sert pas ?"}
    assert ecarts("16 couches, 99 en tout", m) == ["99"]


def test_explication_connait_le_modele_et_la_config():
    from edgeslab.explication import lignes_config, lignes_modele, messages
    m = {"id": "x/LFM2-1.2B-GGUF:Q4_K_M", "format": "Q4_K_M", "taille_octets": 7.3e8,
         "architecture": {"architecture": "lfm2", "nb_param": 1.17e9, "num_layers": 16, "context_max": 128000}}
    lm = lignes_modele(m, {"base": "LiquidAI/LFM2-1.2B", "licence": "lfm1.0"})
    lc = lignes_config(["-m", "f.gguf", "-c", "4096", "-ngl", "0", "-t", "4", "-md", "b.gguf"])
    corps = messages("nano", "LFM2", [], contexte=lm + lc)[1]["content"]
    assert "1.17 milliards" in corps and "16 couches" in corps and "LiquidAI/LFM2-1.2B" in corps
    assert "couches sur la carte graphique 0" in corps and "décodage spéculatif actif" in corps


def test_famille_appareil_pro_et_portable():
    from edgeslab.materiel import identifier
    assert identifier({"modele": "NVIDIA Jetson Nano Developer Kit"})["famille"] == "jetson"
    assert identifier({"modele": "Raspberry Pi 5 Model B Rev 1.0"})["famille"] == "raspberry"
    assert identifier({"modele": "NVIDIA DGX Spark", "os": "linux", "architecture": "arm64"})["famille"] == "pro"
    assert identifier({"modele": "XPS 13 9310", "os": "linux", "architecture": "amd64", "chassis": "10"})["famille"] == "portable"
    assert identifier({"modele": "ThinkPad", "os": "linux", "architecture": "amd64", "batterie": True})["famille"] == "portable"
    assert identifier({"modele": "Precision 3660", "os": "linux", "architecture": "amd64", "chassis": "3"})["famille"] == "pc"
