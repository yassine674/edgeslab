# groupes d'edges en mode « répartir » : classement des edges, reprise si l'un tombe, API des groupes
import asyncio

import pytest
from fastapi.testclient import TestClient

from edgeslab import app as A
from edgeslab import repartiteur as RT
from edgeslab.appareils import ErreurAppareil
from edgeslab.execution import Execution
from edgeslab.stockage import Stockage


def c(id_, file=0, charge=True, vitesse=10.0, en_ligne=True, tient=True, aide=False):
    return {"id": id_, "nom": id_, "en_ligne": en_ligne, "tient": tient, "aide": aide, "charge": charge, "file": file, "vitesse": vitesse}


def ordre(cands, forcer=None):
    return [x["id"] for x in RT.classer(cands, forcer) if not x["exclu"]]


def test_file_la_plus_courte_puis_vitesse():
    assert ordre([c("a", file=2), c("b", file=0), c("c", file=1)]) == ["b", "c", "a"]
    assert ordre([c("lent", vitesse=4), c("vite", vitesse=12)]) == ["vite", "lent"]


def test_charger_le_modele_coute_une_requete_d_attente():
    # a a le modèle mais une requête devant ; b est libre sans modèle : même coût, le plus rapide gagne
    assert ordre([c("a", file=1, vitesse=5), c("b", file=0, charge=False, vitesse=20)]) == ["b", "a"]
    # avec deux requêtes devant a, b (même sans modèle) passe devant quelle que soit la vitesse
    assert ordre([c("a", file=2, vitesse=50), c("b", file=0, charge=False, vitesse=5)]) == ["b", "a"]
    assert ordre([c("a", file=0, vitesse=5), c("b", file=0, charge=False, vitesse=50)]) == ["a", "b"]


def test_exclus_et_raisons():
    r = RT.classer([c("off", en_ligne=False), c("petit", tient=False), c("aide", aide=True), c("ok")])
    assert [x["id"] for x in r][0] == "ok" and all(x["exclu"] for x in r[1:]) and r[0]["rang"] == 0
    raisons = {x["id"]: x["exclu"] for x in r if x["exclu"]}
    assert "hors ligne" in raisons["off"] and "mémoire" in raisons["petit"] and "découpé" in raisons["aide"]


def test_forcer_un_edge_utilisable_seulement():
    assert ordre([c("a"), c("b", file=3)], forcer="b") == ["b", "a"]
    assert ordre([c("a"), c("b", en_ligne=False)], forcer="b") == ["a"]


def test_valider_groupe():
    connus = {"a", "b", "c"}
    assert RT.valider({"nom": " Salon ", "membres": ["a", "b"]}, connus) == {"nom": "Salon", "mode": "repartir", "membres": ["a", "b"]}
    for faux in ({"nom": "", "membres": ["a", "b"]}, {"nom": "x", "membres": ["a"]}, {"nom": "x", "membres": ["a", "a"]},
                 {"nom": "x", "membres": ["a", "z"]}, {"nom": "x", "mode": "decouper", "membres": ["a", "b"]}):
        with pytest.raises(RT.ErreurGroupe):
            RT.valider(faux, connus)


# --- Execution : choix de l'edge, files, reprise -------------------------------------------------------------

class FauxLien:
    def __init__(self, charge):
        self.moteur = {"etat": "pret", "modele": "m"} if charge else {"etat": "arret"}


class FauxC:
    def __init__(self, ids, charges=()):
        self.liens = {i: FauxLien(i in charges) for i in ids}
        self.activites = {}

    def etat(self, i):
        return {"id": i, "nom": i.upper(), "en_ligne": True, "acceleration": "cpu", "fiche": {"bande_passante_go_s": 20}, "rendement": 0.5}

    def definir_activite(self, *_a):
        pass


class FausseTaches:
    def __init__(self):
        self.tous = []

    def lancer(self, type_, travail, **kw):
        self.travail, self.kw = travail, kw
        self.tous.append(travail)
        return "t1"


class Ctx:
    id = "t1"

    def __init__(self):
        self.evts = []

    async def evenement(self, e):
        self.evts.append(e)


@pytest.fixture
def banc(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "t.db")
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", "taille_octets": 10 ** 9, "format": "Q4_K_M", "fichiers": ["m"]})
    for i in ("a", "b"):
        st.enregistrer_appareil(i, nom=i, statut="approuve", connexion={"hote": "x"})
    st.enregistrer_groupe("g", "Salon", "repartir", ["a", "b"])
    taches = FausseTaches()
    ex = Execution(st, FauxC(["a", "b"], charges=["a", "b"]), None, taches)
    monkeypatch.setattr(ex, "reglages_complets", lambda *_a: {})
    return ex, st, taches


