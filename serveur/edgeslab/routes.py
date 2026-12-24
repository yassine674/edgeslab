# Routes d'un appareil : toutes les façons dont le PC peut le joindre, et laquelle choisir.
#
# Une route est un chemin pour la liaison SSH (la clé du PC et l'empreinte de l'appareil sont les mêmes quelle que
# soit la route, donc le contenu reste chiffré de bout en bout partout) :
#   direct  le PC joint une adresse du réseau local de l'appareil
#   via     à travers un autre appareil déjà joint (il voit la cible sur un de ses réseaux : ex. un câble RJ45)
#   iroh    tunnel iroh, sans port public ni PC allumé côté accueil
#   tailscale  SSH par le tailnet (adresse 100.x de l'appareil ; Tailscale installé en option sur le PC et l'appareil)
#   pont    l'appareil appelle l'accueil du PC (Tailscale Funnel) : sert à l'appairage, puis de secours seulement —
#           jamais choisie à la main, quittée dès qu'une autre route répond
# Ce module ne fait aucune entrée-sortie : il construit la liste des routes possibles à partir de ce que
# l'application sait, et choisit selon la politique. Les mesures (latence, débit) viennent de appareils.py.
import ipaddress

from . import pc as PC

# plus c'est petit, moins la route expose l'appareil et le PC (le pont passe par une adresse publique)
EXPOSITION = {"direct": 0, "iroh": 1, "tailscale": 1, "via": 2, "pont": 3}
POLITIQUES = ("auto", "rapide", "sur")
GAIN_BASCULE = 0.6        # on change de route si la nouvelle coûte moins de 60 % de l'actuelle
PROCHE = 0.2              # en mode auto, deux routes à 20 % près sont à égalité : la moins exposée gagne
MO_REFERENCE_MBIT = 8     # coût du débit : temps pour déplacer 1 Mo


# réseau que Docker donne à ses conteneurs sur chaque machine : 172.17.0.1 est la machine elle-même, jamais un autre appareil
DOCKER = ipaddress.ip_network("172.17.0.0/16")


def _locale(adresse):
    """Adresse IPv4 privée utilisable comme route directe (ni boucle locale, ni lien local, ni publique, ni Docker)."""
    try:
        ip = ipaddress.ip_address(adresse)
    except ValueError:
        return False
    return ip.version == 4 and ip.is_private and not ip.is_loopback and not ip.is_link_local and ip not in DOCKER


