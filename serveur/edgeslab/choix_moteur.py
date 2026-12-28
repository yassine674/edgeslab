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
    "prima.cpp": {"nom": "prima.cpp", "mur": "modèle trop gros pour une carte : couches en anneau entre cartes, chaque "
                  "carte calcule sa fenêtre de couches et ne passe que les activations (2 fois le RPC, mesuré)",
                  "source": "projets/prima_cpp.md, sources/prima.cpp", "integre": True},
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


def prima_possible(materiels, nom_arch):
    """(possible, raison) : prima.cpp (compilé par EdgesLab pour Linux arm64) découpe les architectures llama et qwen2."""
    if nom_arch not in MO.ARCH_PRIMA:
        return False, f"architecture « {nom_arch or '?'} » non découpée (il découpe {', '.join(sorted(MO.ARCH_PRIMA))})"
    if not all((m or {}).get("os") == "linux" and (m or {}).get("architecture") == "arm64" for m in materiels):
        return False, "compilé par EdgesLab pour les edges Linux arm64 seulement"
    return True, None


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


# où chaque moteur pas encore intégré tourne (F18) : famille de carte -> possible ici ?
_PLACES = {
    "strata": ({"nvidia", "nvidia_blackwell", "mac"}, "PC NVIDIA, Windows et Mac seulement ; rien pour Jetson CUDA 10, "
               "Raspberry Pi ni processeur seul"),
    "basalt": ({"nvidia_blackwell"}, "cartes NVIDIA Blackwell (CUDA 13) seulement"),
    "mlx": ({"mac"}, "Mac Apple Silicon seulement"),
    "splash": ({"mac"}, "Mac M3 ou plus récent seulement"),
    "omlx": ({"mac"}, "Mac Apple Silicon seulement"),
    "vllm": ({"nvidia", "nvidia_blackwell"}, "GPU NVIDIA de capacité CUDA 7.5 ou plus seulement"),
}


def _medianes(vitesses):
    """{variante: {modele: (mediane, n, degrade)}} des réponses d'une carte seule ; les mesures « chaudes » (carte
    ralentie) ne servent que si aucune mesure propre n'existe pour ce moteur et ce modèle."""
    propres, chaudes = {}, {}
    for v in vitesses:
        if not v.get("ecriture") or v.get("reparti") or not v.get("moteur"):
            continue
        cible = chaudes if v.get("degrade") else propres
        cible.setdefault(v["moteur"].split(":", 1)[0], {}).setdefault(v["modele"], []).append(v["ecriture"])
    r = {}
    for var in set(propres) | set(chaudes):
        for mod in set(propres.get(var, {})) | set(chaudes.get(var, {})):
            xs, deg = (propres.get(var, {}).get(mod), False) if propres.get(var, {}).get(mod) else (chaudes[var][mod], True)
            r.setdefault(var, {})[mod] = (MO._mediane(xs), len(xs), deg)
    return r


