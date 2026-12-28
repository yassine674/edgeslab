"""Choix automatique du moteur d'inférence (AI engine) selon la carte, le modèle et le mode d'exécution.

Transcrit la règle de la vidéo de référence (knowledge_base/inference_optimisation, fiche F18, transcription
knowledge_base/inference_optimisation/transcriptions/« Most people assume that ») et le tableau « moteurs par matériel » (knowledge_base/moteurs_inference/03) :
un moteur par défaut simple (llama.cpp), puis, à chaque « mur », le moteur fait pour franchir ce mur :

    mur                                   PC NVIDIA / Linux       Mac Apple Silicon        edges EdgesLab (Jetson, Pi)
    ------------------------------------  ----------------------  -----------------------  ---------------------------------
    aucun (le modèle tient)               llama.cpp ; Basalt si   MLX si une version MLX   llama.cpp (version et backend
                                          Blackwell (CUDA 13)     existe, sinon llama.cpp  choisis par la mesure, moteurs.py)
    écriture lente (spéculatif)           llama.cpp MTP, Basalt   Splash (M3+, macOS 26.4) llama.cpp MTP / brouillon mesuré
    trop gros pour la mémoire (MoE)       Strata (SSD streaming)  Strata                   llama.cpp streaming mmap
    trop gros pour UNE carte : découpage  llama.cpp RPC           exo                      distributed-llama (CPU ARM, 2^n
                                                                                           nœuds, Llama/Mistral/Qwen3/3.5)
                                                                                           sinon llama.cpp RPC
    plusieurs utilisateurs / agents       vLLM, SGLang (CUDA      OMLX                     llama-server -np (batching)
                                          capacité >= 7.5)

`choisir` renvoie le moteur retenu, le mur, la source dans la base, et pour chaque autre moteur pourquoi il n'est pas pris.
`integre` dit si EdgesLab sait déjà installer et lancer ce moteur ; sinon `repli` est le moteur effectivement lancé.
"""
from . import moteurs as MO

# moteurs connus de la base : nom, ce qu'il franchit, où il tourne, source, intégré dans EdgesLab
MOTEURS = {
    "llama.cpp": {"nom": "llama.cpp", "mur": "moteur par défaut : ouvre un GGUF presque partout (CUDA, Vulkan, Metal, CPU)",
                  "source": "F18", "integre": True},
    "llama.cpp-rpc": {"nom": "llama.cpp RPC", "mur": "modèle trop gros pour une carte : couches réparties entre cartes",
                      "source": "moteurs 03", "integre": True},
    "mistral.rs": {"nom": "mistral.rs", "mur": "autre moteur sur processeur, écrit en Rust : gardé s'il écrit plus vite "
                   "que llama.cpp sur cet appareil (mesuré)", "source": "F19, F26, F27 ; règle 04 (choix par la mesure)",
                   "integre": True},
    "distributed-llama": {"nom": "distributed-llama", "mur": "découpage tensoriel entre cartes CPU (grappe de Pi)",
                          "source": "projets/catalogue, sources/distributed-llama", "integre": True},
    "strata": {"nom": "Strata", "mur": "MoE plus gros que toute la mémoire : experts lus sur le SSD",
               "source": "F18, F05", "integre": False},
    "basalt": {"nom": "Basalt", "mur": "NVIDIA Blackwell (CUDA 13) : experts en RAM, NVFP4, DFlash 2",
               "source": "F18", "integre": False},
    "mlx": {"nom": "MLX (mlx-lm)", "mur": "Mac Apple Silicon, mémoire unifiée, version MLX du modèle",
            "source": "F18", "integre": False},
    "splash": {"nom": "Splash", "mur": "écriture lente sur Mac M3+ : spéculatif DFlash 2", "source": "F18", "integre": False},
    "omlx": {"nom": "OMLX", "mur": "plusieurs agents sur Mac : batching continu, cache KV par niveaux",
             "source": "F18", "integre": False},
    "vllm": {"nom": "vLLM / SGLang", "mur": "plusieurs utilisateurs sur NVIDIA : batching continu",
             "source": "F18, moteurs 03", "integre": False},
}

ARCH_DLLAMA = {"llama", "mistral", "qwen3", "qwen3moe", "qwen35"}   # sources/distributed-llama/converter (2026-12-26)


def famille(materiel):
    """Famille de la carte, au sens du tableau 03."""
    m = materiel or {}
    gpu = m.get("gpu") or {}
    if m.get("os") == "darwin" and m.get("architecture") == "arm64":
        return "mac"
    if m.get("jetson"):
        cuda = MO._version(gpu.get("cuda"))
        return "jetson_cuda10" if cuda and cuda[0] == 10 else "jetson_orin"
    if m.get("raspberry"):
        return "raspberry"
    if gpu.get("cuda"):
        cap = MO._version(gpu.get("capacite"))
        return "nvidia_blackwell" if cap and cap >= (12, 0) else "nvidia"
    return "cpu"


vulkan_utile = MO.vulkan_utile


def _puissance_de_2(n):
    return n >= 1 and n & (n - 1) == 0


