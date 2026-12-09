# l'estimation contre les tampons réellement réservés par llama.cpp (21 chargements mesurés,
# voir donnees/calibrage_b12852.json) : chaque tampon doit tomber à moins de 5 % près.
import json
from pathlib import Path

import pytest

from edgeslab import estimation as E

CALIBRAGE = json.loads((Path(__file__).parent / "donnees" / "calibrage_b12852.json").read_text())
MIO = 1024 ** 2


def _cas():
    for m in CALIBRAGE["mesures"]:
        yield pytest.param(m, id=f"{m['modele']}-c{m['ctx']}-ub{m['ub']}-fa{m['fa']}-{m['kv']}")


@pytest.mark.parametrize("m", list(_cas()))
def test_tampons_comme_llama_cpp(m):
    a = CALIBRAGE["architectures"][m["modele"]]
    flash = m["fa"] == "on"
    assert E.cache_kv(a, m["ctx"], m["kv"], m["kv"], m["ub"]) / MIO == pytest.approx(m["KV"], rel=0.01)
    assert E.tampon_calcul(a, m["ctx"], m["ub"], flash) / MIO == pytest.approx(m["compute"], rel=0.05)
    assert E.tampon_sortie(a) / MIO == pytest.approx(m["output"], abs=0.01)


def test_flash_auto_active_sauf_jetson_b5050():
    assert E.flash_effective(False) is True
    assert E.flash_effective(False, compat="b5050") is False
    assert E.flash_effective(True, compat="b5050") is True


def test_surcout_mesure_remplace_la_constante():
    a = CALIBRAGE["architectures"]["SmolLM2-135M-Instruct Q8_0"]
    sans = E.estimer(a, 136 * MIO, 2048)
    avec = E.estimer(a, 136 * MIO, 2048, surcout=30 * MIO)
    assert sans["moteur"] == E.SURCOUT_MOTEUR["cpu"] and not sans["moteur_mesure"]
    assert avec["moteur"] == 30 * MIO and avec["moteur_mesure"]
    assert avec["total"] == sum(avec[k] for k in ("poids", "cache_kv", "calcul", "sortie", "moteur"))


def test_ancien_modele_sans_largeur_ffn():
    a = dict(CALIBRAGE["architectures"]["Qwen2.5-0.5B-Instruct Q4_K_M"], ffn=None)
    assert E.tampon_calcul(a, 4096) > 0


