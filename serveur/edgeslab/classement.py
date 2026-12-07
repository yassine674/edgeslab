# Classement et fusion des appareils vus par le radar.
#
# - fabricant : famille du fabricant d'après le début de l'adresse MAC (donnees/oui.tsv, généré par scripts/generer_oui.py).
# - classer   : catégorie d'un appareil. Le NOM prime sur la MAC : un « MacBook Air » à adresse MAC aléatoire est un ordinateur.
# - fusionner : un même appareil vu par plusieurs adresses (réseau local, Tailscale, à travers un relais) devient UNE ligne
#               avec toutes ses routes. On relie par adresse MAC, par nom, ou par une adresse d'un appareil déjà ajouté.
import ipaddress
import re
from functools import lru_cache
from pathlib import Path

CATEGORIES = ("edge", "serveur", "ordinateur", "reseau", "multimedia", "objet", "autre", "telephone")
ORDRE = {c: i for i, c in enumerate(CATEGORIES)}
TAILSCALE = ipaddress.ip_network("100.64.0.0/10")
FAMILLES_EDGE = {"Raspberry Pi", "NVIDIA", "Hardkernel", "Orange Pi", "Pine64", "FriendlyElec"}
FAMILLES_TELEPHONE = {"Xiaomi", "OnePlus", "OPPO", "vivo", "realme", "Honor", "Motorola", "Nokia"}
FAMILLES_ORDINATEUR = {"Intel", "Dell", "HP", "Lenovo", "ASUS", "Acer", "Microsoft", "MSI", "Gigabyte", "Lite-On", "AzureWave"}
FAMILLES_RESEAU = {"TP-Link", "Netgear", "Cisco", "Ubiquiti", "Zyxel", "D-Link", "MikroTik", "Sagemcom", "Technicolor", "ZTE",
                   "Linksys", "AVM", "Arris", "Askey"}
FAMILLES_OBJET = {"Espressif", "Tuya", "Shelly", "Sonoff", "Amazon", "Hikvision", "Dahua", "Canon", "Brother", "Epson"}
FAMILLES_MULTIMEDIA = {"Sony", "LG", "TCL", "Roku"}
FAMILLES_SERVEUR = {"Synology", "QNAP", "Supermicro", "VMware", "VirtualBox"}

NOM_EDGE = re.compile(r"jetson|\bnano\b|orin|xavier|raspberry|raspi|\brpi\b|^pi\d?\b|[-_ ]pi\d?\b|nvidia|beaglebone|rock ?pi|orange ?pi|odroid|banana ?pi|edgeslab", re.I)
NOM_TELEPHONE = re.compile(r"iphone|ipad|android|galaxy|pixel|redmi|xiaomi|oneplus|oppo|realme|huawei|honor|\bsm-[a-z]\d|poco", re.I)
NOM_ORDINATEUR = re.compile(r"macbook|imac|mac ?mini|mac ?studio|mac ?pro|laptop|desktop|portable|elitebook|thinkpad|latitude|inspiron|"
                            r"\bxps\b|surface|workstation|windows|\bwin-|ubuntu|debian|fedora|manjaro|\bpc\b|[-_ ]pc\b|^pc[-_ ]|notebook|probook|zenbook|vivobook|ideapad", re.I)
NOM_SERVEUR = re.compile(r"server|serveur|\bnas\b|synology|qnap|proxmox|esxi|docker|vps|nextcloud|plex|homeassistant|home-assistant", re.I)
NOM_RESEAU = re.compile(r"router|routeur|gateway|\bbox\b|livebox|freebox|bbox|\bap\b|access ?point|switch|repeater|extender|mesh|modem", re.I)
NOM_MULTIMEDIA = re.compile(r"\btv\b|roku|chromecast|bravia|webos|tizen|appletv|apple-tv|shield|firestick|echo|sonos|\bcast\b|soundbar", re.I)
NOM_OBJET = re.compile(r"printer|imprimante|camera|\bcam\b|esp[-_]?\d|tasmota|shelly|sonoff|thermostat|ampoule|bulb|hue", re.I)
SSDP_RESEAU = re.compile(r"router|gateway|igd|miniupnp|wireless|\bap\b", re.I)
SSDP_MULTIMEDIA = re.compile(r"roku|samsung|tizen|webos|lg|sony|dlna|chromecast|cast|tv|media", re.I)


@lru_cache(maxsize=1)
def _table():
    t = {}
    try:
        for ligne in (Path(__file__).parent / "donnees" / "oui.tsv").read_text().splitlines():
            p, _, famille = ligne.partition("\t")
            if famille:
                t[p] = famille
    except OSError:
        pass
    return t


def mac_aleatoire(mac):
    try:
        return bool(mac and int(mac[:2], 16) & 0x02)
    except ValueError:
        return False


def fabricant(mac):
    """Famille du fabricant ('Apple', 'Raspberry Pi'...), 'aléatoire' pour une MAC privée (téléphones et portables récents), ou None."""
    if not mac or len(mac) < 8:
        return None
    mac = mac.lower()
    if mac_aleatoire(mac):
        return "aléatoire"
    return _table().get(mac[:8].replace(":", ""))


