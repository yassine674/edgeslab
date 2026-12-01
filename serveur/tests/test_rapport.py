from edgeslab.rapport import produire


def test_rapport_pdf_avec_mesures():
    appareils = [{"id": "a1", "nom": "nano", "materiel": {"modele": "NVIDIA Jetson Nano Developer Kit", "ram_totale": 4 << 30},
                  "moteur_choisi": {"titre": "llama.cpp CUDA pour Jetson (CUDA 10.2)"}}]
    tests = [{"id": "t1", "appareil": "a1", "sous_type": "rapide", "modele": "org/Qwen2.5-0.5B-GGUF:Q4_K_M", "fini": 1.8e9,
              "resultat": {"score": 55, "ecriture_tokens_s": 7.5, "prefill_tokens_s": 60.0, "ttft_s": 0.9, "memoire_octets": 600 << 20}}]
    obs = [{"appareil": "a1", "modele": "org/Qwen2.5-0.5B-GGUF:Q4_K_M", "reglages": {"contexte": 4096},
            "estime_octets": 800 << 20, "mesure_octets": 600 << 20}]
    pdf = produire(tests, obs, appareils)
    assert pdf.startswith(b"%PDF") and len(pdf) > 2000
    assert produire([], [], []).startswith(b"%PDF")   # rapport vide : pas d'erreur


def test_rapport_detail_par_composant():
    M = 1 << 20
    appareils = [{"id": "a1", "nom": "pi5", "materiel": {"ram_totale": 8 << 30}}]
    obs = [{"appareil": "a1", "modele": "org/SmolLM2-135M-GGUF:Q8_0", "reglages": {"contexte": 2048},
            "estime_octets": 250 * M, "mesure_octets": 225 * M,
            "detail": {"estime": {"poids": 136 * M, "cache_kv": 45 * M, "calcul": 17 * M, "sortie": M // 5, "moteur": 50 * M},
                       "rapporte": {"poids": 136 * M, "cache_kv": 45 * M, "calcul": 17 * M, "sortie": M // 5}}}]
    pdf = produire([], obs, appareils)
    assert pdf.startswith(b"%PDF")