def test_detail_observation_surcout():
    from edgeslab.execution import detail_observation
    est = E.estimer(CALIBRAGE["architectures"]["SmolLM2-135M-Instruct Q8_0"], 136 * MIO, 2048)
    rapporte = {"poids": 136 * MIO, "cache_kv": 45 * MIO, "calcul": 17 * MIO, "sortie": MIO // 5}
    d = detail_observation(est, rapporte, 225 * MIO, "cpu")
    assert d["rapporte"] == rapporte and d["acceleration"] == "cpu"
    assert d["surcout_mesure"] == 225 * MIO - sum(rapporte.values())
    # pages réservées mais pas encore touchées : mesure < tampons -> pas de surcoût inventé
    assert "surcout_mesure" not in detail_observation(est, rapporte, 150 * MIO, "cpu")
    assert "rapporte" not in detail_observation(est, None, 225 * MIO, "cpu")


def test_surcout_moteur_mediane(tmp_path):
    from edgeslab.stockage import Stockage
    s = Stockage(tmp_path / "e.db")
    for v in (30, 50, 40, 900):
        s.ajouter_observation(appareil="a", modele="m", reglages={}, estime_octets=1, mesure_octets=1,
                              detail={"acceleration": "cpu", "surcout_mesure": v * MIO})
    s.ajouter_observation(appareil="a", modele="m", reglages={}, estime_octets=1, mesure_octets=1,
                          detail={"acceleration": "cuda", "surcout_mesure": 400 * MIO})
    assert s.surcout_moteur("a", "cpu") == 50 * MIO
    assert s.surcout_moteur("a", "cuda") == 400 * MIO
    assert s.surcout_moteur("b", "cpu") is None


def test_arguments_journal_detaille():
    from edgeslab.optimisation import arguments_llama
    p = {"contexte": 2048, "type_k": "f16", "type_v": "f16", "micro_lot": 512, "threads": 4, "couches_gpu": 0, "flash": False}
    assert arguments_llama(p, "m.gguf")[-2:] == ["-lv", "4"]
    assert "-lv" not in arguments_llama(p, "m.gguf", compat="b5050")
    assert "-lv" not in arguments_llama(p, "m.gguf", journal_detaille=False)


def test_q2k_lent_sur_jetson_nano():
    from edgeslab.optimisation import proposer
    lent = E.vitesse_estimee(1_380_000_000, 25.6, 0.6, "Q2_K", "b5050")
    normal = E.vitesse_estimee(1_380_000_000, 25.6, 0.6, "Q2_K", None)
    assert abs(lent / normal - 0.5) < 1e-9
    assert E.vitesse_estimee(1_380_000_000, 25.6, 0.6, "Q4_0", "b5050") == E.vitesse_estimee(1_380_000_000, 25.6, 0.6)
    arch = {"nb_param": 3.1e9, "num_layers": 36, "num_kv_heads": 2, "num_heads": 16, "head_dim": 128,
            "hidden_size": 2048, "context_max": 4096, "vocab_size": 151936}
    versions = [{"format": "Q2_K", "taille_octets": 1_380_000_000, "exacte": True},
                {"format": "Q4_K_M", "taille_octets": 1_900_000_000, "exacte": True}]
    appareil = {"ram_totale": 4 << 30, "ram_disponible": 3 << 30, "acceleration": "cuda", "coeurs": 4,
                "bande_passante_go_s": 25.6, "compat": "b5050"}
    assert proposer(arch, versions, appareil, "rapide")["proposition"]["format"] == "Q4_K_M"


def test_jetson_nano_sans_flash_et_micro_lot_128():
    from edgeslab.optimisation import proposer
    arch = {"nb_param": 3.1e9, "num_layers": 36, "num_kv_heads": 2, "num_heads": 16, "head_dim": 128,
            "hidden_size": 2048, "context_max": 4096, "vocab_size": 151936}
    versions = [{"format": "Q4_K_M", "taille_octets": 1_900_000_000, "exacte": True}]
    appareil = {"ram_totale": 4 << 30, "ram_disponible": 3 << 30, "acceleration": "cuda", "coeurs": 4,
                "bande_passante_go_s": 25.6, "compat": "b5050"}
    p = proposer(arch, versions, appareil, "equilibre")["proposition"]
    assert p["flash"] is False and p["type_k"] == "f16" and p["type_v"] == "f16" and p["micro_lot"] == 128
    autre = proposer(arch, versions, {**appareil, "compat": None}, "equilibre")["proposition"]
    assert autre["flash"] is True and autre["micro_lot"] == 512


def test_les_formats_a_fabriquer_sont_recales_sur_les_vrais_fichiers_du_depot():
    """Régression : Qwen2.5-0.5B, Q4_K_S estimé 360 Mo pour un vrai fichier de 479 Mo (embeddings en haute précision) :
    l'Explorer disait « ça tient » sur une Raspberry Pi qui ne le portait pas."""
    from edgeslab import estimation as E
    from edgeslab import optimisation as O
    nb = 633e6
    reel = lambda f, k: {"format": f, "taille_octets": int(E.taille_estimee(nb, f) * k), "exacte": True}  # noqa: E731
    versions = [reel("F16", 1.0), reel("Q4_K_M", 1.27), reel("Q6_K", 1.2), reel("Q2_K", 1.3)]
    fab = {v["format"]: v for v in O.versions_possibles({"nb_param": nb}, versions) if not v.get("exacte", True)}
    assert 1.15 < fab["Q4_K_S"]["taille_octets"] / E.taille_estimee(nb, "Q4_K_S") < 1.35
    # un dépôt dont les fichiers suivent la formule n'est pas gonflé
    sain = [reel("F16", 1.0), reel("Q4_K_M", 1.0), reel("Q6_K", 1.0)]
    fab = {v["format"]: v for v in O.versions_possibles({"nb_param": nb}, sain) if not v.get("exacte", True)}
    assert fab["Q4_K_S"]["taille_octets"] == E.taille_estimee(nb, "Q4_K_S")