def est_tailscale(ip):
    try:
        return ipaddress.ip_address(ip) in TAILSCALE
    except ValueError:
        return False


def nom_normalise(nom):
    """'MacBook-Air-de-Yassine.local' -> 'macbook-air-de-yassine' ; None si ce n'est pas un vrai nom (vide, adresse IP)."""
    if not nom:
        return None
    n = str(nom).strip().lower()
    for fin in (".local", ".lan", ".home", ".localdomain", ".box", ".fritz.box"):
        if n.endswith(fin):
            n = n[: -len(fin)]
    n = n.split(".")[0] if re.search(r"[a-z]", n) and "." in n else n
    n = re.sub(r"\s+", "-", n)
    if len(n) < 3 or re.fullmatch(r"[\d.\-]+", n):
        return None
    return n


# noms trop courants pour dire « c'est la même machine » (plusieurs téléphones s'appellent « iPhone »)
GENERIQUES = {"iphone", "ipad", "android", "galaxy", "localhost", "unknown", "inconnu", "upnp", "router", "gateway", "box",
              "windows", "pc", "laptop", "desktop", "raspberrypi", "ubuntu", "debian", "linux", "mac", "macbook"}


def cle_nom(nom):
    """Nom normalisé utilisable pour relier deux vues d'une même machine, ou None s'il est trop courant."""
    n = nom_normalise(nom)
    return n if n and n not in GENERIQUES else None


def classer(h):
    """-> (catégorie, raison courte). h : {nom, noms, ports, mac, fabricant, ssdp, edgeslab, sources}."""
    noms = " ".join([h.get("nom") or "", *(h.get("noms") or [])])
    fam = h.get("fabricant") or fabricant(h.get("mac"))
    ports = set(h.get("ports") or ())
    ssdp = h.get("ssdp") or ""
    if h.get("edgeslab") or 47120 in ports:
        return "edge", "se présente comme un appareil EdgesLab"
    if fam in FAMILLES_EDGE:
        return "edge", f"fabricant {fam}"
    if noms and NOM_EDGE.search(noms):
        return "edge", "le nom évoque une carte edge"
    # le nom prime sur la MAC
    if noms and NOM_TELEPHONE.search(noms):
        return "telephone", "le nom évoque un téléphone"
    if noms and NOM_ORDINATEUR.search(noms):
        return "ordinateur", "le nom évoque un ordinateur"
    if noms and NOM_SERVEUR.search(noms):
        return "serveur", "le nom évoque un serveur"
    if noms and NOM_RESEAU.search(noms):
        return "reseau", "le nom évoque un équipement réseau"
    if noms and NOM_MULTIMEDIA.search(noms):
        return "multimedia", "le nom évoque un appareil multimédia"
    if noms and NOM_OBJET.search(noms):
        return "objet", "le nom évoque un objet connecté"
    if fam in FAMILLES_SERVEUR:
        return "serveur", f"fabricant {fam}"
    if fam in FAMILLES_RESEAU or (ssdp and SSDP_RESEAU.search(ssdp)):
        return "reseau", f"fabricant {fam}" if fam in FAMILLES_RESEAU else "annonce UPnP d'un routeur"
    if fam in FAMILLES_MULTIMEDIA or (ssdp and SSDP_MULTIMEDIA.search(ssdp)):
        return "multimedia", f"fabricant {fam}" if fam in FAMILLES_MULTIMEDIA else "annonce UPnP multimédia"
    if fam in FAMILLES_OBJET:
        return "objet", f"fabricant {fam}"
    if fam in FAMILLES_ORDINATEUR or 445 in ports or h.get("netbios"):
        return "ordinateur", f"fabricant {fam}" if fam in FAMILLES_ORDINATEUR else "partage Windows (SMB / NetBIOS)"
    if fam in FAMILLES_TELEPHONE:
        return "telephone", f"fabricant {fam}"
    if 22 in ports and ports & {80, 443, 8080, 8000}:
        return "serveur", "SSH et un service web"
    if 22 in ports:
        return "serveur", "SSH ouvert (carte Linux ou serveur)"
    if fam == "Apple":
        return "telephone", "fabricant Apple (iPhone, iPad ou Mac sans nom)"
    if fam == "Samsung":
        return "telephone", "fabricant Samsung (téléphone ou téléviseur)"
    if fam == "Huawei":
        return "reseau" if ports & {80, 443, 53} else "telephone", "fabricant Huawei"
    if fam == "Google":
        return "objet", "fabricant Google"
    if fam == "aléatoire":
        return "telephone", "adresse MAC aléatoire (téléphone ou portable récent)"
    if ports & {80, 443, 8080, 8000}:
        return "autre", "service web"
    return "autre", "aucun indice"


def _cles(h):
    k = []
    if h.get("mac"):
        k.append("mac:" + h["mac"].lower())
    for n in [h.get("nom"), *(h.get("noms") or [])]:
        nn = cle_nom(n)
        if nn:
            k.append("nom:" + nn)
    return k


