# Choix du moteur d'inférence (llama.cpp) pour un appareil, d'après le matériel détecté.
#
# Pour chaque version possible, on dit si elle peut marcher et pourquoi. Les versions toutes
# prêtes viennent des publications officielles de llama.cpp ; elles ont des exigences
# (glibc, version de CUDA). Le choix n'est qu'une proposition : à l'installation, le moteur
# est ESSAYÉ sur l'appareil (llama-server --version), et refusé s'il ne démarre pas.
import re

from .stock import VERSION_LLAMA

GLIBC_MIN = (2, 35)            # versions Linux toutes prêtes de llama.cpp (Ubuntu 22.04)

# Jetson Nano / TX1 / TX2 (JetPack 4, CUDA 10.2) : les versions officielles demandent un CUDA
# récent. kreier a compilé llama.cpp b5050 (avril 2025) avec nvcc 10.2 et gcc 8.5 pour ces
# cartes (licence MIT) : https://github.com/kreier/llama.cpp-jetson . On épingle un commit précis
# de son dépôt de binaires pour que le moteur ne change pas sans qu'on le sache.
JETSON_CUDA10 = "jetson-cuda10-b5050"
JETSON_CUDA10_SOURCE = "https://raw.githubusercontent.com/kreier/llama.cpp-jetson.nano/9caada5205f104c2b507b0b85c135f7f4fdf8e55/bin"
JETSON_CUDA10_FICHIERS = ("llama-server", "libllama.so", "libggml.so", "libggml-base.so", "libggml-cpu.so",
                          "libggml-cuda.so")
GLIBC_JETSON_CUDA10 = (2, 27)  # compilé sur Ubuntu 18.04 (JetPack 4.6)
# Moteur de groupe : llama.cpp à la version du PC, avec le serveur réseau (RPC), processeur seul, compilé par le
# Dockerfile pour les arm64 anciens (glibc 2.31). Il sert seulement quand un appareil ne peut pas rejoindre un groupe
# avec son propre moteur (Jetson Nano : version différente et sans RPC). Hors groupe, rien ne change.
GROUPE = f"groupe-arm64-{VERSION_LLAMA}"
# même llama.cpp avec le backend Vulkan, compilé par EdgesLab pour glibc 2.31 : le GPU des arm64 anciens (Jetson Nano,
# pilote Vulkan 1.2), que le CUDA 10.2 ne permet pas avec un llama.cpp récent (C++17 et bf16, voir FEUILLE_DE_ROUTE)
GROUPE_VULKAN = f"groupe-vulkan-arm64-{VERSION_LLAMA}"
SANS_RPC = (JETSON_CUDA10,)
GLIBC_GROUPE = (2, 31)         # image de compilation du moteur de groupe (Dockerfile)
CUDA_MIN = {"x64": (12, 8), "arm64": (13, 5)}

# Autres moteurs que llama.cpp, comparés à lui par la mesure (règle 04 de la base de connaissances : le moteur se
# choisit par la mesure, vidéos F18 et F19). mistral.rs (EricLBuehler, MIT) : moteur écrit en Rust, lit les GGUF, API
# OpenAI ; version officielle processeur pour ARMv8.0 (Cortex-A53 du Raspberry Pi 3, A57 de la Jetson Nano), compilée
# pour glibc 2.35. Mesuré le 28/12/2026 sur le PC (x86, SmolLM2-135M Q4_0) : 40 tokens/s contre 106 à 114 pour
# llama.cpp b13145 ; d'où l'essai mesuré sur chaque appareil plutôt qu'un choix d'office.
MISTRALRS_VERSION = "v0.9.5"
MISTRALRS_URL = f"https://github.com/EricLBuehler/mistral.rs/releases/download/{MISTRALRS_VERSION}"
MISTRALRS_ARCHIVES = {"arm64": "mistralrs-cpu-aarch64-unknown-linux-gnu-v8_0.tar.gz",
                      "x64": "mistralrs-cpu-x86_64-unknown-linux-gnu.tar.gz"}
