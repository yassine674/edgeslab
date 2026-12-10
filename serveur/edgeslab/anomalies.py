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
    """vitesses : mesures de l'appareil, la plus récente en premier -> constats (même forme que diagnostic.constat)."""
    from .diagnostic import constat
    if modele:
        vitesses = [v for v in vitesses if v["modele"] == modele]
    elif vitesses:
        vitesses = [v for v in vitesses if v["modele"] == vitesses[0]["modele"]]     # le modèle utilisé en dernier
    propres = _propres(vitesses)
    if len(propres) < RECENTES + BASE_MIN:
        return []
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
        cause = (f" La température maximale a monté de {hausse_t:.0f} °C sur la même période : vérifiez la ventilation, la "
                 "poussière et la pâte thermique.") if chaud else ""
        sortie.append(constat("derive_vitesse", "probleme" if ratio < SEUIL_PROBLEME else "attention",
                              "La vitesse a baissé par rapport à d'habitude",
                              f"{virgule(r)} tokens/s sur les {RECENTES} dernières réponses, contre {virgule(b)} avant ({100 * (1 - ratio):.0f} % de moins)."
                              + cause,
                              "Relancez le test « Chauffe » pour voir si l'appareil se bride, et regardez ce qui a changé depuis "
                              "(mise à jour du moteur, nouveau programme sur l'appareil, alimentation).",
                              vitesse_recente=round(r, 2), vitesse_habituelle=round(b, 2)))
    elif hausse_t is not None and hausse_t >= HAUSSE_TEMP_C:
        sortie.append(constat("derive_temperature", "attention", "L'appareil chauffe plus qu'avant",
                              f"Température maximale en hausse de {hausse_t:.0f} °C à vitesse comparable ({virgule(r)} contre {virgule(b)} tokens/s).",
                              "Vérifiez la ventilation et la poussière avant que l'appareil ne se bride.",
                              hausse_c=round(hausse_t, 1)))
    return sortie