def adresses_connues(appareils):
    """Appareils déjà ajoutés -> {adresse: id} (une adresse partagée par plusieurs appareils, comme un pont Docker, est ignorée)
    et {nom normalisé: id}."""
    par_adresse, compte, par_nom = {}, {}, {}
    for a in appareils:
        liste = [(a.get("connexion") or {}).get("hote")] + list(((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []))
        for ip in {x for x in liste if x and x != "pont"}:
            compte[ip] = compte.get(ip, 0) + 1
            par_adresse[ip] = a["id"]
        for n in (a.get("nom"), (a.get("materiel") or {}).get("hote")):
            nn = cle_nom(n)
            if nn:
                par_nom[nn] = a["id"]
    return {ip: i for ip, i in par_adresse.items() if compte[ip] == 1}, par_nom


def _type_adresse(ip, via):
    if via:
        return "relais"
    return "tailscale" if est_tailscale(ip) else "local"


def fusionner(hotes, appareils=()):
    """hotes : lignes brutes du radar (une par adresse et par point de vue). -> liste d'appareils, une ligne chacun :
    {cle, nom, categorie, raison, fabricant, adresses: [{adresse, via, type}], ports, sources, ssh, edgeslab, deja_ajoute}."""
    par_adresse, par_nom = adresses_connues(appareils)
    parent = list(range(len(hotes)))

    def racine(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    vus = {}
    for i, h in enumerate(hotes):
        cles = _cles(h)
        if h["adresse"] in par_adresse:
            cles.append("connu:" + par_adresse[h["adresse"]])
        for n in [h.get("nom"), *(h.get("noms") or [])]:
            nn = cle_nom(n)
            if nn and nn in par_nom:
                cles.append("connu:" + par_nom[nn])
        for c in cles:
            if c in vus:
                parent[racine(i)] = racine(vus[c])
            else:
                vus[c] = i
    groupes = {}
    for i, h in enumerate(hotes):
        groupes.setdefault(racine(i), []).append(h)
    sortie = []
    for membres in groupes.values():
        adresses, ports, sources, noms, macs = [], set(), [], [], []
        edgeslab = ssdp = None
        netbios = False
        for h in membres:
            via = h.get("via")
            if not any(x["adresse"] == h["adresse"] and (x["via"] or {}).get("id") == (via or {}).get("id") for x in adresses):
                adresses.append({"adresse": h["adresse"], "via": via, "type": _type_adresse(h["adresse"], via)})
            ports.update(h.get("ports") or [])
            sources += [s for s in h.get("sources") or [] if s not in sources]
            for n in [h.get("nom"), *(h.get("noms") or [])]:
                if n and n not in noms:
                    noms.append(n)
            if h.get("mac") and h["mac"] not in macs:
                macs.append(h["mac"])
            edgeslab = edgeslab or h.get("edgeslab")
            ssdp = ssdp or h.get("ssdp")
            netbios = netbios or bool(h.get("netbios"))
        # un vrai nom d'abord (pas une adresse IP), le plus long en premier : « MacBook Air de Yassine » avant « macbook-air »
        vrais = sorted([n for n in noms if nom_normalise(n)], key=lambda n: (-len(n)))
        nom = vrais[0] if vrais else None
        fam = next((fabricant(m) for m in macs if fabricant(m) and fabricant(m) != "aléatoire"), None) or (fabricant(macs[0]) if macs else None)
        h = {"nom": nom, "noms": noms, "ports": sorted(ports), "mac": macs[0] if macs else None, "fabricant": fam, "ssdp": ssdp,
             "edgeslab": edgeslab, "netbios": netbios}
        cat, raison = classer(h)
        connu = next((c[len("connu:"):] for m in membres for c in _cles_connu(m, par_adresse, par_nom)), None)
        # directes d'abord (réseau local), puis Tailscale, puis à travers un relais
        adresses.sort(key=lambda x: ({"local": 0, "tailscale": 1, "relais": 2}[x["type"]], _ordre_ip(x["adresse"])))
        sortie.append({"cle": (macs[0] if macs else None) or (nom_normalise(nom) if nom else None) or adresses[0]["adresse"],
                       "nom": nom, "categorie": cat, "raison": raison, "fabricant": fam, "adresses": adresses, "ports": sorted(ports),
                       "sources": sources, "ssh": 22 in ports, "edgeslab": edgeslab, "deja_ajoute": connu, "mac": macs[0] if macs else None})
    sortie.sort(key=lambda a: (ORDRE[a["categorie"]], 0 if a["edgeslab"] else 1, (a["nom"] or "zzz").lower(), _ordre_ip(a["adresses"][0]["adresse"])))
    return sortie


def _cles_connu(h, par_adresse, par_nom):
    r = []
    if h["adresse"] in par_adresse:
        r.append("connu:" + par_adresse[h["adresse"]])
    for n in [h.get("nom"), *(h.get("noms") or [])]:
        nn = cle_nom(n)
        if nn and nn in par_nom:
            r.append("connu:" + par_nom[nn])
    return r


def _ordre_ip(ip):
    try:
        return int(ipaddress.ip_address(ip))
    except ValueError:
        return 0