GLIBC_MISTRALRS = (2, 35)


# distributed-llama (b4rtaz, MIT) : découpage TENSORIEL d'un modèle entre 2, 4, 8… cartes (chacune calcule sa part de
# chaque couche), optimisé pour les processeurs ARM. Compilé par le Dockerfile pour arm64 (glibc 2.27 : Jetson Nano et
# Raspberry Pi). Lit son propre format (.m) : on prend les modèles déjà convertis publiés par son auteur (launch.py),
# repérés par le nom du modèle du stock.
DLLAMA_VERSION = "v0.17.3"
DLLAMA = f"dllama-arm64-{DLLAMA_VERSION}"
# prima.cpp (OpenCPIL, MIT) : couches en anneau entre edges, compilé par le Dockerfile (étape « prima »), processeur ARMv8.0
PRIMA_VERSION = "288df6a"
PRIMA = f"prima-arm64-{PRIMA_VERSION}"
ARCH_PRIMA = {"llama", "qwen2"}          # sources/prima.cpp/src/llama.cpp : seuls graphes découpés (2026-12-28)
PORT_PRIMA_DONNEES = 39400               # + rang de l'appareil dans l'anneau (prima.cpp : map_rank_to_port)
PORT_PRIMA_SIGNAUX = 39500
DLLAMA_MODELES = {
    "qwen3-0.6b": ("b4rtaz/Qwen3-0.6B-Q40-Distributed-Llama", "dllama_model_qwen3_0.6b_q40.m", "dllama_tokenizer_qwen3_0.6b.t"),
    "qwen3-1.7b": ("b4rtaz/Qwen3-1.7B-Q40-Distributed-Llama", "dllama_model_qwen3_1.7b_q40.m", "dllama_tokenizer_qwen3_1.7b.t"),
    "qwen3-8b": ("b4rtaz/Qwen3-8B-Q40-Distributed-Llama", "dllama_model_qwen3_8b_q40.m", "dllama_tokenizer_qwen3_8b.t"),
    "llama-3.2-1b-instruct": ("b4rtaz/Llama-3_2-1B-Q40-Instruct-Distributed-Llama", "dllama_model_llama3.2-1b-instruct_q40.m",
                              "dllama_tokenizer_llama3_2.t"),
    "llama-3.2-3b-instruct": ("b4rtaz/Llama-3_2-3B-Q40-Instruct-Distributed-Llama", "dllama_model_llama3.2-3b-instruct_q40.m",
                              "dllama_tokenizer_llama3_2.t"),
    "llama-3.1-8b-instruct": ("b4rtaz/Llama-3_1-8B-Q40-Instruct-Distributed-Llama", "dllama_model_llama3.1_instruct_q40.m",
                              "dllama_tokenizer_llama_3_1.t"),
    "deepseek-r1-distill-llama-8b": ("b4rtaz/DeepSeek-R1-Distill-Llama-8B-Distributed-Llama",
                                     "dllama_model_deepseek-r1-distill-llama-8b_q40.m",
                                     "dllama_tokenizer_deepseek-r1-distill-llama-8b.t"),
}


def modele_dllama(modele):
    """(dépôt, fichier modèle, fichier tokenizer) de la version distributed-llama d'un modèle du stock, ou None.
    « unsloth/Qwen3-0.6B-GGUF » -> qwen3-0.6b ; « bartowski/Llama-3.2-1B-Instruct-GGUF » -> llama-3.2-1b-instruct."""
    nom = ((modele or {}).get("depot") or "").split("/")[-1].lower()
    nom = re.sub(r"[-_.]gguf$", "", nom).replace("meta-llama-", "llama-").replace("_", "-")
    if nom in DLLAMA_MODELES:
        return DLLAMA_MODELES[nom]
    base = re.sub(r"-instruct$", "", nom)
    return DLLAMA_MODELES.get(base) or DLLAMA_MODELES.get(base + "-instruct")


