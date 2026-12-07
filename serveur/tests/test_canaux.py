# sessions SSH refusées (« open failed ») réessayées, et moteur choisi tout seul à la connexion
import asyncio

import asyncssh
import pytest

from edgeslab import appareils as A
from edgeslab import installation as I
from edgeslab.stockage import Stockage


def refus():
    return asyncssh.ChannelOpenError(asyncssh.OPEN_CONNECT_FAILED, "open failed")


async def test_une_session_refusee_est_reessayee_puis_donne_un_message_clair():
    essais = []

    async def deux_refus():
        essais.append(1)
        if len(essais) < 3:
            raise refus()
        return "ok"
    assert await A.reessayer(deux_refus, pauses=(0, 0, 0)) == "ok" and len(essais) == 3

    async def toujours():
        raise refus()
    with pytest.raises(A.ErreurAppareil) as e:
        await A.reessayer(toujours, pauses=(0,))
    assert "refuse une nouvelle session" in str(e.value)


async def test_pas_plus_de_six_commandes_a_la_fois_sur_une_liaison():
    class Conn:
        actives = pointe = 0

        async def run(self, *a, **k):
            Conn.actives += 1
            Conn.pointe = max(Conn.pointe, Conn.actives)
            await asyncio.sleep(0.01)
            Conn.actives -= 1
            return type("R", (), {"exit_status": 0, "stdout": b"", "stderr": b""})()
    c = Conn()
    await asyncio.gather(*(A.commande(c, "x") for _ in range(20)))
    assert Conn.pointe == A.MAX_CANAUX


class Conc:
    def __init__(self):
        self.liens = {"jet": type("L", (), {"conn": object()})()}
        self.evenements = type("E", (), {"publier": lambda *a, **k: None})()

    def etat(self, id_):
        return {}


async def test_le_moteur_deja_sur_l_appareil_est_repris_a_la_connexion(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    materiel = {"os": "linux", "architecture": "arm64", "glibc": "2.31", "gpu": {"cuda": "10.2", "nom": "tegra"},
                "jetson": True, "moteurs": {}}
    options = [{"variante": "jetson-cuda10-b5050", "acceleration": "cuda", "titre": "t", "possible": True, "recommande": True, "compat": None}]
    monkeypatch.setattr(I.MO, "options", lambda m: options)
    st.enregistrer_appareil("jet", nom="nano", statut="approuve", materiel={**materiel, "moteurs": {"jetson-cuda10-b5050": "/x"}})
    demandes = []

    async def faux(conn, demande, **k):
        demandes.append(demande)
        return {"ok": True, "sortie": "v", "peripheriques": "CUDA0"}
    monkeypatch.setattr(I, "commande_json", faux)
    inst = I.Installations(Conc(), st, None, tmp_path, "cle")
    await inst.assurer_moteur("jet", None)
    assert demandes == ["moteur-verifier jetson-cuda10-b5050"]
    assert st.appareil("jet")["moteur"]["ok"] and st.appareil("jet")["moteur"]["variante"] == "jetson-cuda10-b5050"
    await inst.assurer_moteur("jet", None)          # déjà choisi : plus rien
    assert len(demandes) == 1


async def test_sans_moteur_sur_l_appareil_celui_conseille_est_installe(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("jet", nom="nano", statut="approuve", materiel={"moteurs": {}})
    monkeypatch.setattr(I.MO, "options", lambda m: [{"variante": "ubuntu-arm64", "possible": True, "recommande": True}])
    lancees = []
    taches = type("T", (), {"lancer": lambda self, type_, f, **k: lancees.append((type_, k))})()
    inst = I.Installations(Conc(), st, None, tmp_path, "cle")
    await inst.assurer_moteur("jet", taches)
    assert lancees == [("moteur", {"appareil": "jet"})]
