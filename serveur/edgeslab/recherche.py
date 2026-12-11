"""Comprendre une recherche tapée librement (« petit modèle de code en français pour le Pi ») : chaque critère reconnu
devient un filtre, montré à l'utilisateur avec les mots exacts qui l'ont déclenché (pour pouvoir le retirer), et ce qui
reste est cherché dans les noms des dépôts."""
import re
import unicodedata

from . import capacites as CAP

_NB = r"(\d+(?:[.,]\d+)?)"
_MD = r"(?:b|md|mds|milliards?|billions?)"
_MIO = r"(?:m|millions?)"
_UNITE = rf"({_MD}|{_MIO})"

# langue demandée -> étiquette Hugging Face
LANGUES = [
    (r"en francais|francais|french", "fr", ("Français", "French")),
    (r"en anglais|anglais|english", "en", ("Anglais", "English")),
    (r"darija|marocain", "ary", ("Darija", "Darija")),
    (r"en arabe|arabe|arabic", "ar", ("Arabe", "Arabic")),
    (r"en espagnol|espagnol|spanish", "es", ("Espagnol", "Spanish")),
    (r"en allemand|allemand|german", "de", ("Allemand", "German")),
    (r"en italien|italien|italian", "it", ("Italien", "Italian")),
    (r"en portugais|portugais|portuguese", "pt", ("Portugais", "Portuguese")),
    (r"en chinois|chinois|chinese", "zh", ("Chinois", "Chinese")),
    (r"en japonais|japonais|japanese", "ja", ("Japonais", "Japanese")),
]
LICENCES = [
    (r"licence apache|apache(?: 2(?:\.0)?)?", "apache-2.0", ("Licence Apache 2.0", "Apache 2.0 license")),
    (r"licence mit|\bmit\b", "mit", ("Licence MIT", "MIT license")),
    (r"open[ -]?source|libres? de droits?|licence libre|usage commercial|commercial", "apache-2.0",
     ("Licence libre (Apache 2.0)", "Permissive license (Apache 2.0)")),
]
TRIS = [
    (r"(?:les )?plus telecharges?|populaires?|most downloaded|downloads", "downloads", ("Les plus téléchargés", "Most downloaded")),
    (r"(?:les )?plus aimes?|most liked|likes", "likes", ("Les plus aimés", "Most liked")),
    (r"(?:les )?plus recents?|recents?|nouveaux?|nouvelles?|derniers?|dernieres?|latest|newest", "lastModified", ("Les plus récents", "Newest")),
    (r"tendances?|trending", "trendingScore", ("Tendances", "Trending")),
]
# tailles en mots -> (min, max) en milliards de paramètres
TAILLES_MOTS = [
    (r"minuscules?|tout petits?|tres petits?|tiny", (None, 1.0), ("Moins de 1 Md", "Under 1B")),
    (r"petits?|legers?|small|light|compacts?", (None, 3.0), ("3 Md au plus", "3B at most")),
    (r"moyens?|medium", (3.0, 8.0), ("3 à 8 Md", "3 to 8B")),
    (r"enormes?|geants?|huge", (32.0, None), ("Plus de 32 Md", "Over 32B")),
    (r"gros|grands?|large|big|puissants?", (8.0, None), ("8 Md ou plus", "8B or more")),
]
CAPACITES_LIBELLES = {
    "vision": ("Lit les images", "Reads images"), "outils": ("Appelle des outils", "Calls tools"),
    "raisonnement": ("Raisonnement", "Reasoning"), "code": ("Code", "Code"), "multilingue": ("Multilingue", "Multilingual"),
    "maths": ("Maths", "Math"), "contexte_long": ("Contexte long", "Long context"), "sans_censure": ("Sans censure", "Uncensored"),
    "jeu_de_role": ("Jeu de rôle", "Roleplay"),
}
# mots qui ne désignent pas un modèle : on ne les cherche pas dans les noms
VIDES = set("""je j veux voudrais cherche chercher trouve trouver besoin aide aider moi mon ma mes un une des les le la l de d du pour
avec sans qui que quoi dans sur en et ou est soit tres trop vraiment aussi quelque chose peu importe modele modeles model models
llm llms ia ai intelligence artificielle texte textes bon bonne bien meilleur meilleurs meilleure capable qu il elle fait faire
donne donner tourne tourner marche marcher fonctionne peut puisse avoir rapide rapides vite fast efficace intelligent
intelligente precis lit lire lise lisent voit voir comprend comprendre appelle appeler utilise utiliser
sache sait discuter discussion conversation chat assistant repondre question questions the for with and a an of on to""".split())
DEPOT = re.compile(r"^(?:https?://)?(?:www\.)?(?:huggingface\.co/|hf\.co/)?([A-Za-z0-9][\w.-]*/[\w.-]+?)/?(?:tree/.*|blob/.*)?$")