def arguments_dllama(chemin_m, chemin_t, workers, threads, contexte):
    """Arguments de dllama-api (racine) : n'écoute que sur l'appareil (127.0.0.1) ; workers « ip:port »."""
    return ["--model", chemin_m, "--tokenizer", chemin_t, "--buffer-float-type", "q80",
            "--max-seq-len", str(int(contexte or 4096)), "--nthreads", str(int(threads or 4)),
            "--host", "127.0.0.1", "--port", "8080", "--workers", *workers]


NOMS_DECOUPAGE = {"prima": "prima.cpp", "dllama": "distributed-llama", "rpc": "le RPC de llama.cpp"}


def cle_decoupage(variante):
    """Moteur de découpage d'une ligne de vitesse : « prima », « dllama » ou « rpc »."""
    v = variante or ""
    return "prima" if v.startswith("prima-") else "dllama" if v.startswith("dllama-") else "rpc"


def arguments_prima(chemin, rang, ips, fenetres, threads, contexte=None):
    """Arguments d'un rang de l'anneau prima.cpp. ips : adresses du réseau local dans l'ordre des rangs (0 = principal,
    qui lance llama-server, n'écoute l'API que sur 127.0.0.1) ; fenetres : couches de chaque rang (-lw, donné par
    EdgesLab : prima.cpp ne profile alors rien). Les autres rangs lancent llama-cli et reçoivent tout du rang 0."""
    n = len(ips)
    args = ["-m", chemin, "--world", str(n), "--rank", str(rang), "--master", ips[0], "--next", ips[(rang + 1) % n],
            "--prefetch", "--data-port", str(PORT_PRIMA_DONNEES), "--signal-port", str(PORT_PRIMA_SIGNAUX),
            "-t", str(int(threads or 4))]
    if rang == 0:
        args += ["-lw", ",".join(str(int(f)) for f in fenetres), "-ngl", "0", "-c", str(int(contexte or 4096)),
                 "-np", "1", "--host", "127.0.0.1", "--port", "8080"]
    return args


def choix_decoupage(vitesses, possible, possible_prima=False):
    """Découpage entre cartes : prima.cpp (couches en anneau), distributed-llama (tensoriel) ou RPC de llama.cpp
    (couches), choisi par la mesure. vitesses : lignes réparties (reparti=1) de ce principal et de ce modèle.
    Chaque moteur possible est d'abord essayé MESURES_MOTEUR_MIN fois, puis le plus rapide (médiane) est gardé.
    -> ("prima"|"dllama"|"rpc", raison)."""
    par = {"prima": [], "dllama": [], "rpc": []}
    reparts = {"prima": {}, "dllama": {}, "rpc": {}}
    for v in vitesses:
        if v.get("reparti") and v.get("ecriture") and not v.get("degrade") and v.get("moteur"):
            k = cle_decoupage(v["moteur"])
            par[k].append(v["ecriture"])
            reparts[k].setdefault(v.get("couches"), []).append(v["ecriture"])
    candidats = [k for k, ok in (("prima", possible_prima), ("dllama", possible)) if ok] + ["rpc"]
    if len(candidats) == 1:
        return "rpc", None
    autres = lambda k: ", ".join(NOMS_DECOUPAGE[x] for x in candidats if x != k)
    for k in candidats:
        if len(par[k]) < MESURES_MOTEUR_MIN:
            nom = NOMS_DECOUPAGE[k].replace("le RPC", "du RPC") if k == "rpc" else f"de {NOMS_DECOUPAGE[k]}"
            return k, f"essai mesuré {nom} ({len(par[k]) + 1}/{MESURES_MOTEUR_MIN}) contre {autres(k)}"
    # chaque moteur à sa meilleure répartition des couches mesurée : les essais du réglage des couches (une
    # répartition moins bonne) ne doivent pas faire basculer le moteur
    med = {k: max([_mediane(v) for v in reparts[k].values() if len(v) >= MESURES_MOTEUR_MIN] or [_mediane(par[k])])
           for k in candidats}
    gagnant = max(candidats, key=lambda k: (med[k], k != "rpc"))
    reste = " ; ".join(f"{NOMS_DECOUPAGE[k]} {med[k]:.1f}" for k in candidats if k != gagnant)
    debut = "RPC de llama.cpp" if gagnant == "rpc" else NOMS_DECOUPAGE[gagnant]
    return gagnant, f"{debut} mesuré {med[gagnant]:.1f} tokens/s ({reste})"