def faire(banc, monkeypatch, comportement):
    ex, st, taches = banc
    appels = []

    async def demarrer(ctx, appareil, modele_id, reglages):
        return {"reglages": reglages, "chargement_s": None}

    async def generer(appareil, corps, morceau, discussion=None, sur_lecture=None):
        appels.append(appareil)
        await comportement(appareil, morceau)
        return {"texte": "ok", "raisonnement": "", "mesures": {}}
    monkeypatch.setattr(ex, "demarrer", demarrer)
    monkeypatch.setattr(ex, "generer", generer)
    d = st.creer_discussion("a", "m", {"groupe": "g"})
    ex.lancer_reponse(d, "bonjour")
    ctx = Ctx()
    resultat = asyncio.run(taches.travail(ctx))
    return ex, st, d, appels, ctx, resultat


def test_requete_vers_l_edge_le_moins_charge(banc, monkeypatch):
    ex, st, _ = banc
    ex.file["a"] = 2

    async def ok(appareil, morceau):
        pass
    _, _, d, appels, ctx, res = faire(banc, monkeypatch, ok)
    assert appels == ["b"] and st.discussion(d)["appareil"] == "b"
    assert st.discussion(d)["messages"][-1]["mesures"]["appareil"] == {"id": "b", "nom": "B"}     # la réponse dit quel edge l'a écrite
    assert {"type": "appareil", "id": "b", "nom": "B", "reprise": False} in ctx.evts
    assert ex.file == {"a": 2, "b": 0}                      # la file de b est revenue à 0 une fois la réponse finie


def test_reprise_sur_l_autre_edge_si_le_premier_tombe_avant_le_premier_token(banc, monkeypatch):
    async def panne_a(appareil, morceau):
        if appareil == "a":
            raise ErreurAppareil("hors ligne", "hors_ligne")
    ex, st, d, appels, ctx, res = faire(banc, monkeypatch, panne_a)
    assert appels == ["a", "b"] and st.discussion(d)["appareil"] == "b"
    assert any(e.get("reprise") for e in ctx.evts if e["type"] == "appareil")
    assert ex.file == {"a": 0, "b": 0}


def test_pas_de_reprise_une_fois_du_texte_affiche(banc, monkeypatch):
    async def coupe(appareil, morceau):
        await morceau("Bon", "")
        raise ErreurAppareil("hors ligne", "hors_ligne")
    with pytest.raises(ErreurAppareil):
        faire(banc, monkeypatch, coupe)
    # le texte déjà écrit reste dans la discussion (une réponse en streaming peut durer une heure)
    _, st, _ = banc
    dernier = st.discussion(st.discussions()[0]["id"])["messages"][-1]
    assert dernier["role"] == "assistant" and dernier["contenu"] == "Bon"
    assert "hors ligne" in dernier["mesures"]["interrompu"] and dernier["mesures"]["appareil"]["id"] == "a"


def test_aucun_edge_utilisable(banc, monkeypatch):
    ex, st, taches = banc

    def refuse(*_a):
        raise ErreurAppareil("trop gros", "trop_gros")
    monkeypatch.setattr(ex, "reglages_complets", refuse)
    d = st.creer_discussion("a", "m", {"groupe": "g"})
    with pytest.raises(ErreurAppareil):
        ex.lancer_reponse(d, "bonjour")
    assert st.discussion(d)["messages"] == []               # rien n'est enregistré si personne ne peut répondre


# --- API -------------------------------------------------------------------------------------------------------

