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
    assert gguf.architecture(meta)["couches_mtp"] == 1          # block_count compte la couche MTP
    assert gguf.architecture({"general.architecture": "llama"})["couches_mtp"] == 0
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
    assert MO.candidats(pi, "ubuntu-arm64", True) == ["ubuntu-vulkan-arm64", MO.GROUPE, MO.variante_mistralrs("arm64")]
    nano = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": True, "gpu": {"cuda": "10.2"}}
    assert MO.candidats(nano, MO.JETSON_CUDA10, True) == [MO.GROUPE]
    assert MO.candidats(pi, "systeme", True) == []


def test_mistralrs_candidat_mesure():
    """mistral.rs (Rust) est un vrai candidat : archive officielle, arguments propres, gardé seulement s'il est mesuré
    plus rapide que llama.cpp ; la Jetson Nano (glibc 2.31) ne peut pas lancer la version publiée (glibc 2.35)."""
    from edgeslab import moteurs as MO
    rs = MO.variante_mistralrs("arm64")
    assert MO.moteur_de(rs) == "mistral.rs" and MO.moteur_de(MO.GROUPE) == "llama.cpp"
    assert MO.archives(rs) == ["mistralrs-cpu-aarch64-unknown-linux-gnu-v8_0.tar.gz"]
    nano = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "jetson": True, "gpu": {"cuda": "10.2"}}
    o = MO.autres_moteurs(nano)[0]
    assert not o["possible"] and "2.35" in o["raison"]
    args = MO.arguments_mistralrs({"contexte": 2048}, "{MODELES}/depot--Q4_0/m.gguf")
    assert args[args.index("--host") + 1] == "127.0.0.1" and "--no-ui" in args and "--port" in args
    assert args[args.index("-m") + 1] == "{MODELES}/depot--Q4_0" and args[args.index("-f") + 1] == "m.gguf"
    assert args[args.index("--max-model-len") + 1] == "2048"
    cpu = "ubuntu-arm64"
    v = lambda m, e: {"moteur": f"{m}:x", "ecriture": e}
    assert MO.choix_mesure([v(cpu, 10)] * 3, cpu, [rs]) == ("essai", rs, 0)
    assert MO.choix_mesure([v(cpu, 10)] * 3 + [v(rs, 4)] * 3, cpu, [rs]) is None          # plus lent : llama.cpp reste
    assert MO.choix_mesure([v(cpu, 10)] * 3 + [v(rs, 12)] * 3, cpu, [rs])[:2] == ("garder", rs)


def test_choix_annonce_le_moteur_lance():
    from edgeslab import choix_moteur as CM, moteurs as MO
    pi = {"os": "linux", "architecture": "arm64", "glibc": "2.41", "raspberry": True}
    d = CM.choisir([pi], {"architecture": {"architecture": "llama"}}, lance={"variante": MO.variante_mistralrs("arm64"),
                                                                          "raison": "mesuré 1.2 fois plus rapide"})
    assert d["moteur"] == "mistral.rs" and d["integre"] and not d["repli"] and "1.2" in d["raison"]
    d = CM.choisir([pi], {"architecture": {"architecture": "llama"}}, mode="equilibrage")
    assert d["moteur"] == "llama.cpp" and "équilibrage" in d["raison"]


def test_timings_depuis_usage():
    from edgeslab.execution import timings_usage
    t = timings_usage({"completion_tokens": 12, "prompt_tokens": 31, "avg_compl_tok_per_sec": 29.7,
                       "avg_prompt_tok_per_sec": 41.9, "total_completion_time_sec": 0.404, "total_prompt_time_sec": 0.739})
    assert t["predicted_per_second"] == 29.7 and t["predicted_n"] == 12 and abs(t["predicted_ms"] - 404) < 1e-6


def test_carte_toujours_bridee_compare_quand_meme():
    """Raspberry Pi 3 mesuré le 28/12/2026 : toutes ses réponses à 84-87 °C, marquées dégradées ; les moteurs doivent
    quand même se comparer (mêmes conditions des deux côtés)."""
    from edgeslab import moteurs as MO
    v = lambda m, e, d=1: {"moteur": f"{m}:x", "ecriture": e, "degrade": d}
    cpu, g = "ubuntu-arm64", MO.GROUPE
    assert MO.choix_mesure([v(cpu, 9)] * 4, cpu, [g]) == ("essai", g, 0)
    assert MO.choix_mesure([v(cpu, 9)] * 4 + [v(g, 12)] * 3, cpu, [g])[:2] == ("garder", g)
    # mesures propres d'un côté, bridées de l'autre : pas d'essai sans fin, la comparaison se fait sur tout
    assert MO.choix_mesure([v(cpu, 9, 0)] * 3 + [v(g, 12)] * 3, cpu, [g])[:2] == ("garder", g)
    assert MO.choix_mesure([v(cpu, 9, 0)] * 3 + [v(g, 9)] * 3, cpu, [g]) is None


def test_tous_les_candidats_mesures_avant_de_garder():
    from edgeslab import moteurs as MO
    v = lambda m, e: {"moteur": f"{m}:x", "ecriture": e}
    cpu, g, rs = "ubuntu-arm64", MO.GROUPE, MO.variante_mistralrs("arm64")
    assert MO.choix_mesure([v(cpu, 8)] * 3 + [v(g, 10)] * 3, cpu, [g, rs]) == ("essai", rs, 0)
    assert MO.choix_mesure([v(cpu, 8)] * 3 + [v(g, 10)] * 3 + [v(rs, 4)] * 3, cpu, [g, rs])[:2] == ("garder", g)


def test_mistralrs_ecarte_sans_dotprod():
    from edgeslab import moteurs as MO
    pi3 = {"os": "linux", "architecture": "arm64", "glibc": "2.41", "raspberry": True, "instructions": ["NEON"]}
    o = MO.autres_moteurs(pi3)[0]
    assert not o["possible"] and "dotprod" in o["raison"]
    assert MO.variante_mistralrs("arm64") not in MO.candidats(pi3, "ubuntu-arm64", True)