def variante_mistralrs(a):
    return f"mistralrs-{a}-{MISTRALRS_VERSION}"


def moteur_de(variante):
    """Moteur d'inférence d'une variante : « mistral.rs » ou « llama.cpp »."""
    v = variante or ""
    return "mistral.rs" if v.startswith("mistralrs-") else "distributed-llama" if v.startswith("dllama-") else \
        "prima.cpp" if v.startswith("prima-") else "llama.cpp"


def autres_moteurs(materiel):
    """Moteurs autres que llama.cpp pour cet appareil : [{variante, moteur, acceleration, titre, possible, raison}]."""
    os_, arch = (materiel or {}).get("os"), (materiel or {}).get("architecture")
    if os_ != "linux" or arch not in ("arm64", "amd64"):
        return []
    a = "arm64" if arch == "arm64" else "x64"
    from .optimisation import sans_dotprod
    glibc = _version(materiel.get("glibc"))
    ok_glibc = glibc is not None and glibc >= GLIBC_MISTRALRS
    # essayé le 28/12/2026 sur le Raspberry Pi 3 (Cortex-A53) : le modèle se charge puis « Instruction non permise »
    # (code 132) : même la version « ARMv8.0 » emploie des instructions (dotprod) absentes des Cortex-A53 et A57
    sans_dp = a == "arm64" and sans_dotprod(materiel)
    ok = ok_glibc and not sans_dp
    return [{"variante": variante_mistralrs(a), "moteur": "mistral.rs", "acceleration": "cpu",
             "titre": f"mistral.rs {MISTRALRS_VERSION} processeur (Rust)", "possible": ok, "recommande": False,
             "raison": "moteur écrit en Rust, version officielle processeur" if ok else
             "processeur sans l'instruction dotprod (Cortex-A53/A57) : la version publiée s'arrête sur « Instruction "
             "non permise » (essayé sur le Raspberry Pi 3)" if sans_dp else
             f"glibc {_texte(glibc) if glibc else 'inconnue'} : la version publiée demande {_texte(GLIBC_MISTRALRS)} ou plus",
             "detail": "comparé à llama.cpp par la mesure sur cet appareil ; le plus rapide est gardé", "compat": None,
             "archives": [MISTRALRS_ARCHIVES[a]]}]


def titre_variante(materiel, variante):
    for o in options(materiel) + autres_moteurs(materiel):
        if o["variante"] == variante:
            return o["titre"]
    return f"llama.cpp {VERSION_LLAMA} processeur"


def arguments_mistralrs(r, chemin):
    """Arguments de « mistralrs serve » pour un GGUF (chemin « {MODELES}/dossier/fichier.gguf »). N'écoute que sur
    l'appareil lui-même (127.0.0.1), sans interface web ni outils ; le port est remplacé par l'agent."""
    dossier, _, fichier = chemin.rpartition("/")
    return ["--token-source", "none", "serve", "--host", "127.0.0.1", "--port", "8080", "--no-ui",
            "--disable-access-log", "--cpu", "--max-model-len", str(int(r.get("contexte") or 4096)),
            "-m", dossier, "-f", fichier]


VULKAN_UTILE = ("v3d", "broadcom", "mali", "panfrost", "adreno", "turnip", "radv", "amd", "intel", "anv", "nvidia")


