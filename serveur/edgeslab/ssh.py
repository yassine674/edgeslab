# Liaison PC -> appareils par SSH : le PC n'ouvre aucun port, il appelle les appareils sur le
# port SSH qu'ils ont déjà (22), comme un `ssh jetson@…`.
#
# - Le PC a sa propre clé (donnees/ssh/), créée au premier lancement.
# - Chaque appareil est reconnu par l'empreinte de sa clé d'hôte SSH, acceptée une fois à
#   l'ajout (comme au premier `ssh`) puis exigée à chaque connexion : un faux appareil à la
#   même adresse est refusé.
# - Sur l'appareil, la clé du PC est bridée (voir ligne_autorisee) : elle ne peut lancer que
#   « edgeslab-agent ssh », sans terminal, et ne peut ouvrir que le partage d'écran local.
import asyncio
import re
import socket
from pathlib import Path

import asyncssh

PORTS_ECRAN = (5900, 5901, 5917)
DELAI_CONNEXION_S = 8


class ErreurSSH(Exception):
    def __init__(self, message, code="ssh"):
        super().__init__(message)
        self.code = code


# --- clé du PC ---------------------------------------------------------------------------------
def cle_pc(dossier: Path):
    """Clé SSH du PC (ed25519), créée une seule fois. Renvoie (clé privée, clé publique OpenSSH)."""
    dossier = Path(dossier) / "ssh"
    chemin = dossier / "edgeslab_ed25519"
    if not chemin.exists():
        dossier.mkdir(parents=True, exist_ok=True, mode=0o700)
        cle = asyncssh.generate_private_key("ssh-ed25519", comment=f"edgeslab@{socket.gethostname()}")
        chemin.touch(mode=0o600)
        cle.write_private_key(str(chemin))
    cle = asyncssh.read_private_key(str(chemin))
    return cle, cle.export_public_key("openssh").decode().strip()


def empreinte(cle_publique: str):
    """Empreinte SHA256 d'une clé publique OpenSSH, comme l'affiche `ssh` (SHA256:…)."""
    return asyncssh.import_public_key(cle_publique).get_fingerprint("sha256")


def ligne_autorisee(cle_publique: str, agent: str, version_ssh: str = ""):
    """Ligne de ~/.ssh/authorized_keys qui bride la clé du PC à l'agent EdgesLab."""
    ouvertures = ",".join(f'permitopen="127.0.0.1:{p}"' for p in PORTS_ECRAN)
    m = re.search(r"OpenSSH_(\d+)\.(\d+)", version_ssh or "")
    if not m or (int(m[1]), int(m[2])) >= (7, 2):
        options = f"restrict,port-forwarding,{ouvertures}"
    else:   # OpenSSH trop ancien pour « restrict » : même effet, option par option
        options = f"no-pty,no-agent-forwarding,no-X11-forwarding,{ouvertures}"
    return f'{options},command="{agent} ssh" {cle_publique}'


# --- connexions ----------------------------------------------------------------------------------
def _hotes_connus(cle_hote: str | None):
    if not cle_hote:
        return None
    return ([asyncssh.import_public_key(cle_hote)], [], [])


async def cle_hote(hote: str, port: int = 22, tunnel=None):
    """Lit la clé d'hôte SSH de l'appareil, sans se connecter (pour la montrer à l'ajout)."""
    try:
        cle = await asyncio.wait_for(
            asyncssh.get_server_host_key(hote, port, tunnel=tunnel,
                                         server_host_key_algs=["ssh-ed25519", "ecdsa-sha2-nistp256", "rsa-sha2-512",
                                                               "rsa-sha2-256"]),
            timeout=DELAI_CONNEXION_S)
    except (OSError, asyncio.TimeoutError, asyncssh.Error) as e:
        raise ErreurSSH(f"pas de SSH à {hote}:{port} ({_message(e)})", "injoignable") from e
    if cle is None:
        raise ErreurSSH(f"{hote}:{port} n'a pas présenté de clé SSH", "injoignable")
    return cle.export_public_key("openssh").decode().strip()


async def connecter(hote, port, utilisateur, cle_hote_attendue, cle_client=None, mot_de_passe=None, tunnel=None):
    """Connexion SSH qui exige la clé d'hôte retenue. Lève ErreurSSH avec un code clair."""
    try:
        return await asyncio.wait_for(asyncssh.connect(
            hote, port, username=utilisateur, known_hosts=_hotes_connus(cle_hote_attendue),
            client_keys=[cle_client] if cle_client else None, password=mot_de_passe,
            agent_path=None, tunnel=tunnel, keepalive_interval=15, keepalive_count_max=3,
            preferred_auth=("publickey", "password", "keyboard-interactive") if mot_de_passe else ("publickey",),
        ), timeout=DELAI_CONNEXION_S * 2)
    except asyncssh.HostKeyNotVerifiable as e:
        raise ErreurSSH("l'empreinte SSH de l'appareil a changé : ce n'est peut-être pas le même appareil",
                        "empreinte") from e
    except asyncssh.PermissionDenied as e:
        raise ErreurSSH("accès refusé (utilisateur, mot de passe ou clé)", "refuse") from e
    except (OSError, asyncio.TimeoutError, asyncssh.Error) as e:
        raise ErreurSSH(f"connexion impossible à {hote}:{port} ({_message(e)})", "injoignable") from e


def _message(e):
    return str(e) or type(e).__name__


