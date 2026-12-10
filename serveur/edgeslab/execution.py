# faire tourner un modèle sur un appareil : l'envoyer si besoin, (re)démarrer llama-server avec
# les réglages choisis, puis discuter avec lui en mesurant chaque réponse.
#
# Une réponse est une tâche en arrière-plan : elle continue si l'onglet est fermé, et un clic sur
# l'appareil retrouve le flux de tokens en cours.
import asyncio
import logging
import re
import time
from pathlib import Path

from . import diagnostic as D
from . import estimation as E
from . import optimisation as O
from . import anomalies as AN
from . import repartiteur as RT
from . import roofline as RL
from . import repartition as RP
from . import moteurs as MO
from .api_openai import ContexteSilencieux
from .appareils import ErreurAppareil
from .stock import dossier_modele

journal = logging.getLogger("edgeslab.execution")

GIO = 1024 ** 3


def chemin_sur_appareil(modele, index=0):
    """Chemin relatif (dans le dossier modèles de l'agent) d'un fichier du modèle."""
    return f"{dossier_modele(modele['id'])}/{Path(modele['fichiers'][index]).name}"


def chemin_projecteur(modele):
    p = modele.get("projecteur")
    return f"{dossier_modele(modele['id'])}/{Path(p['fichier']).name}" if p else None


def part_cpu_moteur(fenetre):
    """Part du temps processeur utilisée par le moteur pendant la fenêtre (0 à 1), ou None si on ne peut pas la calculer."""
    pts = [m for m in fenetre if m.get("moteur_cpu_s") is not None and m.get("cpu_pct") is not None]
    if len(pts) < 2:
        return None
    dt = pts[-1]["t"] - pts[0]["t"]
    coeurs = pts[-1].get("coeurs_actifs") or pts[-1].get("coeurs_total") or 1
    total = sum(m["cpu_pct"] for m in pts) / len(pts) / 100 * coeurs * dt
    moteur = pts[-1]["moteur_cpu_s"] - pts[0]["moteur_cpu_s"]
    if dt <= 0 or total <= 0 or moteur < 0:
        return None
    return min(1.0, moteur / total)


def resume_mesures(mesures, debut, fin):
    """Mesures de l'appareil pendant une génération -> pics et moyennes."""
    fenetre = D.fenetre(mesures, debut, fin)
    if not fenetre:
        return {}

    def valeurs(cle):
        return [m[cle] for m in fenetre if m.get(cle) is not None]

    r = {}
    if v := valeurs("ram_utilisee"):
        r["ram_max_octets"] = max(v)
    if v := valeurs("temp_c"):
        r["temp_max_c"] = max(v)
    if v := valeurs("cpu_pct"):
        r["cpu_moyen_pct"] = sum(v) / len(v)
    if v := valeurs("gpu_pct"):
        r["gpu_moyen_pct"] = sum(v) / len(v)
    if v := valeurs("puissance_w"):
        r["puissance_moyenne_w"] = sum(v) / len(v)
        r["source_puissance"] = next((m["source_puissance"] for m in reversed(fenetre) if m.get("source_puissance")), None)
        if r["source_puissance"] == "rapl":
            part = part_cpu_moteur(fenetre)
            if part is not None:
                # le compteur RAPL mesure tout le processeur : la part du moteur est son temps processeur sur le total
                # (même principe que PowerJoular)
                r["part_cpu_moteur"] = part
                r["puissance_moteur_w"] = r["puissance_moyenne_w"] * part
    if v := valeurs("swap_utilise"):
        r["swap_max_octets"] = max(v)
    if any(m.get("bridage") for m in fenetre):
        r["bridage"] = True
    return r



def detail_observation(estimation, rapporte, mesuree, acceleration):
    """Ce qu'on garde de chaque lancement pour recaler l'estimation : l'estimation par composant,
    les tampons rapportés par llama.cpp (s'il les a écrits), et le surcoût du moteur qui en découle
    (mémoire mesurée moins les tampons ; ignoré s'il est négatif : des pages réservées mais pas
    encore touchées par le calcul ne comptent pas dans la mesure)."""
    d = {"estime": {k: estimation[k] for k in ("poids", "cache_kv", "calcul", "sortie", "moteur") if k in estimation},
         "flash": estimation.get("flash"), "acceleration": acceleration}
    if rapporte:
        d["rapporte"] = rapporte
        reste = int(mesuree) - sum(int(v) for v in rapporte.values())
        if reste > 0:
            d["surcout_mesure"] = reste
    return d

CONTEXTE_API = ContexteSilencieux()


CLES_CHARGEMENT = ("contexte", "type_k", "type_v", "couches_gpu", "threads", "micro_lot", "flash")


def adresses_rpc(moteur):
    """Adresses des serveurs d'aide qu'un moteur chargé utilise (argument --rpc)."""
    if (moteur or {}).get("etat") not in ("pret", "demarrage"):
        return set()
    args = moteur.get("args") or []
    return {a for i, x in enumerate(args[:-1]) if x == "--rpc" for a in str(args[i + 1]).split(",")}


def sans_dotprod_au_calcul(etats, variantes):
    """Noms des edges d'un découpage qui calculeront sur un processeur sans DotProd."""
    return [e["nom"] for e in etats if O.sans_dotprod(e.get("materiel"))
            and (e.get("acceleration", "cpu") == "cpu" or variantes.get(e["id"]) == MO.GROUPE)]


def phrase_aide_perdu(nom):
    return (f"{nom} s'est déconnecté pendant la réponse : renvoyez le message, "
            "le découpage sera refait avec les edges encore là")


