# routes dans le concentrateur : sondage, ordre d'essai, repli, bascule, politique
import asyncio
import json
import time

import pytest

from edgeslab import ssh as S
from edgeslab.appareils import Concentrateur, ErreurAppareil
from edgeslab.stockage import Stockage


class Evenements:
    def publier(self, *a, **k):
        pass


class Faux:
    """Faux lien : l'appareil joint qui sert de relais."""
    def __init__(self):
        self.conn = type("C", (), {"close": lambda s: setattr(s, "ferme", True), "ferme": False})()
        self.mesures, self.moteur, self.modeles, self.rpc = [], {"etat": "arret"}, [], {}
        self.attentes, self.flux, self.bascule = {}, {}, None


@pytest.fixture
def c(tmp_path):
    st = Stockage(tmp_path / "t.db")
    st.enregistrer_appareil("pi", nom="pi", statut="approuve", materiel={"reseau": {"adresses": ["192.168.1.20"]}},
                            connexion={"hote": "pont", "pont": "pi", "utilisateur": "u", "cle_hote": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM+u1oQozxu9nwPrFYU2wP608+bsMuOl0iOFOPFespvL", "port": 22})
    st.enregistrer_appareil("jet", nom="jet", statut="approuve", materiel={"reseau": {"adresses": ["10.42.0.7"]}},
                            connexion={"hote": "pont", "pont": "jet", "utilisateur": "u", "cle_hote": "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM+u1oQozxu9nwPrFYU2wP608+bsMuOl0iOFOPFespvL", "port": 22})
    return Concentrateur(st, Evenements(), None)


async def serveur_ssh():
    async def rep(lecteur, ecrivain):
        ecrivain.write(b"SSH-2.0-test\r\n")
        await ecrivain.drain()
        ecrivain.close()
    s = await asyncio.start_server(rep, "127.0.0.1", 0)
    return s, s.sockets[0].getsockname()[1]


async def test_sonde_une_route_directe_reelle_et_une_en_panne(c):
    s, port = await serveur_ssh()
    async with s:
        ok = await c.sonder_route("pi", {"id": "direct:x", "type": "direct", "hote": "127.0.0.1", "port": port})
        assert ok["ok"] and ok["latence_ms"] >= 0
    ko = await c.sonder_route("pi", {"id": "direct:y", "type": "direct", "hote": "127.0.0.1", "port": port})
    assert not ko["ok"] and ko["erreur"]


async def test_un_relais_joint_devient_une_route_et_sa_mesure_s_ajoute(c):
    pi = Faux()
    c.liens["pi"] = pi
    c.voisins["pi"] = {"10.42.0.7"}
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=True, latence_ms=40)

    async def fausse_commande(conn, demande, **k):
        assert demande == "sonder 10.42.0.7 22"
        return {"ok": True, "ms": 1.5}
    import edgeslab.appareils as A
    A.commande_json, vieux = fausse_commande, A.commande_json
    try:
        ids = [r["id"] for r in c.routes_de("jet")]
        assert "via:pi:10.42.0.7" in ids
        m = await c.sonder_route("jet", next(r for r in c.routes_de("jet") if r["type"] == "via"))
        assert m["ok"] and m["latence_ms"] == 41.5      # PC -> Pi (40) + Pi -> Jetson (1,5)
    finally:
        A.commande_json = vieux


async def test_joindre_essaie_la_meilleure_puis_se_replie(c, monkeypatch):
    c.mesures_routes["pi"] = {"direct:192.168.1.20": {"ok": True, "latence_ms": 3}, "pont": {"ok": True, "latence_ms": 90}}
    essais = []

    async def faux(cx, route, interdits=frozenset()):
        essais.append(route["id"])
        if route["id"].startswith("direct"):
            raise S.ErreurSSH("coupé", "injoignable")
        return "connexion"
    monkeypatch.setattr(c, "connexion_route", faux)
    conn, route = await c.joindre("pi")
    assert (conn, route["id"]) == ("connexion", "pont") and essais == ["direct:192.168.1.20", "pont"]
    assert c.mesures_routes["pi"]["direct:192.168.1.20"]["ok"] is False      # notée en panne


async def test_une_empreinte_differente_sur_une_adresse_apprise_ecarte_la_route_sans_bloquer(c, monkeypatch):
    async def faux(cx, route, interdits=frozenset()):
        if route["type"] == "direct":
            raise S.ErreurSSH("autre appareil", "empreinte")       # une autre machine a cette adresse chez eux
        return "ok"
    monkeypatch.setattr(c, "connexion_route", faux)
    assert (await c.joindre("pi"))[1]["id"] == "pont"


async def test_empreinte_de_la_route_d_origine_reste_une_erreur(c, monkeypatch):
    async def faux(cx, route, interdits=frozenset()):
        raise S.ErreurSSH("empreinte changée", "empreinte")
    monkeypatch.setattr(c, "connexion_route", faux)
    with pytest.raises(S.ErreurSSH) as e:
        await c.joindre("pi")
    assert e.value.code == "empreinte"


async def test_un_relais_ne_passe_jamais_par_la_cible(c, monkeypatch):
    c.voisins["jet"] = {"192.168.1.20"}
    c.voisins["pi"] = {"10.42.0.7"}
    vus = []

    async def faux(cx, route, interdits=frozenset()):
        vus.append((route["id"], set(interdits)))
        raise S.ErreurSSH("x", "injoignable")
    monkeypatch.setattr(c, "connexion_route", faux)
    with pytest.raises(S.ErreurSSH):
        await c.joindre("jet")
    assert all(i == "jet" or True for i, _ in vus)
    assert all("jet" in interdits for _, interdits in vus)   # la cible est interdite comme relais de ses relais


class FauxProcessus:
    """Sortie « relier » d'un agent : des lignes JSON, puis la fin du flux quand on appelle finir()."""
    def __init__(self, lignes=()):
        self.stdout = asyncio.StreamReader()
        for l in lignes:
            self.stdout.feed_data((json.dumps(l) + "\n").encode())

    def finir(self):
        self.stdout.feed_eof()


class FausseConn:
    def __init__(self, nom, processus=None):
        self.nom, self.ferme, self.p = nom, False, processus

    def close(self):
        self.ferme = True

    async def create_process(self, *a, **k):
        return self.p

    def get_extra_info(self, *a):
        return (self.nom, 22)


async def test_politique_enregistree_et_bascule_sans_couper(c, monkeypatch):
    lien = Faux()
    lien.attentes, lien.flux, lien.bascule = {}, {}, None
    ancienne = lien.conn
    c.liens["pi"] = lien
    c.route_active["pi"] = "pont"
    c.mesures_routes["pi"] = {"pont": {"ok": True, "latence_ms": 90}, "direct:192.168.1.20": {"ok": True, "latence_ms": 3}}
    nouvelle = FausseConn("192.168.1.20", FauxProcessus([{"type": "bonjour", "id": "pi"}]))

    async def connexion_route(cx, route, interdits=frozenset()):
        return nouvelle
    monkeypatch.setattr(c, "connexion_route", connexion_route)
    c.regler_politique("pi", "rapide")
    assert c.stockage.appareil("pi")["connexion"]["politique"] == "rapide"
    await c._bascules["pi"]
    # la liaison continue sur la nouvelle route ; l'ancienne n'a pas été coupée avant que la nouvelle réponde
    assert lien.conn is nouvelle and not ancienne.ferme and c.route_active["pi"] == "direct:192.168.1.20"
    assert c.journal_routes["pi"][-1]["vers"] == "direct:192.168.1.20"
    assert c.stockage.appareil("pi")["connexion"]["derniere_route"] == "direct:192.168.1.20"
    with pytest.raises(ErreurAppareil):
        c.regler_politique("pi", "route-inventee")
    e = c.etat_routes("pi")
    assert e["politique"] == "rapide" and e["routes"][0]["id"] == "direct:192.168.1.20"


async def test_pas_de_bascule_pendant_une_reponse(c, monkeypatch):
    lien = Faux()
    lien.attentes, lien.flux, lien.bascule = {}, {"req1": asyncio.Queue()}, None
    c.liens["pi"] = lien
    c.route_active["pi"] = "pont"
    c.mesures_routes["pi"] = {"pont": {"ok": True, "latence_ms": 90}, "direct:192.168.1.20": {"ok": True, "latence_ms": 3}}
    c._chercher_mieux("pi", lien)
    assert "pi" not in c._bascules


def test_route_forcee_disparue_revient_a_auto(c):
    c.regler_politique("pi", "direct:192.168.1.20")
    assert c.politique("pi") == "direct:192.168.1.20"
    c.stockage.enregistrer_appareil("pi", connexion={**c.stockage.appareil("pi")["connexion"], "politique": "direct:1.2.3.4"})
    assert c.politique("pi") == "auto"


FAUX_DUMBPIPE = """#!{python}
import asyncio, sys
port = int(sys.argv[sys.argv.index("--addr") + 1].rsplit(":", 1)[1])
async def rep(l, e):
    e.write(b"SSH-2.0-via-iroh\\r\\n"); await e.drain(); e.close()
async def main():
    s = await asyncio.start_server(rep, "127.0.0.1", port)
    async with s:
        await s.serve_forever()
asyncio.run(main())
"""


def test_route_iroh_mesuree_par_un_tunnel(c, tmp_path, monkeypatch):
    import sys
    exe = tmp_path / "dumbpipe"
    exe.write_text(FAUX_DUMBPIPE.format(python=sys.executable))
    exe.chmod(0o755)
    monkeypatch.setenv("EDGESLAB_DUMBPIPE", str(exe))
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "iroh": "endpointabc"})

    async def essai():
        route = next(r for r in c.routes_de("pi") if r["type"] == "iroh")
        return await c.sonder_route("pi", route)
    m = asyncio.run(essai())
    assert m["ok"] and m["latence_ms"] >= 0


