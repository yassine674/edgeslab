# Ce qu'un modèle sait faire : vision, appel d'outils, raisonnement, code, contexte long...
#
# Hugging Face ne dit pas « ce modèle appelle des outils » : il faut le déduire de plusieurs signaux, du plus sûr au
# moins sûr : le modèle de conversation (chat_template) embarqué dans le GGUF (il cite `tools` ou `<think>` seulement si
# le modèle a été entraîné pour), puis le type de tâche, les étiquettes du dépôt, et enfin le nom (-Coder, -VL, -Thinking).
# Ce module ne fait aucune entrée-sortie : il sert à la fois à étiqueter les résultats et à comprendre une phrase de recherche.
import re
import unicodedata

CONTEXTE_LONG = 65536        # à partir de là, le modèle lit de longs documents

# id -> filtre Hugging Face (étiquette), signaux de détection, mots de recherche (français et anglais, sans accents)
CAPACITES = {
    "vision": {
        "filtre": "vision", "tache": "image-text-to-text",
        "etiquettes": {"vision", "multimodal", "image-text-to-text", "image-to-text", "vlm"},
        "nom": r"(?:^|[-_.])(?:vl|vision|llava|pixtral|paligemma|smolvlm|minicpm-v|moondream)(?:[-_.]|$)",
        "mots": ["image", "images", "photo", "photos", "vision", "visuel", "multimodal", "vlm", "capture d'ecran"],
    },
    "outils": {
        "filtre": "function-calling",
        "etiquettes": {"function-calling", "tool-use", "tools", "tool-calling", "agent", "agents", "agentic"},
        "gabarit": r"\btools?\b|tool_call|<tool_call>|function_call",
        "mots": ["outil", "outils", "tool", "tools", "function calling", "agent", "agents"],
    },
    "raisonnement": {
        "filtre": "reasoning",
        "etiquettes": {"reasoning", "thinking", "chain-of-thought", "cot"},
        "nom": r"think|reason|(?:^|[-_.])r1(?:[-_.]|$)|qwq|magistral",
        "gabarit": r"<think>",
        "mots": ["raisonnement", "raisonner", "reflechir", "logique", "penser", "reasoning", "thinking", "reflexion"],
    },
    "code": {
        "filtre": "code",
        "etiquettes": {"code", "coding", "coder"},
        "nom": r"coder|codestral|starcoder|code(?:llama|gemma)|(?:^|[-_.])code(?:[-_.]|$)",
        "mots": ["code", "coder", "coding", "programmer", "programmation", "developper", "developpement", "script"],
    },
    "multilingue": {
        "filtre": "multilingual", "etiquettes": {"multilingual"},
        "mots": ["multilingue", "multilingual", "langues", "traduction", "traduire"],
    },
    "maths": {
        "filtre": "math", "etiquettes": {"math", "maths", "mathematics"},
        "mots": ["math", "maths", "mathematiques", "calcul", "calculs"],
    },
    "contexte_long": {
        "filtre": "long-context", "etiquettes": {"long-context", "128k", "256k", "1m-context"},
        "mots": ["contexte long", "longs documents", "long document", "documents longs", "gros documents", "long context"],
    },
    "sans_censure": {
        "filtre": "uncensored", "etiquettes": {"uncensored", "abliterated", "abliteration"},
        "nom": r"uncensored|abliterat|dolphin",
        "mots": ["sans censure", "uncensored", "abliterated", "non censure"],
    },
    "jeu_de_role": {
        "filtre": "roleplay", "etiquettes": {"roleplay", "rp", "storytelling", "story"},
        "mots": ["roleplay", "jeu de role", "personnage", "personnages"],
    },
}


def _sans_accents(t):
    return "".join(c for c in unicodedata.normalize("NFD", t.lower()) if unicodedata.category(c) != "Mn")


def filtres(ids):
    """Capacités demandées -> (étiquettes Hugging Face à exiger, tâche imposée ou None)."""
    ids = [i for i in ids if i in CAPACITES]
    tache = next((CAPACITES[i]["tache"] for i in ids if CAPACITES[i].get("tache")), None)
    return [CAPACITES[i]["filtre"] for i in ids if not CAPACITES[i].get("tache")], tache


def detecter(nom, tags, tache, gguf=None):
    """Capacités d'un dépôt -> {capacites: [...], contexte: int | None, architecture: str | None}."""
    gguf = gguf or {}
    gabarit = gguf.get("chat_template") or ""
    contexte = gguf.get("context_length")
    etiquettes = {t.lower() for t in tags}
    nom = nom.lower()
    trouvees = []
    for cid, c in CAPACITES.items():
        oui = bool(c.get("etiquettes", set()) & etiquettes)
        oui = oui or bool(c.get("nom") and re.search(c["nom"], nom))
        oui = oui or bool(c.get("gabarit") and re.search(c["gabarit"], gabarit))
        oui = oui or bool(c.get("tache") and tache == c["tache"])
        if cid == "contexte_long":
            oui = oui or bool(contexte and contexte >= CONTEXTE_LONG)
        if oui:
            trouvees.append(cid)
    return {"capacites": trouvees, "contexte": contexte if isinstance(contexte, int) else None,
            "architecture": gguf.get("architecture")}


def comprendre(phrase):
    """Une phrase libre -> (capacités qu'elle demande, ce qui reste à chercher dans les noms).
    « un assistant qui appelle des outils et lit des images » -> ([outils, vision], « assistant lit »)."""
    texte = " " + re.sub(r"[^\w' ]+", " ", _sans_accents(phrase)) + " "
    ids = []
    for cid, c in CAPACITES.items():
        # les expressions longues d'abord : « sans censure » avant « censure »
        for mot in sorted(c["mots"], key=len, reverse=True):
            motif = r"(?<!\w)" + re.escape(mot) + r"(?!\w)"
            if re.search(motif, texte):
                texte = re.sub(motif, " ", texte)
                if cid not in ids:
                    ids.append(cid)
    reste = " ".join(texte.split())
    return ids, reste
