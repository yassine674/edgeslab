# une discussion effacée sur le PC l'est aussi sur les edges, qui en gardent une copie : tout de suite pour ceux en ligne,
# à leur reconnexion pour les autres (la demande est gardée jusque-là).
from .appareils import ErreurAppareil

CLE = "discussions_a_effacer"      # {appareil: [discussions]}


def demander(stockage, appareils, discussion):
    attente = stockage.reglage(CLE, {})
    for a in appareils:
        if discussion not in attente.setdefault(a, []):
            attente[a].append(discussion)
    stockage.definir_reglage(CLE, attente)


async def appliquer(stockage, concentrateur, appareil):
    for discussion in list(stockage.reglage(CLE, {}).get(appareil, [])):
        try:
            async for _ in concentrateur.appeler_flux(appareil, "interface.http", {
                    "methode": "DELETE", "chemin": f"/api/discussions/{discussion}", "corps": ""}, delai_silence=15):
                pass
        except ErreurAppareil:
            return                  # hors ligne : on réessaiera à la prochaine connexion
        attente = stockage.reglage(CLE, {})
        attente[appareil] = [d for d in attente.get(appareil, []) if d != discussion]
        stockage.definir_reglage(CLE, {a: ids for a, ids in attente.items() if ids})
