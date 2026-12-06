"""Essai de bout en bout des routes, dans le banc (voir docker-compose.yml) : vrais SSH, vrais agents.

  PC -- lan -- Pi -- rj45 -- Jetson      (la Jetson n'est joignable qu'à travers la Pi)

Jetson ajoutée avec son adresse RJ45 seulement, sans qu'on dise « passe par la Pi » : EdgesLab doit trouver tout seul
que la Pi la voit, la joindre à travers elle, mesurer les deux routes et afficher la route utilisée."""
import asyncio
import json
import sys
import tempfile
import time
from pathlib import Path

import asyncssh

from edgeslab.appareils import Concentrateur
from edgeslab.stockage import Stockage


class Evenements:
    def publier(self, *a, **k):
        pass


echecs = []


def verifier(condition, texte):
    print(("  ok   " if condition else "  ECHEC ") + texte, flush=True)
    if not condition:
        echecs.append(texte)


async def attendre(condition, delai, pas=1.0):
    fin = time.time() + delai
    while time.time() < fin:
        if condition():
            return True
        await asyncio.sleep(pas)
    return condition()


async def principal():
    cles = json.loads(Path("/cles/appareils.json").read_text())
    cle = asyncssh.read_private_key("/cles/pc")
    st = Stockage(Path(tempfile.mkdtemp()) / "banc.db")
    c = Concentrateur(st, Evenements(), cle)
    pi, jet = cles["pi"], cles["jet"]
    st.enregistrer_appareil(pi["id"], nom="pi", statut="approuve", vu=time.time(), connexion={
        "hote": "172.30.1.20", "port": 22, "utilisateur": "edge", "cle_hote": pi["cle_hote"]})
    st.enregistrer_appareil(jet["id"], nom="jet", statut="approuve", vu=time.time(), connexion={
        "hote": "172.30.2.30", "port": 22, "utilisateur": "edge", "cle_hote": jet["cle_hote"]})
    c.demarrer()
    try:
        print("1. la Pi, joignable directement")
        verifier(await attendre(lambda: pi["id"] in c.liens, 40), "la Pi est connectée")
        e = c.etat_routes(pi["id"])
        verifier(e and e["active"] == "direct:172.30.1.20", f"route active de la Pi : {e and e['active']}")

        print("2. la Jetson, qu'on ne peut pas joindre directement")
        verifier(await attendre(lambda: jet["id"] in c.liens, 120, 2), "la Jetson est connectée (à travers la Pi, trouvée toute seule)")
        e = c.etat_routes(jet["id"])
        ids = [r["id"] for r in (e or {}).get("routes", [])]
        verifier(f"via:{pi['id']}:172.30.2.30" in ids, f"route via la Pi proposée : {ids}")
        verifier(e and e["active"] == f"via:{pi['id']}:172.30.2.30", f"route active de la Jetson : {e and e['active']}")
        directe = next((r for r in e["routes"] if r["type"] == "direct"), None)
        verifier(directe and directe["mesure"] and not directe["mesure"]["ok"], "la route directe de la Jetson est marquée injoignable")
        verifier(c.etat(jet["id"])["liaison"]["type"] == "via", "le radar saura que c'est une liaison par relais")

        print("3. mesures")
        await c.sonder_routes(jet["id"])
        m = next(r for r in c.etat_routes(jet["id"])["routes"] if r["active"])["mesure"]
        verifier(m["ok"] and m["latence_ms"] > 0, f"latence de la route par la Pi : {m['latence_ms']} ms")
        mbps = await c.mesurer_debit(jet["id"], f"via:{pi['id']}:172.30.2.30")
        verifier(mbps > 1, f"débit à travers la Pi : {mbps} Mbit/s")
        mbps = await c.mesurer_debit(pi["id"], "direct:172.30.1.20")
        verifier(mbps > 1, f"débit direct vers la Pi : {mbps} Mbit/s")

        print("4. politique et bascule")
        c.regler_politique(jet["id"], "sur")
        verifier(c.etat_routes(jet["id"])["politique"] == "sur", "politique « sûre » enregistrée")
        verifier(jet["id"] in c.liens, "la liaison reste en place (une seule route valide)")

        print("5. route iroh (sans adresse publique) : la Pi télécharge dumbpipe elle-même, le PC la joint par le tunnel")
        verifier(await attendre(lambda: (st.appareil(pi["id"])["connexion"] or {}).get("iroh"), 90, 2), "le ticket iroh de la Pi est connu du PC")
        await c.sonder_routes(pi["id"])
        e = c.etat_routes(pi["id"])
        iroh = next((r for r in e["routes"] if r["type"] == "iroh"), None)
        verifier(iroh is not None, "la route iroh est proposée")
        verifier("ticket" not in iroh, "le ticket n'est pas montré par l'API")
        verifier(iroh["mesure"] and iroh["mesure"]["ok"], f"la route iroh est mesurée : {iroh['mesure']}")
        c.regler_politique(pi["id"], "iroh")
        verifier(await attendre(lambda: c.route_active.get(pi["id"]) == "iroh" and pi["id"] in c.liens, 40),
                 f"liaison complète par iroh (SSH, clé du PC, empreinte vérifiée) : route active {c.route_active.get(pi['id'])}")
        mbps = await c.mesurer_debit(pi["id"], "iroh")
        verifier(mbps > 0.1, f"débit par iroh : {mbps} Mbit/s")
        c.regler_politique(pi["id"], "auto")
    finally:
        await c.arreter()
    print("\nRÉSULTAT :", "TOUT PASSE" if not echecs else f"{len(echecs)} échec(s)")
    sys.exit(1 if echecs else 0)


asyncio.run(principal())