def test_route_iroh_sans_dumbpipe_est_en_panne_pas_une_erreur(c, tmp_path, monkeypatch):
    monkeypatch.setenv("EDGESLAB_DUMBPIPE", str(tmp_path / "absent"))
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "iroh": "endpointabc"})

    async def essai():
        route = next(r for r in c.routes_de("pi") if r["type"] == "iroh")
        return await c.sonder_route("pi", route)
    m = asyncio.run(essai())
    assert not m["ok"] and "dumbpipe" in m["erreur"]


# --- Tailscale à la demande : installé, éteint tant qu'aucune route n'en a besoin -------------------------------------
def _commandes(monkeypatch, reponses):
    """Remplace la commande envoyée à l'agent : enregistre les ordres et renvoie la réponse prévue."""
    ordres = []

    async def faux(conn, commande, delai=20):
        ordres.append(commande)
        return reponses[commande]
    monkeypatch.setattr("edgeslab.appareils.commande_json", faux)
    return ordres


def _avec_tailscale(c):
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "tailscale": "100.88.14.3"})
    c.liens["pi"] = Faux()


def test_tailscale_reste_eteint_tant_qu_aucune_route_n_en_a_besoin(c, monkeypatch):
    _avec_tailscale(c)
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=True, latence_ms=40)
    ordres = _commandes(monkeypatch, {"tailscale-marche": {"ok": True, "ip": "100.88.14.3"}})
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": False}))
    assert ordres == []                                         # personne n'en a besoin : on ne le démarre pas
    assert c._tailscale_eteint("pi")
    m = c.mesures_routes["pi"]["tailscale"]
    assert m["ok"] is False and "économiser" in m["erreur"]     # la route est marquée « éteinte », pas « cassée »