class Execution:
    def __init__(self, stockage, concentrateur, stock, taches):
        self.stockage = stockage
        self.c = concentrateur
        self.stock = stock
        self.taches = taches
        self.repartitions = {}   # principal -> {aides, demandes, modele, reglages, estimation, plan}
        self._chargements = {}   # id appareil -> verrou : un seul chargement de modèle à la fois
        self.file = {}           # id appareil -> réponses de discussion en cours (attente, chargement ou écriture)

    # --- modèle présent sur l'appareil ? -----------------------------------------------------
    def present(self, appareil_id, modele):
        lien = self.c.liens.get(appareil_id)
        if not lien:
            return False
        locaux = {m.get("chemin"): m.get("taille") for m in lien.modeles}
        attendus = [chemin_sur_appareil(modele, i) for i in range(len(modele["fichiers"]))]
        if p := chemin_projecteur(modele):
            attendus.append(p)
        return all(a in locaux for a in attendus)

    async def envoyer(self, ctx, appareil_id, modele_id, mode="auto"):
        """Met le modèle sur l'appareil. mode « auto » : l'appareil le télécharge lui-même depuis Hugging Face s'il
        a Internet, sinon le PC le pousse par SSH depuis son stock (reprise si coupure). « ssh » force le PC."""
        modele = self.stockage.modele(modele_id)
        if not modele:
            raise ErreurAppareil("modèle absent du stock du PC", "introuvable")
        if self.present(appareil_id, modele):
            self.stockage.installer(appareil_id, modele_id)
            return {"deja": True}
        fichiers = [(i, chemin_sur_appareil(modele, i), self.stock.chemin(modele, i)) for i in range(len(modele["fichiers"]))]
        if (p := chemin_projecteur(modele)) and (pc := self.stock.chemin_projecteur(modele)):
            fichiers.append(("projecteur", p, pc))
        total = sum(f[2].stat().st_size for f in fichiers)
        etat = self.c.etat(appareil_id)
        libre = ((etat or {}).get("mesure") or {}).get("disque_libre")
        if libre is not None and libre < total * 1.05:
            raise ErreurAppareil("pas assez de place sur la carte SD / le disque de l'appareil", "disque")
        self.c.definir_activite(appareil_id, "envoi", modele_id, ctx.id)
        try:
            deja = 0
            for _index, relatif, local in fichiers:
                taille = local.stat().st_size

                async def prog(fait, _taille, deja=deja):
                    await ctx.progression((deja + fait) / total, {"octets": deja + fait, "total": total})
                direct = False
                if mode != "ssh" and modele.get("depot") and modele.get("origine") == "huggingface" and isinstance(_index, int):
                    url = f"https://huggingface.co/{modele['depot']}/resolve/main/{modele['fichiers'][_index]}"
                    try:
                        await self.c.telecharger_direct(appareil_id, relatif, taille, url, prog)
                        direct = True
                    except ErreurAppareil as e:
                        if mode == "direct":
                            raise
                        journal.info("téléchargement direct impossible (%s) : envoi par SSH", e)
                if not direct:
                    await self.c.envoyer_fichier(appareil_id, local, relatif, prog)
                deja += taille
        finally:
            self.c.definir_activite(appareil_id)
        self.stockage.installer(appareil_id, modele_id)
        return {"modele": modele_id, "octets": total}

    # --- moteur -------------------------------------------------------------------------------
    def reglages_complets(self, appareil_id, modele, reglages, appliques=True):
        """Complète les réglages manquants par les réglages appliqués par l'utilisateur, puis par la proposition
        automatique. Les essais de mesure passent appliques=False : ils comparent toujours à la proposition de base."""
        etat = self.c.etat(appareil_id)
        if not etat:
            raise ErreurAppareil("appareil inconnu", "introuvable")
        if all(k in reglages for k in ("contexte", "type_k", "type_v", "couches_gpu", "threads", "micro_lot", "flash")):
            return reglages
        mesure = etat.get("mesure") or {}
        mat = etat["materiel"]
        # modèle réparti : la mémoire des aides s'ajoute à celle du principal pour choisir la version
        aides = [e for a in (reglages.get("aides") or []) if a != appareil_id and (e := self.c.etat(a))]
        totale = lambda e: (e.get("mesure") or {}).get("ram_totale") or (e["materiel"] or {}).get("ram_totale") or 0  # noqa: E731
        libre = lambda e: E.ram_hors_moteur(e) + ((e.get("aide") or {}).get("memoire_octets") or 0)  # noqa: E731
        appareil = {"ram_totale": (mat.get("ram_totale") or mesure.get("ram_totale") or 0) + sum(totale(e) for e in aides),
                    "ram_disponible": E.ram_hors_moteur(etat)
                    + sum(libre(e) for e in aides),
                    "acceleration": etat["acceleration"], "coeurs": mat.get("coeurs_physiques") or mat.get("coeurs"), "sans_dotprod": O.sans_dotprod(mat),
                    "bande_passante_go_s": etat["fiche"].get("bande_passante_go_s"), "rendement": etat.get("rendement"),
                    "surcout_moteur": etat.get("surcout_moteur"), "compat": etat.get("compat")}
        version = {"format": modele["format"], "taille_octets": modele["taille_octets"], "exacte": True,
                   "projecteur_octets": (modele.get("projecteur") or {}).get("taille_octets", 0)}
        p = O.proposer(modele["architecture"], [version], appareil, reglages.get("objectif", "equilibre"),
                       reglages.get("contexte", 4096), imposer={"format": modele["format"]})["proposition"]
        if not p:
            raise ErreurAppareil("ce modèle ne tient pas dans la mémoire de l'appareil", "trop_gros")
        base = {k: p[k] for k in ("contexte", "type_k", "type_v", "couches_gpu", "threads", "micro_lot", "flash")}
        # réglages que l'utilisateur a appliqués après une auto-optimisation : ils passent avant la proposition
        # automatique, mais pas avant ce que la demande impose
        appliques = (self.stockage.reglages_appliques(appareil_id, modele["id"]) or {}).get("reglages") or {} if appliques else {}
        return {**base, **appliques, **{k: v for k, v in reglages.items() if v is not None}}

    async def demarrer(self, ctx, appareil_id, modele_id, reglages):
        # deux demandes en même temps (deux discussions, API) : la seconde attend et trouve le modèle chargé
        async with self._chargements.setdefault(appareil_id, asyncio.Lock()):
            return await self._demarrer(ctx, appareil_id, modele_id, reglages)

    def _decoupage_vivant(self, principal):
        """Le découpage de ce principal tant qu'il sert encore : moteur chargé et tous ses serveurs d'aide actifs."""
        rep, lien = self.repartitions.get(principal), self.c.liens.get(principal)
        moteur = (lien.moteur if lien else None) or {}
        if not rep or moteur.get("etat") != "pret" or moteur.get("modele") != rep.get("modele"):
            return None
        return rep if all((getattr(self.c.liens.get(a), "rpc", None) or {}).get("actif") for a in rep["aides"]) else None

    def aide_perdu(self, principal):
        """Nom du premier aide d'un découpage dont le serveur ne répond plus (débranché, planté), sinon None."""
        for a in (self.repartitions.get(principal) or {}).get("aides", []):
            if not (getattr(self.c.liens.get(a), "rpc", None) or {}).get("actif"):
                return (self.c.etat(a) or {}).get("nom") or a
        return None

    async def _demarrer(self, ctx, appareil_id, modele_id, reglages):
        modele = self.stockage.modele(modele_id)
        if not modele:
            raise ErreurAppareil("modèle absent du stock du PC", "introuvable")
        if not self.present(appareil_id, modele):
            await ctx.evenement({"type": "etape", "etape": "envoi"})
            await self.envoyer(ctx, appareil_id, modele_id)
        # un découpage déjà chargé n'est pas recalculé : la mémoire libre bouge d'un message à l'autre, le plan avec
        # elle, et chaque écart d'une couche rechargeait tout le modèle
        demandes = sorted(a for a in (reglages.get("aides") or []) if a != appareil_id)
        rep = self._decoupage_vivant(appareil_id)
        if rep and rep["modele"] == modele_id and rep["demandes"] == demandes and reglages.get("couches") == rep["reglages"].get("couches") \
                and all(reglages.get(k) in (None, rep["reglages"].get(k)) for k in CLES_CHARGEMENT):
            moteur = self.c.liens[appareil_id].moteur
            return {"deja": True, "reglages": {**{k: v for k, v in reglages.items() if v is not None}, **rep["reglages"]},
                    "chargement_s": moteur.get("chargement_s"), "memoire_octets": moteur.get("memoire_octets"),
                    "tampons": moteur.get("tampons"), "estimation": rep["estimation"], "vitesse_estimee": None, "repartition": rep["plan"]}
        if not demandes and appareil_id in self.repartitions:
            await self.arreter(appareil_id)      # relancé seul : les aides rendent leur mémoire
        r = self.reglages_complets(appareil_id, modele, reglages)
        choisi = (self.c.etat(appareil_id) or {}).get("moteur_choisi") or {}
        # en groupe, un appareil dont le moteur ne convient pas (version, pas de RPC) lance le moteur de groupe
        aides = [a for a in (r.get("aides") or []) if a != appareil_id]
        etats = [self.c.etat(a) for a in [appareil_id] + aides]
        variantes = RP.moteurs_du_groupe(etats)[0] if aides and None not in etats else {}
        change = variantes.get(appareil_id) == MO.GROUPE
        if change:
            choisi = {"variante": MO.GROUPE, "compat": None}
        compat = choisi.get("compat")
        args = O.arguments_llama(r, "{MODELES}/" + chemin_sur_appareil(modele), compat=compat,
                                 journal_detaille=choisi.get("variante") != "systeme")
        if p := chemin_projecteur(modele):
            args += ["--mmproj", "{MODELES}/" + p]
        lien = self.c.liens.get(appareil_id)
        etat = self.c.etat(appareil_id)
        est = E.estimer(modele["architecture"], modele["taille_octets"], r["contexte"], r["type_k"], r["type_v"],
                        r["micro_lot"], r["flash"], "cpu" if change else etat["acceleration"],
                        (modele.get("projecteur") or {}).get("taille_octets", 0), compat, etat.get("surcout_moteur"))
        vitesse = E.vitesse_estimee(modele["taille_octets"], etat["fiche"].get("bande_passante_go_s"),
                                    etat.get("rendement") or O.RENDEMENT_DEFAUT.get(etat["acceleration"], 0.45),
                                    modele["format"], compat)
        aides = [a for a in (r.get("aides") or []) if a != appareil_id]
        await self.liberer(appareil_id)
        if aides:
            return await self._demarrer_reparti(ctx, appareil_id, modele, modele_id, r, args, aides, est, variantes)
        await self.arreter_aides(appareil_id)
        if lien and lien.moteur.get("etat") == "pret" and lien.moteur.get("modele") == modele_id \
                and lien.moteur.get("args") == args:
            return {"deja": True, "reglages": r, "chargement_s": lien.moteur.get("chargement_s"),
                    "memoire_octets": lien.moteur.get("memoire_octets"), "tampons": lien.moteur.get("tampons"),
                    "estimation": est, "vitesse_estimee": vitesse}
        await ctx.evenement({"type": "etape", "etape": "chargement"})
        # le moteur a été choisi et essayé à l'ajout de l'appareil (voir installation.py)
        choix = etat.get("moteur_choisi") or {}
        if not choix.get("ok"):
            raise ErreurAppareil("aucun moteur d'inférence installé : choisissez-en un sur la page de l'appareil",
                                 "moteur")
        self.c.definir_activite(appareil_id, "chargement", modele_id, ctx.id)
        try:
            rep = await self.c.appeler(appareil_id, "moteur.demarrer", {
                "modele": modele_id, "args": args, "variante": choix["variante"]}, delai=1000)
        except ErreurAppareil as e:
            if inconnue := re.search(r"unknown model architecture: '([^']+)'", str(e)):
                raise ErreurAppareil(f"le moteur de {etat.get('nom', 'cet appareil')} est trop ancien pour ce type de modèle "
                                     f"({inconnue[1]}) : choisissez un autre modèle ou un autre appareil", "moteur") from e
            raise
        finally:
            self.c.definir_activite(appareil_id)
        # mémoire estimée contre mesurée : la base de la calibration
        mesuree = rep.get("memoire_octets")
        rapporte = rep.get("tampons") or None
        if mesuree:
            self.stockage.ajouter_observation(appareil=appareil_id, modele=modele_id, reglages=r,
                                              estime_octets=int(est["total"]), mesure_octets=int(mesuree),
                                              detail=detail_observation(est, rapporte, mesuree, etat["acceleration"]))
        return {"reglages": r, "chargement_s": rep.get("chargement_s"), "memoire_octets": mesuree,
                "tampons": rapporte, "estimation": est, "vitesse_estimee": vitesse}

    async def servir_a_la_demande(self, modele_id, indice=""):
        """Charge un modèle du stock du PC pour l'API /v1 et dit où il tourne : {appareil, nom, modele}.
        `indice` : nom ou identifiant d'un edge, ou nom d'un groupe (le modèle est alors découpé si aucun membre ne le porte
        seul). Sans indice : l'edge en ligne qui le porte, de préférence sans rien d'autre en cours."""
        modele = self.stockage.modele(modele_id)
        if not modele:
            raise ErreurAppareil("modèle absent du stock du PC", "introuvable")
        groupe = next((g for g in self.stockage.groupes() if indice and indice in (g["nom"], g["id"])), None)
        aides = []
        if groupe:
            decoupe = self.decoupage_groupe(groupe["id"], modele_id)
            if decoupe:
                principal, aides = decoupe[0], decoupe[1:]
            else:
                ordre = [c["id"] for c in self.candidats_groupe(groupe["id"], modele_id) if c["en_ligne"] and c["tient"] and not c["exclu"]]
                if not ordre:
                    raise ErreurAppareil("aucun edge du groupe ne peut porter ce modèle", "memoire")
                principal = ordre[0]
        else:
            def tient(id_):
                try:
                    self.reglages_complets(id_, modele, {})
                    return True
                except ErreurAppareil:
                    return False

            def occupe(id_):          # charger ici remplacerait un autre modèle en train de servir quelqu'un
                m = (self.c.liens.get(id_).moteur if self.c.liens.get(id_) else None) or {}
                return (1 if m.get("etat") == "pret" and m.get("modele") != modele_id else 0, self.file.get(id_, 0))
            libres = [e["id"] for e in self.c.etats() if e["statut"] == "approuve" and e.get("en_ligne")
                      and (not indice or indice in (e["nom"], e["id"])) and tient(e["id"])]
            if not libres:
                raise ErreurAppareil("ce modèle ne tient sur aucun edge en ligne" + (f" nommé « {indice} »" if indice else ""), "memoire")
            principal = min(libres, key=occupe)
        await self.demarrer(CONTEXTE_API, principal, modele_id, {"aides": aides} if aides else {})
        return {"appareil": principal, "nom": (self.c.etat(principal) or {}).get("nom"), "modele": modele_id}

    async def arreter(self, appareil_id):
        for principal, rep in list(self.repartitions.items()):
            if principal != appareil_id and appareil_id in rep["aides"]:
                try:
                    await self.arreter(principal)  # sans cet aide, le modèle découpé ne répond plus
                except ErreurAppareil:
                    pass          # principal débranché : l'aide doit rester utilisable
        lien = self.c.liens.get(appareil_id)
        servis = adresses_rpc(lien.moteur if lien else None)
        try:
            return await self.c.appeler(appareil_id, "moteur.arreter", {}, delai=30)
        finally:
            await self.arreter_aides(appareil_id)
            for id_, l in list(self.c.liens.items()):
                if (l.rpc or {}).get("actif") and f"{l.rpc.get('hote')}:{l.rpc.get('port')}" in servis:
                    await self._arreter_rpc(id_)

    # --- modèle réparti sur plusieurs appareils (voir repartition.py) -----------------------------
    async def _arreter_rpc(self, aide):
        try:
            await self.c.appeler(aide, "rpc.arreter", {}, delai=20)
        except ErreurAppareil:
            pass          # hors ligne : repris au prochain lancement sur cet appareil

    async def arreter_aides(self, principal):
        for aide in (self.repartitions.pop(principal, None) or {}).get("aides", []):
            await self._arreter_rpc(aide)

    async def liberer(self, appareil_id):
        """Avant de lancer quoi que ce soit sur cet appareil : s'il aide un modèle découpé, ce découpage s'arrête ; un
        serveur d'aide que plus aucun moteur n'utilise (PC redémarré, principal planté) est arrêté, il garde de la mémoire."""
        for principal, rep in list(self.repartitions.items()):
            if principal != appareil_id and appareil_id in rep["aides"]:
                try:
                    await self.arreter(principal)
                except ErreurAppareil:
                    pass          # principal débranché : l'aide doit rester utilisable
        utilises = {a for l in self.c.liens.values() for a in adresses_rpc(l.moteur)}
        lien = self.c.liens.get(appareil_id)
        rpc = (lien.rpc if lien else None) or {}
        if rpc.get("actif") and f"{rpc.get('hote')}:{rpc.get('port')}" not in utilises:
            await self._arreter_rpc(appareil_id)

    async def _demarrer_reparti(self, ctx, appareil_id, modele, modele_id, r, args, aides, est, variantes):
        etats = [self.c.etat(a) for a in [appareil_id] + aides]
        if None in etats:
            raise ErreurAppareil("appareil inconnu", "introuvable")
        problemes = RP.verifier(etats[0], etats[1:])
        if problemes:
            raise ErreurAppareil("répartition impossible : " + " ; ".join(problemes), "repartition")
        en_cours = (self.repartitions.get(appareil_id) or {}).get("aides", [])
        for a in aides:
            if a not in en_cours:
                await self.liberer(a)
                lien_aide = self.c.liens.get(a)
                if lien_aide and (lien_aide.moteur or {}).get("etat") == "pret":
                    await self.c.appeler(a, "moteur.arreter", {}, delai=30)   # un groupe est un seul appareil
        profils = [RP.profil(e, variantes.get(e["id"]) == MO.GROUPE) for e in etats]
        # le principal mesure lui-même le trajet vers chaque aide : adresse à utiliser, et temps aller-retour du plan
        joints = {}
        for e in etats[1:]:
            j = await self.c.joindre_depuis(appareil_id, e["id"])
            if not j:
                raise ErreurAppareil(f"{etats[0]['nom']} ne joint {e['nom']} sur aucune adresse du réseau local", "repartition")
            joints[e["id"]] = j
        try:
            p = RP.plan(modele["architecture"], modele["taille_octets"], r["contexte"], r["type_k"], profils, r["micro_lot"],
                        r["flash"], None if variantes.get(appareil_id) == MO.GROUPE else etats[0].get("compat"), manuel=r.get("couches"), rtt_ms=[joints[e["id"]]["ms"] for e in etats[1:]])
        except RP.ErreurRepartition as e:
            raise ErreurAppareil(str(e), "repartition")
        if not p["possible"]:
            raise ErreurAppareil("même réparti sur ces appareils, le modèle ne tient pas en mémoire", "trop_gros")
        await self.arreter_aides(appareil_id)
        await ctx.evenement({"type": "etape", "etape": "repartition"})
        # un serveur RPC par aide qui reçoit des couches, sur son adresse du réseau local seulement
        adresses, utilises, ts = [], [], []
        self.repartitions[appareil_id] = {"aides": utilises, "demandes": sorted(aides), "modele": modele_id, "reglages": r,
                                          "estimation": est, "plan": p}
        self.c.definir_activite(appareil_id, "chargement", modele_id, ctx.id)
        try:
            for id_, v in variantes.items():
                if v == MO.GROUPE:
                    await ctx.evenement({"type": "etape", "etape": "moteur", "detail": "moteur de groupe"})
                    await self.c.assurer_moteur_groupe(id_, self.stock, ctx)
            for e, ligne in zip(etats[1:], p["appareils"][1:]):
                if not ligne["couches"]:
                    continue
                ip = joints[e["id"]]["ip"]
                rep = await self.c.appeler(e["id"], "rpc.demarrer", {
                    "variante": variantes[e["id"]], "hote": ip,
                    "threads": (e["materiel"] or {}).get("coeurs_physiques") or (e["materiel"] or {}).get("coeurs")}, delai=60)
                adresses.append(f"{rep['hote']}:{rep['port']}")
                utilises.append(e["id"])
                ts.append(ligne["couches"])
            await ctx.evenement({"type": "etape", "etape": "chargement"})
            try:
                complets = RP.arguments(args, adresses, {"ngl": p["ngl"], "ts": ts})
            except RP.ErreurRepartition as e:
                raise ErreurAppareil(str(e), "repartition")
            rep = await self.c.appeler(appareil_id, "moteur.demarrer", {
                "modele": modele_id, "args": complets, "variante": variantes[appareil_id]}, delai=1000)
        except Exception:
            await self.arreter_aides(appareil_id)
            raise
        finally:
            self.c.definir_activite(appareil_id)
        # mesuré : le principal (sa mémoire, sans les couches des aides) et chaque aide (son serveur RPC)
        distants = rep.get("distants") or {}
        p["appareils"][0]["mesure"] = rep.get("memoire_octets")
        p["appareils"][0]["rapporte"] = rep.get("tampons")
        for aide, adresse in zip(utilises, adresses):
            ligne = next(x for x in p["appareils"] if x["id"] == aide)
            ligne["rapporte"] = distants.get(adresse)
            # llama-server se dit prêt avant que l'aide ait fini de recevoir ses couches : on relit sa
            # mémoire jusqu'à ce qu'elle couvre les tampons qu'il a reçus (5 s au plus)
            attendu = 0.8 * sum((ligne.get("rapporte") or {}).values())
            for _ in range(10):
                try:
                    ligne["mesure"] = (await self.c.appeler(aide, "rpc.etat", {}, delai=20)).get("memoire_octets")
                except ErreurAppareil:
                    break
                if (ligne["mesure"] or 0) >= attendu:
                    break
                await asyncio.sleep(0.5)
        return {"reglages": r, "chargement_s": rep.get("chargement_s"), "memoire_octets": rep.get("memoire_octets"),
                "tampons": rep.get("tampons"), "estimation": est, "vitesse_estimee": None, "repartition": p}

    # --- génération ---------------------------------------------------------------------------
    async def _surveiller_aides(self, principal, flux):
        """Le flux de la réponse, interrompu dès qu'un aide du découpage disparaît : sans lui llama-server attend sans fin."""
        suite = flux.__aiter__()
        try:
            while True:
                attente = asyncio.ensure_future(suite.__anext__())
                try:
                    while not (await asyncio.wait({attente}, timeout=1))[0]:
                        if perdu := self.aide_perdu(principal):
                            raise ErreurAppareil(phrase_aide_perdu(perdu), "repartition")
                finally:
                    if not attente.done():
                        attente.cancel()
                        await asyncio.gather(attente, return_exceptions=True)
                try:
                    yield attente.result()
                except StopAsyncIteration:
                    return
        finally:
            if fermer := getattr(suite, "aclose", None):
                await fermer()

    def contexte_diagnostic(self, appareil_id):
        """Ce que le diagnostic doit savoir du moteur chargé : accélération, couches sur le GPU,
        vitesse d'écriture attendue (bande passante de la carte, rendement recalé)."""
        lien, etat = self.c.liens.get(appareil_id), self.c.etat(appareil_id) or {}
        moteur = (lien.moteur if lien else None) or {}
        modele = self.stockage.modele(moteur["modele"]) if moteur.get("modele") else None
        accel = etat.get("acceleration", "cpu")
        vitesse = E.vitesse_estimee(modele["taille_octets"], (etat.get("fiche") or {}).get("bande_passante_go_s"),
                                    etat.get("rendement") or O.RENDEMENT_DEFAUT.get(accel, 0.45),
                                    modele["format"], (etat.get("moteur_choisi") or {}).get("compat")) if modele else None
        reparti = appareil_id in self.repartitions
        reseau = {}
        if reparti:
            # réparti : la vitesse attendue est celle du plan (calcul de chaque appareil + trajets réseau mesurés)
            v = (self.repartitions[appareil_id].get("plan") or {}).get("vitesse") or {}
            vitesse = v.get("tokens_s")
            if v.get("reseau_domine"):
                reseau = {"reseau_domine": True, "part_reseau": v["part_reseau"], "reseau_ms": v["reseau_ms"], "calcul_ms": v["calcul_ms"]}
        # découpé : les « couches GPU » du journal sont celles des aides
        return {"acceleration": accel, "couches_gpu": None if "--rpc" in (moteur.get("args") or []) else moteur.get("couches_gpu"), "vitesse_estimee": vitesse,
                "reparti": reparti, **reseau}

    async def generer(self, appareil_id, corps, sur_morceau=None, discussion=None):
        """Envoie une requête de chat à llama-server sur l'appareil ; renvoie texte + mesures
        (avec le diagnostic de ce qui a pu freiner la réponse)."""
        lien = self.c.liens.get(appareil_id)
        t0 = time.time()
        texte, raisonnement, timings, fin = [], [], {}, {}
        premier = None
        try:
            async for msg in self._surveiller_aides(appareil_id, self._flux(appareil_id, corps, discussion)):
                if msg.get("type") == "flux":
                    d = msg.get("donnees") or {}
                    if d.get("timings"):
                        timings = d["timings"]
                    for choix in d.get("choices") or []:
                        delta = choix.get("delta") or {}
                        morceau = delta.get("content") or ""
                        pense = delta.get("reasoning_content") or ""
                        if (morceau or pense) and premier is None:
                            premier = time.time()
                        if morceau:
                            texte.append(morceau)
                        if pense:
                            raisonnement.append(pense)
                        if sur_morceau and (morceau or pense):
                            await sur_morceau(morceau, pense)
                elif msg.get("type") == "fin":
                    fin = msg
        except ErreurAppareil:
            # llama-server arrêté pendant la réponse : si le système l'a tué faute de mémoire, on
            # le dit (l'état du moteur arrive juste après l'erreur de la requête)
            for _ in range(10):
                if lien and lien.moteur.get("arret"):
                    break
                await asyncio.sleep(0.2)
            if lien and lien.moteur.get("arret") == "memoire":
                raise ErreurAppareil("le système a arrêté le moteur pendant la réponse, faute de mémoire : réduisez "
                                     "le contexte ou prenez une version plus légère du modèle", "memoire") from None
            raise
        t1 = time.time()
        mesures = {
            "tokens_prompt": timings.get("prompt_n"), "tokens_generes": timings.get("predicted_n"),
            "prefill_tokens_s": timings.get("prompt_per_second"), "ecriture_tokens_s": timings.get("predicted_per_second"),
            "prefill_ms": timings.get("prompt_ms"), "ecriture_ms": timings.get("predicted_ms"),
            "ttft_s": fin.get("ttft_s") or ((premier - t0) if premier else None),
            "duree_s": fin.get("duree_s") or (t1 - t0), "en_cache": timings.get("cache_n"),
        }
        if lien:
            mesures.update(resume_mesures(lien.mesures, t0, t1))
            contexte = self.contexte_diagnostic(appareil_id)
            mesures["diagnostic"] = D.diagnostiquer(D.fenetre(lien.mesures, t0, t1), mesures, contexte)
            mesures["causes"] = D.causes(mesures["diagnostic"], mesures.get("ecriture_tokens_s"), contexte.get("vitesse_estimee"))
            mesures["vitesse_attendue"] = contexte.get("vitesse_estimee")     # sert au dépannage (« pourquoi c'est lent ? »)
        if mesures.get("puissance_moyenne_w") and mesures.get("ecriture_tokens_s"):
            mesures["joules_par_token"] = mesures["puissance_moyenne_w"] / mesures["ecriture_tokens_s"]
            if mesures.get("puissance_moteur_w"):
                mesures["joules_par_token_moteur"] = mesures["puissance_moteur_w"] / mesures["ecriture_tokens_s"]
        self._noter_vitesse(appareil_id, mesures)
        return {"texte": "".join(texte), "raisonnement": "".join(raisonnement), "mesures": mesures}

    def _noter_vitesse(self, appareil_id, mesures):
        """Garde la vitesse de cette réponse (historique, dérives) et recale le rendement de l'appareil dessus."""
        lien = self.c.liens.get(appareil_id)
        modele_id = ((lien.moteur if lien else None) or {}).get("modele")
        if not modele_id or not mesures.get("ecriture_tokens_s"):
            return
        degrade = bool(mesures.get("bridage") or D.memoire_degradee(mesures.get("diagnostic")))
        self.stockage.ajouter_vitesse(appareil=appareil_id, modele=modele_id, ecriture=mesures["ecriture_tokens_s"],
                                      prefill=mesures.get("prefill_tokens_s"), n_gen=mesures.get("tokens_generes"),
                                      n_prompt=mesures.get("tokens_prompt"), temp_c=mesures.get("temp_max_c"),
                                      degrade=int(degrade), reparti=int(appareil_id in self.repartitions))
        self.recaler_rendement(appareil_id)
        self.c.derives[appareil_id] = AN.deriver(self.stockage.vitesses(appareil_id, 100))

    def recaler_rendement(self, appareil_id):
        """Rendement = médiane (mesuré / plafond mémoire) des dernières mesures saines de l'appareil (roofline.py)."""
        etat = self.c.etat(appareil_id) or {}
        bp = (etat.get("fiche") or {}).get("bande_passante_go_s")
        if not bp:
            return None
        compat = (etat.get("moteur_choisi") or {}).get("compat")
        points = []
        for v in self.stockage.vitesses(appareil_id, 40):
            m = self.stockage.modele(v["modele"])
            if m:
                points.append({**v, "poids_octets": m["taille_octets"], "format": m["format"], "compat": compat})
        r = RL.rendement_mesure(points, bp)
        if r and r != etat.get("rendement"):
            self.stockage.enregistrer_appareil(appareil_id, rendement=r)
        return r

    def _flux(self, appareil_id, corps, discussion=None):
        params = {"corps": {**corps, "stream": True}}
        if discussion:
            params["discussion"] = discussion     # l'appareil garde une copie locale de la discussion
        return self.c.appeler_flux(appareil_id, "generer", params, delai_silence=300)

    def candidats_groupe(self, groupe_id, modele_id, forcer=None):
        """Edges du groupe classés pour servir une requête avec ce modèle (voir repartiteur.py)."""
        g = self.stockage.groupe(groupe_id)
        modele = self.stockage.modele(modele_id)
        if not g or not modele:
            raise ErreurAppareil("groupe ou modèle introuvable", "introuvable")
        # un découpage dont le moteur est tombé ne retient plus ses aides
        aides = {a for principal, rep in self.repartitions.items() if self.c.activites.get(principal)
                 or ((getattr(self.c.liens.get(principal), "moteur", None) or {}).get("etat") in ("pret", "demarrage"))
                 for a in rep["aides"]}
        liste = []
        for id_ in g["membres"]:
            e = self.c.etat(id_)
            if not e:
                continue
            lien = self.c.liens.get(id_)
            moteur = (lien.moteur if lien else None) or {}
            try:
                self.reglages_complets(id_, modele, {})
                tient = True
            except ErreurAppareil:
                tient = False
            activite = self.c.activites.get(id_)
            occupe = 1 if activite and activite["type"] != "discussion" else 0     # un test en cours compte comme une requête
            # requêtes lancées depuis l'interface de l'edge elle-même : l'agent les compte, le PC ne les voit pas passer
            locales = int((e.get("mesure") or {}).get("requetes_locales") or 0)
            liste.append({"id": id_, "nom": e["nom"], "en_ligne": bool(e.get("en_ligne")), "tient": tient, "aide": id_ in aides,
                          "charge": moteur.get("etat") == "pret" and moteur.get("modele") == modele_id,
                          "file": self.file.get(id_, 0) + occupe + locales, "locales": locales,
                          "vitesse": E.vitesse_estimee(modele["taille_octets"], (e.get("fiche") or {}).get("bande_passante_go_s"),
                                                       e.get("rendement") or O.RENDEMENT_DEFAUT.get(e.get("acceleration"), 0.45),
                                                       modele["format"], (e.get("moteur_choisi") or {}).get("compat"))})
        return RT.classer(liste, forcer)

    def bilan_decoupage(self, groupe_id, modele_id):
        """Un groupe compte comme un seul appareil : le modèle est découpé entre ses edges en ligne.
        -> {ids: [principal, aides...] ou None si impossible, plan, annonces: [ce qu'il faut savoir]}."""
        liste = self.candidats_groupe(groupe_id, modele_id)
        modele = self.stockage.modele(modele_id)
        rien = lambda *textes, plan=None: {"ids": None, "plan": plan, "annonces": list(textes)}  # noqa: E731
        if not (modele.get("architecture") or {}).get("num_layers"):
            return rien("Ce modèle ne se découpe pas : son nombre de couches est inconnu.")
        etats = [self.c.etat(c["id"]) for c in liste if c["en_ligne"]]
        if len(etats) < 2:
            return rien("Il faut au moins deux edges du groupe en ligne pour découper le modèle.")
        etats.sort(key=lambda e: -RP.profil(e)["utilisable"])
        problemes = RP.verifier(etats[0], etats[1:])
        if problemes:
            return rien(*problemes)
        try:
            r = self.reglages_complets(etats[0]["id"], modele, {"aides": [e["id"] for e in etats[1:]]})
        except (ErreurAppareil, AttributeError, KeyError):
            r = {}
        variantes = RP.moteurs_du_groupe(etats)[0]
        p = RP.plan(modele["architecture"], modele["taille_octets"], r.get("contexte", 4096), r.get("type_k", "f16"),
                    [RP.profil(e, variantes.get(e["id"]) == MO.GROUPE) for e in etats], r.get("micro_lot", 512), r.get("flash", False))
        textes = RP.annonces(p, variantes, {e["id"]: e.get("acceleration") for e in etats},
                             lents=sans_dotprod_au_calcul(etats, variantes), format_=modele.get("format"))
        if not p["possible"]:
            return rien("Même découpé entre ces edges, le modèle ne tient pas en mémoire.", plan=p)
        ids = [etats[0]["id"]] + [e["id"] for e, ligne in zip(etats[1:], p["appareils"][1:]) if ligne["couches"]]
        return {"ids": ids if len(ids) > 1 else None, "plan": p, "annonces": textes}

    def decoupage_groupe(self, groupe_id, modele_id):
        """[principal, aides...] si le groupe peut découper le modèle, sinon None (les requêtes sont alors réparties)."""
        for principal in list(self.repartitions):
            rep = self._decoupage_vivant(principal)
            if rep and rep["modele"] == modele_id and {principal, *rep["demandes"]} <= set(self.stockage.groupe(groupe_id)["membres"]):
                return [principal, *rep["demandes"]]
        return self.bilan_decoupage(groupe_id, modele_id)["ids"]

    def _ordre(self, d, groupe_id, exclus):
        """Edges à essayer pour cette discussion, dans l'ordre : ceux du groupe classés par le répartiteur (sauf ceux déjà
        essayés), ou l'appareil de la discussion."""
        if not groupe_id:
            return [d["appareil"]] if d["appareil"] not in exclus else []
        r = self.stockage.discussion(d["id"])["reglages"] or {}
        return [c["id"] for c in self.candidats_groupe(groupe_id, d["modele"], r.get("forcer")) if not c["exclu"] and c["id"] not in exclus]

    def lancer_reponse(self, discussion_id, contenu, image=None):
        d = self.stockage.discussion(discussion_id)
        if not d:
            raise ErreurAppareil("discussion introuvable", "introuvable")
        groupe_id = (d["reglages"] or {}).get("groupe")
        decouper = groupe_id and (d["reglages"] or {}).get("mode_groupe") != "repartir"
        decoupe = self.decoupage_groupe(groupe_id, d["modele"]) if decouper else None
        premier = decoupe[:1] if decoupe else self._ordre(d, groupe_id, [])      # refuse tout de suite si personne ne peut répondre
        if not premier:
            raise ErreurAppareil("aucun edge du groupe ne peut répondre (hors ligne, trop petit ou occupé à découper un modèle)", "hors_ligne")
        self.stockage.ajouter_message(discussion_id, "user", contenu, {"image": bool(image)} if image else None)
        if not d["titre"]:
            self.stockage.modifier_discussion(discussion_id, titre=contenu.strip().splitlines()[0][:60])

        async def travail(ctx):
            reglages = d["reglages"] or {}
            if groupe_id:      # le découpage se décide à chaque réponse : on oublie celui de la précédente
                reglages = {k: v for k, v in reglages.items() if k not in ("aides", "couches")}
                if decoupe:
                    reglages["aides"] = decoupe[1:]
                # écrit avant le chargement (qui peut être long) : le panneau montre tout de suite les edges concernés
                self.stockage.modifier_discussion(discussion_id, reglages=reglages)
            essayes = []
            while True:
                # le choix et la réservation dans la file se font sans attente entre les deux : des requêtes
                # simultanées voient chacune la file telle que les précédentes l'ont laissée
                ordre = [a for a in decoupe[:1] if a not in essayes] if decoupe else self._ordre(d, groupe_id, essayes)
                if not ordre:
                    raise ErreurAppareil("aucun edge du groupe ne peut répondre", "hors_ligne")
                appareil = ordre[0]
                essayes.append(appareil)
                self.file[appareil] = self.file.get(appareil, 0) + 1
                recu = False
                try:
                    if groupe_id:
                        self.stockage.modifier_discussion(discussion_id, appareil=appareil)
                        await ctx.evenement({"type": "appareil", "id": appareil, "nom": (self.c.etat(appareil) or {}).get("nom"),
                                             "reprise": len(essayes) > 1})
                    dem = await self.demarrer(ctx, appareil, d["modele"], reglages)
                    if dem.get("reglages") and dem["reglages"] != reglages:
                        reglages = {**reglages, **dem["reglages"]}
                        self.stockage.modifier_discussion(discussion_id, reglages=reglages)
                    historique = self.stockage.discussion(discussion_id)["messages"]
                    messages = [{"role": m["role"], "content": m["contenu"]} for m in historique if m["role"] in ("user", "assistant")]
                    if image and messages:
                        messages[-1]["content"] = [{"type": "text", "text": contenu},
                                                   {"type": "image_url", "image_url": {"url": image}}]
                    await ctx.evenement({"type": "etape", "etape": "generation"})
                    self.c.definir_activite(appareil, "discussion", discussion_id, ctx.id)

                    async def morceau(m, p):
                        nonlocal recu
                        recu = True
                        await ctx.evenement({"type": "token", "texte": m, "pense": p})
                    try:
                        r = await self.generer(appareil, {"messages": messages, "temperature": reglages.get("temperature", 0.7),
                                                          "max_tokens": reglages.get("max_tokens", 1024),
                                                          "cache_prompt": True}, morceau,
                                               discussion={"id": discussion_id, "titre": self.stockage.discussion(discussion_id)["titre"]})
                    finally:
                        self.c.definir_activite(appareil)
                    break
                except ErreurAppareil as erreur:
                    perdu = self.aide_perdu(appareil)
                    for _ in range(15):      # l'erreur du principal peut arriver avant le signalement de l'aide
                        if perdu or appareil not in self.repartitions:
                            break
                        await asyncio.sleep(0.2)
                        perdu = self.aide_perdu(appareil)
                    if perdu:
                        await self.arreter(appareil)
                        raise ErreurAppareil(phrase_aide_perdu(perdu), "repartition") from erreur
                    # un autre edge du groupe peut reprendre, tant que rien n'a été écrit à l'écran
                    if recu or decoupe or not groupe_id or not self._ordre(d, groupe_id, essayes):
                        raise
                    journal.warning("edge %s en échec, reprise sur un autre edge du groupe", appareil)
                finally:
                    self.file[appareil] = max(0, self.file.get(appareil, 1) - 1)
            r["mesures"]["chargement_s"] = dem.get("chargement_s")
            if groupe_id:
                r["mesures"]["appareil"] = {"id": appareil, "nom": (self.c.etat(appareil) or {}).get("nom")}
            id_msg = self.stockage.ajouter_message(discussion_id, "assistant", r["texte"],
                                                   {**r["mesures"], "raisonnement": r["raisonnement"] or None})
            return {"message": id_msg, "mesures": r["mesures"]}

        return self.taches.lancer("discussion", travail, appareil=premier[0], modele=d["modele"],
                                  parametres={"discussion": discussion_id})
