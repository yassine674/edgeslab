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


def test_decision_moteur_essaie_puis_garde_le_plus_rapide():
    from edgeslab import moteurs as MO
    recent = MO.GROUPE.rsplit("-", 1)[0] + "-b13145:b13145"
    vieux = "jetson-cuda10-b5050:b5050"
    ligne = lambda m, v: {"moteur": m, "ecriture": v}
    # pas assez de mesures du moteur de l'appareil : rien à décider
    assert MO.decision_moteur([ligne(vieux, 5)] * 2) is None
    # le moteur de l'appareil a ses mesures, le récent aucune : on l'essaie
    assert MO.decision_moteur([ligne(vieux, 5)] * 3) == ("essai", 0)
    assert MO.decision_moteur([ligne(vieux, 5)] * 3 + [ligne(recent, 9)]) == ("essai", 1)
    # les deux sont mesurés : le récent gagne s'il est au moins 10 % plus rapide
    d = MO.decision_moteur([ligne(vieux, 5)] * 3 + [ligne(recent, 9)] * 3)
    assert d[0] == "recent" and d[1] > 1.7
    # sinon on garde le moteur de l'appareil, et on ne l'essaie plus
    assert MO.decision_moteur([ligne(vieux, 5)] * 3 + [ligne(recent, 5)] * 3) is None
    # les mesures dégradées ou réparties ne comptent pas
    assert MO.decision_moteur([{**ligne(vieux, 5), "degrade": True}] * 3) is None


def test_essai_du_moteur_recent_rate_revient_au_moteur_de_l_appareil():
    import asyncio
    from edgeslab.execution import Execution
    from edgeslab.appareils import ErreurAppareil
    x = Execution.__new__(Execution)
    x._chargements, x._essais_moteur, x._echec_recent = {}, set(), set()
    appels = []

    async def demarrer(ctx, a, m, r):
        appels.append(any(k[:2] == ("a", "m") for k in x._echec_recent))
        if len(appels) == 1:
            x._essais_moteur.add((a, m))     # moteur_pour a choisi l'essai du moteur récent
            raise ErreurAppareil("échec du lancement", "moteur")
        return {"ok": True}

    class Ctx:
        evenements = []
        async def evenement(self, e): self.evenements.append(e)

    x._demarrer = demarrer
    ctx = Ctx()
    assert asyncio.run(x.demarrer(ctx, "a", "m", {})) == {"ok": True}
    from edgeslab import moteurs as MO
    assert appels == [False, True] and ("a", "m", MO.GROUPE) in x._echec_recent
    assert "retour au moteur de l'appareil" in ctx.evenements[0]["detail"]


def test_choix_mesure_entre_tous_les_moteurs_possibles():
    from edgeslab import moteurs as MO
    v = lambda m, e: {"moteur": f"{m}:b1", "ecriture": e}
    cpu, vk, g = "ubuntu-arm64", "ubuntu-vulkan-arm64", MO.GROUPE
    assert MO.choix_mesure([v(cpu, 5)] * 2, cpu, [vk]) is None                           # moteur de l'appareil pas encore mesuré
    assert MO.choix_mesure([v(cpu, 5)] * 3, cpu, [vk, g]) == ("essai", vk, 0)
    assert MO.choix_mesure([v(cpu, 5)] * 3 + [v(vk, 4)] * 3, cpu, [vk, g]) == ("essai", g, 0)  # Vulkan plus lent : on essaie le suivant
    r = MO.choix_mesure([v(cpu, 5)] * 3 + [v(vk, 4)] * 3 + [v(g, 7)] * 3, cpu, [vk, g])
    assert r[:2] == ("garder", g) and abs(r[2] - 1.4) < 1e-9
    assert MO.choix_mesure([v(cpu, 5)] * 3 + [v(vk, 5.2)] * 3, cpu, [vk]) is None        # +4 % : pas assez pour changer


def test_candidats_selon_le_materiel():
    from edgeslab import moteurs as MO
    pi = {"os": "linux", "architecture": "arm64", "glibc": "2.36", "raspberry": True, "gpu": {"vulkan": True, "vulkan_nom": "V3D"}}
    assert MO.candidats(pi, "ubuntu-arm64", True) == ["ubuntu-vulkan-arm64", MO.GROUPE]
    nano = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": True, "gpu": {"cuda": "10.2"}}
    assert MO.candidats(nano, MO.JETSON_CUDA10, True) == [MO.GROUPE]
    assert MO.candidats(pi, "systeme", True) == []