def test_route_tailscale_choisie_le_demarre_puis_une_autre_route_l_eteint(c, monkeypatch):
    _avec_tailscale(c)
    c.route_active["pi"] = "pont"
    ordres = _commandes(monkeypatch, {"tailscale-marche": {"ok": True, "ip": "100.88.14.3"}, "tailscale-arret": {"ok": True}})
    c.stockage.enregistrer_appareil("pi", connexion={**c.stockage.appareil("pi")["connexion"], "politique": "tailscale"})
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": False}))
    assert ordres == ["tailscale-marche"] and not c._tailscale_eteint("pi")
    # la liaison passe maintenant par Tailscale : surtout pas l'éteindre
    c.route_active["pi"] = "tailscale"
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": True, "ip": "100.88.14.3"}))
    assert ordres == ["tailscale-marche"]
    # on repasse à une autre route : il est éteint
    c.stockage.enregistrer_appareil("pi", connexion={**c.stockage.appareil("pi")["connexion"], "politique": "auto"})
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=True, latence_ms=40)
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": True, "ip": "100.88.14.3"}))
    assert ordres == ["tailscale-marche", "tailscale-arret"] and c._tailscale_eteint("pi")


def test_tailscale_en_secours_quand_plus_aucune_autre_route_ne_marche(c, monkeypatch):
    _avec_tailscale(c)
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=False, erreur="coupé")
    assert not c._veut_tailscale("pi")                          # le chemin direct n'a pas encore été essayé
    c._noter_route("pi", "direct:192.168.1.20", ok=False, erreur="injoignable")
    assert c._veut_tailscale("pi")
    ordres = _commandes(monkeypatch, {"tailscale-marche": {"ok": True, "ip": "100.88.14.3"}})
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": False}))
    assert ordres == ["tailscale-marche"]
    # un démarrage raté n'est pas retenté en boucle
    c.ts_info["pi"] = {"installe": True, "actif": False}
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": False}))
    assert ordres == ["tailscale-marche"]


