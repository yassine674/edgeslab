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
import shutil
import socket

from . import appairage as AP
from . import classement as C
from . import ssh as S
from .appareils import ErreurAppareil, commande_json

journal = logging.getLogger("edgeslab.radar")

PORTS_SIMPLES = (AP.PORT, 22)
PORTS_PROFONDS = (AP.PORT, 22, 80, 443, 445, 5900, 8080, 8000, 53, 1883)
DELAI_PORT = 0.45

fabricant = C.fabricant      # famille du fabricant d'après la MAC (voir classement.py)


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


# --- scan ultime : méthodes en plus, sans droits administrateur -------------------------------------------------
# Le Wi-Fi de certains lieux (école) bloque des connexions TCP ou isole les clients. On multiplie donc les façons de
# faire répondre un appareil : ping (ICMP), datagramme UDP (force le noyau à apprendre l'adresse MAC dans sa table ARP),
# SSDP/UPnP (téléviseurs, imprimantes, box) et NetBIOS (nom de la machine). Si le réseau isole les clients, rien de tout
# cela ne peut voir les autres appareils depuis le PC : seuls les edges branchés ailleurs les voient.
SSDP = ("239.255.255.250", 1900)
NBSTAT = b"\xa2\x48\x00\x00\x00\x01\x00\x00\x00\x00\x00\x00" + b"\x20" + b"CK" + b"A" * 30 + b"\x00\x00\x21\x00\x01"   # requête NBSTAT


async def _ping(ip):
    """True si `ping` reçoit une réponse. Le binaire ping du système n'a pas besoin de droits particuliers."""
    exe = shutil.which("ping")
    if not exe:
        return False
    try:
        p = await asyncio.create_subprocess_exec(exe, "-c", "1", "-W", "1", ip, stdout=asyncio.subprocess.DEVNULL,
                                                 stderr=asyncio.subprocess.DEVNULL)
        return await asyncio.wait_for(p.wait(), 3) == 0
    except (OSError, asyncio.TimeoutError):
        return False


