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


CONSIGNE_SUIVI = (
    "Tu réponds à une question sur le diagnostic établi par l'application, en français simple, en 3 phrases au plus. "
    "Règles : réponds uniquement à partir du diagnostic ; si la réponse n'y est pas, dis « Le diagnostic ne le dit pas » "
    "et propose de regarder les vérifications ; n'ajoute aucun chiffre ni aucune action qui n'y figurent pas ; "
    "ne prends aucune décision à la place de l'utilisateur."
)
ETATS = {"ok": "normal", "attention": "à surveiller", "probleme": "problème"}


def lignes_modele(modele, fiche=None):
    """Ce que l'on sait du modèle : son en-tête GGUF (stock du PC) et sa fiche Hugging Face (si lue)."""
    a = modele.get("architecture") or {}
    f = fiche or {}
    l = [f"Modèle {modele['id']} : architecture {a.get('architecture') or '?'}"
         + (f", {a['nb_param'] / 1e9:.2f} milliards de paramètres" if a.get("nb_param") else "")
         + (f", {a['num_layers']} couches" if a.get("num_layers") else "")
         + (f", mélange d'experts ({a['experts_actifs']} actifs sur {a['experts']})" if a.get("experts") and a.get("experts_actifs") else "")
         + (f", contexte maximal {a['context_max']} tokens" if a.get("context_max") else "")
         + f", quantification {modele.get('format')}, fichier de {modele.get('taille_octets', 0) / 1e9:.2f} Go."]
    if f.get("base"):
        l.append(f"Modèle d'origine (Hugging Face) : {f['base']}.")
    if f.get("description"):
        l.append(f"Description (Hugging Face) : {str(f['description'])[:400]}")
    if f.get("licence"):
        l.append(f"Licence : {f['licence']}.")
    return l


DRAPEAUX = {"-c": "contexte (tokens)", "-ngl": "couches sur la carte graphique", "-t": "threads", "-ub": "micro-lot",
            "-ctk": "cache K", "-ctv": "cache V", "-fa": "attention flash", "--spec-draft-n-max": "mots proposés par le brouillon",
            "--spec-type": "décodage spéculatif", "-np": "requêtes servies en parallèle"}


def lignes_config(args):
    """Configuration du moteur en marche, lue dans la ligne de commande de llama-server."""
    args = list(args or [])
    vus = [f"{nom} {args[i + 1]}" for i, x in enumerate(args[:-1]) if (nom := DRAPEAUX.get(x))]
    if "-md" in args:
        vus.append("décodage spéculatif actif")
    if "mmap" in args and "-lm" in args:
        vus.append("poids lus sur le disque (streaming)")
    if "--rpc" in args:
        vus.append("modèle découpé entre plusieurs edges")
    return ["Configuration du moteur : " + ", ".join(vus) + "."] if vus else []


def messages(appareil_nom, modele_nom, constats, causes=None, roofline=None, verifie=None, speculatif=None,
             question=None, historique=None, contexte=None):
    """Messages à envoyer à llama-server : consigne + diagnostic structuré.
    verifie : vérifications du dépannage ({titre, etat, detail, lectures}) ; speculatif : {avec, sans, retire} de la
    dernière réponse ; question + historique ([{role, content}]) : question de suivi après l'explication."""
    constats = list(constats or [])[:MAX_CONSTATS]
    corps = [f"Appareil : {appareil_nom}. Modèle : {modele_nom}."] + list(contexte or [])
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
    if verifie:
        corps.append("Vérifications :")
        for v in verifie:
            lect = ", ".join(f"{l['nom']} {l['valeur']}" for l in (v.get("lectures") or [])[:3])
            corps.append(f"- {v['titre']} : {ETATS.get(v.get('etat'), v.get('etat'))}" + (f" ({lect})" if lect else "")
                         + (f". {v['detail']}" if v.get("detail") and v.get("etat") != "ok" else ""))
    if speculatif and speculatif.get("avec"):
        sp = f"Décodage spéculatif (brouillon) : {speculatif['avec']:.1f} tokens/s avec brouillon"
        if speculatif.get("sans"):
            sp += f", contre {speculatif['sans']:.1f} sans" + (" ; retiré car plus lent" if speculatif.get("retire") else "")
        corps.append(sp + ".")
    diagnostic = "\n".join(corps)
    if question:
        return ([{"role": "system", "content": CONSIGNE_SUIVI}, {"role": "user", "content": diagnostic}]
                + [{"role": h["role"], "content": h["content"]} for h in (historique or [])[-4:] if h.get("role") in ("user", "assistant")]
                + [{"role": "user", "content": question[:300]}])
    return [{"role": "system", "content": CONSIGNE}, {"role": "user", "content": diagnostic}]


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
    diagnostic = " ".join(m["content"] for m in msgs if m["role"] == "user")      # questions comprises : un chiffre cité par l'utilisateur est permis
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
    return next((m["content"] for m in msgs if m["role"] == "user"), "")