def vulkan_utile(materiel):
    """Un vrai GPU Vulkan : pas llvmpipe (logiciel), pas « asahi » (pilote des GPU Apple, lu à tort sur un
    Raspberry Pi 3, qui n'a pas de Vulkan utilisable)."""
    gpu = (materiel or {}).get("gpu") or {}
    nom = (gpu.get("vulkan_nom") or "").lower()
    return bool(gpu.get("vulkan")) and "llvmpipe" not in nom and any(k in nom for k in VULKAN_UTILE)


def _version(texte):
    v = tuple(int(x) for x in re.findall(r"\d+", texte or "")[:2])
    return v if len(v) == 2 else None


def _texte(v):
    return ".".join(map(str, v))


def archives(variante):
    """Archives à envoyer pour une version toute prête (CUDA : moteur + bibliothèques CUDA)."""
    if moteur_de(variante) == "mistral.rs":
        return [MISTRALRS_ARCHIVES["arm64" if "-arm64-" in variante else "x64"]]
    if variante in (DLLAMA, PRIMA):
        return [f"{variante}.tar.gz"]
    if variante in (JETSON_CUDA10, GROUPE, GROUPE_VULKAN):
        return [f"{variante}.tar.gz"]   # préparées sur le PC (voir stock.preparer_archive)
    noms = [f"llama-{VERSION_LLAMA}-bin-{variante}.tar.gz"]
    if "-cuda-" in variante:
        noms.append(f"cudart-llama-{VERSION_LLAMA}-bin-{variante}.tar.gz")
    return noms


