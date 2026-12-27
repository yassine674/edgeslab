from edgeslab import moteurs as MO
from edgeslab import optimisation as O

R = "groupe-arm64-b13145:b13145"
V = "jetson-cuda10-b5050:b5050"


def lignes(moteur, vitesses, **k):
    return [{"moteur": moteur, "ecriture": v, **k} for v in vitesses]


def test_moteur_recent_choisi_seulement_si_nettement_plus_rapide_et_mesure():
    assert MO.gain_mesure_recent(lignes(R, [6, 6, 6]) + lignes(V, [4, 4, 4])) == 1.5
    assert MO.gain_mesure_recent(lignes(R, [4.2, 4.2, 4.2]) + lignes(V, [4, 4, 4])) is None     # 5 % : du bruit
    assert MO.gain_mesure_recent(lignes(R, [9, 9]) + lignes(V, [4, 4, 4])) is None             # trop peu de mesures
    assert MO.gain_mesure_recent(lignes(R, [9, 9, 9], degrade=1) + lignes(V, [4, 4, 4])) is None


def test_requetes_paralleles_sans_memoire_en_plus_sauf_vieux_moteur():
    p = {"contexte": 4096, "type_k": "f16", "type_v": "f16", "micro_lot": 512, "threads": 4, "couches_gpu": 0, "flash": False}
    a = O.arguments_llama(p, "m.gguf")
    assert a[a.index("-np") + 1] == "4" and "-kvu" in a
    for args in (O.arguments_llama(p, "m.gguf", compat="b5050"), O.arguments_llama(p, "m.gguf", journal_detaille=False)):
        assert args[args.index("-np") + 1] == "1" and "-kvu" not in args


def test_speculatif_sans_fichier():
    assert O.drapeaux_speculatif_sans_fichier("mtp") == ["--spec-type", "draft-mtp", "--spec-draft-n-max", "2"]
    assert O.drapeaux_speculatif_sans_fichier("ngram") == ["--spec-type", "ngram-simple"]


def test_tete_mtp_lue_dans_l_entete():
    from edgeslab import gguf
    meta = {"general.architecture": "qwen35", "qwen35.block_count": 2, "qwen35.nextn_predict_layers": 1}
    assert gguf.architecture(meta)["mtp"] is True
    assert gguf.architecture({"general.architecture": "llama"})["mtp"] is False


def test_placement_par_llama_cpp():
    p = {"contexte": 4096, "type_k": "f16", "type_v": "f16", "micro_lot": 512, "threads": 4, "couches_gpu": "auto", "flash": True}
    a = O.arguments_llama(p, "m.gguf")
    assert "-ngl" not in a and a[a.index("-fitt") + 1] == str(O.MARGE_FIT_MIO)


def test_reglages_appliques_acceptent_les_nouvelles_valeurs():
    import pytest
    from fastapi import HTTPException
    from edgeslab.app import _reglages_valides
    assert _reglages_valides({"couches_gpu": "auto", "speculatif": "mtp", "moteur": "recent"}) == \
        {"couches_gpu": "auto", "speculatif": "mtp", "moteur": "recent"}
    assert _reglages_valides({"couches_gpu": 12})["couches_gpu"] == 12
    with pytest.raises(HTTPException):
        _reglages_valides({"speculatif": "nimporte"})