def _remplir_arp(cibles):
    """Un datagramme UDP vers chaque adresse : le noyau demande l'adresse MAC (ARP) avant de l'envoyer."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setblocking(False)
        for ip in cibles:
            try:
                sock.sendto(b"\0", (ip, 9))
            except OSError:
                pass


async def _ssdp(attente=2.0):
    """{ip: texte} des appareils qui répondent à une recherche UPnP (multicast)."""
    trouves = {}
    boucle = asyncio.get_running_loop()

    class Proto(asyncio.DatagramProtocol):
        def datagram_received(self, data, addr):
            lignes = data.decode("latin-1", "replace").splitlines()
            serveur = next((l.split(":", 1)[1].strip() for l in lignes if l.lower().startswith("server:")), "")
            trouves[addr[0]] = serveur or "UPnP"

    try:
        transport, _ = await boucle.create_datagram_endpoint(Proto, local_addr=("0.0.0.0", 0), family=socket.AF_INET)
    except OSError:
        return trouves
    requete = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 1\r\nST: ssdp:all\r\n\r\n").encode()
    try:
        transport.sendto(requete, SSDP)
        await asyncio.sleep(attente)
    except OSError:
        pass
    finally:
        transport.close()
    return trouves


async def _netbios(ip, delai=0.7):
    """Nom NetBIOS de la machine (Windows, Samba, certaines box), ou None."""
    boucle = asyncio.get_running_loop()
    futur = boucle.create_future()

    class Proto(asyncio.DatagramProtocol):
        def datagram_received(self, data, addr):
            if not futur.done():
                futur.set_result(data)

    try:
        transport, _ = await boucle.create_datagram_endpoint(Proto, remote_addr=(ip, 137))
    except OSError:
        return None
    try:
        transport.sendto(NBSTAT)
        data = await asyncio.wait_for(futur, delai)
    except (asyncio.TimeoutError, OSError):
        return None
    finally:
        transport.close()
    if len(data) > 57 and data[56] > 0:
        return data[57:72].decode("latin-1", "replace").strip() or None
    return None


async def _nom_dns(ip, delai=1.0):
    """Nom donné par le DNS inverse (la box ou le routeur connaît souvent le nom DHCP de la machine), ou None."""
    try:
        nom = await asyncio.wait_for(asyncio.get_running_loop().run_in_executor(None, socket.gethostbyaddr, ip), delai)
    except (OSError, asyncio.TimeoutError, UnicodeError):
        return None
    n = (nom[0] or "").strip()
    return n if n and n != ip else None


async def noms_des_vivants(ips, netbios_deja=None):
    """({ip: nom DNS}, {ip: nom NetBIOS}) pour les adresses qui répondent."""
    verrou = asyncio.Semaphore(48)

    async def dns(ip):
        async with verrou:
            return ip, await _nom_dns(ip)

    async def nb(ip):
        async with verrou:
            return ip, await _netbios(ip)

    ips = sorted(ips)
    resultats_dns = await asyncio.gather(*(dns(i) for i in ips))
    resultats_nb = [] if netbios_deja is not None else await asyncio.gather(*(nb(i) for i in ips))
    return {i: n for i, n in resultats_dns if n}, netbios_deja if netbios_deja is not None else {i: n for i, n in resultats_nb if n}


async def sondes_ultimes(cibles):
    """-> ({ip: nom NetBIOS}, {ip: SSDP}, {ip qui répondent au ping})."""
    cibles = sorted(cibles)
    _remplir_arp(cibles)
    verrou = asyncio.Semaphore(64)

    async def ping(ip):
        async with verrou:
            return ip, await _ping(ip)

    async def nb(ip):
        async with verrou:
            return ip, await _netbios(ip)

    ssdp, pings, noms = await asyncio.gather(_ssdp(), asyncio.gather(*(ping(i) for i in cibles)), asyncio.gather(*(nb(i) for i in cibles)))
    return {ip: n for ip, n in noms if n}, ssdp, {ip for ip, ok in pings if ok}


async def balayer_pc(profond=False, mdns=(), ultime=False):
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
    # noms : annonces mDNS (nom du service et nom d'hôte), puis DNS inverse et NetBIOS ; le texte UPnP sert au classement, pas de nom
    noms, sources_extra, ssdp, netbios, types_mdns = {}, {}, {}, {}, {}
    for t in mdns:
        for ip in t["adresses"]:
            noms.setdefault(ip, [])
            noms[ip] += [n for n in (t.get("noms") or [t.get("nom"), t.get("hote")]) if n and n not in noms[ip]]
            types_mdns.setdefault(ip, []).extend(x for x in t.get("types", []) if x not in types_mdns.get(ip, []))
            sources_extra.setdefault(ip, []).append("mdns")
    if ultime:
        netbios, ssdp, pings = await sondes_ultimes(cibles)
        for ip, mac in macs_arp().items():          # l'ARP vient d'être rempli par les datagrammes UDP
            if ip in cibles:
                vus.setdefault(ip, {"adresse": ip, "ports": [], "vivant": True})["mac"] = mac
        for ip in pings | set(ssdp) | set(netbios):
            vus.setdefault(ip, {"adresse": ip, "ports": [], "vivant": True})["vivant"] = True
        for ip in pings:
            sources_extra.setdefault(ip, []).append("ping")
    elif profond:
        ssdp = await _ssdp(1.5)
        for ip in ssdp:
            vus.setdefault(ip, {"adresse": ip, "ports": [], "vivant": True})["vivant"] = True
    if profond:
        vivants = [ip for ip, h in vus.items() if h["vivant"]]
        dns, netbios = await noms_des_vivants(vivants, netbios if ultime else None)
        for ip, n in dns.items():
            noms.setdefault(ip, []).append(n)
            sources_extra.setdefault(ip, []).append("dns")
        for ip, n in netbios.items():
            noms.setdefault(ip, []).append(n)
            if "netbios" not in sources_extra.get(ip, []):
                sources_extra.setdefault(ip, []).append("netbios")
        for ip in ssdp:
            sources_extra.setdefault(ip, []).append("ssdp")
    resultat = []
    for h in vus.values():
        if not h["vivant"]:
            continue
        h["ports"].sort()
        if AP.PORT in h["ports"]:
            h["edgeslab"] = await AP._presenter(h["adresse"])
        liste = [n for n in noms.get(h["adresse"], []) if n]
        if liste:
            h["noms"] = liste
            h["nom"] = max(liste, key=lambda n: (bool(C.nom_normalise(n)), len(n)))
        if h["adresse"] in ssdp:
            h["ssdp"] = ssdp[h["adresse"]]
        if h["adresse"] in netbios:
            h["netbios"] = True
        if types_mdns.get(h["adresse"]):
            h["mdns"] = types_mdns[h["adresse"]]
        if sources_extra.get(h["adresse"]):
            h["sources"] = sources_extra[h["adresse"]]
        resultat.append(h)
    return resultat


def _interessant(h, profond):
    """Le balayage simple ne montre que ce qu'on peut ajouter : appareil EdgesLab à appairer, machine SSH, annonce mDNS."""
    return (profond or h.get("edgeslab") or 22 in h.get("ports", ()) or h.get("nom")
            or C.fabricant(h.get("mac")) in C.FAMILLES_EDGE)      # une carte Raspberry ou NVIDIA se voit même sans SSH ni nom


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