def choisir(materiels, modele, mode="normal", utilisateurs=1, lance=None):
    """materiels : liste des `materiel` des cartes (une seule hors découpage). modele : {architecture: {...}, moe,
    tient (bool)}. mode : normal | streaming | decoupage | equilibrage (chaque carte porte sa copie du modèle et garde
    son moteur le plus rapide mesuré). lance : {variante, raison, titre} du moteur que la mesure fait lancer sur une
    carte seule (execution.moteur_pour), None pour son moteur habituel.
    -> {moteur, nom, mur, source, integre, repli, raison, ecartes: [{moteur, nom, raison}]}."""
    fams = [famille(m) for m in materiels] or ["cpu"]
    f = fams[0]
    arch = (modele.get("architecture") or {})
    nom_arch = (arch.get("architecture") or arch.get("arch") or "").lower()
    kv = arch.get("num_kv_heads") or arch.get("head_count_kv")
    moe = bool(modele.get("moe") or arch.get("experts"))
    ecartes = []

    def ecarter(m, raison):
        ecartes.append({"moteur": m, "nom": MOTEURS[m]["nom"], "raison": raison})

    def resultat(m, raison, repli=None):
        d = MOTEURS[m]
        return {"moteur": m, "nom": d["nom"], "mur": d["mur"], "source": d["source"], "integre": d["integre"],
                "repli": repli if not d["integre"] else None, "raison": raison, "familles": fams, "ecartes": ecartes}

    # --- découpage : un modèle trop gros pour une carte, réparti sur plusieurs
    if mode == "decoupage":
        n = len(materiels)
        cpu_arm = all(x in ("raspberry", "cpu") or (x.startswith("jetson")) for x in fams)
        problemes = []
        if nom_arch not in ARCH_DLLAMA:
            problemes.append(f"architecture « {nom_arch or '?'} » non lue (il lit {', '.join(sorted(ARCH_DLLAMA))})")
        if not _puissance_de_2(n):
            problemes.append(f"{n} cartes : il faut 1, 2, 4, 8… cartes")
        if kv and n > kv:
            problemes.append(f"{n} cartes pour {kv} têtes KV : au plus une carte par tête KV")
        elif kv and kv % n:
            problemes.append(f"{kv} têtes KV ne se partagent pas entre {n} cartes (src/nn/nn-core.cpp : nHeads % nNodes == 0)")
        if not cpu_arm:
            problemes.append("une carte n'est pas un CPU ARM/x86 de la grappe")
        if problemes:
            ecarter("distributed-llama", " ; ".join(problemes))
            return resultat("llama.cpp-rpc", "découpage des couches entre cartes avec le serveur RPC de llama.cpp")
        return resultat("distributed-llama",
                        f"{n} cartes CPU, architecture {nom_arch}, {kv or '?'} têtes KV : parallélisme tensoriel, "
                        "chaque carte calcule sa part de chaque couche (plus rapide que l'enchaînement des couches du RPC)",
                        repli="llama.cpp-rpc")

    # --- trop gros pour la mémoire de la carte
    if mode == "streaming" or modele.get("tient") is False:
        if f in ("nvidia", "nvidia_blackwell", "mac") and moe:
            return resultat("strata", "MoE plus gros que la mémoire : seuls les experts actifs sont lus sur le SSD",
                            repli="llama.cpp")
        ecarter("strata", "Strata vise PC NVIDIA, Windows et Mac ; rien pour Jetson CUDA 10 ni Raspberry Pi"
                if f in ("jetson_cuda10", "raspberry") else "modèle dense : pas d'experts à lire à la demande")
        return resultat("llama.cpp", "streaming : poids lus sur le disque en mmap par llama.cpp récent")

    # --- plusieurs utilisateurs ou agents
    if utilisateurs > 1:
        cap = MO._version(((materiels[0] or {}).get("gpu") or {}).get("capacite")) if materiels else None
        if f in ("nvidia", "nvidia_blackwell") and cap and cap >= (7, 5):
            return resultat("vllm", f"{utilisateurs} utilisateurs sur NVIDIA : batching continu", repli="llama.cpp")
        if f == "mac":
            return resultat("omlx", f"{utilisateurs} agents sur Mac : batching continu MLX", repli="llama.cpp")
        ecarter("vllm", "demande une capacité CUDA 7.5 ou plus (la Jetson Nano a 5.3)" if f == "jetson_cuda10"
                else "pas de GPU NVIDIA récent sur cette carte")
        return resultat("llama.cpp", f"{utilisateurs} utilisateurs : llama-server avec plusieurs emplacements (-np)")

    # --- cas normal (ou équilibrage, une copie par carte) : le modèle tient
    if lance and lance.get("variante") and MO.moteur_de(lance["variante"]) == "mistral.rs":
        return resultat("mistral.rs", lance.get("raison") or "moteur Rust, choisi par la mesure sur cet appareil")
    if f == "nvidia_blackwell":
        return resultat("basalt", "carte Blackwell : Basalt est fait pour elle", repli="llama.cpp")
    if f == "mac" and modele.get("mlx"):
        return resultat("mlx", "une version MLX existe : moteur natif de la mémoire unifiée", repli="llama.cpp")
    ecarter("basalt", "réservé aux cartes NVIDIA Blackwell (CUDA 13)")
    ecarter("mlx", "Mac Apple Silicon seulement")
    ecarter("vllm", "sert à plusieurs utilisateurs à la fois sur NVIDIA récent ; un seul ici")
    if lance and lance.get("raison"):
        return resultat("llama.cpp", lance["raison"])
    return resultat("llama.cpp", "le modèle tient : moteur par défaut, version et backend choisis par la mesure"
                    + (" ; en équilibrage, chaque carte garde le sien" if mode == "equilibrage" else ""))


def remplacer(decision, moteur, raison):
    """La décision avec un autre moteur retenu (ex. la mesure garde le RPC de llama.cpp plutôt que distributed-llama)."""
    d = MOTEURS[moteur]
    ecartes = list(decision.get("ecartes") or [])
    if decision.get("moteur") and decision["moteur"] != moteur:
        ecartes.append({"moteur": decision["moteur"], "nom": decision["nom"], "raison": raison})
    return {**decision, "moteur": moteur, "nom": d["nom"], "mur": d["mur"], "source": d["source"], "integre": d["integre"],
            "repli": None, "raison": raison, "ecartes": ecartes}
