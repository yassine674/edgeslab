# Auto-optimiseur : cherche, par des mesures réelles et en nombre borné, les réglages qui font répondre le plus vite
# un modèle sur un appareil, sans dépasser sa mémoire.
#
# Méthode : descente par coordonnées. On part des réglages proposés par l'estimation (la base), puis on fait varier un
# réglage à la fois (threads, micro-lot, type du cache KV, attention flash) en gardant tout ce qui améliore. Un
# candidat dont la mémoire estimée dépasse le budget n'est jamais lancé ; un candidat qui fait déborder la mémoire
# pendant la mesure est écarté. Critère : durée d'une réponse typique (lire 300 tokens, en écrire 64), qui tient
# compte à la fois de la lecture (micro-lot) et de l'écriture (threads, cache KV).
from . import estimation as E

PROMPT_TYPE, ECRITURE_TYPE = 300, 64
MAX_ESSAIS = 10             # démarrages du moteur, base comprise (chacun coûte quelques dizaines de secondes)
GAIN_MIN = 0.03             # moins de 3 % de mieux = du bruit : on garde les réglages actuels


def duree_typique(m):
    """Secondes pour lire PROMPT_TYPE tokens puis en écrire ECRITURE_TYPE ; None si une vitesse manque."""
    if not m.get("prefill_tokens_s") or not m.get("ecriture_tokens_s"):
        return None
    return PROMPT_TYPE / m["prefill_tokens_s"] + ECRITURE_TYPE / m["ecriture_tokens_s"]


def dimensions(base, coeurs, acceleration="cpu", compat=None, brouillon=False, legere=None, mtp=False, recent=False):
    """Réglages à explorer, du plus influent au moins influent, avec leurs valeurs possibles.
    brouillon : un brouillon existe ; mtp : le modèle porte sa tête de prédiction ; recent : le moteur récent du PC peut
    remplacer celui de l'appareil (essayé comme un réglage : il gagne s'il mesure mieux, voir moteurs.gain_mesure_recent) ;
    legere : id d'une version plus légère du modèle dans le stock, essayée en dernier (plus rapide, un peu moins bonne).
    Le décodage spéculatif sans fichier (mtp, n-grammes) demande un llama.cpp récent : l'appareil le lance s'il l'a,
    sinon le moteur récent prend le relais (Execution.moteur_pour)."""
    dims = []
    if recent:
        dims.append(("moteur", ["recent"]))
    # carte graphique : plus de couches dessus est le réglage qui compte le plus (un essai qui manque de mémoire échoue
    # et est écarté par explorer)
    ngl = base.get("couches_gpu")
    if acceleration != "cpu" and isinstance(ngl, int):
        valeurs = sorted({99, ngl + max(2, (99 - ngl) // 4) if ngl + 2 < 99 else 99} - {ngl}) if ngl < 99 else []
        # llama.cpp récent sait placer couches et experts tout seul (-fit) : essayé comme une valeur de plus
        valeurs += [] if compat == "b5050" else ["auto"]
        if valeurs:
            dims.append(("couches_gpu", valeurs))
    if coeurs and coeurs > 1:
        # sur CPU, un thread de moins laisse un cœur au système ; la moitié évite de saturer des cœurs qui se partagent la mémoire
        valeurs = sorted({coeurs, max(1, coeurs - 1), max(1, coeurs // 2)})
        dims.append(("threads", [v for v in valeurs if v != base["threads"]]))
    dims.append(("micro_lot", [v for v in (128, 256, 512) if v != base["micro_lot"]]))
    if compat != "b5050":        # llama.cpp d'avril 2025 : le cache KV quantifié exige l'attention flash, qui plante
        dims.append(("type_kv", [v for v in ("q8_0", "f16") if v != base["type_k"]]))
        dims.append(("flash", [v for v in (True, False) if v != base["flash"]]))
    speculatifs = ([True] if brouillon else []) + (["mtp"] if mtp else []) + (["ngram"] if compat != "b5050" or recent else [])
    if speculatifs:
        dims.insert(1 if dims and dims[0][0] in ("couches_gpu", "moteur") else 0, ("speculatif", speculatifs))
    if legere:
        dims.append(("modele", [legere]))
    return [(nom, vals) for nom, vals in dims if vals]


def appliquer(reglages, nom, valeur):
    if nom == "type_kv":
        return {**reglages, "type_k": valeur, "type_v": valeur}
    return {**reglages, nom: valeur}


async def explorer(base, dims, mesurer, tient, max_essais=MAX_ESSAIS, evenement=None):
    """base : réglages de départ ; dims : dimensions() ; mesurer(reglages) -> {prefill_tokens_s, ecriture_tokens_s,
    memoire_pleine, ...} (coroutine, peut lever) ; tient(reglages) -> (bool, estime_octets).
    Renvoie {essais, meilleur, base, gain_pct, ameliore}."""
    essais = []

    async def essayer(reglages, libelle):
        ok, estime = tient(reglages)
        ligne = {"changement": libelle, "reglages": reglages, "estime_octets": estime}
        if not ok:
            essais.append({**ligne, "ecarte": "mémoire estimée trop grande"})
            return None
        try:
            m = await mesurer(reglages)
        except Exception as e:   # noqa: BLE001 - un démarrage qui échoue écarte le candidat, pas toute l'exploration
            essais.append({**ligne, "ecarte": f"échec : {e}"})
            return None
        d = duree_typique(m)
        if m.get("memoire_pleine") or d is None:
            essais.append({**ligne, "ecarte": "la mémoire a débordé pendant la mesure" if m.get("memoire_pleine") else "mesure incomplète",
                           "ecriture_tokens_s": m.get("ecriture_tokens_s"), "prefill_tokens_s": m.get("prefill_tokens_s")})
            return None
        r = {**ligne, "duree_s": round(d, 3), "ecriture_tokens_s": m.get("ecriture_tokens_s"),
             "prefill_tokens_s": m.get("prefill_tokens_s"), "memoire_octets": m.get("memoire_octets")}
        essais.append(r)
        if evenement:
            await evenement(r)
        return r

    depart = await essayer(base, "réglages proposés")
    if depart is None:
        return {"essais": essais, "meilleur": None, "base": None, "gain_pct": None, "ameliore": False}
    meilleur, lances = depart, 1
    for nom, valeurs in dims:
        for v in valeurs:
            if lances >= max_essais:
                break
            candidat = appliquer(meilleur["reglages"], nom, v)
            if not tient(candidat)[0]:
                essais.append({"changement": f"{nom} = {v}", "reglages": candidat, "ecarte": "mémoire estimée trop grande"})
                continue
            lances += 1
            r = await essayer(candidat, f"{nom} = {v}")
            if r and r["duree_s"] < meilleur["duree_s"] * (1 - GAIN_MIN):
                meilleur = r
    gain = 1 - meilleur["duree_s"] / depart["duree_s"]
    return {"essais": essais, "meilleur": meilleur, "base": depart, "gain_pct": round(100 * gain, 1), "ameliore": meilleur is not depart}


def tient_en_memoire(arch, poids_octets, appareil_utilisable, acceleration, compat=None, surcout=None, projecteur=0):
    """Fabrique tient(reglages) : mémoire estimée du réglage contre 85 % de la mémoire utilisable."""
    def tient(r):
        est = E.estimer(arch, poids_octets, r["contexte"], r["type_k"], r["type_v"], r["micro_lot"], r["flash"],
                        acceleration, projecteur, compat, surcout)
        return est["total"] <= 0.85 * appareil_utilisable, int(est["total"])
    return tient
