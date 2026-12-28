# Dérives dans l'historique : l'appareil allait plus vite avant. Une mesure isolée est du bruit (réponse courte, autre
# programme) ; une baisse qui dure sur plusieurs réponses de suite est un vrai changement (poussière, pâte thermique,
# ventilateur, mise à jour du moteur, nouveau programme en fond). On compare la médiane des dernières mesures saines à
# la médiane de celles d'avant, pour le même modèle.
import statistics

RECENTES = 5            # dernières mesures comparées
BASE_MIN = 8            # mesures d'avant nécessaires pour fixer ce qui est « normal »
SEUIL_ATTENTION = 0.8   # vitesse récente sous 80 % de la normale
SEUIL_PROBLEME = 0.6
HAUSSE_TEMP_C = 8.0     # température maximale en hausse de 8 °C
TOKENS_MIN = 16


def virgule(x):
    return f"{x:.1f}".replace(".", ",")


def _propres(vitesses):
    return [v for v in vitesses if not v.get("degrade") and not v.get("reparti") and v.get("ecriture")
            and (v.get("n_gen") or 0) >= TOKENS_MIN]


def deriver(vitesses, modele=None):
    """vitesses : mesures de l'appareil, la plus récente en premier -> constats (même forme que diagnostic.constat).
    Chaque modèle employé sur l'appareil est surveillé à part (sa vitesse normale lui est propre)."""
    if modele:
        return _deriver_modele([v for v in vitesses if v["modele"] == modele])
    sortie = []
    for m in dict.fromkeys(v["modele"] for v in vitesses):     # du plus récemment employé au plus ancien
        sortie += _deriver_modele([v for v in vitesses if v["modele"] == m])
    return sortie + chaleur(vitesses)


CHAUD_C = 80            # début du bridage de la Raspberry Pi (diagnostic.SEUIL_TEMP_C)
CHAUDES_MIN = 0.3       # au moins 30 % des réponses récentes à cette température


def chaleur(vitesses, n=30):
    """Constat durable « souvent bridé par la chaleur » d'après les dernières réponses (la santé en direct ne le montre
    que pendant le bridage) : part des réponses à 80 °C ou plus, et vitesse à chaud contre au frais pour un même modèle."""
    from .diagnostic import constat
    r = [v for v in vitesses[:n] if v.get("ecriture") and v.get("temp_c") is not None]
    chaudes = [v for v in r if v["temp_c"] >= CHAUD_C]
    if len(r) < 6 or len(chaudes) < CHAUDES_MIN * len(r):
        return []
    tmax = max(v["temp_c"] for v in chaudes)
    detail = f"{len(chaudes)} des {len(r)} dernières réponses à {CHAUD_C} °C ou plus (jusqu'à {round(tmax)} °C)"
    modele = statistics.mode(v["modele"] for v in chaudes)
    vc = [v["ecriture"] for v in chaudes if v["modele"] == modele]
    vf = [v["ecriture"] for v in r if v["modele"] == modele and v["temp_c"] < CHAUD_C - 5]
    perte = None
    if len(vc) >= 2 and len(vf) >= 2:
        mc, mf = statistics.median(vc), statistics.median(vf)
        if mc < mf:
            perte = round(100 * (1 - mc / mf))
            detail += f" ; {_nom(modele)} : {virgule(mc)} tokens/s à chaud contre {virgule(mf)} au frais (−{perte} %)"
    return [constat("chaleur_frequente", "attention", "Souvent bridé par la chaleur", detail + ".",
                    "Ajoutez un dissipateur et un petit ventilateur, et posez la carte à l'air libre : à chaud, les "
                    "vitesses mesurées sur cet appareil restent en dessous de ce qu'il peut faire.",
                    temp_max_c=tmax, part_chaude=round(len(chaudes) / len(r), 2), perte_pct=perte)]


def _nom(modele):
    return modele.split("/")[-1].replace("-GGUF", "")


def _changement_moteur(recentes, avant):
    """(ancien, nouveau) si les réponses récentes tournent sur un autre moteur que celles d'avant, sinon None."""
    nouveaux = {v.get("moteur") for v in recentes if v.get("moteur")}
    anciens = [v.get("moteur") for v in avant if v.get("moteur")]
    if len(nouveaux) != 1 or not anciens:
        return None
    nouveau, ancien = nouveaux.pop(), statistics.mode(anciens)
    return (ancien, nouveau) if ancien != nouveau else None


def _deriver_modele(vitesses):
    from .diagnostic import constat
    propres = _propres(vitesses)
    if len(propres) < RECENTES + BASE_MIN:
        return []
    modele = _nom(propres[0]["modele"])
    recentes, avant = propres[:RECENTES], propres[RECENTES:]
    r, b = statistics.median(v["ecriture"] for v in recentes), statistics.median(v["ecriture"] for v in avant)
    sortie = []
    ratio = r / b if b else 1
    hausse_t = None
    temps_r = [v["temp_c"] for v in recentes if v.get("temp_c") is not None]
    temps_b = [v["temp_c"] for v in avant if v.get("temp_c") is not None]
    if len(temps_r) >= 3 and len(temps_b) >= 3:
        hausse_t = statistics.median(temps_r) - statistics.median(temps_b)
    if ratio < SEUIL_ATTENTION:
        chaud = hausse_t is not None and hausse_t >= HAUSSE_TEMP_C
        maj = _changement_moteur(recentes, avant)
        cause = (f" Le ralentissement commence avec le changement de moteur : {maj[0]} avant, {maj[1]} maintenant." if maj
                 else f" La température maximale a monté de {hausse_t:.0f} °C sur la même période : vérifiez la ventilation, la "
                      "poussière et la pâte thermique." if chaud else "")
        conseil = (f"Revenez au moteur {maj[0]} (fiche de l'appareil, moteur) pour confirmer, puis signalez la régression."
                   if maj else "Relancez le benchmark « Endurance · Chauffe » pour voir si l'appareil se bride, et regardez ce qui a changé depuis "
                               "(mise à jour du moteur, nouveau programme sur l'appareil, alimentation).")
        sortie.append(constat("derive_moteur" if maj else "derive_vitesse", "probleme" if ratio < SEUIL_PROBLEME else "attention",
                              f"{modele} va moins vite que d'habitude" + (" depuis la mise à jour du moteur" if maj else ""),
                              f"{virgule(r)} tokens/s sur les {RECENTES} dernières réponses, contre {virgule(b)} avant ({100 * (1 - ratio):.0f} % de moins)."
                              + cause, conseil,
                              vitesse_recente=round(r, 2), vitesse_habituelle=round(b, 2), modele=propres[0]["modele"],
                              moteur_avant=maj and maj[0], moteur_apres=maj and maj[1]))
    elif hausse_t is not None and hausse_t >= HAUSSE_TEMP_C:
        sortie.append(constat("derive_temperature", "attention", f"L'appareil chauffe plus qu'avant avec {modele}",
                              f"Température maximale en hausse de {hausse_t:.0f} °C à vitesse comparable ({virgule(r)} contre {virgule(b)} tokens/s).",
                              "Vérifiez la ventilation et la poussière avant que l'appareil ne se bride.",
                              hausse_c=round(hausse_t, 1), modele=propres[0]["modele"]))
    return sortie
