# auto-optimiseur : descente par coordonnées bornée, mémoire respectée, candidats en échec écartés
import asyncio

from edgeslab import autoptimiseur as AO

BASE = {"contexte": 4096, "type_k": "q8_0", "type_v": "q8_0", "couches_gpu": 0, "threads": 4, "micro_lot": 512, "flash": True}


def machine(table):
    """Faux appareil : vitesses selon (threads, micro_lot, type_k) ; compte les mesures."""
    appels = []

    async def mesurer(r):
        appels.append(r)
        e, p = table(r)
        return {"ecriture_tokens_s": e, "prefill_tokens_s": p, "memoire_octets": 2 * 1024 ** 3, "memoire_pleine": False}
    return mesurer, appels


def tout_tient(_r):
    return True, 1 * 1024 ** 3


def lancer(mesurer, tient=tout_tient, dims=None, **kw):
    dims = dims if dims is not None else AO.dimensions(BASE, 4)
    return asyncio.run(AO.explorer(BASE, dims, mesurer, tient, **kw))


def test_dimensions_selon_la_machine():
    noms = [n for n, _ in AO.dimensions(BASE, 4)]
    assert noms == ["speculatif", "threads", "micro_lot", "type_kv", "flash"]   # n-grammes : sans fichier, moteur récent
    assert dict(AO.dimensions(BASE, 4))["speculatif"] == ["ngram"]
    assert dict(AO.dimensions(BASE, 4))["threads"] == [2, 3]                 # 4 est déjà la base
    vieux = [n for n, _ in AO.dimensions(BASE, 4, compat="b5050")]
    assert "type_kv" not in vieux and "flash" not in vieux                   # Jetson b5050 : ces réglages font planter
    assert "speculatif" not in vieux and "moteur" not in vieux               # b5050 seul : ni n-grammes ni MTP
    assert "threads" not in [n for n, _ in AO.dimensions(BASE, 1)]


def test_garde_ce_qui_ameliore_et_cumule_les_gains():
    # 3 threads et un micro-lot de 256 vont plus vite ; le reste ne change rien
    def table(r):
        e = 8.0 * (1.2 if r["threads"] == 3 else 1.0)
        p = 40.0 * (1.5 if r["micro_lot"] == 256 else 1.0)
        return e, p
    mesurer, appels = machine(table)
    res = lancer(mesurer)
    m = res["meilleur"]["reglages"]
    assert m["threads"] == 3 and m["micro_lot"] == 256 and res["ameliore"] and res["gain_pct"] > 15
    assert len(appels) <= AO.MAX_ESSAIS


def test_aucun_gain_garde_la_base():
    mesurer, _ = machine(lambda r: (8.0 + (0.1 if r["threads"] == 3 else 0), 40.0))     # +1 % : du bruit
    res = lancer(mesurer)
    assert not res["ameliore"] and res["meilleur"]["reglages"]["threads"] == 4


def test_budget_de_mesures_respecte():
    mesurer, appels = machine(lambda r: (8.0, 40.0))
    lancer(mesurer, max_essais=3)
    assert len(appels) == 3


def test_candidat_qui_ne_tient_pas_en_memoire_n_est_jamais_lance():
    mesurer, appels = machine(lambda r: (8.0, 40.0))
    res = lancer(mesurer, tient=lambda r: (r["type_k"] != "f16", 1))
    assert all(a["type_k"] == "q8_0" for a in appels)
    assert any(e.get("ecarte") and "mémoire estimée" in e["ecarte"] for e in res["essais"])


def test_candidat_qui_echoue_ou_fait_deborder_la_memoire_est_ecarte():
    async def mesurer(r):
        if r["threads"] == 2:
            raise RuntimeError("moteur tué")
        if r["threads"] == 3:
            return {"ecriture_tokens_s": 50.0, "prefill_tokens_s": 500.0, "memoire_pleine": True}   # rapide mais en swap
        return {"ecriture_tokens_s": 8.0, "prefill_tokens_s": 40.0}
    res = lancer(mesurer)
    assert res["meilleur"]["reglages"]["threads"] == 4
    ecartes = [e["ecarte"] for e in res["essais"] if e.get("ecarte")]
    assert any("échec" in x for x in ecartes) and any("débordé" in x for x in ecartes)


def test_base_impossible_a_mesurer():
    async def mesurer(r):
        raise RuntimeError("pas de moteur")
    res = lancer(mesurer)
    assert res["meilleur"] is None and not res["ameliore"]


def test_moteur_recent_et_mtp_essayes_quand_possibles():
    d = AO.dimensions(BASE, 4, compat="b5050", mtp=True, recent=True)
    assert d[0] == ("moteur", ["recent"])                                     # le moteur d'abord : il change tout le reste
    assert dict(d)["speculatif"] == ["mtp", "ngram"]
    assert dict(AO.dimensions(BASE, 4, brouillon=True, mtp=True))["speculatif"] == [True, "mtp", "ngram"]
