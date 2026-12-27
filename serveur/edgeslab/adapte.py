"""Ce que la recherche de modèles dit de chaque résultat avant d'ouvrir sa fiche : les techniques qui le rendent léger
sur un edge (attention groupée, fenêtre glissante, attention latente, couches d'état, experts), la vitesse attendue sur
l'appareil choisi et, pour un groupe, la meilleure façon de le faire tourner. Tout part du nombre de paramètres
(Q4 ≈ 0,6 octet par paramètre) : la fiche du modèle affine ensuite."""
import math
import re

from . import estimation as E

OCTETS_Q4 = 0.6
SURCOUT = 3e8                  # cache et tampons d'un contexte court (estimation sans appareil)
# Au-delà des poids, à 4K de contexte : cache, tampons de calcul et moteur. Repris de ce que la page Régler estime
# (optimisation.proposer) pour un modèle de 4 B : 1,4 Go avec CUDA (Jetson), environ 0,6 Go sur processeur.
SURCOUT_ACCEL = {"cuda": 1.4e9, "vulkan": 1.0e9, "metal": 0.8e9, "cpu": 0.6e9}

# Architecture (nom GGUF ou transformers, sans les chiffres de version) -> techniques. L'ordre compte : il sert au score.
_TECHNIQUES = [
    ("gqa", r"llama|mistral|ministral|qwen|gemma|phi3|phi4|granite|olmo|smol|exaone|internlm|glm|nanbeige|cohere|command|"
            r"falcon|hunyuan|ernie|minicpm|seed|apertus|deepseek|kimi|gpt.?oss|lfm|jamba|nemotron|baichuan|\byi\b"),
    ("swa", r"gemma[234]|mistral|cohere2|command.?a|gpt.?oss|hunyuan|exaone4|qwen4"),
    ("mla", r"deepseek[23v]|deepseek4|kimi|minicpm3|glm4.?moe.?lite"),
    ("hybride", r"lfm|granite.?hybrid|granite.?4|jamba|falcon.?h|nemotron.?h|mamba|rwkv|qwen3.?next|qwen35|qwen4|zamba|plamo"),
]
BONUS = {"gqa": 1.0, "moe": 0.9, "hybride": 0.8, "mla": 0.7, "swa": 0.5}


def techniques(x):
    """Techniques reconnues d'après l'architecture (sinon le nom du dépôt). GQA d'abord : c'est la plus utile."""
    # l'architecture GGUF quand Hugging Face la donne ; le nom du dépôt seulement sinon : un fine-tune nommé
    # « coder-lfm3-…-qwen4-max » ne doit pas recevoir les techniques de Qwen (architecture réelle : lfm3)
    texte = (x.get("architecture") or x.get("depot") or "").lower()
    t = [nom for nom, motif in _TECHNIQUES if re.search(motif, texte)]
    if x.get("moe"):
        t.insert(1 if "gqa" in t else 0, "moe")
    return t


def actifs(x):
    """Paramètres lus pour chaque token : tous, sauf pour un MoE dont le nom donne la part active (« 35B-A3B »)."""
    n = x.get("nb_param") or 0
    m = re.search(r"(?i)a(\d+(?:\.\d+)?)b\b", x.get("depot") or "")
    return float(m.group(1)) * 1e9 if x.get("moe") and m else n


def memoire(n):
    return n * OCTETS_Q4 + SURCOUT


def _rendement(profil):
    """Même rendement que la page Régler (optimisation.proposer) : mesuré sur l'appareil, sinon typique de son accélération."""
    from .optimisation import RENDEMENT_DEFAUT
    return profil.get("rendement") or RENDEMENT_DEFAUT.get(profil.get("acceleration") or "cpu", 0.45)


def _vitesse(octets, profil):
    bande = profil.get("bande_passante_go_s")
    return round(_rendement(profil) * bande * 1e9 / octets, 1) if bande and octets else None


def _utilisable(profil):
    return E.budget(profil["ram_totale"], profil.get("ram_disponible"))["utilisable"]


def _disque(profil):
    return profil.get("debit_disque_go_s") or E.DEBIT_DISQUE_DEFAUT.get(profil.get("support_disque"), E.DEBIT_DISQUE_DEFAUT["emmc"])


# Quantifications essayées, de la meilleure qualité à la plus compacte (octets par paramètre, à peu près)
QUANTS = [("Q4", 0.6), ("Q3", 0.47), ("Q2", 0.36)]
PLANCHER = 0.3                 # tokens/s : en dessous, même en streaming, on ne propose pas