def adresses_locales(a, exclues=()):
    """Adresses locales connues d'un appareil : celles qu'il annonce, plus celle avec laquelle il a été ajouté.
    exclues : adresses du PC lui-même (un réseau virtuel présent des deux côtés donnerait une fausse route)."""
    toutes = list(((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []))
    hote = (a.get("connexion") or {}).get("hote")
    if hote and hote not in toutes:
        toutes.append(hote)
    return [x for x in toutes if _locale(x) and x not in exclues]


def liens_locaux(a):
    """Adresses IPv6 de lien local (fe80::, sans zone) des interfaces filaires de l'appareil : sur un câble direct sans
    DHCP, ce sont les seules adresses qui existent."""
    return {i["lien_local"] for i in ((a.get("materiel") or {}).get("reseau") or {}).get("interfaces") or []
            if i.get("lien_local") and i.get("type") in ("ethernet", "usb")}


def adresses_cable(a):
    """Adresses IPv4 de lien local (169.254.x.x) que l'appareil s'est données faute de DHCP."""
    r = set()
    for x in ((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []):
        try:
            if ipaddress.ip_address(x).is_link_local:
                r.add(x)
        except ValueError:
            pass
    return r


def cibles_cable(a, interfaces):
    """Adresses à essayer pour joindre `a` par un câble branché sur `interfaces` (noms d'interfaces de l'autre bout) :
    chaque fe80:: de `a` avec la zone de chaque interface, plus ses 169.254.x.x."""
    return sorted({f"{ll}%{nom}" for ll in liens_locaux(a) for nom in interfaces} | adresses_cable(a))


def cable_du_relais(relais, hote):
    """Interface filaire branchée du relais par laquelle il joint `hote` (« eth0 »), ou None si le saut passe par un
    autre réseau (Wi-Fi, box) : un fe80:: porte sa zone ; une IPv4 est dans le /24 d'une interface filaire branchée."""
    filaires = [i for i in ((relais.get("materiel") or {}).get("reseau") or {}).get("interfaces") or []
                if i.get("type") in ("ethernet", "usb") and i.get("branche")]
    if "%" in hote:
        zone = hote.split("%", 1)[1]
        return zone if any(i["nom"] == zone for i in filaires) else None
    try:
        cible = ipaddress.ip_address(hote)
    except ValueError:
        return None
    for i in filaires:
        try:
            if i.get("adresse") and cible in ipaddress.ip_network(f"{i['adresse']}/24", strict=False):
                return i["nom"]
        except ValueError:
            continue
    return None


def sans_zone(adresse):
    return adresse.split("%", 1)[0]


TAILSCALE_PLAGE = ipaddress.ip_network("100.64.0.0/10")      # adresses distribuées par Tailscale (CGNAT)


def est_tailscale(ip):
    """Une adresse 100.64.0.0/10 est une adresse de tailnet : la route qui l'utilise est une route Tailscale, même si
    l'appareil a été ajouté à la main avec cette adresse."""
    try:
        return ipaddress.ip_address(ip) in TAILSCALE_PLAGE
    except ValueError:
        return False


def possibles(a, appareils, voisins, interfaces_pc=(), adresses_pc=(), cables_pc=()):
    """Routes possibles pour l'appareil `a`.

    appareils : toutes les lignes d'appareils ; voisins : {id d'un appareil joint -> adresses qu'il voit sur ses réseaux}.
    La route enregistrée à l'ajout reste toujours dans la liste : un appareil ne perd jamais son chemin d'origine."""
    cx = a.get("connexion") or {}
    port = int(cx.get("port") or 22)
    routes, vus = [], set()

    par_id = {x["id"]: x for x in appareils}

    def ajouter(r):
        if r["type"] == "via" and r.get("via") in par_id and (nom := cable_du_relais(par_id[r["via"]], r["hote"])):
            r = {**r, "cable": nom}                 # le relais est branché à l'appareil par un câble
        if r["type"] == "direct" and (nom := PC.cable_vers(r["hote"], interfaces_pc)):
            r = {**r, "cable": nom}                 # branché directement au PC : c'est un câble, pas un réseau local
        if r["type"] == "direct" and est_tailscale(r["hote"]):
            r = {"id": "tailscale", "type": "tailscale", "hote": r["hote"], "port": r["port"]}
        if r["type"] == "tailscale" and any(x["type"] == "tailscale" for x in routes):
            return                                  # une seule route Tailscale par appareil
        if r["id"] not in vus:
            vus.add(r["id"])
            routes.append(r)

    if cx.get("pont"):
        ajouter({"id": "pont", "type": "pont", "pont": cx["pont"]})
    elif cx.get("via"):
        ajouter({"id": f"via:{cx['via']}:{cx['hote']}", "type": "via", "via": cx["via"], "hote": cx["hote"], "port": port})
    elif cx.get("hote") and cx["hote"] not in adresses_pc and not _docker(cx["hote"]):
        ajouter({"id": f"direct:{cx['hote']}", "type": "direct", "hote": cx["hote"], "port": port})
    mes = adresses_locales(a, adresses_pc)
    for ip in mes:
        if cx.get("via") and ip == cx.get("hote"):
            continue                     # adresse atteinte seulement à travers le relais : pas de route directe
        ajouter({"id": f"direct:{ip}", "type": "direct", "hote": ip, "port": port})
    # câble branché sur le PC sans adresse IPv4 : lien local, avec la zone de l'interface du PC
    for c in cables_pc:
        for ll in sorted(liens_locaux(a)):
            ajouter({"id": f"direct:{ll}%{c['nom']}", "type": "direct", "hote": f"{ll}%{c['nom']}", "port": port,
                     "cable": c["nom"]})
    for ip in sorted(adresses_cable(a)):
        if PC.cable_vers(ip, interfaces_pc):
            ajouter({"id": f"direct:{ip}", "type": "direct", "hote": ip, "port": port})
    if cx.get("tailscale"):
        ajouter({"id": "tailscale", "type": "tailscale", "hote": cx["tailscale"], "port": port})
    if cx.get("iroh"):
        ajouter({"id": "iroh", "type": "iroh", "ticket": cx["iroh"]})
    for autre in appareils:
        if autre["id"] == a["id"]:
            continue
        cable = liens_locaux(a) | adresses_cable(a)
        for ip in sorted(voisins.get(autre["id"], ())):
            if ip in mes or sans_zone(ip) in cable:
                ajouter({"id": f"via:{autre['id']}:{ip}", "type": "via", "via": autre["id"], "hote": ip, "port": port})
    return routes


def _docker(texte):
    try:
        return ipaddress.ip_address(texte) in DOCKER
    except ValueError:
        return False


def cout(m):
    """Temps en ms pour un échange typique : la latence, plus le temps de déplacer 1 Mo si le débit est connu."""
    c = float(m.get("latence_ms") or 0)
    if m.get("debit_mbps"):
        c += MO_REFERENCE_MBIT / m["debit_mbps"] * 1000
    return c


def _etat(m):
    """0 = mesurée et valide, 1 = pas encore mesurée, 2 = en panne"""
    if not m:
        return 1
    return 0 if m.get("ok") else 2


def classer(routes, mesures, politique):
    """Routes dans l'ordre où il faut les essayer. `politique` : auto | rapide | sur | identifiant d'une route préférée.
    Une route préférée qui ne répond pas ne bloque rien : le classement se fait alors comme en automatique."""
    if politique not in POLITIQUES and _etat(mesures.get(politique)) == 2:
        return classer(routes, mesures, "auto")

    def cle(r):
        m = mesures.get(r["id"])
        expo = EXPOSITION.get(r["type"], 9)
        secours = r["type"] == "pont"                     # après toute autre route qui n'est pas en panne
        if _etat(m) == 2:
            return (1, secours, 2, expo, 0)
        if _etat(m) == 1:
            return (0, secours, 1, expo, 0)
        return (0, secours, 0, expo if politique == "sur" else 0, cout(m))

    ordre = sorted(routes, key=cle)
    if politique == "auto":
        valides = [r for r in ordre if _etat(mesures.get(r["id"])) == 0 and r["type"] != "pont"]
        if len(valides) > 1:
            meilleur = cout(mesures[valides[0]["id"]])
            proches = [r for r in valides if cout(mesures[r["id"]]) <= meilleur * (1 + PROCHE) + 1e-9]
            tete = min(proches, key=lambda r: (EXPOSITION.get(r["type"], 9), cout(mesures[r["id"]])))
            ordre = [tete] + [r for r in ordre if r is not tete]
    elif politique not in POLITIQUES:
        ordre = [r for r in ordre if r["id"] == politique] + [r for r in ordre if r["id"] != politique]
    return ordre


def meilleure_route(routes, mesures, politique, active):
    """Identifiant de la route vers laquelle basculer, ou None. Une route active valide n'est quittée que pour un
    vrai gain (évite de couper la liaison pour quelques millisecondes)."""
    if not routes:
        return None
    ordre = classer(routes, mesures, politique)
    tete = ordre[0]
    if tete["id"] == active:
        return None
    if _etat(mesures.get(tete["id"])) == 2:
        return None                      # rien de meilleur que ce qui est déjà là
    ma = mesures.get(active)
    if politique not in POLITIQUES:
        if tete["id"] == politique:
            return tete["id"]            # route préférée, et elle répond
        politique = "auto"               # préférée en panne : classer() a déjà rangé les autres comme en automatique
    if _etat(ma) != 0:
        return tete["id"] if _etat(mesures.get(tete["id"])) == 0 else None
    if _etat(mesures.get(tete["id"])) != 0:
        return None                      # pas encore mesurée : on ne coupe pas une liaison qui marche
    if next((r["type"] for r in routes if r["id"] == active), None) == "pont" and tete["type"] != "pont":
        return tete["id"]                # le secours public n'est gardé que faute de mieux
    mt = mesures[tete["id"]]
    if politique == "sur":
        r_active = next((r for r in routes if r["id"] == active), {"type": "pont"})
        if EXPOSITION.get(tete["type"], 9) < EXPOSITION.get(r_active["type"], 9):
            return tete["id"]
    if cout(mt) < cout(ma) * GAIN_BASCULE:
        return tete["id"]
    if politique == "auto":
        r_active = next((r for r in routes if r["id"] == active), {"type": "pont"})
        if EXPOSITION.get(tete["type"], 9) < EXPOSITION.get(r_active["type"], 9) and cout(mt) <= cout(ma) * (1 + PROCHE):
            return tete["id"]
    return None


def politique_valide(politique, ids_routes):
    """Une politique enregistrée reste valable ; sinon (route disparue, valeur inconnue) retour à « auto »."""
    if politique in POLITIQUES or (politique in ids_routes and politique != "pont"):
        return politique
    return "auto"
