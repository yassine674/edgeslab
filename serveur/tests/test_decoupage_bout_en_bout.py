"""Un découpage du lancement à l'arrêt, avec des edges factices : ni rechargement inutile, ni serveur d'aide oublié."""
import asyncio

from edgeslab import execution as X
from test_repartition import Q4, QWEN3_4B

GIO = 1024 ** 3
MODELE = {"id": "m", "format": "Q4_K_M", "taille_octets": Q4["taille_octets"], "architecture": QWEN3_4B["architecture"],
          "depot": "d", "fichiers": ["m.gguf"], "tailles": [Q4["taille_octets"]]}


class Lien:
    def __init__(self):
        self.moteur, self.rpc = {"etat": "arret"}, {}


class Conc:
    """Edges de même moteur ; la mémoire libre bouge à chaque lecture, comme sur une vraie carte."""
    def __init__(self, **ram_gio):
        self.ram, self.liens, self.activites = ram_gio, {n: Lien() for n in ram_gio}, {}
        self.appels, self.lectures = [], 0

    def etat(self, i):
        if i not in self.ram:
            return None
        self.lectures += 1
        total = int(self.ram[i] * GIO)
        lien = self.liens[i]
        return {"id": i, "nom": i, "statut": "approuve", "en_ligne": True, "acceleration": "cpu", "compat": None, "fiche": {},
                "materiel": {"ram_totale": total, "coeurs": 4, "os": "linux", "architecture": "arm64"},
                "mesure": {"ram_disponible": int(total * (0.9 - 0.02 * (self.lectures % 7)))}, "moteur": lien.moteur,
                "aide": lien.rpc if lien.rpc.get("actif") else None,
                "moteur_choisi": {"ok": True, "variante": "ubuntu-arm64", "sortie": "version: 12852 (x)"}}

    async def appeler(self, i, action, params, delai=0):
        self.appels.append((i, action))
        lien = self.liens[i]
        if action == "rpc.demarrer":
            lien.rpc = {"actif": True, "hote": params["hote"], "port": 5000}
            return {"hote": params["hote"], "port": 5000}
        if action == "rpc.arreter":
            lien.rpc = {"actif": False}
        if action == "moteur.demarrer":
            lien.moteur = {"etat": "pret", "modele": params["modele"], "args": params["args"]}
        if action == "moteur.arreter":
            lien.moteur = {"etat": "arret"}
        return {}

    async def joindre_depuis(self, a, b):
        return {"ip": f"10.0.0.{list(self.ram).index(b) + 1}", "ms": 1.0}

    def definir_activite(self, *a):
        pass


class Stock:
    def modele(self, i):
        return MODELE

    def reglages_appliques(self, *a):
        return None

    def observations(self, *a):
        return []

    def groupe(self, i):
        return {"id": "g", "nom": "g", "membres": ["n", "p"]}


class Ctx:
    id = "t"

    async def evenement(self, e):
        pass


def execution(**ram):
    c = Conc(**ram)
    x = X.Execution.__new__(X.Execution)
    x.c, x.stockage, x.repartitions, x.file, x._chargements = c, Stock(), {}, {}, {}
    x._essais_moteur, x._echec_recent = set(), set()
    x.stock, x._pre, x.streaming = None, {}, {}
    x.present = lambda *a, **k: True
    return x


def lancer(x, appareil, reglages):
    return asyncio.run(x.demarrer(Ctx(), appareil, "m", reglages))


def nombre(x, action):
    return sum(1 for _, a in x.c.appels if a == action)


def test_le_message_suivant_ne_recharge_pas_le_modele():
    x = execution(n=4, p=3)
    r = lancer(x, "n", {"aides": ["p"]})["reglages"]
    for _ in range(4):
        assert lancer(x, "n", dict(r))["deja"]
    assert lancer(x, "n", {"aides": ["p"]})["deja"]
    assert nombre(x, "moteur.demarrer") == 1


def test_changer_le_contexte_recharge():
    x = execution(n=4, p=3)
    lancer(x, "n", {"aides": ["p"]})
    lancer(x, "n", {"aides": ["p"], "contexte": 2048})
    assert nombre(x, "moteur.demarrer") == 2


def test_un_aide_trop_petit_ne_provoque_pas_de_rechargement():
    x = execution(n=8, p=3, mini=0.2)
    lancer(x, "n", {"aides": ["p", "mini"]})
    assert lancer(x, "n", {"aides": ["p", "mini"]})["deja"]
    assert ("mini", "rpc.demarrer") not in x.c.appels


