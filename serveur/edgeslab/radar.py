# Radar : tous les appareils qu'EdgesLab peut voir, à partir du PC et à travers chaque appareil déjà joint.
#
# Un appareil branché derrière un autre (une Pi en RJ45 sur une Jetson, un autre Wi-Fi) n'est pas visible du PC :
# on demande donc à chaque edge joint de balayer SES réseaux (commande « radar » de l'agent) et on montre ce qu'il voit,
# marqué « via <edge> ». L'ajout passe alors par la route « via » (routes.py), puis le moteur de routes bascule vers un
# chemin plus direct quand il existe (réseau local, iroh, Tailscale, pont).
#
# Rien n'est modifié sur le réseau : on tente seulement d'ouvrir des connexions TCP. Un appareil est vu s'il accepte la
# connexion, la refuse (il répond), ou si le noyau a appris son adresse MAC en essayant de le joindre (table ARP) ;
# ce dernier cas, dans le balayage profond, montre aussi les téléphones et téléviseurs qui ignorent tous les ports.
import asyncio
import errno
import ipaddress
import logging

from . import appairage as AP
from . import ssh as S
from .appareils import ErreurAppareil, commande_json

journal = logging.getLogger("edgeslab.radar")

PORTS_SIMPLES = (AP.PORT, 22)
PORTS_PROFONDS = (AP.PORT, 22, 80, 443, 445, 5900, 8080, 8000, 53, 1883)
DELAI_PORT = 0.45

# fabricants reconnus par le début de l'adresse MAC : une liste courte et sûre, pas une base complète
FABRICANTS = {
    "b8:27:eb": "Raspberry Pi", "dc:a6:32": "Raspberry Pi", "e4:5f:01": "Raspberry Pi", "d8:3a:dd": "Raspberry Pi",
    "2c:cf:67": "Raspberry Pi", "28:cd:c1": "Raspberry Pi",
    "00:04:4b": "NVIDIA", "48:b0:2d": "NVIDIA", "3c:6d:66": "NVIDIA",
}


def fabricant(mac):
    if not mac or len(mac) < 8:
        return None
    mac = mac.lower()
    if mac[:8] in FABRICANTS:
        return FABRICANTS[mac[:8]]
    try:
        if int(mac[:2], 16) & 0x02:
            return "adresse aléatoire (téléphone ou ordinateur portable probable)"
    except ValueError:
        pass
    return None


def type_probable(h):
    if h.get("edgeslab"):
        return "edge_attente"
    if 22 in h.get("ports", ()):
        return "ssh"
    return "autre"


def macs_arp():
    """adresse -> MAC de la table ARP du PC (vide si le système n'a pas /proc/net/arp)."""
    try:
        lignes = open("/proc/net/arp").read().splitlines()[1:]
    except OSError:
        return {}
    r = {}
    for ligne in lignes:
        c = ligne.split()
        if len(c) >= 6 and c[2] != "0x0" and c[3] != "00:00:00:00:00:00":
            r[c[0]] = c[3]
    return r


async def _essayer(ip, port):
    """(ouvert, vivant) : vivant = la connexion a abouti ou a été refusée, donc quelqu'un répond."""
    try:
        _, ecrivain = await asyncio.wait_for(asyncio.open_connection(ip, port), DELAI_PORT)
    except ConnectionRefusedError:
        return False, True
    except (OSError, asyncio.TimeoutError) as e:
        return False, isinstance(e, OSError) and getattr(e, "errno", None) == errno.ECONNREFUSED
    ecrivain.close()
    return True, True


async def balayer_pc(profond=False, mdns=()):
    """Hôtes vus depuis le PC. Simple : appareils EdgesLab à appairer et machines SSH. Profond : tout ce qui répond."""
    cibles = AP.adresses_locales()
    ports = PORTS_PROFONDS if profond else PORTS_SIMPLES
    verrou = asyncio.Semaphore(400)
    vus = {}

    async def une(ip, port):
        async with verrou:
            return ip, port, await _essayer(ip, port)

    for ip, port, (ouvert, vivant) in await asyncio.gather(*(une(ip, p) for ip in cibles for p in ports)):
        h = vus.setdefault(ip, {"adresse": ip, "ports": [], "vivant": False})
        h["vivant"] = h["vivant"] or vivant
        if ouvert:
            h["ports"].append(port)
    for ip, mac in macs_arp().items():
        if ip in cibles:
            h = vus.setdefault(ip, {"adresse": ip, "ports": [], "vivant": True})
            h["mac"] = mac
    noms = {a: t["nom"] for t in mdns for a in t["adresses"]}
    resultat = []
    for h in vus.values():
        if not h["vivant"]:
            continue
        h["ports"].sort()
        if AP.PORT in h["ports"]:
            h["edgeslab"] = await AP._presenter(h["adresse"])
        if h["adresse"] in noms:
            h["nom"] = noms[h["adresse"]]
        resultat.append(h)
    return resultat


