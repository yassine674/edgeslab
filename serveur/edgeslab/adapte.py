"""Ce que la recherche de modèles dit de chaque résultat avant d'ouvrir sa fiche : les techniques qui le rendent léger
sur un edge (attention groupée, fenêtre glissante, attention latente, couches d'état, experts), la vitesse attendue sur
l'appareil choisi et, pour un groupe, la meilleure façon de le faire tourner. Tout part du nombre de paramètres
(Q4 ≈ 0,6 octet par paramètre) : la fiche du modèle affine ensuite."""
import math
import re

from . import estimation as E

OCTETS_Q4 = 0.6
SURCOUT = 3e8                  # cache et tampons d'un contexte court
RENDEMENT = 0.6                # part du plafond de bande passante atteinte en vrai
VITESSE_UTILE = 2.0            # tokens/s : en dessous, une discussion n'est plus utilisable

# Architecture (nom GGUF ou transformers, sans les chiffres de version) -> techniques. L'ordre compte : il sert au score.
_TECHNIQUES = [
    ("gqa", r"llama|mistral|ministral|qwen|gemma|phi3|phi4|granite|olmo|smol|exaone|internlm|glm|nanbeige|cohere|command|"
            r"falcon|hunyuan|ernie|minicpm|seed|apertus|deepseek|kimi|gpt.?oss|lfm|jamba|nemotron|baichuan|yi"),
    ("swa", r"gemma[234]|mistral|cohere2|command.?a|gpt.?oss|hunyuan|exaone4|qwen4"),
    ("mla", r"deepseek[23v]|deepseek4|kimi|minicpm3|glm4.?moe.?lite"),
    ("hybride", r"lfm|granite.?hybrid|granite.?4|jamba|falcon.?h|nemotron.?h|mamba|rwkv|qwen3.?next|qwen35|qwen4|zamba|plamo"),
]
BONUS = {"gqa": 1.0, "moe": 0.9, "hybride": 0.8, "mla": 0.7, "swa": 0.5}


def techniques(x):
    """Techniques reconnues d'après l'architecture (sinon le nom du dépôt). GQA d'abord : c'est la plus utile."""
    texte = f"{x.get('architecture') or ''} {x.get('depot') or ''}".lower()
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


def _vitesse(octets, bande):
    return round(RENDEMENT * bande * 1e9 / octets, 1) if bande and octets else None


def _utilisable(profil):
    return E.budget(profil["ram_totale"], profil.get("ram_disponible"))["utilisable"]


def _disque(profil):
    return profil.get("debit_disque_go_s") or E.DEBIT_DISQUE_DEFAUT.get(profil.get("support_disque"), E.DEBIT_DISQUE_DEFAUT["emmc"])


def modes(x, cible):
    """Chaque façon possible de faire tourner le modèle sur la cible, avec sa vitesse. Un appareil seul : en mémoire ou
    en lisant les poids sur le disque. Un groupe : une copie par membre (équilibrage), découpé par couches entre les
    membres, ou lu sur le disque. Ce qui ne tient pas n'apparaît pas."""
    n = x.get("nb_param") or 0
    if not n:
        return []
    besoin, lus = memoire(n), actifs(x) * OCTETS_Q4
    p = cible["profil"]
    sortie = []
    membres = cible.get("membres") or []
    if membres:
        tiennent = [m["profil"] for m in membres if memoire(n) <= _utilisable(m["profil"])]
        if len(tiennent) >= 2:
            sortie.append({"mode": "equilibrage", "vitesse": min(_vitesse(lus, q.get("bande_passante_go_s")) or 0 for q in tiennent),
                           "appareils": len(tiennent)})
        if besoin <= sum(_utilisable(m["profil"]) for m in membres):
            sortie.append({"mode": "decoupage", "vitesse": _vitesse(lus, p.get("bande_passante_go_s")), "appareils": len(membres)})
    elif besoin <= _utilisable(p):
        sortie.append({"mode": "memoire", "vitesse": _vitesse(lus, p.get("bande_passante_go_s")), "appareils": 1})
    # streaming, possible partout (appareil seul ou groupe) : ce qui tient reste en mémoire, le reste est relu sur le
    # disque à chaque token ; un MoE n'en relit qu'une partie (deux tokens qui se suivent gardent les mêmes experts)
    hote = max(membres, key=lambda m: _utilisable(m["profil"]))["profil"] if membres else p
    place = _utilisable(hote)
    if besoin > place and lus:
        hors = lus * (1 - place / besoin) * (E.LOCALITE_MOE if x.get("moe") else 1)
        dedans = lus - lus * (1 - place / besoin)
        bande = (hote.get("bande_passante_go_s") or 10) * 1e9 * RENDEMENT
        sortie.append({"mode": "streaming", "vitesse": round(1 / (dedans / bande + hors / (_disque(hote) * 1e9)), 2), "appareils": 1})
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
    def vitesse_de(n):
        m = choisir(modes({"nb_param": n, "depot": ""}, cible), mode)
        return (m or {}).get("vitesse") or 0
    tailles = [0.1 * 1.08 ** i for i in range(110)]              # 0,1 à ~470 milliards
    seuil = vitesse_min or 0.5
    haut = max((n for n in tailles if vitesse_de(n * 1e9) >= seuil), default=None)
    bas = None
    if mode == "streaming":
        bas = min((n for n in tailles if any(m["mode"] == "streaming" for m in modes({"nb_param": n * 1e9, "depot": ""}, cible))), default=None)
    return bas, haut


def debit_disque(cible):
    membres = cible.get("membres") or []
    return max((_disque(m["profil"]) for m in membres), default=_disque(cible["profil"]))
