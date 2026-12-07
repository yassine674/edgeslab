# Assistant d'explication : met en mots, avec le modèle déjà chargé sur l'edge, ce que le diagnostic a trouvé.
#
# Il explique, il ne décide pas : le modèle ne reçoit que les constats, leur cause racine, les chiffres mesurés et les
# conseils écrits par diagnostic.py ; on lui interdit d'ajouter une cause, un chiffre ou une action. Le texte produit
# est présenté comme une aide à la lecture, les constats restent la référence.

MAX_CONSTATS = 6

CONSIGNE = (
    "Tu aides à comprendre pourquoi un appareil exécute un modèle de langage plus lentement que prévu. "
    "On te donne le diagnostic établi par l'application : tu l'expliques en français simple, en 4 phrases au plus. "
    "Règles : n'ajoute aucune cause, aucun chiffre et aucune action qui ne figurent pas dans le diagnostic ; "
    "commence par la cause principale ; termine par le conseil donné. Si le diagnostic est vide, dis qu'il n'y a "
    "rien d'anormal. Ne prends aucune décision à la place de l'utilisateur."
)


def _ligne_constat(c):
    return f"- {c['titre']} ({'problème' if c.get('niveau') == 'probleme' else 'à surveiller'}) : {c['detail']} Conseil : {c['conseil']}"


def messages(appareil_nom, modele_nom, constats, causes=None, roofline=None):
    """Messages à envoyer à llama-server : consigne + diagnostic structuré."""
    constats = list(constats or [])[:MAX_CONSTATS]
    corps = [f"Appareil : {appareil_nom}. Modèle : {modele_nom}."]
    if not constats:
        corps.append("Diagnostic : aucun constat.")
    else:
        if causes and causes.get("racine"):
            corps.append(f"Cause principale : {causes['racine']['titre']}.")
            if causes.get("gain"):
                g = causes["gain"]
                corps.append(f"Une fois corrigée, la vitesse attendue est d'environ {g['vers']} tokens/s au lieu de {g['de']} (x{g['facteur']}).")
        corps.append("Constats :")
        corps += [_ligne_constat(c) for c in constats]
    e = (roofline or {}).get("ecriture") if roofline else None
    if e and e.get("plafond") and e.get("mesure"):
        corps.append(f"Vitesse d'écriture mesurée : {e['mesure']} tokens/s ; plafond permis par la bande passante mémoire : {e['plafond']} tokens/s.")
    return [{"role": "system", "content": CONSIGNE}, {"role": "user", "content": "\n".join(corps)}]