def modes(x, cible):
    """Chaque façon possible de faire tourner le modèle sur la cible, avec la quantification qu'il faut et la vitesse.
    En mémoire (ou équilibré, ou découpé sur un groupe) : la meilleure quantification qui tient, Q4 sinon Q3 sinon Q2.
    Lu sur le disque (streaming) : la plus compacte, puisque chaque octet hors mémoire se paie à chaque token."""
    n = x.get("nb_param") or 0
    if not n:
        return []
    p = cible["profil"]
    sc = SURCOUT_ACCEL.get(p.get("acceleration") or "cpu", 0.6e9)
    sortie = []
    membres = cible.get("membres") or []
    part = actifs(x) / n

    def premier(test):
        return next(((q, o) for q, o in QUANTS if test(n * o + sc)), None)

    if membres:
        r = premier(lambda b: sum(1 for m in membres if b <= _utilisable(m["profil"])) >= 2)
        if r:
            q, o = r
            tiennent = [m["profil"] for m in membres if n * o + sc <= _utilisable(m["profil"])]
            sortie.append({"mode": "equilibrage", "quant": q, "memoire": n * o + sc, "appareils": len(tiennent),
                           "vitesse": min(_vitesse(n * o * part, t) or 0 for t in tiennent)})
        r = premier(lambda b: b <= sum(_utilisable(m["profil"]) for m in membres))
        if r:
            sortie.append({"mode": "decoupage", "quant": r[0], "memoire": n * r[1] + sc, "appareils": len(membres),
                           "vitesse": _vitesse(n * r[1] * part, p)})
    else:
        r = premier(lambda b: b <= _utilisable(p))
        if r:
            sortie.append({"mode": "memoire", "quant": r[0], "memoire": n * r[1] + sc, "appareils": 1,
                           "vitesse": _vitesse(n * r[1] * part, p)})
    # streaming, possible partout : ce qui tient reste en mémoire, le reste est relu sur le disque à chaque token ;
    # un MoE n'en relit qu'une partie (deux tokens qui se suivent gardent les mêmes experts)
    hote = max(membres, key=lambda m: _utilisable(m["profil"]))["profil"] if membres else p
    place = _utilisable(hote)
    q, o = QUANTS[-1]
    besoin = n * o + sc
    if not sortie and besoin > place:
        lus = n * o * part
        hors = lus * (1 - place / besoin)
        bande = (hote.get("bande_passante_go_s") or 10) * 1e9 * _rendement(hote)
        v = 1 / ((lus - hors) / bande + hors * (E.LOCALITE_MOE if x.get("moe") else 1) / (_disque(hote) * 1e9))
        sortie.append({"mode": "streaming", "quant": q, "memoire": besoin, "appareils": 1, "vitesse": round(v, 2)})
    return sortie


def choisir(liste, force=None):
    """Le mode retenu : celui demandé s'il est possible, sinon le plus rapide."""
    if force:
        return next((m for m in liste if m["mode"] == force), None)
    return max(liste, key=lambda m: m["vitesse"] or 0, default=None)


def score(x, choisi):
    """Adapté à l'edge : vitesse attendue (au-delà de 15 tokens/s, plus vite n'aide plus à lire), taille utile (un
    modèle de 100 M de paramètres va vite mais répond mal), techniques efficaces, puis popularité."""
    v = (choisi or {}).get("vitesse") or 0
    n = x.get("nb_param") or 1e8
    utile = math.log10(max(n, 1e8) / 1e8) * 2
    t = sum(BONUS.get(k, 0) for k in x.get("techniques", []))
    pop = math.log10((x.get("telechargements") or 0) + 10)
    return round(min(v, 15) ** 0.5 * 2 + utile + t + pop * 0.6 - (3 if not choisi or choisi["mode"] == "streaming" else 0), 2)


def tranche(n, taille):
    """Tranche de taille demandée : <1, 1-4, 4-10, >10 (milliards de paramètres)."""
    b = (n or 0) / 1e9
    return {"lt1": b < 1, "1-4": 1 <= b < 4, "4-10": 4 <= b < 10, "gt10": b >= 10}.get(taille, True)


def fenetre(cible, vitesse_min=0, mode=None):
    """Tailles (en milliards de paramètres, dense) qui valent la peine d'être cherchées sur la cible : de ce qui dépasse
    juste la mémoire (streaming) ou de presque rien, jusqu'au plus gros qui garde la vitesse minimum. Sert de filtre
    à Hugging Face, sinon la tendance du moment (souvent des modèles géants) remplit la page."""
    def vitesse_de(n, moe=False):
        # un MoE typique n'active qu'un dixième de ses paramètres (35B-A3B, 30B-A3B)
        x = {"nb_param": n, "depot": f"x-A{n / 1e10:g}B" if moe else "", "moe": moe}
        m = choisir(modes(x, cible), mode)
        return (m or {}).get("vitesse") or 0
    tailles = [0.1 * 1.08 ** i for i in range(110)]              # 0,1 à ~470 milliards
    seuil = max(vitesse_min or 0, PLANCHER)
    haut = max((n for n in tailles if vitesse_de(n * 1e9) >= seuil or vitesse_de(n * 1e9, True) >= seuil), default=None)
    bas = None
    if mode == "streaming":
        bas = min((n for n in tailles if any(m["mode"] == "streaming" for m in modes({"nb_param": n * 1e9, "depot": ""}, cible))), default=None)
    return bas, haut


def debit_disque(cible):
    membres = cible.get("membres") or []
    return max((_disque(m["profil"]) for m in membres), default=_disque(cible["profil"]))


# Éditeurs des modèles d'origine (le « base_model » du dépôt GGUF) : un modèle officiel répond mieux, en général,
# qu'un remix communautaire du même modèle.
LABOS = {"qwen", "google", "meta-llama", "mistralai", "ibm-granite", "liquidai", "microsoft", "deepseek-ai", "nvidia",
         "allenai", "huggingfacetb", "openai", "zai-org", "thudm", "tencent", "baidu", "moonshotai", "minimaxai",
         "ibm", "apple", "cohereforai", "coherelabs", "lgai-exaone", "internlm", "openbmb", "stepfun-ai", "xiaomimimo"}
REMIX = re.compile(r"(?i)abliterat|uncensor|heretic|\bneo\b|-neo-|imatrix-max|roleplay|\brp\b|merge|frankenmerge|"
                   r"brainstorm|turbo-brilliance|distill|\bmax\b|-max\b|persona")


def qualite(x, demande=""):
    """Correction du score « adapté » : officiel en plus, remix en moins (sauf si la recherche le demande)."""
    editeur = ((x.get("base") or x.get("depot") or "").split("/")[0]).lower()
    nom = x.get("depot") or ""
    bonus = 1.5 if editeur in LABOS else 0
    if REMIX.search(nom) and not REMIX.search(demande or ""):
        bonus -= 1.5
    return bonus