def test_arreter_un_aide_arrete_tout_le_decoupage():
    x = execution(n=4, p=3)
    lancer(x, "n", {"aides": ["p"]})
    asyncio.run(x.arreter("p"))
    assert x.c.liens["n"].moteur["etat"] == "arret" and not x.c.liens["p"].rpc["actif"] and not x.repartitions


def test_arreter_apres_un_redemarrage_du_pc_libere_les_aides():
    x = execution(n=4, p=3)
    lancer(x, "n", {"aides": ["p"]})
    x.repartitions = {}
    asyncio.run(x.arreter("n"))
    assert not x.c.liens["p"].rpc["actif"]


def test_relancer_seul_libere_les_aides():
    x = execution(n=8, p=3)
    lancer(x, "n", {"aides": ["p"]})
    lancer(x, "n", {})
    assert not x.c.liens["p"].rpc["actif"] and not x.repartitions


def test_deux_demandes_en_meme_temps_ne_chargent_qu_une_fois():
    x = execution(n=4, p=3)

    async def deux():
        await asyncio.gather(*(x.demarrer(Ctx(), "n", "m", {"aides": ["p"]}) for _ in range(2)))
    asyncio.run(deux())
    assert nombre(x, "moteur.demarrer") == 1


def test_le_groupe_garde_le_decoupage_en_place():
    x = execution(n=4, p=3.9)
    premier = x.decoupage_groupe("g", "m")
    lancer(x, premier[0], {"aides": premier[1:]})
    assert all(x.decoupage_groupe("g", "m") == premier for _ in range(8))


def test_un_aide_perdu_est_nomme():
    x = execution(n=4, p=3)
    lancer(x, "n", {"aides": ["p"]})
    assert x.aide_perdu("n") is None
    x.c.liens["p"].rpc = {"actif": False}
    assert x.aide_perdu("n") == "p"


def test_la_repartition_la_plus_rapide_remplit_d_abord_le_plus_rapide():
    from edgeslab import repartition as R
    a = [{"id": "lent", "nom": "lent", "utilisable": 3 * GIO, "bande_passante_go_s": 4},
         {"id": "vite", "nom": "vite", "utilisable": 3 * GIO, "bande_passante_go_s": 25}]
    p = R.plan(QWEN3_4B["architecture"], Q4["taille_octets"], 4096, "f16", a)
    assert p["rapide"][1] > p["couches"] // 2 > p["rapide"][0] and sum(p["rapide"]) == p["couches"]
    assert R.vitesse(a, p["rapide"], p["par_couche"])["tokens_s"] > p["vitesse"]["tokens_s"]


def test_le_moteur_de_groupe_ne_garde_pas_le_rendement_du_gpu():
    from edgeslab import repartition as R
    e = {"id": "n", "nom": "n", "materiel": {"ram_totale": 4 * GIO}, "acceleration": "cuda", "rendement": 0.7}
    assert R.profil(e)["rendement"] == 0.7 and R.profil(e, groupe=True)["rendement"] is None


def test_un_aide_reste_utilisable_si_son_principal_est_debranche():
    x = execution(n=4, p=8)
    lancer(x, "n", {"aides": ["p"]})
    appeler = x.c.appeler

    async def principal_debranche(i, action, params, delai=0):
        if i == "n":
            raise X.ErreurAppareil("appareil déconnecté", "hors_ligne")
        return await appeler(i, action, params, delai)
    x.c.appeler = principal_debranche
    lancer(x, "p", {})
    assert x.c.liens["p"].moteur["etat"] == "pret" and not x.c.liens["p"].rpc["actif"] and not x.repartitions


def test_un_seul_edge_trop_petit_appelle_les_autres_tout_seul():
    # Qwen3-4B Q4_K_M (2,5 Go) ne tient pas sur 2 Gio : les autres edges en ligne aident, l'edge choisi reste le principal
    x = execution(petit=2, grand=3, inutile=1)
    x.c.etats = lambda: [x.c.etat(i) for i in x.c.ram]
    ids = x.aides_automatiques({"appareil": "petit", "modele": "m", "reglages": {}})
    assert ids == ["petit", "grand"]           # « inutile » n'apporte rien : un passage réseau de plus
    # tient seul : rien ne change ; aides ajoutés automatiquement auparavant : retirés ([])
    x = execution(petit=2, grand=4, inutile=1)
    x.c.etats = lambda: [x.c.etat(i) for i in x.c.ram]
    assert x.aides_automatiques({"appareil": "grand", "modele": "m", "reglages": {}}) is None
    assert x.aides_automatiques({"appareil": "grand", "modele": "m", "reglages": {"aides": ["petit"], "aides_auto": True}}) == []
    assert x.aides_automatiques({"appareil": "petit", "modele": "m", "reglages": {"aides": ["inutile"]}}) is None
    assert x.aides_automatiques({"appareil": "petit", "modele": "m", "reglages": {"streaming": True}}) is None