def tableau(materiel, choisi, vitesses, nom_modele=lambda m: m):
    """Tous les moteurs de la base pour cet appareil, avec ce qui a été mesuré, et le moteur retenu dans chaque mode.
    materiel : celui de l'appareil ; choisi : variante de son moteur ; vitesses : ses lignes de la table vitesses.
    -> {moteurs: [{cle, nom, titre, variante, etat, raison, mesures: [{modele, nom, tokens_s, n, degrade, retenu}]}],
        combinaison: [{mode, moteur, nom, raison}]}. etat : en_service | possible | non_integre | ancien
    (version remplacée) | impossible."""
    mat = materiel or {}
    f = famille(mat)
    med = _medianes(vitesses)
    # pour chaque modèle mesuré : le moteur que la règle de la mesure garde (celui de l'appareil sinon)
    retenu = {}
    for mod in {m for par in med.values() for m in par}:
        lignes = [v for v in vitesses if v.get("modele") == mod]
        autres = [a for a in MO.candidats(mat, choisi) if a != choisi] if choisi else []
        d = MO.choix_mesure(lignes, choisi, autres) if choisi else None
        retenu[mod] = d[1] if d and d[0] == "garder" else choisi

    def mesures(variante):
        return sorted(({"modele": m, "nom": nom_modele(m), "tokens_s": round(x, 1), "n": n, "degrade": deg,
                        "retenu": retenu.get(m) == variante}
                       for m, (x, n, deg) in med.get(variante, {}).items()), key=lambda x: -x["tokens_s"])

    # build réellement installé (« ubuntu-arm64:b12852 ») : le titre des options donne la version du PC
    builds = {}
    for v in vitesses:
        if v.get("moteur") and ":" in v["moteur"]:
            builds.setdefault(v["moteur"].split(":", 1)[0], v["moteur"].split(":", 1)[1])

    def titre(o):
        b = builds.get(o["variante"])
        return o["titre"].replace(MO.VERSION_LLAMA, b) if b and b.startswith("b") and MO.VERSION_LLAMA in o["titre"] else o["titre"]

    lignes = []
    vus = set()
    for o in MO.options(mat) + MO.autres_moteurs(mat) + ([{
            "variante": MO.GROUPE, "titre": MO.titre_variante(mat, MO.GROUPE), "possible": True, "moteur": "llama.cpp",
            "raison": "llama.cpp récent compilé par EdgesLab, comparé par la mesure au moteur de l'appareil"}]
            if mat.get("os") == "linux" and mat.get("architecture") == "arm64" else []):
        if o["variante"] in vus:
            continue
        vus.add(o["variante"])
        cle = o.get("moteur") or MO.moteur_de(o["variante"])
        etat = "en_service" if o["variante"] == choisi else "possible" if o["possible"] else "impossible"
        lignes.append({"cle": cle, "nom": MOTEURS.get(cle, {}).get("nom", cle), "titre": titre(o),
                       "variante": o["variante"], "etat": etat, "raison": o["raison"], "mesures": mesures(o["variante"])})
    for v in med:       # moteurs mesurés qui ne sont plus proposés (ancienne version)
        if v not in vus and not v.startswith(("dllama-", "prima-")):
            build = v.rsplit("-", 1)[-1]
            lignes.append({"cle": MO.moteur_de(v), "nom": MO.moteur_de(v), "titre": f"{MO.moteur_de(v)} {build} (version "
                           "précédente)", "variante": v, "etat": "ancien",
                           "raison": "essayé auparavant sur cet appareil, remplacé depuis par une version plus récente",
                           "mesures": mesures(v)})
    # distributed-llama : seulement entre cartes, mesuré contre le RPC de llama.cpp
    rep = {"prima": [], "dllama": [], "rpc": []}
    for v in vitesses:
        if v.get("reparti") and v.get("ecriture") and v.get("moteur"):
            rep[MO.cle_decoupage(v["moteur"])].append(v["ecriture"])
    prima_ici = mat.get("os") == "linux" and mat.get("architecture") == "arm64"
    for cle, k in (("llama.cpp-rpc", "rpc"), ("prima.cpp", "prima"), ("distributed-llama", "dllama")):
        dl = next((x for x in lignes if x["variante"] == MO.DLLAMA), None) if k == "dllama" else None
        if dl:
            lignes.remove(dl)
        impossible = (dl and dl["etat"] == "impossible") or (k == "prima" and not prima_ici)
        lignes.append({"cle": cle, "nom": MOTEURS[cle]["nom"], "titre": MOTEURS[cle]["nom"] + " (entre cartes)",
                       "variante": MO.DLLAMA if k == "dllama" else MO.PRIMA if k == "prima" else None,
                       "etat": "impossible" if impossible else "possible",
                       "raison": (dl["raison"] if dl and dl["etat"] == "impossible" else
                                  "compilé par EdgesLab pour les edges Linux arm64 seulement" if impossible else
                                  MOTEURS[cle]["mur"] + (" ; architectures llama et qwen2" if k == "prima" else "")),
                       "mesures": [{"modele": None, "nom": "découpage entre cartes", "tokens_s": round(MO._mediane(rep[k]), 1),
                                    "n": len(rep[k]), "degrade": False, "retenu": False}] if rep[k] else []})
    for cle, (familles, ailleurs) in _PLACES.items():
        ici = f in familles
        lignes.append({"cle": cle, "nom": MOTEURS[cle]["nom"], "titre": MOTEURS[cle]["nom"], "variante": None,
                       "etat": "non_integre" if ici else "impossible",
                       "raison": (MOTEURS[cle]["mur"] + " ; pas encore installé par EdgesLab, llama.cpp le remplace")
                       if ici else ailleurs, "mesures": []})

    # le moteur retenu dans chaque situation (même décision que l'exécution)
    compte = {}
    for v in retenu.values():
        compte[v] = compte.get(v, 0) + 1
    meilleur = max(compte, key=compte.get) if compte else choisi
    raison_mesure = None
    if compte:
        raison_mesure = f"retenu par la mesure pour {compte[meilleur]} modèle(s) sur {len(retenu)} essayé(s) sur cette carte"
        exceptions = [f"{MO.titre_variante(mat, v)} pour {', '.join(nom_modele(m) for m, x in retenu.items() if x == v)}"
                      for v in compte if v != meilleur]
        raison_mesure += (" ; plus rapide ailleurs : " + " ; ".join(exceptions)) if exceptions else \
            " ; chaque modèle garde son moteur le plus rapide"
    recent = mat.get("os") == "linux" and mat.get("architecture") == "arm64"
    seul = {"architecture": {}, "tient": True}
    combinaison = []
    for mode, titre, d in (
            ("normal", "le modèle tient sur la carte", choisir([mat], seul, lance={"variante": meilleur})),
            ("streaming", "modèle plus gros que la mémoire", choisir([mat], {**seul, "tient": False}, "streaming")),
            ("decoupage", "modèle réparti entre deux cartes",
             choisir([mat, mat], {"architecture": {"architecture": "qwen3", "num_kv_heads": 8}}, "decoupage")),
            ("equilibrage", "requêtes réparties, une copie par carte", choisir([mat], seul, "equilibrage",
                                                                              lance={"variante": meilleur})),
            ("plusieurs", "plusieurs utilisateurs à la fois", choisir([mat], seul, utilisateurs=4))):
        nom = d["nom"]
        if d["moteur"] == "llama.cpp" and meilleur:
            nom = MO.titre_variante(mat, MO.GROUPE if mode == "streaming" and recent else meilleur)
            if mode in ("normal", "equilibrage") and raison_mesure:
                d = {**d, "raison": raison_mesure}
        if mode == "decoupage" and (rep["prima"] or rep["dllama"] or rep["rpc"]):
            gagnant, raison = MO.choix_decoupage([v for v in vitesses if v.get("reparti")], d["moteur"] == "distributed-llama",
                                                 prima_ici)
            d = remplacer(d, {"dllama": "distributed-llama", "prima": "prima.cpp"}.get(gagnant, "llama.cpp-rpc"),
                          raison or d["raison"])
            nom = d["nom"]
        if mode == "decoupage" and not (rep["prima"] or rep["dllama"] or rep["rpc"]) and d["moteur"] == "distributed-llama":
            d = {**d, "raison": d["raison"] + " ; mesuré contre le RPC de llama.cpp au premier découpage, le plus "
                 "rapide est gardé"}
        combinaison.append({"mode": mode, "titre": titre, "moteur": d["moteur"], "nom": nom,
                            "integre": d["integre"], "repli": d.get("repli"), "raison": d["raison"]})
    ordre = {"en_service": 0, "possible": 1, "non_integre": 2, "ancien": 3, "impossible": 4}
    lignes.sort(key=lambda x: (ordre[x["etat"]], -max((m["tokens_s"] for m in x["mesures"]), default=0)))
    return {"moteurs": lignes, "combinaison": combinaison}