def test_appareil_sans_tailscale_n_est_pas_touche(c, monkeypatch):
    c.liens["pi"] = Faux()
    ordres = _commandes(monkeypatch, {})
    asyncio.run(c._gerer_tailscale("pi", c.liens["pi"], {"installe": False, "actif": False}))
    assert ordres == [] and not c._tailscale_eteint("pi")


def test_route_tailscale_eteinte_n_est_pas_sondee(c, monkeypatch):
    _avec_tailscale(c)
    c.ts_info["pi"] = {"installe": True, "actif": False}
    sondees = []

    async def sonder(id_, route):
        sondees.append(route["id"])
    monkeypatch.setattr(c, "sonder_route", sonder)
    asyncio.run(c.sonder_routes("pi"))
    assert "tailscale" not in sondees and "pont" in sondees


def test_accueil_du_pc_n_est_qu_un_secours(c):
    c.liens["pi"] = Faux()
    c.voisins["jet"] = {"192.168.1.20"}
    c.liens["jet"] = Faux()
    c.route_active["pi"] = "pont"
    c._noter_route("pi", "pont", ok=True, latence_ms=20)
    autre = next(r["id"] for r in c.routes_de("pi") if r["type"] != "pont")
    c._noter_route("pi", autre, ok=True, latence_ms=300)          # bien plus lente, mais privée
    routes = c.etat_routes("pi")["routes"]
    assert routes[0]["id"] == autre
    from edgeslab import routes as R
    for pol in ("auto", "rapide", "sur"):
        assert R.meilleure_route(c.routes_de("pi"), c.mesures_routes["pi"], pol, "pont") == autre
    with pytest.raises(ErreurAppareil):
        c.regler_politique("pi", "pont")
    # une ancienne route « pont » épinglée redevient « auto »
    a = c.stockage.appareil("pi")
    c.stockage.enregistrer_appareil("pi", connexion={**a["connexion"], "politique": "pont"})
    assert c.politique("pi") == "auto"


async def test_interrupteur_tailscale_le_garde_allume_puis_l_eteint(c, monkeypatch):
    c.liens["pi"] = Faux()
    c.route_active["pi"] = "pont"
    demandes = []

    async def fausse_commande(conn, demande, **k):
        demandes.append(demande)
        return {"ok": True, "ip": "100.64.1.2"}

    async def sonde(id_, route):
        c._noter_route(id_, route["id"], ok=True, latence_ms=10)

    monkeypatch.setattr("edgeslab.appareils.commande_json", fausse_commande)
    monkeypatch.setattr(c, "sonder_route", sonde)
    await c.regler_tailscale("pi", True)
    assert c.etat_routes("pi")["tailscale"] == {"installe": True, "actif": True, "ip": "100.64.1.2", "voulu": True}
    await c._gerer_tailscale("pi", c.liens["pi"], {"installe": True, "actif": True, "ip": "100.64.1.2"})
    assert "tailscale-arret" not in demandes                       # la veille respecte le choix
    await c.regler_tailscale("pi", False)
    assert demandes[-1] == "tailscale-arret" and not c.etat_routes("pi")["tailscale"]["voulu"]


