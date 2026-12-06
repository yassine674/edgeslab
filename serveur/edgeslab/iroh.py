# Route iroh côté PC : on lance « dumbpipe connect-tcp » (n0-computer), qui ouvre un port local relié, à travers un
# tunnel iroh chiffré, au SSH de l'appareil. Le PC se connecte ensuite à ce port local comme à n'importe quel SSH :
# même clé du PC, même vérification de l'empreinte de l'appareil que sur les autres routes.
import asyncio
import os
import shutil
import socket
from pathlib import Path

CANDIDATS = ("/opt/dumbpipe/dumbpipe",)


class IrohIndisponible(OSError):
    pass


def binaire():
    """Chemin de dumbpipe sur le PC, ou None."""
    if p := os.environ.get("EDGESLAB_DUMBPIPE"):
        return p if Path(p).is_file() else None
    for c in CANDIDATS:
        if Path(c).is_file():
            return c
    return shutil.which("dumbpipe")


def _port_libre():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Tunnel:
    """Un processus dumbpipe et son port local ; close() l'arrête (même interface qu'un serveur de pont)."""

    def __init__(self, processus, port):
        self.processus = processus
        self.port = port

    def close(self):
        if self.processus.returncode is None:
            try:
                self.processus.terminate()
            except ProcessLookupError:
                pass
        asyncio.ensure_future(self._attendre())

    async def _attendre(self):
        try:
            await asyncio.wait_for(self.processus.wait(), 3)
        except asyncio.TimeoutError:
            try:
                self.processus.kill()
            except ProcessLookupError:
                pass


async def ouvrir(ticket, delai=6):
    """Lance le tunnel vers `ticket` et attend que son port local réponde. Renvoie un Tunnel."""
    exe = binaire()
    if not exe:
        raise IrohIndisponible("dumbpipe n'est pas installé sur le PC (route iroh indisponible)")
    port = _port_libre()
    p = await asyncio.create_subprocess_exec(
        exe, "connect-tcp", "--addr", f"127.0.0.1:{port}", ticket,
        stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
    t = Tunnel(p, port)
    fin = asyncio.get_running_loop().time() + delai
    while asyncio.get_running_loop().time() < fin:
        if p.returncode is not None:
            raise IrohIndisponible("le tunnel iroh s'est arrêté (ticket invalide ?)")
        try:
            _, w = await asyncio.open_connection("127.0.0.1", port)
            w.close()
            return t
        except OSError:
            await asyncio.sleep(0.1)
    t.close()
    raise IrohIndisponible("le tunnel iroh ne démarre pas")
