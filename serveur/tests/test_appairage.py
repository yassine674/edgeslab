import asyncio

import pytest
from spake2 import SPAKE2_Symmetric

from edgeslab import appairage as A


async def faux_edge(code, journal):
    async def servir(r, w):
        import json
        m = json.loads(await r.readline())
        if m.get("type") == "bonjour":
            w.write(b'{"edgeslab":true,"nom":"pi"}\n')
            return await w.drain()
        s = SPAKE2_Symmetric(code.encode(), idSymmetric=A.IDENTITE)
        w.write(json.dumps({"b": s.start().hex()}).encode() + b"\n")
        k = s.finish(bytes.fromhex(m["a"]))
        m = json.loads(await r.readline())
        if bytes.fromhex(m["preuve"]) != A._sous_cle(k, "preuve-pc"):
            w.write(b'{"erreur":"code incorrect"}\n')
            return await w.drain()
        d = A._sceller(k, {"utilisateur": "pi", "cle_hote": "ssh-ed25519 AAAA", "port": 22})
        w.write(json.dumps({"preuve": A._sous_cle(k, "preuve-edge").hex(), "donnees": d}).encode() + b"\n")
        journal.append(A._ouvrir(k, json.loads(await r.readline())["donnees"])["cle_pc"])
        w.write(b'{"ok":true}\n')
        await w.drain()
    async def fermer(r, w):
        try:
            await servir(r, w)
        finally:
            w.close()
    srv = await asyncio.start_server(fermer, "127.0.0.1", 0)
    return srv, srv.sockets[0].getsockname()[1]


@pytest.mark.asyncio
async def test_appairage_bon_et_mauvais_code():
    journal = []
    srv, port = await faux_edge("K7M2Q", journal)
    async with srv:
        a = await A.appairer("127.0.0.1", " k7m2q ", "ssh-ed25519 PC", port)
        assert a["utilisateur"] == "pi" and journal == ["ssh-ed25519 PC"]
        with pytest.raises(A.ErreurAppairage) as e:
            await A.appairer("127.0.0.1", "AAAAA", "ssh-ed25519 PC", port)
        assert e.value.code == "code" and len(journal) == 1


@pytest.mark.asyncio
async def test_code_trop_court_et_injoignable():
    with pytest.raises(A.ErreurAppairage):
        await A.appairer("127.0.0.1", "AB", "k")
    with pytest.raises(A.ErreurAppairage) as e:
        await A.appairer("127.0.0.1", "ABCDE", "k", port=1)
    assert e.value.code == "injoignable"