def test_prima_refuse_un_aide_sans_place_pour_le_fichier():
    x = execution(n=4, p=1)
    x.present = lambda *a, **k: False
    etat = x.c.etat
    x.c.etat = lambda i: {**etat(i), "mesure": {**etat(i)["mesure"], "disque_libre": 900 * 1024 ** 2}} if etat(i) else None
    assert not x._fichier_partout(MODELE, ["p"])
    x.c.etat = lambda i: {**etat(i), "mesure": {**etat(i)["mesure"], "disque_libre": 20 * GIO}} if etat(i) else None
    assert x._fichier_partout(MODELE, ["p"])


def test_les_couches_sont_reglees_par_la_mesure_puis_gardees():
    x = execution(n=4, p=3)
    lignes = []
    x.stockage.vitesses = lambda *a, **k: list(lignes)
    mesurer = lambda e, n=3: lignes.extend([{"reparti": 1, "ecriture": e, "moteur": "ubuntu-arm64:b12852",  # noqa: E731
                                             "couches": x._couches_chargees("n")}] * n)
    r = lancer(x, "n", {"aides": ["p"]})["reglages"]
    base = x._couches_chargees("n")
    mesurer(10, 2)
    assert lancer(x, "n", dict(r))["deja"]          # la recommandée n'a que 2 mesures sur 3 : rien ne bouge
    mesurer(10, 1)
    assert not lancer(x, "n", dict(r)).get("deja")  # 3 mesures : essai d'une voisine, rechargée
    voisine = x._couches_chargees("n")
    assert voisine != base and nombre(x, "moteur.demarrer") == 2
    mesurer(6)                                       # plus lente
    lancer(x, "n", dict(r))
    autre = x._couches_chargees("n")
    assert autre not in (base, voisine)
    mesurer(7)                                       # plus lente aussi : retour à la recommandée, gardée
    lancer(x, "n", dict(r))
    assert x._couches_chargees("n") == base
    n = nombre(x, "moteur.demarrer")
    assert lancer(x, "n", dict(r))["deja"] and nombre(x, "moteur.demarrer") == n


def test_les_couches_choisies_par_l_utilisateur_ne_sont_pas_reglees():
    x = execution(n=4, p=3)
    x.stockage.vitesses = lambda *a, **k: [{"reparti": 1, "ecriture": 10, "moteur": "ubuntu-arm64:b12852",
                                            "couches": "n:20,p:16"}] * 3
    r = lancer(x, "n", {"aides": ["p"], "couches": [30, 6]})
    assert x._couches_chargees("n") == "n:30,p:6" and r["repartition"]["manuel"]


def test_une_repartition_plus_rapide_est_gardee_et_annoncee():
    x = execution(n=4, p=3)
    lignes = []
    x.stockage.vitesses = lambda *a, **k: list(lignes)
    mesurer = lambda e: lignes.extend([{"reparti": 1, "ecriture": e, "moteur": "ubuntu-arm64:b12852",  # noqa: E731
                                        "couches": x._couches_chargees("n")}] * 3)
    r = lancer(x, "n", {"aides": ["p"]})["reglages"]
    mesurer(10)
    vitesses = iter([15, 9, 9, 9, 9, 9])      # la première voisine est nettement plus rapide, les suivantes non
    for _ in range(6):
        lancer(x, "n", dict(r))
        if "réglée" in (x.repartitions["n"]["plan"].get("reglage") or ""):
            break
        mesurer(next(vitesses))
    gardee = x._couches_chargees("n")
    assert "réglée par la mesure" in x.repartitions["n"]["plan"]["reglage"] and "15.0 tokens/s" in x.repartitions["n"]["plan"]["reglage"]
    n = nombre(x, "moteur.demarrer")
    assert lancer(x, "n", dict(r))["deja"] and nombre(x, "moteur.demarrer") == n and x._couches_chargees("n") == gardee
