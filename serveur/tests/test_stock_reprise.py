# un téléchargement coupé reprend tout seul là où il s'est arrêté
import httpx

from edgeslab.stock import Stock
from edgeslab.stockage import Stockage


class Contexte:
    async def progression(self, *a, **k):
        pass

    async def evenement(self, *a, **k):
        pass


class Coupe(httpx.AsyncByteStream):
    async def __aiter__(self):
        yield b"x" * (1 << 20)
        raise httpx.RemoteProtocolError("peer closed connection")


async def test_reprise_apres_une_coupure_et_partiel_trop_long(tmp_path):
    entier = b"x" * (1 << 20) + b"fin"
    demandes = []

    def serveur(requete):
        plage = requete.headers.get("Range")
        demandes.append(plage)
        if not plage:
            return httpx.Response(200, stream=Coupe())
        debut = int(plage[6:-1])
        if debut >= len(entier):
            return httpx.Response(416)
        return httpx.Response(206, content=entier[debut:])

    s = Stock(tmp_path, Stockage(tmp_path / "t.db"))
    s.PAUSES = (0,)
    s._http = httpx.AsyncClient(transport=httpx.MockTransport(serveur))
    cible = tmp_path / "m.gguf"
    await s._telecharger_fichier("https://exemple/m.gguf", cible, Contexte(), 0, len(entier))
    assert cible.read_bytes() == entier and demandes == [None, f"bytes={1 << 20}-"]

    autre = tmp_path / "n.gguf"
    (tmp_path / "n.gguf.partiel").write_bytes(b"y" * (len(entier) + 5))
    s._http = httpx.AsyncClient(transport=httpx.MockTransport(
        lambda r: httpx.Response(416) if r.headers.get("Range") else httpx.Response(200, content=entier)))
    await s._telecharger_fichier("https://exemple/n.gguf", autre, Contexte(), 0, len(entier))
    assert autre.read_bytes() == entier