def options(materiel):
    """Liste des moteurs pour cet appareil : [{variante, acceleration, titre, possible, raison, recommande}]."""
    os_, arch = materiel.get("os"), materiel.get("architecture")
    gpu = materiel.get("gpu") or {}
    glibc = _version(materiel.get("glibc"))
    cuda = _version(gpu.get("cuda"))
    raspberry = bool(materiel.get("raspberry"))
    r = []

    def ajouter(variante, acceleration, titre, possible, raison, detail=None, compat=None):
        r.append({"variante": variante, "acceleration": acceleration, "titre": titre, "possible": possible,
                  "raison": raison, "detail": detail, "recommande": False, "compat": compat,
                  "archives": archives(variante) if variante != "systeme" else []})

    if os_ == "darwin":
        if arch == "arm64":
            ajouter("macos-arm64", "metal", "llama.cpp Metal (GPU Apple)", True, "version toute prête pour Mac Apple Silicon")
        else:
            ajouter("macos-x64", "cpu", "llama.cpp processeur", True, "version toute prête pour Mac Intel")
    elif os_ == "linux" and arch in ("arm64", "amd64"):
        a = "arm64" if arch == "arm64" else "x64"
        glibc_ok = glibc is not None and glibc >= GLIBC_MIN
        trop_vieux = (f"système trop ancien : glibc {_texte(glibc) if glibc else 'inconnue'}, "
                      f"il faut {_texte(GLIBC_MIN)} ou plus (Ubuntu 22.04, Raspberry Pi OS 12, JetPack 6)")
        # Jetson à CUDA 10 (Nano, TX1, TX2) : la version compilée exprès pour elles
        if materiel.get("jetson") and a == "arm64" and cuda and cuda[0] == 10:
            ok = glibc is not None and glibc >= GLIBC_JETSON_CUDA10
            ajouter(JETSON_CUDA10, "cuda", "llama.cpp b5050 CUDA pour Jetson (avril 2025)", ok,
                    f"compilé pour CUDA {_texte(cuda)} et le GPU de la Jetson (llama.cpp b5050, par kreier)"
                    if ok else f"système trop ancien : glibc {_texte(glibc) if glibc else 'inconnue'}",
                    "version d'avril 2025 ; selon son auteur, le premier chargement d'un modèle prend plusieurs "
                    "minutes, les suivants quelques secondes", compat="b5050")
        # GPU NVIDIA (CUDA)
        if cuda or materiel.get("jetson"):
            minimum = CUDA_MIN[a]
            if cuda and cuda >= minimum and glibc_ok:
                ajouter(f"ubuntu-cuda-{_texte((13, 5) if cuda >= (13, 5) else minimum)}-{a}", "cuda",
                        f"llama.cpp {VERSION_LLAMA} CUDA (GPU NVIDIA)", True, f"CUDA {_texte(cuda)} détecté")
            else:
                raison = (f"CUDA {_texte(cuda) if cuda else 'introuvable'} : la version toute prête demande CUDA "
                          f"{_texte(minimum)} ou plus") if not (cuda and cuda >= minimum) else trop_vieux
                ajouter(f"ubuntu-cuda-{_texte(minimum)}-{a}", "cuda", "llama.cpp CUDA (GPU NVIDIA)", False, raison)
        # GPU Vulkan (Raspberry Pi 4/5, Mali, AMD, Intel)
        if vulkan_utile(materiel):
            nom = gpu.get("vulkan_nom") or "GPU"
            detail = None if gpu.get("vulkan_verifie") else "pilote détecté sans vulkaninfo : sera confirmé à l'essai"
            if raspberry:
                detail = ((detail + " ; ") if detail else "") + "sur Raspberry Pi, le GPU n'est pas forcément plus rapide que le processeur : à comparer avec un test"
            if a == "arm64" and not glibc_ok and glibc is not None and glibc >= GLIBC_GROUPE:
                ajouter(GROUPE_VULKAN, "vulkan", f"llama.cpp {VERSION_LLAMA} Vulkan ({nom}, récent)", True,
                        f"GPU par Vulkan, même version que le PC, compilée par EdgesLab pour glibc {_texte(GLIBC_GROUPE)} ; "
                        "comparé par la mesure aux autres moteurs de l'appareil", detail)
            else:
                ajouter(f"ubuntu-vulkan-{a}", "vulkan", f"llama.cpp {VERSION_LLAMA} Vulkan ({nom})", glibc_ok,
                        f"GPU Vulkan détecté : {nom}" if glibc_ok else trop_vieux, detail)
        # processeur seul ; sur un arm64 trop ancien pour la version officielle (Jetson Nano, glibc 2.27 à 2.34), le
        # llama.cpp récent compilé par EdgesLab pour glibc 2.31 : même version que le PC, tous les modèles récents.
        if a == "arm64" and not glibc_ok and glibc is not None and glibc >= GLIBC_GROUPE:
            ajouter(GROUPE, "cpu", f"llama.cpp {VERSION_LLAMA} processeur (récent)", True,
                    f"même version que le PC, compilée par EdgesLab pour glibc {_texte(GLIBC_GROUPE)} : lit tous les "
                    "modèles récents ; le plus rapide des deux moteurs est gardé après mesure", compat=None)
        else:
            ajouter(f"ubuntu-{a}", "cpu", f"llama.cpp {VERSION_LLAMA} processeur", glibc_ok,
                    "version toute prête, marche sur tout appareil " + ("arm64" if a == "arm64" else "x86-64")
                    if glibc_ok else trop_vieux)
    # llama.cpp déjà présent sur l'appareil (compilé sur place)
    if materiel.get("moteur_systeme"):
        ajouter("systeme", None, "llama.cpp déjà installé sur l'appareil", True,
                f"trouvé : {materiel['moteur_systeme']}", "son accélération (CUDA, Vulkan...) est lue à l'essai")

    # recommandation : le plus rapide parmi ce qui peut marcher
    ordre = {"cuda": 0, "metal": 0, None: 1, "vulkan": 3 if raspberry else 2, "cpu": 2 if raspberry else 3}
    possibles = sorted((o for o in r if o["possible"]), key=lambda o: ordre.get(o["acceleration"], 4))
    if possibles:
        possibles[0]["recommande"] = True
    return r


