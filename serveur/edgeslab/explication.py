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


# --- contrôle du texte produit -------------------------------------------------------------------------------------
# La consigne interdit au modèle d'ajouter un chiffre, mais ce n'est qu'une consigne : un petit modèle peut l'ignorer.
# On relit donc son texte et on signale tout nombre qui ne figure pas dans le diagnostic qu'on lui a donné.
import re

_NOMBRE = re.compile(r"\d+(?:[.,]\d+)?")


def _normaliser(n):
    return n.replace(",", ".")


def _nombres(texte):
    return [_normaliser(n) for n in _NOMBRE.findall(texte or "")]


def _formes(n):
    """Un nombre du diagnostic et ses arrondis usuels (2.1 est aussi écrit 2), pour ne pas crier à tort."""
    f = {n}
    try:
        v = float(n)
    except ValueError:
        return f
    f.add(str(round(v)))
    f.add(f"{v:.1f}")
    f.add(f"{v:.0f}")
    if v == int(v):
        f.add(str(int(v)))
    return f


def ecarts(texte, msgs):
    """Nombres du texte absents du diagnostic (les messages envoyés au modèle, consigne exclue). Liste vide = rien à signaler."""
    diagnostic = " ".join(m["content"] for m in msgs if m["role"] == "user")
    permis = set()
    for n in _nombres(diagnostic):
        permis |= _formes(n)
    vus = []
    for n in _nombres(texte):
        if n not in permis and n not in vus:
            vus.append(n)
    return vus


def diagnostic_lisible(msgs):
    """Le diagnostic exact envoyé au modèle, pour l'afficher à côté de son texte."""
    return "\n".join(m["content"] for m in msgs if m["role"] == "user")