def normaliser(texte):
    """Minuscules sans accents, même longueur que le texte d'origine : les positions trouvées servent telles quelles."""
    return "".join(unicodedata.normalize("NFD", c)[0] if c.strip() else " " for c in texte.lower())


def _milliards(nombre, unite):
    n = float(nombre.replace(",", "."))
    return n / 1000 if unite and re.fullmatch(_MIO, unite) else n


def _md(x):
    return f"{x:g} Md" if x >= 1 else f"{x * 1000:g} M"


def _alias(appareil):
    """Les façons de nommer un appareil dans une phrase : son nom, et le type de carte s'il est reconnaissable."""
    noms = {normaliser(appareil["nom"]).strip()}
    decrit = normaliser(" ".join(str(appareil.get(k) or "") for k in ("nom", "carte")))
    if "raspberry" in decrit or re.search(r"(?<![a-z])r?pi(?![a-z])", decrit):
        noms |= {"raspberry pi", "raspberry", "rpi", "pi"}
    if "jetson" in decrit or "nano" in decrit or "orin" in decrit:
        noms |= {"jetson"} | {m for m in ("nano", "orin") if m in decrit}
    return sorted((n for n in noms if len(n) >= 2), key=len, reverse=True)


def comprendre(q, appareils=()):
    """Phrase libre -> {filtres, appareil, puces, reste, depot}.
    filtres : parametres (min, max) en milliards, langue, licence, moe, tri, capacites, memoire_max (octets).
    puces : [{cle, libelle: (fr, en), mots}] ; `mots` est le texte d'origine qui a déclenché le critère."""
    q = (q or "").strip()[:200]
    sortie = {"filtres": {}, "appareil": None, "puces": [], "reste": "", "depot": None}
    if m := DEPOT.match(q):
        if not re.search(r"\s", q):
            sortie["depot"] = m[1]
            sortie["reste"] = m[1].split("/", 1)[1]
            return sortie
    texte = normaliser(q)
    pris = [False] * len(q)

    def trouver(motif):
        """Première occurrence libre du motif (mot entier) -> match, et la marque comme prise."""
        for m in re.finditer(rf"(?<![\w.]){motif}(?![\w])", texte):
            if not any(pris[m.start():m.end()]):
                pris[m.start():m.end()] = [True] * (m.end() - m.start())
                return m
        return None

    def puce(cle, libelle, m):
        sortie["puces"].append({"cle": cle, "libelle": libelle, "mots": q[m.start():m.end()]})

    f = sortie["filtres"]
    # mémoire : « moins de 4 go », « qui tient dans 2 Go »
    if m := trouver(rf"(?:moins de|au plus|max(?:imum)?|sous|under|dans|en|tient dans|<=?) ?{_NB} ?(?:go|gb|gio)"):
        go = float(m[1].replace(",", "."))
        f["memoire_max"] = int(go * 1024 ** 3)
        puce("memoire", (f"{go:g} Go de mémoire au plus", f"{go:g} GB of memory at most"), m)
    # taille en paramètres : intervalle, borne, valeur exacte, puis les mots
    bas = haut = None
    if m := trouver(rf"entre {_NB} ?{_UNITE}? ?(?:et|a|-) ?{_NB} ?{_UNITE}"):
        bas, haut = _milliards(m[1], m[2] or m[4]), _milliards(m[3], m[4])
        puce("parametres", (f"{_md(bas)} à {_md(haut)}", f"{_md(bas)} to {_md(haut)}".replace("Md", "B")), m)
    elif m := trouver(rf"(?:moins de|au plus|max(?:imum)?|jusqu'a|sous|under|below|less than|<=?) ?{_NB} ?{_UNITE}"):
        haut = _milliards(m[1], m[2])
        puce("parametres", (f"{_md(haut)} au plus", f"{_md(haut)} at most".replace("Md", "B")), m)
    elif m := trouver(rf"(?:plus de|au moins|min(?:imum)?|over|above|at least|>=?) ?{_NB} ?{_UNITE}"):
        bas = _milliards(m[1], m[2])
        puce("parametres", (f"{_md(bas)} ou plus", f"{_md(bas)} or more".replace("Md", "B")), m)
    elif m := trouver(rf"{_NB} ?{_UNITE}"):
        n = _milliards(m[1], m[2])
        bas, haut = round(n * 0.85, 3), round(n * 1.15, 3)
        puce("parametres", (f"Environ {_md(n)}", f"About {_md(n)}".replace("Md", "B")), m)
    # appareil : « pour le pi », « sur la jetson », ou son nom seul (avant les mots de taille : « nano »)
    for a in appareils:
        for alias in _alias(a):
            if m := trouver(rf"(?:(?:pour|sur) (?:le |la |l'|mon |ma |mes |les )?)?{re.escape(alias)}"):
                sortie["appareil"] = a["id"]
                puce("appareil", (f"Pour {a['nom']}", f"For {a['nom']}"), m)
                break
        if sortie["appareil"]:
            break
    # capacités : les expressions longues d'abord (« gros documents » avant « gros », « sans censure » avant « censure »)
    mots_cap = sorted(((mot, cid) for cid, c in CAP.CAPACITES.items() for mot in c["mots"]), key=lambda x: -len(x[0]))
    for mot, cid in mots_cap:
        if cid in f.get("capacites", []):
            continue
        if m := trouver(re.escape(mot)):
            f.setdefault("capacites", []).append(cid)
            puce(f"cap:{cid}", CAPACITES_LIBELLES.get(cid, (cid, cid)), m)
    if bas is None and haut is None:
        for motif, (b, h), libelle in TAILLES_MOTS:
            if m := trouver(motif):
                bas, haut = b, h
                puce("parametres", libelle, m)
                break
    if bas is not None or haut is not None:
        f["parametres"] = (bas, haut)
    for cle, table in (("langue", LANGUES), ("licence", LICENCES), ("tri", TRIS)):
        for motif, valeur, libelle in table:
            if m := trouver(motif):
                f[cle] = valeur
                puce(cle, libelle, m)
                break
    if m := trouver(r"moe|mixture of experts|melange d'experts|experts"):
        f["moe"] = True
        puce("moe", ("MoE (experts)", "MoE (experts)"), m)
    reste = "".join(c if not p else " " for c, p in zip(q, pris))
    utiles = [w for w in re.findall(r"[\w.+'-]+", reste) if normaliser(w).strip("'") not in VIDES]
    sortie["reste"] = " ".join(utiles)
    return sortie


def parametres_hf(bas, haut):
    """(min, max) en milliards -> valeur du filtre num_parameters de Hugging Face (« min:500M,max:3B »)."""
    def ecrire(x):
        return f"{x:g}B" if x >= 1 else f"{round(x * 1000):d}M"
    return ",".join(p for p in (bas and f"min:{ecrire(bas)}", haut and f"max:{ecrire(haut)}") if p)