# --- trouver les appareils sur le réseau local (mDNS, comme les imprimantes) ---------------------
# Les annonces mDNS arrivent en multicast : le pare-feu d'Ubuntu (ufw) les laisse passer par
# défaut, il n'y a donc aucun port à ouvrir sur le PC.
SERVICES_MDNS = ("_ssh._tcp.local.", "_sftp-ssh._tcp.local.", "_workstation._tcp.local.", "_device-info._tcp.local.")


async def chercher_appareils(duree=2.5):
    """Machines qui s'annoncent sur le réseau local -> [{nom, hote, adresses, ssh}]."""
    from zeroconf import ServiceStateChange
    from zeroconf.asyncio import AsyncServiceBrowser, AsyncServiceInfo, AsyncZeroconf

    trouves, noms = {}, []

    def changement(zeroconf, service_type, name, state_change):
        if state_change is ServiceStateChange.Added:
            noms.append((service_type, name))

    azc = AsyncZeroconf()
    try:
        navigateur = AsyncServiceBrowser(azc.zeroconf, list(SERVICES_MDNS), handlers=[changement])
        await asyncio.sleep(duree)
        await navigateur.async_cancel()
        for type_, nom in noms:
            try:
                info = AsyncServiceInfo(type_, nom)
                if not await info.async_request(azc.zeroconf, 1500):
                    continue
            except Exception:        # noqa: BLE001 : une annonce mal formée d'un appareil du réseau ne doit pas tout casser
                continue
            adresses = [a for a in info.parsed_addresses() if ":" not in a]
            if not adresses:
                continue
            hote = (info.server or "").rstrip(".")
            cle = hote or adresses[0]
            e = trouves.setdefault(cle, {"nom": nom.split(".")[0].split(" [")[0], "hote": hote,
                                         "adresses": [], "ssh": None})
            for a in adresses:
                if a not in e["adresses"]:
                    e["adresses"].append(a)
            if type_ in ("_ssh._tcp.local.", "_sftp-ssh._tcp.local."):
                e["ssh"] = info.port
    finally:
        await azc.async_close()
    return sorted(trouves.values(), key=lambda e: e["nom"].lower())


# annonces utiles au radar : ce que les ordinateurs, téléphones, téléviseurs et imprimantes disent d'eux-mêmes
SERVICES_RADAR = SERVICES_MDNS + ("_airplay._tcp.local.", "_companion-link._tcp.local.", "_smb._tcp.local.", "_googlecast._tcp.local.",
                                  "_http._tcp.local.", "_ipp._tcp.local.", "_printer._tcp.local.", "_raop._tcp.local.",
                                  "_hap._tcp.local.", "_spotify-connect._tcp.local.", "_afpovertcp._tcp.local.", "_sleep-proxy._udp.local.")


async def chercher_annonces(duree=2.0):
    """Toutes les annonces mDNS utiles -> [{noms: [nom du service, nom d'hôte], adresses: [...], types: [...]}], lues en parallèle."""
    from zeroconf import ServiceStateChange
    from zeroconf.asyncio import AsyncServiceBrowser, AsyncServiceInfo, AsyncZeroconf

    vus = []

    def changement(zeroconf, service_type, name, state_change):
        if state_change is ServiceStateChange.Added:
            vus.append((service_type, name))

    azc = AsyncZeroconf()
    trouves = {}
    try:
        navigateur = AsyncServiceBrowser(azc.zeroconf, list(SERVICES_RADAR), handlers=[changement])
        await asyncio.sleep(duree)
        await navigateur.async_cancel()
        verrou = asyncio.Semaphore(16)

        async def lire(type_, nom):
            async with verrou:
                try:
                    info = AsyncServiceInfo(type_, nom)
                    return type_, nom, info if await info.async_request(azc.zeroconf, 1200) else None
                except Exception:    # noqa: BLE001 : annonce mal formée (BadTypeInNameException...) : on l'ignore
                    return type_, nom, None

        for type_, nom, info in await asyncio.gather(*(lire(t, n) for t, n in vus)):
            if not info:
                continue
            adresses = [a for a in info.parsed_addresses() if ":" not in a]
            if not adresses:
                continue
            hote = (info.server or "").rstrip(".")
            instance = nom.split(".")[0].split(" [")[0]
            e = trouves.setdefault(hote or adresses[0], {"noms": [], "adresses": [], "types": []})
            for n in (instance, hote):
                if n and n not in e["noms"]:
                    e["noms"].append(n)
            for a in adresses:
                if a not in e["adresses"]:
                    e["adresses"].append(a)
            t = type_.split(".")[0].lstrip("_")
            if t not in e["types"]:
                e["types"].append(t)
    finally:
        await azc.async_close()
    return list(trouves.values())


async def resoudre(hote: str):
    """Adresse IPv4 d'un nom ; les noms en .local sont résolus par mDNS (absent du conteneur)."""
    if not hote.endswith(".local"):
        try:
            infos = await asyncio.get_running_loop().getaddrinfo(hote, None, family=socket.AF_INET)
            return infos[0][4][0]
        except OSError:
            return None
    from zeroconf import AddressResolverIPv4
    from zeroconf.asyncio import AsyncZeroconf
    azc = AsyncZeroconf()
    try:
        r = AddressResolverIPv4(hote.rstrip(".") + ".")
        if await r.async_request(azc.zeroconf, 2500):
            adresses = r.parsed_addresses()
            return adresses[0] if adresses else None
    finally:
        await azc.async_close()
    return None