async def etat_funnel(accueil):
    """L'accueil du PC (Tailscale Funnel) est-il joignable de l'extérieur ? -> {ok, detail, conseil}. Ne modifie rien."""
    import httpx
    url = (accueil.reglages or {}).get("url") if accueil else None
    if not url:
        return {"ok": False, "detail": "aucune adresse publique enregistrée", "conseil": "Ajouter un appareil > Commande : collez l'adresse Funnel (sudo tailscale funnel --bg 8485 sur le PC)."}
    try:
        async with httpx.AsyncClient(timeout=5) as c:
            r = await c.get(f"{url}/c/sondage")
        if r.status_code in (200, 404):
            return {"ok": True, "detail": "l'adresse publique répond"}
        return {"ok": False, "detail": f"l'adresse publique répond avec une erreur ({r.status_code})", "conseil": "Relancez « sudo tailscale funnel --bg 8485 » sur le PC."}
    except Exception:  # noqa: BLE001
        return {"ok": False, "detail": "l'adresse publique ne répond pas", "conseil": "Relancez « sudo tailscale funnel --bg 8485 » sur le PC, puis vérifiez que Tailscale est connecté."}


async def radar(concentrateur, stockage, profond=False, ultime=False, accueil=None, relayer=True):
    """{hotes: [...], relais: [{id, nom, ok, erreur?}], funnel?} : le PC et chaque appareil joint balayent leurs réseaux en parallèle.
    ultime : ajoute ping, UDP (ARP), SSDP, NetBIOS sur le PC, et vérifie l'accueil Funnel."""
    profond = profond or ultime
    try:
        mdns = await (S.chercher_annonces(1.8) if profond else S.chercher_appareils(1.5))
    except OSError:
        mdns = []
    ids = sorted(concentrateur.liens) if relayer else []
    # un relais lent ne doit jamais bloquer ce que le PC voit : délai par relais (simple 15 s, profond 45 s)
    delai_relais = 45 if profond else 15

    async def relais_borne(i):
        try:
            return await asyncio.wait_for(_par_relais(concentrateur, i, profond), delai_relais)
        except asyncio.TimeoutError:
            raise RuntimeError(f"pas de réponse après {delai_relais} s") from None
    taches = [balayer_pc(profond, mdns, ultime)] + [relais_borne(i) for i in ids]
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
    hotes.sort(key=lambda h: ({"edge_attente": 0, "ssh": 1, "autre": 2}[h["type"]], h["via"] is not None, C._ordre_ip(h["adresse"])))
    funnel = await etat_funnel(accueil) if ultime else None
    # une ligne par appareil réel : toutes ses adresses (local, Tailscale, relais) réunies, classé par catégorie
    appareils = C.fusionner(hotes, stockage.appareils())
    return {"hotes": hotes, "appareils": appareils, "relais": relais, "profond": profond, "ultime": ultime, "funnel": funnel}