def _interessant(h, profond):
    """Le balayage simple ne montre que ce qu'on peut ajouter : appareil EdgesLab à appairer, machine SSH, annonce mDNS."""
    return profond or h.get("edgeslab") or 22 in h.get("ports", ()) or h.get("nom")


def adresses_propres():
    import ifaddr
    r = set()
    for carte in ifaddr.get_adapters():
        for ip in carte.ips:
            if ip.is_IPv4:
                r.add(ip.ip)
    return r


def _reseau24(adresse):
    return ipaddress.ip_network(f"{adresse}/24", strict=False)


def _meme_reseau(adresses_a, adresses_b):
    return any(_reseau24(a) == _reseau24(b) for a in adresses_a for b in adresses_b)


def connus(stockage):
    """adresse -> nom de l'appareil déjà ajouté, d'après l'adresse d'ajout et celles qu'il annonce."""
    r = {}
    for a in stockage.appareils():
        for ip in [(a.get("connexion") or {}).get("hote")] + list(((a.get("materiel") or {}).get("reseau") or {}).get("adresses", [])):
            if ip:
                r[ip] = a["nom"]
    return r


async def _par_relais(concentrateur, id_, profond):
    lien = concentrateur.liens.get(id_)
    rep = await commande_json(lien.conn, "radar profond" if profond else "radar", delai=60)
    return rep.get("hotes") or []


async def radar(concentrateur, stockage, profond=False):
    """{hotes: [...], relais: [{id, nom, ok, erreur?}]} : le PC et chaque appareil joint balayent leurs réseaux en parallèle."""
    try:
        mdns = await S.chercher_appareils(1.5)
    except OSError:
        mdns = []
    ids = sorted(concentrateur.liens)
    taches = [balayer_pc(profond, mdns)] + [_par_relais(concentrateur, i, profond) for i in ids]
    sorties = await asyncio.gather(*taches, return_exceptions=True)
    depuis_pc = sorties[0] if not isinstance(sorties[0], BaseException) else []
    if isinstance(sorties[0], BaseException):
        journal.warning("balayage du PC impossible : %s", sorties[0])
    propres_pc = adresses_propres()
    deja = connus(stockage)
    hotes, relais = [], []
    vus_pc = {h["adresse"]: h for h in depuis_pc}
    for h in depuis_pc:
        if _interessant(h, profond):
            hotes.append({**h, "via": None})
    for id_, sortie in zip(ids, sorties[1:]):
        e = stockage.appareil(id_) or {}
        nom = e.get("nom") or id_
        if isinstance(sortie, BaseException):
            relais.append({"id": id_, "nom": nom, "ok": False, "erreur": str(sortie) or type(sortie).__name__})
            continue
        relais.append({"id": id_, "nom": nom, "ok": True, "vus": len(sortie)})
        adresses_relais = list(((e.get("materiel") or {}).get("reseau") or {}).get("adresses", []))
        sur_le_meme_reseau = _meme_reseau(adresses_relais, propres_pc)
        for h in sortie:
            ip = h.get("adresse")
            if not ip or ip in propres_pc and sur_le_meme_reseau:
                continue
            doublon = vus_pc.get(ip)
            if doublon and ((h.get("mac") and doublon.get("mac") and h["mac"] == doublon["mac"]) or sur_le_meme_reseau):
                continue        # le PC le voit déjà directement : pas besoin de passer par un relais
            if ip in deja and deja[ip] == nom:
                continue        # le relais voit sa propre adresse ou un appareil qu'on connaît déjà par lui
            if _interessant(h, profond):
                hotes.append({**h, "via": {"id": id_, "nom": nom}})
    for h in hotes:
        h["fabricant"] = fabricant(h.get("mac"))
        h["type"] = type_probable(h)
        h["deja_ajoute"] = deja.get(h["adresse"]) if not h["via"] else None
        h.pop("vivant", None)
    hotes.sort(key=lambda h: ({"edge_attente": 0, "ssh": 1, "autre": 2}[h["type"]], h["via"] is not None, tuple(int(x) for x in h["adresse"].split("."))))
    return {"hotes": hotes, "relais": relais, "profond": profond}
