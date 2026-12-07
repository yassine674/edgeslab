# appairage par code : côté PC de « edgeslab-agent appairer » (agent/appairage.go).
#
# Le PC se connecte à l'appareil (port 47120, ouvert sur l'appareil pendant 10 minutes seulement ;
# rien n'est ouvert sur le PC). SPAKE2 : la même clé de session n'apparaît des deux côtés que si le
# code est le même, et le code ne circule jamais. L'appareil donne alors, chiffrés, son utilisateur et
# sa clé d'hôte SSH ; le PC donne sa clé publique. Ensuite tout passe par SSH.
import asyncio
import hashlib
import hmac
import ipaddress
import json
import os

from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from spake2 import SPAKE2_Symmetric

PORT = 47120
IDENTITE = b"edgeslab-appairage-1"
INTERFACES_IGNOREES = ("lo", "docker", "br-", "veth", "virbr", "tailscale", "wg", "tun")


class ErreurAppairage(Exception):
    def __init__(self, message, code="appairage"):
        super().__init__(message)
        self.code = code


def _sous_cle(cle, etiquette):
    return hmac.new(cle, etiquette.encode(), hashlib.sha256).digest()


def _sceller(cle, objet):
    nonce = os.urandom(12)
    return (nonce + ChaCha20Poly1305(_sous_cle(cle, "chiffrement")).encrypt(nonce, json.dumps(objet).encode(), None)).hex()


def _ouvrir(cle, texte):
    brut = bytes.fromhex(texte)
    return json.loads(ChaCha20Poly1305(_sous_cle(cle, "chiffrement")).decrypt(brut[:12], brut[12:], None))


def normaliser_code(code):
    return "".join(c for c in (code or "").upper() if c.isalnum())


async def _echanger(lecteur, ecrivain, message, delai=30):
    ecrivain.write(json.dumps(message).encode() + b"\n")
    await ecrivain.drain()
    ligne = await asyncio.wait_for(lecteur.readline(), delai)
    if not ligne:
        raise ErreurAppairage("l'appareil a fermé la connexion : relancez « appairer » dessus", "ferme")
    return json.loads(ligne)


async def appairer(adresse, code, cle_publique, port=PORT, tunnel=None):
    """-> {utilisateur, cle_hote, port, nom} ; l'appareil a alors autorisé la clé du PC.
    tunnel : connexion SSH vers un appareil relais, quand l'appareil à appairer n'est visible que de lui."""
    code = normaliser_code(code)
    if len(code) != 5:
        raise ErreurAppairage("le code fait 5 caractères", "code")
    try:
        ouverture = tunnel.open_connection(adresse, port) if tunnel else asyncio.open_connection(adresse, port)
        lecteur, ecrivain = await asyncio.wait_for(ouverture, 8)
    except (OSError, asyncio.TimeoutError) as e:
        raise ErreurAppairage(f"pas d'appairage en cours à {adresse} : lancez « edgeslab-agent appairer » sur l'appareil",
                              "injoignable") from e
    try:
        s = SPAKE2_Symmetric(code.encode(), idSymmetric=IDENTITE)
        r = await _echanger(lecteur, ecrivain, {"type": "pake", "a": s.start().hex()})
        cle = s.finish(bytes.fromhex(r["b"]))
        r = await _echanger(lecteur, ecrivain, {"preuve": _sous_cle(cle, "preuve-pc").hex()})
        if r.get("erreur") or not hmac.compare_digest(bytes.fromhex(r.get("preuve", "")), _sous_cle(cle, "preuve-edge")):
            raise ErreurAppairage("code incorrect : relancez « appairer » sur l'appareil pour un nouveau code", "code")
        appareil = _ouvrir(cle, r["donnees"])
        r = await _echanger(lecteur, ecrivain, {"donnees": _sceller(cle, {"cle_pc": cle_publique})})
        if not r.get("ok"):
            raise ErreurAppairage(r.get("erreur") or "l'appareil a refusé la clé du PC")
        if not appareil.get("cle_hote"):
            raise ErreurAppairage("SSH n'est pas installé sur l'appareil (sudo apt install openssh-server)", "ssh")
        return appareil
    except (ValueError, KeyError) as e:
        raise ErreurAppairage("réponse d'appairage illisible", "protocole") from e
    finally:
        ecrivain.close()


async def _presenter(adresse, delai=0.8):
    try:
        lecteur, ecrivain = await asyncio.wait_for(asyncio.open_connection(adresse, PORT), delai)
    except (OSError, asyncio.TimeoutError):
        return None
    try:
        r = await _echanger(lecteur, ecrivain, {"type": "bonjour"}, delai=3)
        return {**r, "adresse": adresse} if r.get("edgeslab") else None
    except (ErreurAppairage, OSError, ValueError, asyncio.TimeoutError):
        return None
    finally:
        ecrivain.close()


def adresses_locales():
    """Réseaux locaux du PC (au plus le /24 autour de chaque adresse, interfaces virtuelles exclues)."""
    import ifaddr
    voisines = set()
    for carte in ifaddr.get_adapters():
        if carte.nice_name.startswith(INTERFACES_IGNOREES):
            continue
        for ip in carte.ips:
            if not ip.is_IPv4:
                continue
            a = ipaddress.ip_address(ip.ip)
            if a.is_loopback or a.is_link_local or not a.is_private:
                continue
            reseau = ipaddress.ip_network(f"{a}/{max(24, ip.network_prefix)}", strict=False)
            voisines.update(str(h) for h in reseau.hosts() if h != a)
    return voisines


async def radar(autres=()):
    """Appareils en attente d'appairage : le /24 du PC, plus les adresses déjà vues en mDNS."""
    cibles = adresses_locales() | set(autres)
    verrou = asyncio.Semaphore(128)

    async def une(a):
        async with verrou:
            return await _presenter(a)

    trouves = [r for r in await asyncio.gather(*(une(a) for a in sorted(cibles))) if r]
    return sorted(trouves, key=lambda r: r.get("nom") or "")
