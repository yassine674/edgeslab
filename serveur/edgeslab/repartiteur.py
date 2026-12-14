# Groupes d'edges en mode « Répartir » : plusieurs edges portent chacun le modèle en entier, et chaque requête va
# à celui qui la servira le plus vite. (Le mode « Découper », un seul modèle coupé entre plusieurs edges, est dans
# repartition.py.) Ce module ne fait aucune entrée-sortie : il classe les edges à partir de ce que l'application sait.
#
# Le coût d'un edge est une attente en nombre de requêtes : celles déjà devant la nôtre (file), plus une pour charger
# le modèle s'il n'y est pas encore (le chargement dure autant qu'une réponse, à l'échelle de la dizaine de secondes).
# À coût égal, le plus rapide (vitesse d'écriture attendue) gagne. Un edge hors ligne, qui ne peut pas tenir le modèle
# ou qui sert d'aide à un modèle découpé n'est pas candidat.

MODES = ("repartir",)
COUT_CHARGEMENT = 1


class ErreurGroupe(Exception):
    pass


def valider(corps, ids_connus):
    """Nom et membres d'un groupe. Au moins deux edges, sans doublon, tous connus."""
    nom = str(corps.get("nom") or "").strip()
    if not nom or len(nom) > 60:
        raise ErreurGroupe("donnez un nom au groupe (60 caractères au plus)")
    mode = corps.get("mode") or "repartir"
    if mode not in MODES:
        raise ErreurGroupe("seul le mode « repartir » existe pour l'instant (le découpage d'un modèle se règle dans Modèles > Optimiser)")
    membres = list(corps.get("membres") or [])
    if len(set(membres)) != len(membres):
        raise ErreurGroupe("un edge ne peut figurer qu'une fois dans le groupe")
    if len(membres) < 2:
        raise ErreurGroupe("un groupe a besoin d'au moins deux edges")
    inconnus = [m for m in membres if m not in ids_connus]
    if inconnus:
        raise ErreurGroupe("appareil inconnu : " + ", ".join(inconnus))
    return {"nom": nom, "mode": mode, "membres": membres}


def cout(c):
    return c["file"] + (0 if c["charge"] else COUT_CHARGEMENT)


def classer(candidats, forcer=None):
    """candidats : [{id, nom, en_ligne, tient, aide, charge, file, vitesse}] -> même liste, du meilleur au moins bon,
    avec « rang », « cout » et « exclu » (raison en clair) ; les exclus sont en fin de liste.
    forcer : id d'un edge à servir en premier s'il est utilisable (choix de l'utilisateur)."""
    def raison(c):
        if not c["en_ligne"]:
            return "hors ligne"
        if c.get("aide"):
            return "aide d'un modèle découpé"
        if not c["tient"]:
            return ("le modèle ne tient pas dans sa mémoire (possible en lisant les poids sur le disque, lent)"
                    if c.get("disque_possible") else "le modèle ne tient pas dans sa mémoire")
        return None

    sortie = []
    for c in candidats:
        r = raison(c)
        sortie.append({**c, "exclu": r, "cout": None if r else cout(c)})
    utilisables = sorted((c for c in sortie if not c["exclu"]), key=lambda c: (c["cout"], -(c.get("vitesse") or 0), c["nom"]))
    if forcer:
        utilisables.sort(key=lambda c: c["id"] != forcer)
    ordre = utilisables + [c for c in sortie if c["exclu"]]
    for i, c in enumerate(ordre):
        c["rang"] = None if c["exclu"] else i
    return ordre