async def test_pas_de_changement_de_route_pendant_un_envoi(c, monkeypatch):
    lien = c.liens["pi"] = Faux()
    c.route_active["pi"] = "pont"
    c.mesures_routes["pi"] = {"pont": {"ok": True, "latence_ms": 90}, "direct:192.168.1.20": {"ok": True, "latence_ms": 3}}

    async def rien(*a):
        pass
    monkeypatch.setattr(c, "_basculer_sans_coupure", rien)
    c.definir_activite("pi", "envoi", "m", "t")
    c._chercher_mieux("pi", lien)
    assert "pi" not in c._bascules
    c.definir_activite("pi")
    c._chercher_mieux("pi", lien)
    assert "pi" in c._bascules and not lien.conn.ferme


def test_fermer_un_passage_par_relais_arrete_aussi_son_tunnel(c):
    fermes = []
    objet = lambda nom: type("O", (), {"close": lambda s: fermes.append(nom)})()
    cible, relais, tunnel_iroh = objet("cible"), objet("relais"), objet("iroh")
    c._tunnels = {id(cible): relais, id(relais): tunnel_iroh}
    c.fermer_connexion(cible)
    assert fermes == ["cible", "relais", "iroh"] and not c._tunnels


async def test_un_relais_qui_ne_repond_pas_est_une_erreur_de_liaison(c, monkeypatch):
    """Régression : le relais saturé levait ErreurAppareil, que joindre/_maintenir n'attrapaient pas : la reconnexion
    de l'appareil mourait en silence et il restait « hors ligne » jusqu'au redémarrage du serveur."""
    import edgeslab.appareils as A
    c.liens["jet"] = Faux()

    async def saturee(conn, demande, **k):
        raise ErreurAppareil("l'appareil refuse une nouvelle session SSH (trop de commandes en cours)", "occupe")
    monkeypatch.setattr(A, "commande", saturee)
    with pytest.raises(S.ErreurSSH) as e:
        await c.tunnel_vers("jet", "10.42.0.7")
    assert e.value.code == "passerelle"


async def test_la_reconnexion_survit_a_une_erreur_inattendue(c, monkeypatch):
    appels = []

    async def joindre(id_, interdits=frozenset()):
        appels.append(id_)
        if len(appels) < 3:
            raise ErreurAppareil("relais saturé", "occupe")
        raise asyncio.CancelledError           # fin du test : on arrête la boucle proprement
    monkeypatch.setattr(c, "joindre", joindre)

    async def vite(id_, delai=0):
        await asyncio.sleep(0)
    monkeypatch.setattr(c, "_dormir", vite)
    monkeypatch.setattr(c, "_guetter", vite)
    with pytest.raises(asyncio.CancelledError):
        await c._maintenir("pi")
    assert len(appels) == 3                     # elle a continué après les deux erreurs
    assert c.problemes["pi"]["message"] == "relais saturé"


# --- connexion rapide : course entre routes, route retenue, fausses adresses, lecture qui suit la bascule ---

async def test_course_la_route_rapide_gagne_sans_attendre_la_lente(c, monkeypatch):
    # la route directe part en premier ; on la rend lente, le pont rapide n'est essayé qu'après 3 s
    async def lente_directe(cx, route, interdits=frozenset()):
        if route["type"] == "direct":
            await asyncio.sleep(30)
        return FausseConn(route["id"])
    monkeypatch.setattr(c, "connexion_route", lente_directe)
    t0 = time.monotonic()
    conn, route = await c.joindre("pi")
    assert route["id"] == "pont" and 2.9 < time.monotonic() - t0 < 4      # secours après 3 s, sans attendre 16 s


async def test_course_deux_routes_la_premiere_qui_repond(c, monkeypatch):
    c.stockage.enregistrer_appareil("pi", materiel={"reseau": {"adresses": ["192.168.1.20", "10.0.0.5"]}})
    fermees = []

    async def faux(cx, route, interdits=frozenset()):
        if route["id"] == "direct:192.168.1.20":
            await asyncio.sleep(30)              # adresse morte : pas de réponse
        conn = FausseConn(route["id"])
        conn.close = lambda: fermees.append(route["id"])
        return conn
    monkeypatch.setattr(c, "connexion_route", faux)
    t0 = time.monotonic()
    conn, route = await c.joindre("pi")
    assert route["id"] == "direct:10.0.0.5" and time.monotonic() - t0 < 1.5