def conseil(materiel, liste):
    """Phrase à afficher quand rien ne peut marcher tel quel."""
    if any(o["possible"] for o in liste):
        return None
    if materiel.get("os") == "linux" and materiel.get("architecture") == "arm":
        return "Système 32 bits : aucune version toute prête. Installez un système 64 bits, ou compilez llama.cpp sur l'appareil."
    return ("Aucune version toute prête de llama.cpp ne peut démarrer sur ce système. Compilez llama.cpp sur l'appareil "
            "(dans ~/llama.cpp) : EdgesLab le détectera et le proposera ici.")


def acceleration_lue(sortie):
    """Accélération d'un llama.cpp d'après « llama-server --list-devices »."""
    s = (sortie or "").lower()
    for motif, accel in (("cuda", "cuda"), ("metal", "metal"), ("vulkan", "vulkan")):
        if motif in s:
            return accel
    return "cpu"


# erreurs fréquentes quand un moteur ne démarre pas, et quoi faire
DIAGNOSTICS = [
    (r"GLIBC_(\d+\.\d+)' not found", "système trop ancien : cette version demande la glibc {0}",
     None),
    (r"libgomp\.so", "il manque la bibliothèque OpenMP (libgomp), utilisée par llama.cpp",
     "sudo apt install libgomp1"),
    (r"libvulkan\.so", "il manque la bibliothèque Vulkan", "sudo apt install libvulkan1 mesa-vulkan-drivers"),
    (r"libcurl\.so", "il manque la bibliothèque curl", "sudo apt install libcurl4"),
    (r"libcudart\.so|libcublas", "bibliothèques CUDA introuvables : JetPack (CUDA) n'est pas installé en entier",
     "sudo apt install nvidia-jetpack"),
    (r"libcuda\.so|CUDA driver version is insufficient", "pilote NVIDIA absent ou trop ancien pour cette version de CUDA",
     None),
    (r"libstdc\+\+\.so\.6: version `GLIBCXX", "bibliothèque C++ du système trop ancienne", None),
    (r"error while loading shared libraries: (\S+)", "bibliothèque manquante : {0}", None),
    (r"Exec format error|cannot execute binary file", "ce moteur n'est pas fait pour ce processeur", None),
]


def diagnostic(sortie):
    """Explique en clair pourquoi un moteur ne démarre pas : {explication, commande}."""
    for motif, explication, commande in DIAGNOSTICS:
        if m := re.search(motif, sortie or ""):
            return {"explication": explication.format(*m.groups()), "commande": commande}
    return None


# choix par la mesure : le moteur récent du groupe (processeur) remplace le moteur de l'appareil pour un modèle quand,
# sur cet appareil, il a écrit au moins GAIN_MOTEUR_MIN fois plus vite (médianes d'au moins MESURES_MOTEUR_MIN réponses
# chacun, hors mesures dégradées ou découpées)
GAIN_MOTEUR_MIN = 1.10
MESURES_MOTEUR_MIN = 3


