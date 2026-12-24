# Ce que le PC a déjà de configuré, détecté seul : l'utilisateur n'a rien à saisir pour que l'application le sache.
# Tailscale : l'interface « tailscale0 » du PC porte une adresse 100.64.0.0/10 quand le PC est dans un tailnet (le
# conteneur est en réseau « host », il voit les interfaces du PC). La clé d'API Tailscale, elle, est facultative : elle
# sert seulement à lister le tailnet et à créer des clés d'ajout.
import fcntl
import ipaddress
import os
import socket
import struct
import time

from . import iroh as I


def _est_tailscale(ip):
    from .routes import est_tailscale        # routes importe ce module : import tardif pour éviter la boucle
    return est_tailscale(ip)


SIOCGIFADDR = 0x8915
SIOCGIFNETMASK = 0x891B


def adresse_interface(nom):
    """Adresse IPv4 d'une interface réseau, ou None."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            r = fcntl.ioctl(s.fileno(), SIOCGIFADDR, struct.pack("256s", nom[:15].encode()))
        except OSError:
            return None
    return socket.inet_ntoa(r[20:24])


def tailscale_local():
    """{actif, ip, interface} : le PC est-il dans un tailnet ? Cherche une interface qui porte une adresse Tailscale."""
    try:
        noms = [n for _, n in socket.if_nameindex()]
    except OSError:
        noms = []
    for nom in sorted(noms, key=lambda n: n != "tailscale0"):
        ip = adresse_interface(nom)
        if ip and _est_tailscale(ip):
            return {"actif": True, "ip": ip, "interface": nom}
    return {"actif": False, "ip": None, "interface": None}


def etat(empreinte_ssh, jeton_hf, jeton_tailscale, appareils):
    """Résumé du PC pour l'interface. `appareils` : états des edges (pour dire combien sont dans le tailnet)."""
    ts = tailscale_local()
    edges_ts = [a["nom"] for a in appareils if (a.get("connexion") or {}).get("route") == "tailscale"
                or ((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []) and any(
                    _est_tailscale(x) for x in ((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []))]
    return {
        "tailscale": {**ts, "cle_api": bool(jeton_tailscale), "edges": edges_ts},
        "iroh": {"installe": I.binaire() is not None},
        "ssh": {"empreinte": empreinte_ssh},
        "huggingface": {"jeton": bool(jeton_hf)},
    }


# --- câble branché directement entre le PC et un edge --------------------------------------------------------------
# Un câble direct n'a pas de routeur au milieu : l'interface filaire du PC n'a donc pas de passerelle par défaut, et
# l'adresse de l'edge est dans son sous-réseau (169.254.x.x, ou 10.42.0.x quand le PC partage sa connexion). On le
# reconnaît par l'interface (« enx... »), pas par une adresse à saisir. C'est une déduction : un PC branché à un
# commutateur sans passerelle serait pris pour un câble direct, ce qui reste exact (aucun routeur entre les deux).
VIRTUELLES = ("docker", "veth", "br-", "virbr", "lxc", "cni", "flannel", "vmnet", "lo")


def type_interface(racine, nom):
    """"wifi" | "ethernet" | "usb" | "tunnel" | "" (virtuelle) : même règle que l'agent (materiel.go)."""
    if nom.startswith(VIRTUELLES):
        return ""
    if nom.startswith(("tailscale", "tun", "wg", "zt")):
        return "tunnel"
    base = os.path.join(racine, nom)
    if os.path.exists(os.path.join(base, "wireless")) or os.path.exists(os.path.join(base, "phy80211")):
        return "wifi"
    device = os.path.join(base, "device")
    if os.path.islink(device):
        return "usb" if "usb" in os.readlink(device) else "ethernet"
    return "ethernet" if os.path.exists(device) else ""


def _masque(nom):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            r = fcntl.ioctl(s.fileno(), SIOCGIFNETMASK, struct.pack("256s", nom[:15].encode()))
        except OSError:
            return None
    return socket.inet_ntoa(r[20:24])


def _interfaces_avec_passerelle(chemin="/proc/net/route"):
    try:
        lignes = open(chemin).read().splitlines()[1:]
    except OSError:
        return set()
    return {c[0] for c in (l.split() for l in lignes) if len(c) > 1 and c[1] == "00000000"}


_cache = {"t": 0.0, "valeur": []}
_cache_adresses = {"t": -60.0, "valeur": frozenset()}


def adresses_pc(chemin="/proc/net/fib_trie"):
    """Toutes les adresses IPv4 du PC, interfaces virtuelles comprises (Docker, VPN) : une adresse annoncée par un
    appareil qui est aussi celle du PC ne mène pas à l'appareil (gardé 10 s en mémoire)."""
    if time.monotonic() - _cache_adresses["t"] < 10 and chemin == "/proc/net/fib_trie":
        return _cache_adresses["valeur"]
    adresses, precedente = set(), None
    try:
        for ligne in open(chemin):
            ligne = ligne.strip()
            if ligne.startswith("|--"):
                precedente = ligne[3:].strip()
            elif "/32 host LOCAL" in ligne and precedente:
                adresses.add(precedente)
    except OSError:
        pass
    valeur = frozenset(adresses)
    if chemin == "/proc/net/fib_trie":
        _cache_adresses.update(t=time.monotonic(), valeur=valeur)
    return valeur


def cables_pc(racine="/sys/class/net"):
    """Interfaces filaires du PC (Ethernet, USB) où un câble est branché, qu'elles aient une adresse IPv4 ou non : un
    câble direct sans DHCP n'en a pas, mais l'IPv6 de lien local (fe80::) y passe toujours."""
    liste = []
    try:
        noms = sorted(os.listdir(racine))
    except OSError:
        return liste
    for nom in noms:
        t = type_interface(racine, nom)
        if t not in ("ethernet", "usb"):
            continue
        try:
            branche = open(os.path.join(racine, nom, "carrier")).read().strip() == "1"
        except OSError:
            branche = False
        if branche:
            liste.append({"nom": nom, "type": t})
    return liste


def interfaces_pc(racine="/sys/class/net"):
    """Interfaces physiques du PC avec lien actif : [{nom, type, adresse, reseau, passerelle}] (gardé 10 s en mémoire)."""
    if time.monotonic() - _cache["t"] < 10 and racine == "/sys/class/net":
        return _cache["valeur"]
    avec = _interfaces_avec_passerelle()
    liste = []
    try:
        noms = sorted(os.listdir(racine))
    except OSError:
        noms = []
    for nom in noms:
        t = type_interface(racine, nom)
        try:
            actif = open(os.path.join(racine, nom, "operstate")).read().strip() in ("up", "unknown")
        except OSError:
            actif = False
        ip, masque = adresse_interface(nom), _masque(nom)
        if not t or not actif or not ip or not masque:
            continue
        try:
            reseau = str(ipaddress.ip_network(f"{ip}/{masque}", strict=False))
        except ValueError:
            continue
        liste.append({"nom": nom, "type": t, "adresse": ip, "reseau": reseau, "passerelle": nom in avec})
    if racine == "/sys/class/net":
        _cache.update(t=time.monotonic(), valeur=liste)
    return liste


def cable_vers(ip, interfaces):
    """Nom de l'interface du PC qui relie directement l'adresse `ip` (câble sans routeur), ou None."""
    try:
        cible = ipaddress.ip_address(ip)
    except ValueError:
        return None
    for i in interfaces:
        if i["type"] in ("ethernet", "usb") and not i["passerelle"] and cible in ipaddress.ip_network(i["reseau"]) \
                and str(cible) != i["adresse"]:
            return i["nom"]
    return None