def test_api_groupes(tmp_path, monkeypatch):
    st = Stockage(tmp_path / "g.db")
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", "taille_octets": 10 ** 9, "format": "Q4_K_M", "fichiers": ["m"]})
    for i in ("a", "b", "c"):
        st.enregistrer_appareil(i, nom=i, statut="approuve", connexion={"hote": "x"})
    c_ = FauxC(["a", "b", "c"], charges=["a"])
    c_.etats = lambda: [{"id": i} for i in ("a", "b", "c")]
    ex = Execution(st, c_, None, FausseTaches())
    monkeypatch.setattr(ex, "reglages_complets", lambda *_a: {})
    monkeypatch.setattr(A.etat, "stockage", st, raising=False)
    monkeypatch.setattr(A.etat, "concentrateur", c_, raising=False)
    monkeypatch.setattr(A.etat, "execution", ex, raising=False)
    cl = TestClient(A.app)
    r = cl.post("/api/groupes", json={"nom": "Salon", "membres": ["a", "b"]})
    assert r.status_code == 200
    gid = r.json()["id"]
    assert cl.post("/api/groupes", json={"nom": "Seul", "membres": ["a"]}).status_code == 422
    assert [g["id"] for g in cl.get("/api/groupes").json()] == [gid]
    ex.file["a"] = 3
    v = cl.get(f"/api/groupes/{gid}", params={"modele": "m"}).json()
    assert v["classement"][0] == "b" and {m["id"]: m["file"] for m in v["membres_detail"]} == {"a": 3, "b": 0}
    assert cl.put(f"/api/groupes/{gid}", json={"nom": "Salon 3", "membres": ["a", "b", "c"]}).json()["membres"] == ["a", "b", "c"]
    d = cl.post("/api/discussions", json={"groupe": gid, "modele": "m", "reglages": {}}).json()
    assert d["reglages"]["groupe"] == gid and d["appareil"] in ("a", "b", "c")
    assert cl.delete(f"/api/groupes/{gid}").json() == {"ok": True} and cl.get("/api/groupes").json() == []


def test_requetes_simultanees_reparties_entre_les_edges(banc, monkeypatch):
    ex, st, taches = banc
    servis = []

    async def demarrer(ctx, appareil, modele_id, reglages):
        return {"reglages": reglages, "chargement_s": None}

    async def generer(appareil, corps, morceau, discussion=None, sur_lecture=None):
        servis.append(appareil)
        await asyncio.sleep(0.05)              # le temps que les autres requêtes arrivent
        return {"texte": "ok", "raisonnement": "", "mesures": {}}
    monkeypatch.setattr(ex, "demarrer", demarrer)
    monkeypatch.setattr(ex, "generer", generer)
    for i in range(4):
        d = st.creer_discussion("a", "m", {"groupe": "g"})
        ex.lancer_reponse(d, f"question {i}")

    async def tout():
        await asyncio.gather(*(t(Ctx()) for t in taches.tous))
    asyncio.run(tout())
    assert sorted(servis) == ["a", "a", "b", "b"]          # 2 chacun, pas 4 sur le même
    assert ex.file == {"a": 0, "b": 0}


# --- coulisses : ce que le panneau de droite montre -------------------------------------------------------------

def test_coulisses_seul_gpu_et_processeur(banc, monkeypatch):
    ex, st, _ = banc
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", "architecture": {"num_layers": 32}})
    ex.c.liens["a"].moteur = {"etat": "pret", "modele": "m", "couches_gpu": 20}
    monkeypatch.setattr(ex.c, "etat", lambda i: {"id": i, "nom": i.upper(), "acceleration": "cuda"})
    v = ex.coulisses({"appareil": "a", "modele": "m", "reglages": {}})
    assert v["mode"] == "seul" and v["total"] == 32 and v["charge"]
    assert [(s["lieu"], s["couches"]) for s in v["segments"]] == [("gpu", 20), ("cpu", 12)]


def test_coulisses_decoupe_aide_tombee(banc, monkeypatch):
    ex, st, _ = banc
    monkeypatch.setattr(st, "modele", lambda _i: {"id": "m", "architecture": {"num_layers": 24}})
    ex.c.liens["b"].rpc = {"actif": False}
    ex.repartitions["a"] = {"aides": ["b"], "modele": "m", "plan": {"couches": 24, "vitesse": {"tokens_s": 3.5, "etapes": [{"id": "a", "ms": 120}]},
                            "appareils": [{"id": "a", "nom": "A", "role": "principal", "couches": 16},
                                          {"id": "b", "nom": "B", "role": "aide", "couches": 8}]}}
    v = ex.coulisses({"appareil": "a", "modele": "m", "reglages": {"groupe": "g", "aides": ["b"]}})
    assert v["mode"] == "decoupe" and v["prevu"]["tokens_s"] == 3.5
    assert [(s["id"], s["couches"], s["lieu"], s["actif"]) for s in v["segments"]] == [("a", 16, "cpu", True), ("b", 8, "cpu", False)]   # découpé : llama.cpp en version processeur (RPC)


def test_coulisses_equilibre(banc):
    ex, _, _ = banc
    ex.file["a"] = 2
    v = ex.coulisses({"appareil": "b", "modele": "m", "reglages": {"groupe": "g", "mode_groupe": "repartir"}})
    assert v["mode"] == "equilibre" and not v["segments"]
    par = {x["id"]: x for x in v["equilibre"]}
    assert par["a"]["file"] == 2 and par["b"]["sert"] and par["b"]["rang"] == 0
