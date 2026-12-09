# Ce que le PC a déjà de configuré, détecté seul : l'utilisateur n'a rien à saisir pour que l'application le sache.
# Tailscale : l'interface « tailscale0 » du PC porte une adresse 100.64.0.0/10 quand le PC est dans un tailnet (le
# conteneur est en réseau « host », il voit les interfaces du PC). La clé d'API Tailscale, elle, est facultative : elle
# sert seulement à lister le tailnet et à créer des clés d'ajout.
import fcntl
import ipaddress
import socket
import struct

from . import iroh as I
from . import routes as R

SIOCGIFADDR = 0x8915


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
        if ip and R.est_tailscale(ip):
            return {"actif": True, "ip": ip, "interface": nom}
    return {"actif": False, "ip": None, "interface": None}


def etat(empreinte_ssh, jeton_hf, jeton_tailscale, appareils):
    """Résumé du PC pour l'interface. `appareils` : états des edges (pour dire combien sont dans le tailnet)."""
    ts = tailscale_local()
    edges_ts = [a["nom"] for a in appareils if (a.get("connexion") or {}).get("route") == "tailscale"
                or ((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []) and any(
                    R.est_tailscale(x) for x in ((a.get("materiel") or {}).get("reseau") or {}).get("adresses", []))]
    return {
        "tailscale": {**ts, "cle_api": bool(jeton_tailscale), "edges": edges_ts},
        "iroh": {"installe": I.binaire() is not None},
        "ssh": {"empreinte": empreinte_ssh},
        "huggingface": {"jeton": bool(jeton_hf)},
    }
