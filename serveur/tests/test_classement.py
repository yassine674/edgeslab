# classement.py : catégories (le nom prime sur la MAC), fusion d'un même appareil vu par plusieurs adresses
from edgeslab import classement as C


def h(adresse, **plus):
    return {"adresse": adresse, "ports": [], **plus}


def test_un_macbook_a_mac_aleatoire_est_un_ordinateur_pas_un_telephone():
    assert C.classer({"nom": "MacBook Air de Yassine", "mac": "da:a1:19:00:00:01"})[0] == "ordinateur"
    assert C.classer({"mac": "da:a1:19:00:00:01"})[0] == "telephone"          # sans nom, la MAC aléatoire reste un téléphone probable
    assert C.classer({"nom": "iPhone de Sara", "mac": "dc:a6:32:00:00:01"})[0] == "edge"   # une MAC Raspberry prime sur un nom trompeur


def test_les_edges_sont_reconnus_par_fabricant_nom_ou_presentation():
    assert C.classer({"mac": "dc:a6:32:12:34:56"})[0] == "edge"
    assert C.classer({"mac": "48:b0:2d:00:00:01"})[0] == "edge"
    assert C.classer({"nom": "jetson-nano"})[0] == "edge"
    assert C.classer({"edgeslab": {"nom": "x"}, "ports": [47120]})[0] == "edge"


def test_serveur_reseau_et_objets():
    assert C.classer({"ports": [22]})[0] == "serveur"
    assert C.classer({"ports": [22, 443]})[1] == "SSH et un service web"
    assert C.classer({"nom": "livebox"})[0] == "reseau"
    assert C.classer({"ssdp": "Linux/4.4 UPnP/1.0 MiniUPnPd/2.1"})[0] == "reseau"
    assert C.classer({"ports": [445]})[0] == "ordinateur"
    assert C.classer({"ports": [80]})[0] == "autre"


def test_noms_normalises_et_generiques():
    assert C.nom_normalise("MacBook-Air-de-Yassine.local") == "macbook-air-de-yassine"
    assert C.nom_normalise("192.168.1.5") is None and C.nom_normalise("") is None
    assert C.cle_nom("iPhone") is None and C.cle_nom("nano") == "nano"


def test_un_meme_edge_vu_par_quatre_adresses_devient_une_seule_ligne():
    mac = "48:b0:2d:00:00:01"
    hotes = [
        h("192.168.1.20", ports=[22], mac=mac, nom="nano"),                       # vu par le PC
        h("100.101.2.3", nom="nano.tail1234.ts.net", via=None),                   # son adresse Tailscale (même nom)
        h("10.42.0.1", ports=[22], via={"id": "pi", "nom": "Pi"}, mac=mac),       # vu à travers la Pi (même MAC)
        h("192.168.1.99", ports=[22], mac="dc:a6:32:00:00:09"),                   # une autre carte
    ]
    r = C.fusionner(hotes)
    assert len(r) == 2
    nano = next(a for a in r if a["nom"] and a["nom"].startswith("nano"))
    assert {x["adresse"] for x in nano["adresses"]} == {"192.168.1.20", "100.101.2.3", "10.42.0.1"}
    assert [x["type"] for x in nano["adresses"]] == ["local", "tailscale", "relais"]      # routes directes d'abord
    assert nano["categorie"] == "edge" and nano["ssh"]


def test_un_appareil_deja_ajoute_est_reconnu_par_toutes_ses_adresses():
    ajoutes = [{"id": "jet", "nom": "Jetson", "connexion": {"hote": "192.168.1.7"},
                "materiel": {"hote": "nano", "reseau": {"adresses": ["192.168.1.7", "100.64.1.1", "172.17.0.1"]}}},
               {"id": "pi", "nom": "Pi", "connexion": {"hote": "192.168.1.8"},
                "materiel": {"reseau": {"adresses": ["192.168.1.8", "172.17.0.1"]}}}]
    r = C.fusionner([h("100.64.1.1", ports=[22]), h("192.168.1.7", ports=[22]), h("172.17.0.1"), h("192.168.1.50", nom="nano")], ajoutes)
    deja = [a for a in r if a["deja_ajoute"]]
    assert len(deja) == 1 and deja[0]["deja_ajoute"] == "jet" and len(deja[0]["adresses"]) == 3   # + « nano » via le nom d'hôte
    autre = next(a for a in r if not a["deja_ajoute"])
    assert autre["adresses"][0]["adresse"] == "172.17.0.1"      # pont Docker partagé par deux appareils : ne relie rien


def test_deux_telephones_nommes_iphone_ne_sont_pas_fusionnes():
    r = C.fusionner([h("192.168.1.30", nom="iPhone", mac="da:a1:19:00:00:01"), h("192.168.1.31", nom="iPhone", mac="da:a1:19:00:00:02")])
    assert len(r) == 2 and all(a["categorie"] == "telephone" for a in r)


def test_ordre_des_sections_edge_serveur_ordinateur_puis_telephones_en_dernier():
    r = C.fusionner([h("192.168.1.2", mac="da:a1:19:00:00:01"), h("192.168.1.3", nom="MacBook Air"), h("192.168.1.4", ports=[22]),
                     h("192.168.1.5", mac="dc:a6:32:00:00:01"), h("192.168.1.6")])
    assert [a["categorie"] for a in r] == ["edge", "serveur", "ordinateur", "autre", "telephone"]