def _mediane(xs):
    xs = sorted(xs)
    return xs[len(xs) // 2] if xs else None


def gain_mesure_recent(vitesses):
    """vitesses : lignes de la table vitesses (un appareil, un modèle). Rapport moteur récent / autre moteur si le
    récent est nettement plus rapide, sinon None."""
    groupe, autre = [], []
    for v in vitesses:
        if not v.get("ecriture") or v.get("degrade") or v.get("reparti") or not v.get("moteur"):
            continue
        (groupe if v["moteur"].startswith(GROUPE.rsplit("-", 1)[0]) else autre).append(v["ecriture"])
    if len(groupe) < MESURES_MOTEUR_MIN or len(autre) < MESURES_MOTEUR_MIN:
        return None
    g = _mediane(groupe) / _mediane(autre)
    return g if g >= GAIN_MOTEUR_MIN else None



def decision_moteur(vitesses):
    """Règle de la base de connaissances (synthèse 04) : le moteur se choisit par la mesure. vitesses : lignes de la
    table vitesses (un appareil, un modèle). Renvoie ("recent", gain) si le moteur récent est nettement plus rapide,
    ("essai", n) s'il faut encore le mesurer (le moteur de l'appareil a déjà ses mesures, le récent en a n), sinon None."""
    groupe, autre = 0, 0
    for v in vitesses:
        if not v.get("ecriture") or v.get("degrade") or v.get("reparti") or not v.get("moteur"):
            continue
        if v["moteur"].startswith(GROUPE.rsplit("-", 1)[0]):
            groupe += 1
        else:
            autre += 1
    if autre >= MESURES_MOTEUR_MIN and groupe < MESURES_MOTEUR_MIN:
        return "essai", groupe
    gain = gain_mesure_recent(vitesses)
    return ("recent", gain) if gain else None


def candidats(materiel, choisi, peut_recent=False):
    """Moteurs à comparer par la mesure sur cet appareil (base de connaissances, moteurs 03 et 04) : ceux que
    `options` juge possibles, autres que le moteur de l'appareil ; plus le llama.cpp récent processeur (GROUPE) sur un
    Linux arm64 dont le moteur est plus ancien. Le moteur système (compilé sur place) n'est jamais remplacé à l'essai."""
    if choisi == "systeme":
        return []
    vus = [o["variante"] for o in options(materiel) if o["possible"] and o["variante"] not in (choisi, "systeme")]
    if peut_recent and GROUPE not in vus and choisi != GROUPE:
        vus.append(GROUPE)
    vus += [o["variante"] for o in autres_moteurs(materiel) if o["possible"]]
    return vus


def choix_mesure(vitesses, principal, autres):
    """Règle 04 généralisée : le moteur se choisit par la mesure, entre le moteur de l'appareil et chaque candidat.
    vitesses : lignes de la table vitesses (un appareil, un modèle), champ moteur « variante:build ».
    -> ("garder", variante, gain) si un candidat mesuré est plus rapide d'au moins 10 % ;
       ("essai", variante, n) s'il faut encore mesurer ce candidat (le moteur de l'appareil a ses mesures) ; None sinon."""
    def regrouper(avec_degrades):
        par = {}
        for v in vitesses:
            if not v.get("ecriture") or (v.get("degrade") and not avec_degrades) or v.get("reparti") or not v.get("moteur"):
                continue
            par.setdefault(v["moteur"].split(":", 1)[0], []).append(v["ecriture"])
        return par
    def decider(par):
        base = par.get(principal, [])
        if len(base) < MESURES_MOTEUR_MIN:
            return None
        # chaque candidat est mesuré avant de garder le plus rapide (sinon le premier gagnant empêchait d'essayer
        # les suivants : mistral.rs n'était jamais mesuré dès que llama.cpp récent battait le moteur de l'appareil)
        for a in autres:
            if len(par.get(a, [])) < MESURES_MOTEUR_MIN:
                return "essai", a, len(par.get(a, []))
        mesures = {a: _mediane(par[a]) for a in autres}
        if mesures:
            meilleur = max(mesures, key=mesures.get)
            gain = mesures[meilleur] / _mediane(base)
            if gain >= GAIN_MOTEUR_MIN:
                return "garder", meilleur, gain
        return None
    propres = regrouper(False)
    d = decider(propres)
    if d and d[0] == "garder":
        return d
    if d is None and all(len(propres.get(a, [])) >= MESURES_MOTEUR_MIN for a in [principal, *autres]):
        return None                       # tranché sur des mesures propres : aucun candidat assez plus rapide
    # carte souvent bridée (Raspberry Pi 3 au-dessus de 80 °C) : les mesures propres ne suffisent pas, les moteurs se
    # comparent entre eux dans les mêmes conditions, mesures bridées comprises
    return decider(regrouper(True))