async def test_la_route_de_la_derniere_liaison_part_en_premier(c, monkeypatch):
    c.stockage.enregistrer_appareil("pi", connexion={**c.stockage.appareil("pi")["connexion"], "derniere_route": "direct:192.168.1.20"})
    essais = []

    async def faux(cx, route, interdits=frozenset()):
        essais.append(route["id"])
        return FausseConn(route["id"])
    monkeypatch.setattr(c, "connexion_route", faux)
    conn, route = await c.joindre("pi")
    assert route["id"] == "direct:192.168.1.20" and essais == ["direct:192.168.1.20"]


def test_adresses_docker_et_du_pc_ne_sont_pas_des_routes():
    from edgeslab import routes as R
    a = {"id": "nano", "materiel": {"reseau": {"adresses": ["172.17.0.1", "192.168.1.99", "10.4.19.108"]}},
         "connexion": {"hote": "pont", "pont": "x"}}
    ids = [r["id"] for r in R.possibles(a, [a], {}, (), frozenset({"10.4.19.108"}))]
    assert "direct:192.168.1.99" in ids and "direct:172.17.0.1" not in ids and "direct:10.4.19.108" not in ids


def test_une_route_preferee_en_panne_ne_bloque_pas_la_meilleure():
    from edgeslab import routes as R
    routes = [{"id": "direct:x", "type": "direct"}, {"id": "via:p:y", "type": "via"}, {"id": "iroh", "type": "iroh"}]
    m = {"direct:x": {"ok": False}, "via:p:y": {"ok": True, "latence_ms": 54}, "iroh": {"ok": True, "latence_ms": 153}}
    assert R.classer(routes, m, "direct:x")[0]["id"] == "via:p:y"
    assert R.meilleure_route(routes, m, "direct:x", "iroh") == "via:p:y"
    m["direct:x"] = {"ok": True, "latence_ms": 80}
    assert R.meilleure_route(routes, m, "direct:x", "iroh") == "direct:x"     # elle répond : elle est préférée


def test_latence_lissee_sur_cinq_mesures(c):
    for ms in (50, 52, 400, 51, 49):            # un seul essai lent ne change rien
        c._noter_route("pi", "direct:x", ok=True, latence_ms=ms)
    assert c.mesures_routes["pi"]["direct:x"]["latence_ms"] == 51


async def test_la_lecture_suit_la_liaison_sur_la_nouvelle_route(c, monkeypatch):
    """L'agent ferme l'ancienne session dès que la nouvelle arrive : la lecture doit continuer sur la nouvelle,
    sans que l'appareil passe « hors ligne »."""
    vieux_p = FauxProcessus([{"type": "bonjour", "id": "pi", "version": None, "reseau": {"adresses": ["192.168.1.20"]}}])
    vieille = FausseConn("pont", vieux_p)
    hors_ligne = []
    c.evenements.publier = lambda t, e, **k: hors_ligne.append(e["en_ligne"]) if t == "appareil" and e else None
    tache = asyncio.ensure_future(c._servir("pi", vieille, {"id": "pont", "type": "pont"}))
    while "pi" not in c.liens:
        await asyncio.sleep(0.01)
    lien = c.liens["pi"]
    neuf_p = FauxProcessus([{"type": "bonjour", "id": "pi"}])
    neuve = FausseConn("192.168.1.20", neuf_p)

    async def connexion_route(cx, route, interdits=frozenset()):
        vieux_p.finir()                          # l'agent coupe l'ancienne session au moment où la nouvelle arrive
        return neuve
    monkeypatch.setattr(c, "connexion_route", connexion_route)
    c._basculer("pi", lien, "direct:192.168.1.20", "test")
    await c._bascules["pi"]
    neuf_p.stdout.feed_data(b'{"type": "mesures", "cpu": 1}\n')
    await asyncio.sleep(0.05)
    assert c.liens.get("pi") is lien and vieille.ferme and not neuve.ferme
    assert lien.mesures and lien.mesures[-1]["cpu"] == 1
    assert False not in hors_ligne
    neuf_p.finir()
    await tache
    assert "pi" not in c.liens and neuve.ferme


def test_pas_de_boucle_entre_deux_relais(c):
    c.voisins["jet"] = {"192.168.1.20"}
    assert any(r["id"] == "via:jet:192.168.1.20" for r in c.routes_de("pi"))
    c.route_active["jet"] = "via:pi:10.42.0.7"          # la Jetson est jointe à travers la Pi
    assert not any(r["type"] == "via" for r in c.routes_de("pi"))
