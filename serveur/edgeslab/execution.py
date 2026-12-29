# faire tourner un modèle sur un appareil : l'envoyer si besoin, (re)démarrer llama-server avec
# les réglages choisis, puis discuter avec lui en mesurant chaque réponse.
#
# Une réponse est une tâche en arrière-plan : elle continue si l'onglet est fermé, et un clic sur
# l'appareil retrouve le flux de tokens en cours.
import asyncio
import statistics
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
from . import choix_moteur as CM
from . import moteurs as MO
from . import gguf
from . import support as SU
from .api_openai import ContexteSilencieux
from .appareils import ErreurAppareil
from .stock import VERSION_LLAMA, dossier_modele, identifiant

journal = logging.getLogger("edgeslab.execution")



def chemin_sur_appareil(modele, index=0):
    """Chemin relatif (dans le dossier modèles de l'agent) d'un fichier du modèle."""
    return f"{dossier_modele(modele['id'])}/{Path(modele['fichiers'][index]).name}"


def arch_du(modele):
    """Architecture d'un modèle du stock, avec son dépôt (dont le nom donne parfois ses paramètres actifs)."""
    return {**(modele.get("architecture") or {}), "depot": modele.get("depot")}


def chemin_projecteur(modele):
    p = modele.get("projecteur")
    return f"{dossier_modele(modele['id'])}/{Path(p['fichier']).name}" if p else None


def chemin_brouillon(modele):
    b = modele.get("brouillon")
    return f"{dossier_modele(modele['id'])}/{Path(b['fichier']).name}" if b else None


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



def debit_disque(etat):
    """Débit de lecture du disque d'un appareil, en Go/s : mesuré par l'agent, sinon typique de son support."""
    disque = ((etat or {}).get("materiel") or {}).get("disque") or {}
    return disque.get("debit_lecture_go_s") or E.DEBIT_DISQUE_DEFAUT.get(disque.get("support"), E.DEBIT_DISQUE_DEFAUT["emmc"])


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


def timings_usage(u):
    """Mesures au format de llama-server (« timings ») d'après l'« usage » de fin de flux d'un autre moteur
    (mistral.rs donne les durées et les vitesses de lecture et d'écriture)."""
    ms = lambda k: (u.get(k) or 0) * 1000 or None
    return {"prompt_n": u.get("prompt_tokens"), "predicted_n": u.get("completion_tokens"),
            "prompt_per_second": u.get("avg_prompt_tok_per_sec"), "predicted_per_second": u.get("avg_compl_tok_per_sec"),
            "prompt_ms": ms("total_prompt_time_sec"), "predicted_ms": ms("total_completion_time_sec")}


def texte_choix(d):
    """Phrase affichée : moteur retenu, pourquoi, et ce qui est lancé à sa place s'il n'est pas encore intégré."""
    t = f"moteur : {d['nom']} — {d['raison']}"
    if d.get("repli"):
        t += f" (pas encore intégré à EdgesLab : {CM.MOTEURS[d['repli']]['nom']} lancé à sa place)"
    return t


class Execution:
    def __init__(self, stockage, concentrateur, stock, taches):
        self.stockage = stockage
        self.c = concentrateur
        self.stock = stock
        self.taches = taches
        self.documents = None    # documents.Documents, branché par app.py : connaissances consultées (RAG)
        self.repartitions = {}   # principal -> {aides, demandes, modele, reglages, estimation, plan}
        self._chargements = {}   # id appareil -> verrou : un seul chargement de modèle à la fois
        self._pre = {}           # id modèle du stock -> découpeur de mots lu dans son fichier
        self._essais_moteur = set()  # (appareil, modèle) lancés pour mesurer le moteur récent
        self._echec_recent = set()   # (appareil, modèle) où le moteur récent a échoué : plus d'essai
        self.streaming = {}      # id appareil -> modèle lancé en streaming (poids lus sur le disque)
        self.file = {}           # id appareil -> réponses de discussion en cours (attente, chargement ou écriture)

    # --- modèle présent sur l'appareil ? -----------------------------------------------------
    def present(self, appareil_id, modele, brouillon=False, projecteur=True):
        lien = self.c.liens.get(appareil_id)
        if not lien:
            return False
        locaux = {m.get("chemin"): m.get("taille") for m in lien.modeles}
        attendus = [chemin_sur_appareil(modele, i) for i in range(len(modele["fichiers"]))]
        if projecteur and (p := chemin_projecteur(modele)):
            attendus.append(p)
        if brouillon and (b := chemin_brouillon(modele)):
            attendus.append(b)
        return all(a in locaux for a in attendus)

    async def envoyer(self, ctx, appareil_id, modele_id, mode="auto", projecteur=True, brouillon=False):
        """Met le modèle sur l'appareil. mode « auto » : l'appareil le télécharge lui-même depuis Hugging Face s'il
        a Internet, sinon le PC le pousse par SSH depuis son stock (reprise si coupure). « ssh » force le PC."""
        modele = self.stockage.modele(modele_id)
        if not modele:
            raise ErreurAppareil("modèle absent du stock du PC", "introuvable")
        # brouillon (décodage spéculatif) : compté dans « déjà présent », sinon le modèle seul suffisait à ne rien envoyer
        if self.present(appareil_id, modele, brouillon=brouillon, projecteur=projecteur):
            self.stockage.installer(appareil_id, modele_id)
            return {"deja": True}
        fichiers = [(i, chemin_sur_appareil(modele, i), self.stock.chemin(modele, i)) for i in range(len(modele["fichiers"]))]
        if projecteur and (p := chemin_projecteur(modele)) and (pc := self.stock.chemin_projecteur(modele)):
            fichiers.append(("projecteur", p, pc))
        if (b := chemin_brouillon(modele)) and (bc := self.stock.chemin_brouillon(modele)) and bc.exists():
            fichiers.append(("brouillon", b, bc))
        total = sum(f[2].stat().st_size for f in fichiers)
        # un envoi interrompu a pu laisser des fichiers complets sur l'appareil : ils ne sont ni renvoyés ni recomptés
        lien = self.c.liens.get(appareil_id)
        locaux = {m.get("chemin"): m.get("taille") for m in (lien.modeles if lien else [])}
        complets = {relatif for _i, relatif, local in fichiers if locaux.get(relatif) == local.stat().st_size}
        manque = sum(local.stat().st_size for _i, relatif, local in fichiers if relatif not in complets)
        etat = self.c.etat(appareil_id)
        libre = ((etat or {}).get("mesure") or {}).get("disque_libre")
        if libre is not None and libre < manque * 1.05:
            raise ErreurAppareil("pas assez de place sur la carte SD / le disque de l'appareil", "disque")
        self.c.definir_activite(appareil_id, "envoi", modele_id, ctx.id)
        try:
            deja = 0
            for _index, relatif, local in fichiers:
                taille = local.stat().st_size
                if relatif in complets:
                    deja += taille
                    continue

                async def prog(fait, _taille, debit=None, deja=deja):
                    await ctx.progression((deja + fait) / total, {"octets": deja + fait, "total": total, "debit": debit})
                direct = False
                if mode != "ssh" and modele.get("depot") and modele.get("origine") == "huggingface" and isinstance(_index, int):
                    url = f"https://huggingface.co/{modele['depot']}/resolve/main/{modele['fichiers'][_index]}"
                    try:
                        await self.c.telecharger_direct(appareil_id, relatif, taille, url, prog, getattr(self.stock, "jeton_hf", None))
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

    async def installer(self, ctx, appareil_id, depot, version, fiche):
        """Met un modèle de Hugging Face sur l'appareil en une seule tâche. Le PC le télécharge dans son stock pendant
        que l'appareil, s'il a Internet, le télécharge lui-même : la durée est celle du plus lent, pas leur somme.
        Sans Internet sur l'appareil, le PC l'envoie par SSH dès que son propre téléchargement est fini."""
        id_ = identifiant(depot, version["format"])
        if self.stockage.modele(id_):
            return await self.envoyer(ctx, appareil_id, id_)
        noms = list(version["fichiers"])
        tailles = version.get("tailles") or ([version["taille_octets"]] if len(noms) == 1 else None)
        etat = self.c.etat(appareil_id)
        libre = ((etat or {}).get("mesure") or {}).get("disque_libre")
        if libre is not None and libre < version["taille_octets"] * 1.05:
            raise ErreurAppareil("pas assez de place sur la carte SD / le disque de l'appareil", "disque")
        pc = asyncio.ensure_future(self.stock.telecharger(ContexteSilencieux(), depot, version, fiche))
        try:
            if tailles and len(tailles) == len(noms):
                lien = self.c.liens.get(appareil_id)
                locaux = {m.get("chemin"): m.get("taille") for m in (lien.modeles if lien else [])}
                total, deja = sum(tailles), 0
                self.c.definir_activite(appareil_id, "envoi", id_, ctx.id)
                try:
                    for nom, taille in zip(noms, tailles):
                        relatif = f"{dossier_modele(id_)}/{Path(nom).name}"
                        if locaux.get(relatif) != taille:
                            async def prog(fait, _t, debit=None, deja=deja):
                                await ctx.progression((deja + fait) / total, {"octets": deja + fait, "total": total, "debit": debit})
                            try:
                                await self.c.telecharger_direct(appareil_id, relatif, taille, f"https://huggingface.co/{depot}/resolve/main/{nom}",
                                                                prog, getattr(self.stock, "jeton_hf", None))
                            except ErreurAppareil as e:
                                journal.info("téléchargement direct impossible (%s) : le PC enverra le modèle", e)
                                break
                        deja += taille
                finally:
                    self.c.definir_activite(appareil_id)
            await pc
        except BaseException:
            pc.cancel()
            raise
        # projecteur, brouillon et fichiers que l'appareil n'a pas pu télécharger : complétés depuis le stock du PC
        return await self.envoyer(ctx, appareil_id, id_)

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
        # le streaming ne sert que si le modèle ne tient pas en mémoire : on regarde d'abord avec le moteur habituel
        variante, _raison = self.moteur_pour(appareil_id, modele, impose=reglages.get("moteur"))
        recent = variante == MO.GROUPE
        disque = mat.get("disque") or {}
        appareil = {"ram_totale": (mat.get("ram_totale") or mesure.get("ram_totale") or 0) + sum(totale(e) for e in aides),
                    # s'il sert d'aide à un autre modèle découpé, ce découpage s'arrête avant le lancement (liberer) :
                    # la mémoire de son serveur d'aide compte comme libre
                    "ram_disponible": libre(etat) + sum(libre(e) for e in aides),
                    # moteur récent de secours : processeur seul, sans la compatibilité de l'ancien moteur CUDA
                    "acceleration": "cpu" if recent else etat["acceleration"], "coeurs": mat.get("coeurs_physiques") or mat.get("coeurs"),
                    "sans_dotprod": O.sans_dotprod(mat), "bande_passante_go_s": etat["fiche"].get("bande_passante_go_s"),
                    "rendement": None if recent else etat.get("rendement"), "surcout_moteur": etat.get("surcout_moteur"),
                    "compat": None if recent else etat.get("compat"),
                    "disque_libre": mesure.get("disque_libre"), "debit_disque_go_s": disque.get("debit_lecture_go_s"),
                    "support_disque": disque.get("support"),
                    "formats_presents": [modele["format"]] if self.present(appareil_id, modele, projecteur=False) else [],
                    "calibrage_streaming": self.calibrage_streaming(appareil_id)}
        version = {"format": modele["format"], "taille_octets": modele["taille_octets"], "exacte": True,
                   "projecteur_octets": (modele.get("projecteur") or {}).get("taille_octets", 0)}
        o = O.proposer(arch_du(modele), [version], appareil, reglages.get("objectif", "equilibre"),
                       reglages.get("contexte", 4096), imposer={"format": modele["format"]})
        p = o["proposition"]
        if not p:
            st = o["streaming"]
            if st and reglages.get("streaming"):
                coeurs = mat.get("coeurs_physiques") or mat.get("coeurs") or 4
                base = {"contexte": st["contexte"], "type_k": st["type_kv"], "type_v": st["type_kv"], "couches_gpu": 0,
                        "threads": coeurs, "micro_lot": 128, "flash": True, "streaming": True,
                        "vitesse_streaming": round(st["tokens_s"] * ((E.gain_speculatif(modele.get("architecture")) or 1)
                                                                     if reglages.get("speculatif") and modele.get("brouillon") else 1), 3),
                        "premier_mot_s": round(st["premier_mot_s"]),
                        # estimation avant recalage : c'est elle qu'on compare à la mesure
                        "vitesse_streaming_brute": st.get("tokens_s_brut", st["tokens_s"]),
                        "premier_mot_brut": st.get("premier_mot_s_brut", st["premier_mot_s"])}
                return {**base, **{k: v for k, v in reglages.items() if v is not None and k not in base}}
            if st:
                raise ErreurAppareil("ce modèle ne tient pas dans la mémoire de l'appareil ; il peut tourner en lisant ses poids "
                                     f"sur le disque (streaming, ≈ {st['tokens_s']:.2f} token/s) : lancez-le en streaming", "trop_gros")
            refus = o.get("refus_streaming")
            if refus:
                raise ErreurAppareil(f"ce modèle ne tient pas dans la mémoire de l'appareil, et son fichier ({refus['requis'] / 1e9:.1f} Go) "
                                     f"ne tient pas non plus sur son disque ({refus['libre'] / 1e9:.1f} Go libres)", "trop_gros")
            raise ErreurAppareil("ce modèle ne tient pas dans la mémoire de l'appareil", "trop_gros")
        base = {k: p[k] for k in ("contexte", "type_k", "type_v", "couches_gpu", "threads", "micro_lot", "flash")}
        # réglages que l'utilisateur a appliqués après une auto-optimisation : ils passent avant la proposition
        # automatique, mais pas avant ce que la demande impose
        appliques = (self.stockage.reglages_appliques(appareil_id, modele["id"]) or {}).get("reglages") or {} if appliques else {}
        demandes = {k: v for k, v in reglages.items() if v is not None and k not in ("streaming", "vitesse_streaming", "premier_mot_s",
                                                                                         "vitesse_streaming_brute", "premier_mot_brut")}
        return {**base, **appliques, **demandes}

    async def demarrer(self, ctx, appareil_id, modele_id, reglages):
        # deux demandes en même temps (deux discussions, API) : la seconde attend et trouve le modèle chargé
        async with self._chargements.setdefault(appareil_id, asyncio.Lock()):
            self._essais_moteur.discard((appareil_id, modele_id))
            try:
                return await self._demarrer(ctx, appareil_id, modele_id, reglages)
            except ErreurAppareil as e:
                # repli : l'essai du moteur récent a échoué, on revient au moteur de l'appareil et on ne le réessaie plus
                cle = (appareil_id, modele_id)
                if cle not in self._essais_moteur:
                    raise
                self._essais_moteur.discard(cle)
                variante = getattr(self, "_variante_essai", {}).pop(cle, MO.GROUPE)
                self._echec_recent.add((*cle, variante))
                await ctx.evenement({"type": "etape", "etape": "moteur",
                                     "detail": f"le moteur {variante} a échoué ({e}) : retour au moteur de l'appareil"})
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
        # brouillon : celui publié avec le modèle, sinon un petit modèle de la même famille pris dans le stock
        famille = None
        if "speculatif" not in reglages:      # réglages appliqués après une auto-optimisation
            ap = (self.stockage.reglages_appliques(appareil_id, modele_id) or {}).get("reglages") or {}
            if ap.get("speculatif"):
                reglages = {**reglages, "speculatif": ap["speculatif"]}
        # sans fichier en plus : tête MTP du modèle, ou propositions tirées du texte déjà écrit (n-grammes)
        sans_fichier = reglages.get("speculatif") if reglages.get("speculatif") in O.SPECULATIFS_SANS_FICHIER else None
        if sans_fichier == "mtp" and not (modele.get("architecture") or {}).get("mtp"):
            sans_fichier = None
        if reglages.get("speculatif") is True and not modele.get("brouillon"):
            famille = self.stockage.modele(reglages.get("brouillon_modele") or "") or E.brouillon_famille(modele, self.stockage.modeles())
        speculatif = reglages.get("speculatif") is True and bool(modele.get("brouillon") or famille)
        if famille and not self.present(appareil_id, famille, projecteur=False):
            await ctx.evenement({"type": "etape", "etape": "envoi"})
            await self.envoyer(ctx, appareil_id, famille["id"], projecteur=False)
        # en streaming le projecteur d'images n'est pas chargé : inutile de l'attendre
        images = not reglages.get("streaming")
        if not self.present(appareil_id, modele, brouillon=speculatif, projecteur=images):
            await ctx.evenement({"type": "etape", "etape": "envoi"})
            await self.envoyer(ctx, appareil_id, modele_id, projecteur=images, brouillon=speculatif)
        if speculatif and not famille and not self.present(appareil_id, modele, brouillon=True, projecteur=False):
            raise ErreurAppareil("le brouillon du décodage spéculatif n'est pas sur le PC : activez-le de nouveau dans "
                                 "Techniques pour le télécharger, ou désactivez le décodage spéculatif", "brouillon")
        # un découpage déjà chargé n'est pas recalculé : la mémoire libre bouge d'un message à l'autre, le plan avec
        # elle, et chaque écart d'une couche rechargeait tout le modèle
        demandes = sorted(a for a in (reglages.get("aides") or []) if a != appareil_id)
        rep = self._decoupage_vivant(appareil_id)
        # … sauf si la mesure désigne maintenant l'autre moteur de découpage (essais distributed-llama / RPC)
        charge = {"distributed-llama": "dllama", "prima.cpp": "prima"}.get((rep or {}).get("moteur"), "rpc")
        if rep and rep["modele"] == modele_id and rep["demandes"] == demandes and reglages.get("couches") == rep["reglages"].get("couches") \
                and all(reglages.get(k) in (None, rep["reglages"].get(k)) for k in CLES_CHARGEMENT) \
                and (dec := self._choix_decoupage(appareil_id, modele, demandes, reglages.get("streaming")))[0] == charge \
                and self._couches_a_jour(appareil_id, rep, dec[1]):
            moteur = self.c.liens[appareil_id].moteur
            # la raison suit le décompte des essais (« 2/3 », puis la médiane), pas celle du premier chargement
            if dec[1] and (cm := getattr(self, "choix_moteurs", {}).get(appareil_id)):
                cm["raison"] = dec[1]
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
        # seul : moteur de l'appareil, ou moteur récent sur le processeur s'il ne connaît pas le modèle ou pour le streaming
        variante_seul, raison_moteur = self.moteur_pour(appareil_id, modele, bool(r.get("streaming")),
                                                        speculatif or bool(sans_fichier), r.get("moteur"))
        # moteur lancé : celui de l'appareil (None), le moteur de groupe en découpage, ou seul le candidat retenu par
        # moteur_pour (llama.cpp récent, autre version de llama.cpp, mistral.rs) ; ses mesures décident ensuite
        lancer = (MO.GROUPE if variantes.get(appareil_id) == MO.GROUPE else None) if aides else variante_seul
        change = bool(lancer)
        mat = (self.c.etat(appareil_id) or {}).get("materiel") or {}
        option_lancee = next((o for o in MO.options(mat) + MO.autres_moteurs(mat) if o["variante"] == lancer), None) or {}
        if change:
            choisi = {"variante": lancer, "compat": option_lancee.get("compat")}
        compat = choisi.get("compat")
        rust = MO.moteur_de(lancer) == "mistral.rs"
        args = MO.arguments_mistralrs(r, "{MODELES}/" + chemin_sur_appareil(modele)) if rust else \
            O.arguments_llama(r, "{MODELES}/" + chemin_sur_appareil(modele), compat=compat,
                              journal_detaille=choisi.get("variante") != "systeme")
        # le projecteur d'images est chargé en mémoire : pas en streaming, où la mémoire sert de cache aux poids
        if (p := chemin_projecteur(modele)) and not r.get("streaming") and not rust:
            args += ["--mmproj", "{MODELES}/" + p]
        # décodage spéculatif : le brouillon, petit et gardé en mémoire, propose plusieurs mots ; le modèle les vérifie
        # tous en un passage, une seule lecture de ses poids (le gain le plus fort quand ils sont lus sur le disque)
        if speculatif and not rust:
            args += O.drapeaux_speculatif("{MODELES}/" + (chemin_sur_appareil(famille) if famille else chemin_brouillon(modele)),
                                          E.mots_proposes(modele.get("architecture")))
        elif sans_fichier and compat != "b5050" and not rust:
            args += O.drapeaux_speculatif_sans_fichier(sans_fichier)
        etat = self.c.etat(appareil_id)
        est = E.estimer(modele["architecture"], modele["taille_octets"], r["contexte"], r["type_k"], r["type_v"],
                        r["micro_lot"], r["flash"], option_lancee.get("acceleration") or "cpu" if change else etat["acceleration"],
                        0 if r.get("streaming") else (modele.get("projecteur") or {}).get("taille_octets", 0), compat,
                        etat.get("surcout_moteur"))
        vitesse = E.vitesse_estimee(modele["taille_octets"], etat["fiche"].get("bande_passante_go_s"),
                                    etat.get("rendement") or O.RENDEMENT_DEFAUT.get(etat["acceleration"], 0.45),
                                    modele["format"], compat)
        if r.get("streaming"):
            # seuls le cache KV, les tampons et le moteur restent en mémoire ; la vitesse est celle du disque
            est = {**est, "total": est["total"] - est["poids"], "poids": 0, "streaming": True}
            vitesse = r.get("vitesse_streaming")
        aides = [a for a in (r.get("aides") or []) if a != appareil_id]
        # choix du moteur d'inférence selon la carte, le modèle et le mode (base de connaissances, vidéo F18) :
        # annoncé à chaque lancement avec le mur franchi et les moteurs écartés
        decision = CM.choisir([(self.c.etat(a) or {}).get("materiel") or {} for a in [appareil_id] + aides],
                              modele, "decoupage" if aides else "streaming" if r.get("streaming") else "normal",
                              lance=None if aides else {"variante": lancer, "raison": raison_moteur,
                                                        "titre": option_lancee.get("titre")})
        decoupage = None
        if aides:
            # découpage : prima.cpp (couches en anneau), distributed-llama (tensoriel) ou RPC de llama.cpp (couches),
            # le plus rapide MESURÉ sur ce groupe
            cle = (appareil_id, modele_id)
            decoupage, raison_dec = self._choix_decoupage(appareil_id, modele, aides, r.get("streaming"), decision)
            if decoupage == "prima":
                self._essais_moteur.add(cle)          # s'il échoue : retour au RPC, sans le réessayer
                self._variante_essai = {**getattr(self, "_variante_essai", {}), cle: MO.PRIMA}
                decision = CM.remplacer(decision, "prima.cpp", raison_dec or "découpage des couches en anneau avec prima.cpp")
            elif decoupage == "dllama":
                self._essais_moteur.add(cle)          # s'il échoue : retour au RPC, sans le réessayer
                self._variante_essai = {**getattr(self, "_variante_essai", {}), cle: MO.DLLAMA}
                decision = CM.remplacer(decision, "distributed-llama", raison_dec or decision["raison"])
            else:
                pourquoi = raison_dec or (
                    "pas de version distributed-llama publiée pour ce modèle"
                    if decision["moteur"] == "distributed-llama" and not MO.modele_dllama(modele) else
                    "distributed-llama a échoué sur ce groupe : découpage des couches avec le RPC de llama.cpp"
                    if decision["moteur"] == "distributed-llama" and (*cle, MO.DLLAMA) in self._echec_recent else
                    "streaming : seul le RPC de llama.cpp lit les poids sur le disque"
                    if decision["moteur"] == "distributed-llama" and r.get("streaming") else decision["raison"])
                decision = CM.remplacer(decision, "llama.cpp-rpc", pourquoi)
        self.choix_moteurs = {**getattr(self, "choix_moteurs", {}), appareil_id: {**decision, "modele": modele_id}}
        await ctx.evenement({"type": "etape", "etape": "moteur_ia", "choix": decision, "detail": texte_choix(decision)})
        self._annoncer_moteur(appareil_id, decision, lancer, option_lancee, aides, decoupage)
        await self.liberer(appareil_id)
        if decoupage == "dllama":
            return await self._demarrer_dllama(ctx, appareil_id, modele, modele_id, r, aides, est)
        # couches réglées par la mesure une fois le moteur de découpage décidé (pas pendant ses essais), sauf si
        # l'utilisateur a choisi lui-même la répartition
        regler = bool(aides) and not (raison_dec or "").startswith("essai")
        if decoupage == "prima":
            return await self._demarrer_prima(ctx, appareil_id, modele, modele_id, r, aides, est, regler)
        if aides:
            return await self._demarrer_reparti(ctx, appareil_id, modele, modele_id, r, args, aides, est, variantes,
                                                bool(reglages.get("streaming")), regler)
        return await self._lancer_seul(ctx, appareil_id, modele, modele_id, r, args, est, vitesse,
                                       lancer, raison_moteur)

    def _annoncer_moteur(self, appareil_id, decision, lancer, option_lancee, aides, decoupage):
        """Notification dans l'interface quand le moteur qui tourne sur cet appareil change (autre moteur, autre version
        ou autre accélération) : logo du moteur, avant et après, et pourquoi."""
        etat = self.c.etat(appareil_id) or {}
        mat = etat.get("materiel") or {}
        if aides:
            cle, titre = {"dllama": ("distributed-llama", "distributed-llama"), "prima": ("prima.cpp", "prima.cpp")}.get(
                decoupage, ("llama.cpp-rpc", "llama.cpp RPC"))
            titre += f" sur {len(aides) + 1} appareils"
        else:
            variante = lancer or (etat.get("moteur_choisi") or {}).get("variante")
            cle = MO.moteur_de(variante) if variante else decision.get("moteur", "llama.cpp")
            titre = option_lancee.get("titre") or (etat.get("moteur_choisi") or {}).get("titre") or \
                (MO.titre_variante(mat, variante) if variante else decision.get("nom"))
        precedents = self.__dict__.setdefault("_moteurs_annonces", {})
        avant = precedents.get(appareil_id)
        precedents[appareil_id] = titre
        diffuseur = getattr(self.c, "evenements", None)
        if avant and avant != titre and diffuseur:
            diffuseur.publier("moteur", {"appareil": appareil_id, "nom": etat.get("nom") or appareil_id,
                                         "famille": (etat.get("fiche") or {}).get("famille"), "cle": cle,
                                         "avant": avant, "apres": titre, "raison": decision.get("raison")})

    def _couches_chargees(self, appareil_id):
        """« id:24,id:4 » du découpage chargé sur ce principal (RPC, prima.cpp), None sinon."""
        rep = self.repartitions.get(appareil_id) or {}
        lignes = (rep.get("plan") or {}).get("appareils") or []
        if not lignes or rep.get("moteur") == "distributed-llama":
            return None
        return RP.texte_couches([x["id"] for x in lignes], [x["couches"] for x in lignes])

    def _reglage_couches(self, appareil_id, modele_id, cle, lignes, faisable):
        """Couches à charger pour ce découpage, réglées par la mesure (repartition.reglage_couches) :
        {couches, etat, raison}. lignes : celles du plan recommandé ; cle : « prima » ou « rpc »."""
        ids = [x["id"] for x in lignes]
        base = tuple(x["couches"] for x in lignes)
        mesures = {}
        for v in self.stockage.vitesses(appareil_id, 400, modele_id) if hasattr(self.stockage, "vitesses") else []:
            if v.get("reparti") and v.get("ecriture") and not v.get("degrade") and MO.cle_decoupage(v.get("moteur")) == cle:
                if (c := RP.lire_couches(v.get("couches"), ids)) is not None:
                    mesures.setdefault(c, []).append(v["ecriture"])
        couches, etat, n, med = RP.reglage_couches(mesures, base, faisable)
        noms = lambda c: " + ".join(f"{x['nom']} {k}" for x, k in zip(lignes, c) if k)  # noqa: E731
        if etat == "essai" and couches != base:
            raison = f"essai mesuré de la répartition {noms(couches)} ({n + 1}/{RP.MESURES_COUCHES}), comparée à la recommandée"
        elif etat == "essai":
            raison = None
        elif couches == base:
            raison = f"répartition recommandée gardée après mesure des voisines ({med:.1f} tokens/s)" if len(mesures) > 1 else None
        else:
            raison = f"répartition réglée par la mesure : {noms(couches)}, {med:.1f} tokens/s"
        return {"couches": couches, "etat": etat, "raison": raison, "base": base}

    def _regler_plan(self, appareil_id, modele_id, cle, p, planifier, actif=True):
        """Remplace le plan recommandé par la répartition réglée par la mesure. planifier(couches) -> plan.
        actif=False (essais du moteur de découpage) : plan gardé, mais de quoi régler au message suivant."""
        if not actif:
            return p, {"cle": cle, "planifier": planifier, "lignes": p["appareils"],
                       "couches": tuple(x["couches"] for x in p["appareils"])}
        lignes = p["appareils"]        # répartition recommandée : la base du réglage, même après remplacement
        reg = self._reglage_couches(appareil_id, modele_id, cle, lignes, lambda c: self._faisable(planifier, c))
        if reg["couches"] != reg["base"]:
            q = self._plan_ou_rien(planifier, reg["couches"])
            if q and q["possible"]:
                p = {**q, "manuel": False}
            else:
                reg = {**reg, "couches": reg["base"], "raison": None}
        return {**p, "reglage": reg["raison"]}, {"cle": cle, "planifier": planifier, "lignes": lignes,
                                                 "couches": reg["couches"]}

    def _faisable(self, planifier, couches):
        """Le modèle tient sur chaque edge avec ces couches, et au moins un aide en porte (sinon rien à découper)."""
        q = self._plan_ou_rien(planifier, couches)
        return bool(q and q["possible"] and any(couches[1:]))

    def _annoncer_couches(self, appareil_id, p):
        """Raison du réglage des couches, ajoutée sous chaque réponse à celle du moteur."""
        if (cm := getattr(self, "choix_moteurs", {}).get(appareil_id)):
            cm["couches"] = p.get("reglage")

    @staticmethod
    def _plan_ou_rien(planifier, couches):
        try:
            return planifier(list(couches))
        except RP.ErreurRepartition:
            return None

    def _couches_a_jour(self, appareil_id, rep, raison_moteur=None):
        """Le découpage chargé suit-il encore le réglage des couches ? Faux quand la mesure demande l'essai suivant.
        Pendant les essais du moteur de découpage (raison « essai… »), les couches ne bougent pas."""
        reg = rep.get("reglage")
        if not reg or (raison_moteur or "").startswith("essai"):
            return True
        voulu = self._reglage_couches(appareil_id, rep["modele"], reg["cle"], reg["lignes"],
                                      lambda c: self._faisable(reg["planifier"], c))
        if (cm := getattr(self, "choix_moteurs", {}).get(appareil_id)):
            cm["couches"] = voulu["raison"]
        return voulu["couches"] == reg["couches"]

    def _choix_decoupage(self, appareil_id, modele, aides, streaming, decision=None):
        """("prima" | "dllama" | "rpc", raison) pour ce modèle découpé entre appareil_id et ses aides
        (moteurs.choix_decoupage)."""
        materiels = [(self.c.etat(a) or {}).get("materiel") or {} for a in [appareil_id] + aides]
        if decision is None:
            decision = CM.choisir(materiels, modele, "decoupage")
        cle = (appareil_id, modele["id"])
        possible = decision["moteur"] == "distributed-llama" and bool(MO.modele_dllama(modele)) \
            and not streaming and (*cle, MO.DLLAMA) not in self._echec_recent
        # prima.cpp : un seul fichier GGUF par appareil, pas de streaming (EdgesLab lui donne les couches de chacun)
        arch = modele.get("architecture") or {}
        prima = CM.prima_possible(materiels, (arch.get("architecture") or arch.get("arch") or "").lower())[0] \
            and not streaming and len(modele.get("fichiers") or []) == 1 \
            and (*cle, MO.PRIMA) not in self._echec_recent and self._fichier_partout(modele, aides)
        return MO.choix_decoupage(self.stockage.vitesses(appareil_id, 200, modele["id"])
                                  if hasattr(self.stockage, "vitesses") else [], possible, prima)

    MARGE_DISQUE = 512 * 1024 ** 2

    def _fichier_partout(self, modele, aides):
        """prima.cpp ouvre le GGUF entier sur chaque appareil de l'anneau (il n'en lit que ses couches) : chaque aide doit
        déjà l'avoir, ou garder 512 Mo libres après l'avoir reçu (le Raspberry Pi 3 a une petite carte SD ; le RPC, lui,
        envoie les couches par le réseau sans fichier)."""
        for a in aides:
            if self.present(a, modele, projecteur=False):
                continue
            libre = ((self.c.etat(a) or {}).get("mesure") or {}).get("disque_libre")
            if libre is None or libre < (modele.get("taille_octets") or 0) + self.MARGE_DISQUE:
                return False
        return True

    def moteur_pour(self, appareil_id, modele, streaming=False, speculatif=False, impose=None):
        """(variante à lancer, raison) pour ce modèle seul sur cet appareil : None = son moteur choisi. Le moteur récent
        (version du PC, processeur) le remplace quand le moteur choisi ne connaît pas le modèle, pour le streaming
        (poids lus sur le disque, qui demande le chargement en mmap du moteur récent), quand l'utilisateur ou
        l'auto-optimisation l'impose (impose="recent"), ou quand les mesures de CE modèle sur CET appareil le donnent
        nettement plus rapide que le moteur choisi. Erreur si aucun ne le connaît."""
        etat = self.c.etat(appareil_id) or {}
        choisi = etat.get("moteur_choisi") or {}
        version = self.version_moteur_choisi(appareil_id)
        arch = {**(modele.get("architecture") or {}), "pre": self.pre_tokenizer(modele)}
        inconnu = SU.manque(version, arch) if choisi.get("variante") != "systeme" else None
        recent = SU.manque(VERSION_LLAMA, arch)
        mat = etat.get("materiel") or {}
        a_jour = version == VERSION_LLAMA and etat.get("acceleration") == "cpu"
        peut_recent = mat.get("os") == "linux" and mat.get("architecture") == "arm64"
        if inconnu:
            if recent:
                raise ErreurAppareil(f"aucun moteur ne sait lire ce modèle : {inconnu}, et {recent}", "moteur")
            if a_jour or not peut_recent:
                raise ErreurAppareil(f"le moteur de {etat.get('nom', 'cet appareil')} ne sait pas lire ce modèle ({inconnu}) : "
                                     "mettez son moteur à jour sur la page de l'appareil", "moteur")
            return MO.GROUPE, f"{inconnu} : calcul sur le processeur avec llama.cpp {VERSION_LLAMA}"
        if streaming and not a_jour and peut_recent:
            return MO.GROUPE, f"streaming : llama.cpp {VERSION_LLAMA} sur le processeur, poids lus sur le disque"
        if speculatif and not a_jour and peut_recent:
            return MO.GROUPE, f"décodage spéculatif : llama.cpp {VERSION_LLAMA} sur le processeur"
        if not a_jour and peut_recent and impose == "recent":
            return MO.GROUPE, f"moteur imposé : llama.cpp {VERSION_LLAMA} sur le processeur"
        if impose != "appareil" and choisi.get("variante"):
            # règle 04 de la base de connaissances : entre les moteurs possibles sur cet appareil (moteurs 03), le
            # plus rapide MESURÉ avec ce modèle ; chaque candidat est d'abord essayé 3 fois, un à la fois
            cle = (appareil_id, modele.get("id"))
            autres = [a for a in MO.candidats(mat, choisi["variante"], peut_recent and not a_jour)
                      if not recent and (*cle, a) not in getattr(self, "_echec_recent", set())
                      and (MO.moteur_de(a) == "llama.cpp" or not (streaming or speculatif or chemin_projecteur(modele)))]
            vitesses = self.stockage.vitesses(appareil_id, 200, modele.get("id")) if hasattr(self.stockage, "vitesses") else []
            d = MO.choix_mesure(vitesses, choisi["variante"], autres)
            titre = lambda v: MO.titre_variante(mat, v)
            if d and d[0] == "garder":
                return d[1], f"mesuré {d[2]:.1f} fois plus rapide sur cet appareil avec ce modèle : {titre(d[1])}"
            if d and d[0] == "essai" and hasattr(self, "_essais_moteur"):
                self._essais_moteur.add(cle)
                self._variante_essai = {**getattr(self, "_variante_essai", {}), cle: d[1]}
                return d[1], (f"essai mesuré de {titre(d[1])} ({d[2] + 1}/{MO.MESURES_MOTEUR_MIN}) : comparé au "
                              "moteur de l'appareil, le plus rapide sera gardé")
        return None, None

    def version_moteur_choisi(self, appareil_id):
        """Build de llama.cpp du moteur installé sur l'appareil (« b5050 », « b13145 »), None si inconnu."""
        etat = self.c.etat(appareil_id) or {}
        if (etat.get("moteur_choisi") or {}).get("compat") == "b5050":
            return "b5050"
        return f"b{b}" if (b := RP.build_moteur(etat)) else None

    def pre_tokenizer(self, modele):
        """Découpeur de mots d'un modèle du stock : dans sa fiche, sinon lu dans l'en-tête du fichier sur le PC."""
        arch = modele.get("architecture") or {}
        if "pre" in arch or not self.stock or not modele.get("fichiers"):
            return arch.get("pre")
        cle = modele.get("id")
        if cle not in self._pre:
            try:
                # le découpeur est rangé avant la liste des mots : le début du fichier suffit
                with open(self.stock.chemin(modele, 0), "rb") as f:
                    meta, _ = gguf.lire_entete(f.read(4 * 1024 * 1024))
                self._pre[cle] = meta.get("tokenizer.ggml.pre")
            except (OSError, gguf.ErreurGGUF, KeyError, IndexError):
                self._pre[cle] = None
        return self._pre[cle]

    async def _lancer_seul(self, ctx, appareil_id, modele, modele_id, r, args, est, vitesse, variante=None, raison_moteur=None):
        """Lance llama-server sur un seul appareil. variante : un autre moteur que celui choisi (moteur récent)."""
        lien = self.c.liens.get(appareil_id)
        etat = self.c.etat(appareil_id)
        await self.arreter_aides(appareil_id)
        # déjà chargé : même modèle, mêmes arguments ET même moteur (sinon l'essai d'un autre moteur, aux arguments
        # identiques, réutilisait le serveur en place et mesurait encore l'ancien)
        voulu = variante or (etat.get("moteur_choisi") or {}).get("variante")
        if lien and lien.moteur.get("etat") == "pret" and lien.moteur.get("modele") == modele_id \
                and lien.moteur.get("args") == args and lien.moteur.get("variante") in (voulu, None, ""):
            if r.get("streaming"):      # retrouvé chargé après un redémarrage du PC
                self.streaming[appareil_id] = {"modele": modele_id, "tokens_s": vitesse, "premier_mot_s": r.get("premier_mot_s"),
                                               "brut": r.get("vitesse_streaming_brute"), "premier_mot_brut": r.get("premier_mot_brut"),
                                               "speculatif": bool(r.get("speculatif"))}
            return {"deja": True, "reglages": r, "chargement_s": lien.moteur.get("chargement_s"),
                    "memoire_octets": lien.moteur.get("memoire_octets"), "tampons": lien.moteur.get("tampons"),
                    "estimation": est, "vitesse_estimee": vitesse}
        # le moteur a été choisi et essayé à l'ajout de l'appareil (voir installation.py)
        choix = etat.get("moteur_choisi") or {}
        if not choix.get("ok"):
            raise ErreurAppareil("aucun moteur d'inférence installé : choisissez-en un sur la page de l'appareil",
                                 "moteur")
        if variante and variante != choix.get("variante"):
            await ctx.evenement({"type": "etape", "etape": "moteur", "detail": raison_moteur})
            await self.c.assurer_moteur(appareil_id, variante, self.stock, ctx)
        await ctx.evenement({"type": "etape", "etape": "chargement"})
        self.c.definir_activite(appareil_id, "chargement", modele_id, ctx.id)
        try:
            rep = await self.c.appeler(appareil_id, "moteur.demarrer", {
                "modele": modele_id, "args": args, "variante": variante or choix["variante"]}, delai=1000)
        except ErreurAppareil as e:
            if inconnue := re.search(r"unknown model architecture: '([^']+)'", str(e)):
                raise ErreurAppareil(f"le moteur de {etat.get('nom', 'cet appareil')} est trop ancien pour ce type de modèle "
                                     f"({inconnue[1]}) : choisissez un autre modèle ou un autre appareil", "moteur") from e
            raise
        finally:
            self.c.definir_activite(appareil_id)
        # mémoire estimée contre mesurée : la base de la calibration (pas en streaming, où le cache de pages s'y mêle)
        mesuree = rep.get("memoire_octets")
        rapporte = rep.get("tampons") or None
        if r.get("streaming"):
            self.streaming[appareil_id] = {"modele": modele_id, "tokens_s": vitesse, "premier_mot_s": r.get("premier_mot_s"),
                                               "brut": r.get("vitesse_streaming_brute"), "premier_mot_brut": r.get("premier_mot_brut"),
                                               "speculatif": bool(r.get("speculatif"))}
        else:
            self.streaming.pop(appareil_id, None)
        if mesuree and not r.get("streaming"):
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
            vivant = next(([p, *r["demandes"]] for p in list(self.repartitions)
                           if (r := self._decoupage_vivant(p)) and r["modele"] == modele_id), None)
            if not libres and not indice and vivant:
                principal, aides = vivant[0], vivant[1:]          # déjà découpé pour une autre requête : il sert tel quel
            elif not libres and not indice:
                # trop gros pour chaque edge : découpé entre les edges en ligne, choisis comme pour une discussion
                b = self._bilan(self.edges_en_ligne(), modele_id)
                if not b.get("ids"):
                    raise ErreurAppareil("ce modèle ne tient sur aucun edge en ligne, ni découpé entre eux"
                                         + (f" ({' '.join(b['annonces'])})" if b.get("annonces") else ""), "memoire")
                principal, aides = b["ids"][0], b["ids"][1:]
            elif not libres:
                raise ErreurAppareil("ce modèle ne tient sur aucun edge en ligne" + (f" nommé « {indice} »" if indice else ""), "memoire")
            else:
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

    async def _demarrer_reparti(self, ctx, appareil_id, modele, modele_id, r, args, aides, est, variantes, streaming_accepte=False,
                                regler=False):
        """Découpe le modèle entre le principal et ses aides. streaming_accepte : si le découpage ne tient pas en
        mémoire, le principal lit sur son disque les couches que les aides ne portent pas."""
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
            p = RP.plan(arch_du(modele), modele["taille_octets"], r["contexte"], r["type_k"], profils, r["micro_lot"],
                        r["flash"], None if variantes.get(appareil_id) == MO.GROUPE else etats[0].get("compat"), manuel=r.get("couches"),
                        rtt_ms=[joints[e["id"]]["ms"] for e in etats[1:]],
                        disque_go_s=debit_disque(etats[0]) if r.get("streaming") or streaming_accepte else None)
        except RP.ErreurRepartition as e:
            raise ErreurAppareil(str(e), "repartition")
        if not p["possible"]:
            raise ErreurAppareil("même réparti sur ces appareils, le modèle ne tient pas en mémoire", "trop_gros")
        reglage = None
        if not r.get("couches") and not p.get("streaming") and not r.get("streaming"):
            compat = None if variantes.get(appareil_id) == MO.GROUPE else etats[0].get("compat")
            rtt = [joints[e["id"]]["ms"] for e in etats[1:]]
            planifier = lambda c: RP.plan(arch_du(modele), modele["taille_octets"], r["contexte"], r["type_k"], profils,  # noqa: E731
                                          r["micro_lot"], r["flash"], compat, manuel=c, rtt_ms=rtt)
            p, reglage = self._regler_plan(appareil_id, modele_id, "rpc", p, planifier, regler)
            self._annoncer_couches(appareil_id, p)
            if p.get("reglage"):
                await ctx.evenement({"type": "etape", "etape": "repartition", "detail": p["reglage"]})
        if p.get("streaming") and not r.get("streaming"):
            # la mémoire additionnée du groupe suffisait aux réglages, pas le découpage réel (une couche ne se coupe
            # pas en deux) : le principal lit le reste sur son disque, comme l'utilisateur l'a accepté
            r = {**r, "streaming": True, "couches_gpu": 0}
            args = O.en_streaming(args)
        if p.get("streaming"):
            est = {**est, "total": p["appareils"][0]["memoire"], "streaming": True}
            if not p["ngl"]:
                # aucun aide ne peut porter une seule couche : le principal lit tout le modèle sur son disque, seul
                await ctx.evenement({"type": "etape", "etape": "repartition", "detail": " ".join(RP.annonces(p))})
                await self.arreter_aides(appareil_id)
                variante = MO.GROUPE if variantes.get(appareil_id) == MO.GROUPE else None
                return await self._lancer_seul(ctx, appareil_id, modele, modele_id, r, args, est, p["vitesse"]["tokens_s"], variante,
                                               "streaming : llama.cpp récent sur le processeur, poids lus sur le disque")
            self.streaming[appareil_id] = {"modele": modele_id, "tokens_s": p["vitesse"]["tokens_s"], "premier_mot_s": p.get("premier_mot_s")}
        else:
            self.streaming.pop(appareil_id, None)
        await self.arreter_aides(appareil_id)
        await ctx.evenement({"type": "etape", "etape": "repartition"})
        # un serveur RPC par aide qui reçoit des couches, sur son adresse du réseau local seulement
        adresses, utilises, ts = [], [], []
        self.repartitions[appareil_id] = {"aides": utilises, "demandes": sorted(aides), "modele": modele_id, "reglages": r,
                                          "estimation": est, "plan": p, "reglage": reglage}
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

    async def _demarrer_dllama(self, ctx, appareil_id, modele, modele_id, r, aides, est):
        """Découpage tensoriel avec distributed-llama : le principal (racine, dllama-api) garde le fichier du modèle et
        envoie à chaque aide (worker) sa part de chaque couche ; tous calculent ensemble chaque token."""
        etats = [self.c.etat(a) for a in [appareil_id] + aides]
        if None in etats:
            raise ErreurAppareil("appareil inconnu", "introuvable")
        en_cours = (self.repartitions.get(appareil_id) or {}).get("aides", [])
        for a in aides:
            if a not in en_cours:
                await self.liberer(a)
                lien_aide = self.c.liens.get(a)
                if lien_aide and (lien_aide.moteur or {}).get("etat") == "pret":
                    await self.c.appeler(a, "moteur.arreter", {}, delai=30)
        joints = {}
        for e in etats[1:]:
            j = await self.c.joindre_depuis(appareil_id, e["id"], ipv4=True)
            if not j:
                raise ErreurAppareil(f"{etats[0]['nom']} ne joint {e['nom']} sur aucune adresse IPv4 du réseau local "
                                     "(distributed-llama ne parle qu'en IPv4)", "repartition")
            joints[e["id"]] = j
        await self.arreter_aides(appareil_id)
        L = (modele.get("architecture") or {}).get("num_layers")
        part = 1 / len(etats)
        plan = {"possible": True, "moteur": "distributed-llama", "couches": L, "ngl": 0, "vitesse": {},
                "appareils": [{"id": e["id"], "nom": e["nom"], "role": "principal" if i == 0 else "aide", "couches": L,
                               "part": part, "memoire": int(est["total"] * part)} for i, e in enumerate(etats)]}
        utilises, adresses = [], []
        self.repartitions[appareil_id] = {"aides": utilises, "demandes": sorted(aides), "modele": modele_id, "reglages": r,
                                          "estimation": est, "plan": plan, "moteur": "distributed-llama"}
        self.streaming.pop(appareil_id, None)
        self.c.definir_activite(appareil_id, "chargement", modele_id, ctx.id)
        try:
            for e in etats:
                await ctx.evenement({"type": "etape", "etape": "moteur", "detail": f"distributed-llama sur {e['nom']}"})
                await self.c.assurer_moteur(e["id"], MO.DLLAMA, self.stock, ctx)
            # fichiers convertis par l'auteur de distributed-llama : sur le PC une fois, puis sur le principal seul
            await ctx.evenement({"type": "etape", "etape": "envoi", "detail": "modèle au format distributed-llama"})
            fichiers = await self.stock.preparer_dllama(ctx, modele)
            lien = self.c.liens.get(appareil_id)
            locaux = {m.get("chemin"): m.get("taille") for m in (lien.modeles if lien else [])}
            relatifs = []
            for nom, local in fichiers:
                relatif = f"dllama/{dossier_modele(modele_id)}/{nom}"   # à part : pas pris pour le GGUF
                relatifs.append(relatif)
                if locaux.get(relatif) != local.stat().st_size:
                    async def prog(fait, total, _debit=None):
                        await ctx.progression(fait / max(total, 1), {"octets": fait, "total": total})
                    await self.c.envoyer_fichier(appareil_id, local, relatif, prog)
            await ctx.evenement({"type": "etape", "etape": "repartition", "detail": "un worker distributed-llama par aide"})
            for e in etats[1:]:
                mat = e.get("materiel") or {}
                rep = await self.c.appeler(e["id"], "rpc.demarrer", {
                    "variante": MO.DLLAMA, "hote": joints[e["id"]]["ip"], "programme": "dllama",
                    "threads": mat.get("coeurs_physiques") or mat.get("coeurs")}, delai=60)
                adresses.append(f"{rep['hote']}:{rep['port']}")
                utilises.append(e["id"])
            await ctx.evenement({"type": "etape", "etape": "chargement"})
            mat0 = etats[0].get("materiel") or {}
            args = MO.arguments_dllama("{MODELES}/" + relatifs[0], "{MODELES}/" + relatifs[1], adresses,
                                       mat0.get("coeurs_physiques") or mat0.get("coeurs"), r["contexte"])
            rep = await self.c.appeler(appareil_id, "moteur.demarrer", {
                "modele": modele_id, "args": args, "variante": MO.DLLAMA, "sante": "/v1/models"}, delai=1000)
        except Exception:
            await self.arreter_aides(appareil_id)
            raise
        finally:
            self.c.definir_activite(appareil_id)
        plan["appareils"][0]["mesure"] = rep.get("memoire_octets")
        for aide in utilises:
            ligne = next(x for x in plan["appareils"] if x["id"] == aide)
            try:
                ligne["mesure"] = (await self.c.appeler(aide, "rpc.etat", {}, delai=20)).get("memoire_octets")
            except ErreurAppareil:
                pass
        return {"reglages": r, "chargement_s": rep.get("chargement_s"), "memoire_octets": rep.get("memoire_octets"),
                "tampons": None, "estimation": est, "vitesse_estimee": None, "repartition": plan}

    async def _demarrer_prima(self, ctx, appareil_id, modele, modele_id, r, aides, est, regler=False):
        """Découpage des couches en anneau avec prima.cpp : chaque appareil a le fichier GGUF et calcule sa fenêtre de
        couches (le plan d'EdgesLab, comme pour le RPC), puis passe les activations au suivant ; le principal (rang 0)
        sert l'API. Ports : base + rang, sur l'adresse du réseau local de chaque appareil seulement."""
        etats = [self.c.etat(a) for a in [appareil_id] + aides]
        if None in etats:
            raise ErreurAppareil("appareil inconnu", "introuvable")
        en_cours = (self.repartitions.get(appareil_id) or {}).get("aides", [])
        for a in aides:
            if a not in en_cours:
                await self.liberer(a)
                lien_aide = self.c.liens.get(a)
                if lien_aide and (lien_aide.moteur or {}).get("etat") == "pret":
                    await self.c.appeler(a, "moteur.arreter", {}, delai=30)
        # chaque rang joint le suivant : adresse IPv4 du réseau local de chacun, vue depuis le principal
        joints = {}
        for e in etats[1:]:
            j = await self.c.joindre_depuis(appareil_id, e["id"], ipv4=True)
            if not j:
                raise ErreurAppareil(f"{etats[0]['nom']} ne joint {e['nom']} sur aucune adresse IPv4 du réseau local",
                                     "repartition")
            joints[e["id"]] = j
        # le dernier rang renvoie les activations au principal : son adresse du réseau local, vue depuis un aide
        retour = await self.c.joindre_depuis(etats[1]["id"], appareil_id, ipv4=True)
        ip_principal = (retour or {}).get("ip")
        if not ip_principal:
            raise ErreurAppareil("adresse du réseau local du principal introuvable pour prima.cpp", "repartition")
        await self.arreter_aides(appareil_id)
        profils = [RP.profil(e, groupe=True) for e in etats]      # prima.cpp tourne sur le processeur de chacun
        try:
            p = RP.plan(arch_du(modele), modele["taille_octets"], r["contexte"], r["type_k"], profils, r["micro_lot"],
                        r["flash"], None, manuel=r.get("couches"), rtt_ms=[joints[e["id"]]["ms"] for e in etats[1:]])
        except RP.ErreurRepartition as e:
            raise ErreurAppareil(str(e), "repartition")
        if not p["possible"]:
            raise ErreurAppareil("même réparti sur ces appareils, le modèle ne tient pas en mémoire", "trop_gros")
        reglage = None
        if not r.get("couches"):
            rtt = [joints[e["id"]]["ms"] for e in etats[1:]]
            planifier = lambda c: RP.plan(arch_du(modele), modele["taille_octets"], r["contexte"], r["type_k"], profils,  # noqa: E731
                                          r["micro_lot"], r["flash"], None, manuel=c, rtt_ms=rtt)
            p, reglage = self._regler_plan(appareil_id, modele_id, "prima", p, planifier, regler)
            self._annoncer_couches(appareil_id, p)
            if p.get("reglage"):
                await ctx.evenement({"type": "etape", "etape": "repartition", "detail": p["reglage"]})
        # rangs : le principal d'abord, puis les aides qui portent des couches (un rang sans couche bloquerait l'anneau)
        rangs = [(etats[0], p["appareils"][0]["couches"])] + [(e, l["couches"]) for e, l in zip(etats[1:], p["appareils"][1:])
                                                                if l["couches"]]
        if len(rangs) < 2:
            raise ErreurAppareil("aucun aide ne reçoit de couche : rien à découper", "repartition")
        ips = [ip_principal] + [joints[e["id"]]["ip"] for e, _ in rangs[1:]]
        fenetres = [c for _, c in rangs]
        plan = {**p, "moteur": "prima.cpp", "ngl": 0}
        utilises = []
        self.repartitions[appareil_id] = {"aides": utilises, "demandes": sorted(aides), "modele": modele_id, "reglages": r,
                                          "estimation": est, "plan": plan, "moteur": "prima.cpp", "reglage": reglage}
        self.streaming.pop(appareil_id, None)
        self.c.definir_activite(appareil_id, "chargement", modele_id, ctx.id)
        chemin = "{MODELES}/" + chemin_sur_appareil(modele)
        try:
            for e, _ in rangs:
                await ctx.evenement({"type": "etape", "etape": "moteur", "detail": f"prima.cpp sur {e['nom']}"})
                await self.c.assurer_moteur(e["id"], MO.PRIMA, self.stock, ctx)
                # chaque rang lit ses couches dans son propre fichier GGUF
                if not self.present(e["id"], modele, projecteur=False):
                    await ctx.evenement({"type": "etape", "etape": "envoi", "detail": f"modèle vers {e['nom']}"})
                    await self.envoyer(ctx, e["id"], modele_id, projecteur=False)
            await ctx.evenement({"type": "etape", "etape": "repartition",
                                 "detail": "anneau prima.cpp : " + ", ".join(f"{e['nom']} {c} couches" for e, c in rangs)})
            # l'ancienne tête d'abord : ZeroMQ la reconnecterait aux nouveaux rangs, et son signal d'arrêt, envoyé
            # dans l'anneau quand elle s'arrête, tuerait le nouveau rang pendant la première réponse (vu le 28/12/2026)
            tete = (self.c.liens.get(appareil_id).moteur if self.c.liens.get(appareil_id) else None) or {}
            if tete.get("etat") in ("pret", "demarrage"):
                await self.c.appeler(appareil_id, "moteur.arreter", {}, delai=30)
            for rang in range(len(rangs) - 1, 0, -1):     # les derniers rangs d'abord : ils attendent la tête
                e = rangs[rang][0]
                mat = e.get("materiel") or {}
                await self.c.appeler(e["id"], "rpc.demarrer", {
                    "variante": MO.PRIMA, "hote": ips[rang], "programme": "prima",
                    "port": MO.PORT_PRIMA_DONNEES + rang,
                    "args": MO.arguments_prima(chemin, rang, ips, fenetres, mat.get("coeurs_physiques") or mat.get("coeurs"))},
                    delai=60)
                utilises.append(e["id"])
            await ctx.evenement({"type": "etape", "etape": "chargement"})
            mat0 = etats[0].get("materiel") or {}
            args = MO.arguments_prima(chemin, 0, ips, fenetres, mat0.get("coeurs_physiques") or mat0.get("coeurs"), r["contexte"])
            rep = await self.c.appeler(appareil_id, "moteur.demarrer", {
                "modele": modele_id, "args": args, "variante": MO.PRIMA, "hote_ecoute": ip_principal}, delai=1000)
        except Exception:
            await self.arreter_aides(appareil_id)
            raise
        finally:
            self.c.definir_activite(appareil_id)
        plan["appareils"][0]["mesure"] = rep.get("memoire_octets")
        for aide in utilises:
            ligne = next((x for x in plan["appareils"] if x["id"] == aide), None)
            try:
                if ligne:
                    ligne["mesure"] = (await self.c.appeler(aide, "rpc.etat", {}, delai=20)).get("memoire_octets")
            except ErreurAppareil:
                pass
        return {"reglages": r, "chargement_s": rep.get("chargement_s"), "memoire_octets": rep.get("memoire_octets"),
                "tampons": None, "estimation": est, "vitesse_estimee": None, "repartition": plan}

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
        st = self.streaming.get(appareil_id)
        if st and st.get("modele") == moteur.get("modele"):
            vitesse = st.get("tokens_s")
        return {"acceleration": accel, "couches_gpu": None if "--rpc" in (moteur.get("args") or []) else moteur.get("couches_gpu"), "vitesse_estimee": vitesse,
                "reparti": reparti, "streaming": bool(st and st.get("modele") == moteur.get("modele")),
                # carte graphique présente, mais modèle trop récent pour son moteur : il tourne sur le moteur récent, processeur seul
                "gpu_inutilise": accel != "cpu" and moteur.get("variante") == MO.GROUPE, **reseau}

    async def generer(self, appareil_id, corps, sur_morceau=None, discussion=None, sur_lecture=None):
        """Envoie une requête de chat à llama-server sur l'appareil ; renvoie texte + mesures
        (avec le diagnostic de ce qui a pu freiner la réponse). sur_lecture(fait, total) : avancement de la lecture
        du message (tokens), quand llama.cpp l'envoie (streaming)."""
        lien = self.c.liens.get(appareil_id)
        t0 = time.time()
        texte, raisonnement, timings, fin = [], [], {}, {}
        premier = dernier = None
        n_morceaux = 0
        try:
            async for msg in self._surveiller_aides(appareil_id, self._flux(appareil_id, corps, discussion)):
                if msg.get("type") == "flux":
                    d = msg.get("donnees") or {}
                    if d.get("timings"):
                        timings = d["timings"]
                    elif (u := d.get("usage")) and u.get("completion_tokens"):
                        timings = timings_usage(u)
                    if sur_lecture and (pp := d.get("prompt_progress")) and pp.get("total"):
                        await sur_lecture(pp.get("processed") or 0, pp["total"])
                    for choix in d.get("choices") or []:
                        delta = choix.get("delta") or {}
                        morceau = delta.get("content") or ""
                        pense = delta.get("reasoning_content") or ""
                        if morceau or pense:
                            n_morceaux += 1
                            dernier = time.time()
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
        if not timings.get("predicted_per_second") and premier and dernier and n_morceaux > 2 and dernier > premier:
            # moteur qui ne donne pas ses vitesses (distributed-llama) : un morceau du flux = un token
            timings = {**timings, "predicted_n": n_morceaux, "predicted_per_second": (n_morceaux - 1) / (dernier - premier),
                       "predicted_ms": (dernier - premier) * 1000}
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
        args_moteur = ((lien.moteur if lien else None) or {}).get("args", [])
        if "-md" in args_moteur or "--spec-type" in args_moteur:
            # décodage spéculatif : comparé aux réponses sans brouillon ; pas gardé dans l'historique, qui sert à
            # caler la vitesse de lecture des poids (le brouillon la fausserait)
            sans = sorted([v["ecriture"] for v in self.stockage.vitesses(appareil_id, 60, modele_id)
                           if v["ecriture"] and not v.get("degrade")][:7])
            ref = sans[len(sans) // 2] if sans else mesures.get("vitesse_attendue")
            mesures["speculatif"] = {"avec": mesures["ecriture_tokens_s"], "sans": ref,
                                     "source": "mesure" if sans else "estimation"} if ref else {"avec": mesures["ecriture_tokens_s"]}
            return
        st = self.streaming.get(appareil_id)
        # en streaming la vitesse est celle du disque : elle ne dit rien du rendement de calcul de l'appareil
        degrade = bool(st or mesures.get("bridage") or D.memoire_degradee(mesures.get("diagnostic")))
        if st and st.get("brut") and not st.get("speculatif"):
            self.stockage.ajouter_observation(appareil=appareil_id, modele=modele_id, reglages={"streaming": True},
                                              vitesse_estimee=st["brut"], vitesse_mesuree=mesures["ecriture_tokens_s"],
                                              detail={"streaming": True, "premier_mot_brut": st.get("premier_mot_brut"),
                                                      "premier_mot_s": mesures.get("ttft_s")})
        self.stockage.ajouter_vitesse(appareil=appareil_id, modele=modele_id, ecriture=mesures["ecriture_tokens_s"],
                                      prefill=mesures.get("prefill_tokens_s"), n_gen=mesures.get("tokens_generes"),
                                      n_prompt=mesures.get("tokens_prompt"), temp_c=mesures.get("temp_max_c"),
                                      degrade=int(degrade), reparti=int(appareil_id in self.repartitions),
                                      moteur=self._version_moteur(appareil_id), couches=self._couches_chargees(appareil_id))
        self.recaler_rendement(appareil_id)
        self.c.derives[appareil_id] = AN.deriver(self.stockage.vitesses(appareil_id, 400))

    def _version_moteur(self, appareil_id):
        """« variante:version » du llama.cpp qui tourne (ex. « cuda:b5050 », « groupe:b13145 »), ou None."""
        lien = self.c.liens.get(appareil_id)
        variante = ((lien.moteur if lien else None) or {}).get("variante")
        if not variante:
            return None
        etat = self.c.etat(appareil_id) or {}
        if MO.moteur_de(variante) == "mistral.rs":
            return f"{variante}:{MO.MISTRALRS_VERSION}"
        if variante == MO.DLLAMA:
            return f"{variante}:{MO.DLLAMA_VERSION}"
        if variante == MO.PRIMA:
            return f"{variante}:{MO.PRIMA_VERSION}"
        build = VERSION_LLAMA if variante in (MO.GROUPE, MO.GROUPE_VULKAN) else (
            "b5050" if (etat.get("moteur_choisi") or {}).get("compat") == "b5050" else (f"b{b}" if (b := RP.build_moteur(etat)) else "?"))
        return f"{variante}:{build}"

    def calibrage_streaming(self, appareil_id):
        """{vitesse, premier_mot, mesures} : médianes de (mesuré / estimé) des réponses en streaming de cet appareil, ou
        None sans mesure. Mesuré le 10/12/2026 : Jetson Nano, carte SD (92 Mo/s en continu), Qwen4-35B-A3B UD-IQ1_S,
        0,022 token/s pour 0,41 estimé ; le moteur attend des lectures dispersées (56 par seconde), pas le débit continu."""
        vit, prem = [], []
        for o in self.stockage.observations(appareil_id, 50):
            d = o.get("detail") or {}
            if not d.get("streaming") or not o.get("vitesse_estimee") or not o.get("vitesse_mesuree"):
                continue
            vit.append(o["vitesse_mesuree"] / o["vitesse_estimee"])
            if d.get("premier_mot_brut") and d.get("premier_mot_s"):
                prem.append(d["premier_mot_s"] / d["premier_mot_brut"])
        if not vit:
            return None
        return {"vitesse": statistics.median(vit), "premier_mot": statistics.median(prem) if prem else 1.0, "mesures": len(vit)}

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
        lien = getattr(self.c, "liens", {}).get(appareil_id)
        if MO.moteur_de(((lien.moteur if lien else None) or {}).get("variante")) == "mistral.rs":
            params["corps"]["stream_options"] = {"include_usage": True}   # ses vitesses arrivent dans le dernier morceau
        if discussion:
            params["discussion"] = discussion     # l'appareil garde une copie locale de la discussion
        if appareil_id in self.streaming:
            # poids lus sur le disque : le premier mot peut demander plusieurs minutes ; llama.cpp envoie l'avancement
            # de la lecture du message, qui montre que ça avance et entretient la liaison
            params["corps"]["return_progress"] = True
            # à quelques secondes (ou minutes) par mot, une réflexion de centaines de mots avant la réponse prendrait
            # des heures : on demande la réponse directement (sans effet sur les modèles qui ne réfléchissent pas)
            params["corps"].setdefault("chat_template_kwargs", {}).setdefault("enable_thinking", False)
            return self.c.appeler_flux(appareil_id, "generer", params, delai_silence=1800)
        return self.c.appeler_flux(appareil_id, "generer", params, delai_silence=300)

    def coulisses(self, d):
        """Ce qui se passe derrière une discussion, pour le panneau de droite :
        couches du modèle et où elles tournent (GPU, processeur, disque, edge aide), et, pour un groupe en mode
        « un edge par réponse », l'état du répartiteur (file de chaque edge, celui qui répond)."""
        reglages = d.get("reglages") or {}
        modele = self.stockage.modele(d["modele"]) or {}
        L = (modele.get("architecture") or {}).get("num_layers")
        groupe = reglages.get("groupe")
        mode = "equilibre" if groupe and self.mode_groupe(reglages, d["modele"]) == "repartir" else "decoupe" if groupe or reglages.get("aides") else "seul"
        principal = d.get("appareil")
        lien = self.c.liens.get(principal)
        moteur = (lien.moteur if lien else None) or {}
        charge = moteur.get("etat") == "pret" and moteur.get("modele") == d["modele"]
        travail = bool(self.c.activites.get(principal))
        segments, vitesse = [], None
        rep = self.repartitions.get(principal)
        plan = None
        if mode == "decoupe":
            if rep and rep.get("modele") == d["modele"] and (rep.get("plan") or {}).get("appareils"):
                plan = rep["plan"]
            elif groupe:          # pas encore chargé : le découpage que la prochaine réponse appliquera
                try:
                    b = self.bilan_decoupage(groupe, d["modele"], bool(reglages.get("streaming")), reglages.get("couches_choisies"))
                    plan = b.get("plan") if b.get("ids") else None
                except Exception:  # noqa: BLE001 - modèle ou edges introuvables : rien à montrer
                    plan = None
        if plan and plan.get("appareils"):
            vitesse = plan.get("vitesse") or {}
            etapes = {e["id"]: e["ms"] for e in vitesse.get("etapes") or []}
            vivant = plan is (rep or {}).get("plan")
            for x in plan["appareils"]:
                if not x["couches"]:
                    continue
                aide = x["role"] == "aide"
                actif = ((getattr(self.c.liens.get(x["id"]), "rpc", None) or {}).get("actif") if aide else charge) if vivant else False
                segments.append({"id": x["id"], "nom": x["nom"], "couches": x["couches"], "actif": bool(actif), "prevu": not vivant,
                                 # découpé : llama.cpp tourne en version processeur (RPC), le GPU de l'edge principal ne sert pas
                                 "lieu": "disque" if x.get("streaming") else "gpu" if aide and (self.c.etat(x["id"]) or {}).get("acceleration") not in (None, "cpu") else "cpu",
                                 "aide": aide, "ms": etapes.get(x["id"])})
            L = plan.get("couches") or L
        elif L and mode != "equilibre":
            segments, _ = self._segments_seul(principal, d, modele, reglages, L)
        equilibre = []
        cible = principal
        if mode == "equilibre":
            cible = reglages.get("forcer") or principal
            # la file de chaque edge se montre même si le nombre de couches du modèle est inconnu
            if L:
                segments, charge = self._segments_seul(cible, d, modele, reglages, L)
            try:
                for c in self.candidats_groupe(groupe, d["modele"], reglages.get("forcer"), bool(reglages.get("streaming"))):
                    equilibre.append({k: c.get(k) for k in ("id", "nom", "en_ligne", "file", "rang", "exclu", "charge", "vitesse")}
                                     | {"sert": c["id"] == principal})
            except ErreurAppareil:
                pass
        if not vitesse and modele.get("taille_octets"):
            # un seul edge : vitesse estimée par la bande passante mémoire (même calcul que le répartiteur)
            e = self.c.etat(cible) or {}
            ts = E.vitesse_estimee(modele["taille_octets"], (e.get("fiche") or {}).get("bande_passante_go_s"),
                                   e.get("rendement") or O.RENDEMENT_DEFAUT.get(e.get("acceleration"), 0.45),
                                   modele.get("format"), (e.get("moteur_choisi") or {}).get("compat"))
            if ts:
                vitesse = {"tokens_s": ts, "calcul_ms": 1000 / ts}
        memoire_estimee = None
        try:   # mémoire que l'estimateur prévoit pour ce modèle avec les réglages appliqués sur l'edge qui sert
            rc = self.reglages_complets(cible, modele, {k: v for k, v in reglages.items() if k != "aides"})
            e = self.c.etat(cible) or {}
            memoire_estimee = E.estimer(modele["architecture"], modele["taille_octets"], rc["contexte"], rc.get("type_k", "f16"),
                                        rc.get("type_v", "f16"), rc.get("micro_lot", 512), rc.get("flash", False),
                                        e.get("acceleration") or "cpu", modele.get("projecteur_octets", 0),
                                        (e.get("moteur_choisi") or {}).get("compat"))["total"]
        except Exception:  # noqa: BLE001 - modèle sans architecture, appareil inconnu : pas d'estimation
            pass
        return {"mode": mode, "auto": reglages.get("mode_groupe") == "auto", "cible": cible, "memoire_estimee": memoire_estimee, "total": L, "charge": charge, "travail": travail, "segments": segments, "equilibre": equilibre,
                "forcer": reglages.get("forcer"),
                "prevu": {"tokens_s": vitesse.get("tokens_s"), "calcul_ms": vitesse.get("calcul_ms"), "reseau_ms": vitesse.get("reseau_ms"),
                          "disque_ms": vitesse.get("disque_ms")} if vitesse else None}

    def _segments_seul(self, principal, d, modele, reglages, L):
        """Couches d'un modèle qui tourne sur un seul edge : GPU / processeur / disque, depuis le moteur lancé s'il
        porte ce modèle, sinon depuis les réglages que le prochain chargement appliquera sur le matériel actuel."""
        lien = self.c.liens.get(principal)
        moteur = (lien.moteur if lien else None) or {}
        charge = moteur.get("etat") == "pret" and moteur.get("modele") == d["modele"]
        nom = lambda i: (self.c.etat(i) or {}).get("nom") or i  # noqa: E731
        segments = []
        e = self.c.etat(principal) or {}
        accel = e.get("acceleration") or "cpu"
        # moteur découpé (--rpc) : « -ngl » compte les couches envoyées aux autres edges, pas le GPU local
        ngl = (0 if "--rpc" in (moteur.get("args") or []) else moteur.get("couches_gpu")) if charge else None
        disque = self.streaming.get(principal, {}).get("modele") == d["modele"]
        if not charge:        # pas encore chargé : les réglages que le prochain chargement appliquera
            try:
                prevus = self.reglages_complets(principal, modele, {k: v for k, v in reglages.items() if k != "aides"})
                ngl, disque = prevus.get("couches_gpu"), bool(prevus.get("streaming"))
            except Exception:  # noqa: BLE001 - le modèle ne tient pas, appareil inconnu : réglage inconnu
                ngl = reglages.get("couches_gpu")
        if isinstance(ngl, (list, tuple)):   # [chargées, total] lu dans le journal de llama.cpp
            ngl = ngl[0]
        elif ngl == "auto":                  # placé par llama.cpp (-fit) : connu une fois chargé, supposé complet avant
            ngl = L
        gpu = 0 if accel == "cpu" or ngl is None else max(0, min(int(ngl), L))
        if disque:
            segments.append({"id": principal, "nom": nom(principal), "couches": L, "actif": charge, "lieu": "disque"})
        else:
            if gpu:
                segments.append({"id": principal, "nom": nom(principal), "couches": gpu, "actif": charge, "lieu": "gpu"})
            if L - gpu:
                segments.append({"id": principal, "nom": nom(principal), "couches": L - gpu, "actif": charge, "lieu": "cpu"})
        return segments, charge

    def mode_groupe(self, reglages, modele_id):
        """Mode réel d'une discussion de groupe : « repartir » (un edge par réponse) ou « decouper ».
        En « auto », prend le plus rapide : le meilleur edge seul (modèle chargé, file d'attente, vitesse estimée)
        contre le découpage du modèle entre les edges du groupe."""
        m = reglages.get("mode_groupe")
        if m != "auto":
            return "repartir" if m == "repartir" else "decouper"
        return self.choix_auto(reglages.get("groupe"), modele_id, bool(reglages.get("streaming")), bool(reglages.get("explorer")))["mode"]

    def choix_auto(self, groupe_id, modele_id, streaming=False, explorer=False):
        """Compare un edge seul et le découpage ; renvoie {mode, seul: {id, nom, tokens_s}, decoupe: {tokens_s}}."""
        seul = decoupe = None
        try:
            c = next((c for c in self.candidats_groupe(groupe_id, modele_id, None, streaming) if not c["exclu"]), None)
            if c:
                seul = {"id": c["id"], "nom": c["nom"], "tokens_s": c.get("vitesse") or 0}
        except ErreurAppareil:
            pass
        try:
            b = self.bilan_decoupage(groupe_id, modele_id, streaming)
            if b.get("ids"):
                decoupe = {"tokens_s": ((b.get("plan") or {}).get("vitesse") or {}).get("tokens_s") or 0}
        except Exception:  # noqa: BLE001 - découpage impossible : reste l'edge seul
            pass
        # une vitesse mesurée sur les dernières réponses vaut mieux que l'estimation (le découpage est souvent surestimé)
        if seul:
            seul |= self._vitesse_mesuree(seul["id"], modele_id, reparti=False) or {"source": "estimee"}
        if decoupe:
            decoupe |= self._vitesse_mesuree(b["ids"][0], modele_id, reparti=True) or {"source": "estimee"}
        # exploration demandée : une option possible jamais mesurée passe d'abord, pour avoir sa vraie vitesse
        if explorer and decoupe and decoupe["source"] == "estimee":
            mode = "decouper"
        elif explorer and seul and seul["source"] == "estimee":
            mode = "repartir"
        elif seul and (not decoupe or seul["tokens_s"] >= decoupe["tokens_s"]):
            mode = "repartir"
        else:
            mode = "decouper" if decoupe else "repartir"
        return {"mode": mode, "seul": seul, "decoupe": decoupe,
                "a_explorer": any(o and o["source"] == "estimee" for o in (seul, decoupe))}

    def _vitesse_mesuree(self, appareil, modele_id, reparti):
        """Médiane des 5 dernières vitesses mesurées (hors mesures dégradées) de ce modèle sur cet edge,
        seul ou en découpage ; None sans mesure."""
        v = [r["ecriture"] for r in self.stockage.vitesses(appareil, 50, modele_id)
             if r["ecriture"] and not r["degrade"] and bool(r["reparti"]) == reparti][:5]
        if not v:
            return None
        v = sorted(v)
        return {"tokens_s": v[len(v) // 2], "source": "mesuree", "n": len(v)}

    def compat_stock(self, appareil_id):
        """Pour chaque modèle du stock du PC, sur cet edge : tient-il en mémoire, est-il chargé ou déjà sur l'edge,
        et sa vitesse (mesurée sur les dernières réponses, sinon estimée). Sert au menu de choix du modèle."""
        e = self.c.etat(appareil_id) or {}
        lien = self.c.liens.get(appareil_id)
        moteur = (lien.moteur if lien else None) or {}
        locaux = [x.get("chemin") or "" for x in e.get("modeles_locaux") or []]
        sortie = {}
        for m in self.stockage.modeles():
            try:
                self.reglages_complets(appareil_id, m, {})
                tient = True
            except Exception:  # noqa: BLE001 - trop gros, edge inconnu : ne tient pas
                tient = False
            prefixe = m["id"].replace("/", "--").replace(":", "--")
            mesuree = self._vitesse_mesuree(appareil_id, m["id"], reparti=False)
            vitesse = mesuree["tokens_s"] if mesuree else E.vitesse_estimee(
                m["taille_octets"], (e.get("fiche") or {}).get("bande_passante_go_s"),
                e.get("rendement") or O.RENDEMENT_DEFAUT.get(e.get("acceleration"), 0.45), m["format"],
                (e.get("moteur_choisi") or {}).get("compat")) if tient else None
            sortie[m["id"]] = {"tient": tient, "charge": moteur.get("etat") == "pret" and moteur.get("modele") == m["id"],
                               "sur_edge": any(c.startswith(prefixe) for c in locaux),
                               "vitesse": vitesse, "mesuree": bool(mesuree)}
        return sortie

    def candidats_groupe(self, groupe_id, modele_id, forcer=None, streaming=False):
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
            disque = disque_possible = False
            try:
                self.reglages_complets(id_, modele, {})
                tient = True
            except ErreurAppareil:
                tient = False
                # trop gros pour sa mémoire : possible quand même en lisant les poids sur le disque (lent)
                try:
                    self.reglages_complets(id_, modele, {"streaming": True})
                    disque_possible = True
                except ErreurAppareil:
                    pass
                if streaming and disque_possible:
                    tient = disque = True
            activite = self.c.activites.get(id_)
            occupe = 1 if activite and activite["type"] != "discussion" else 0     # un test en cours compte comme une requête
            # requêtes lancées depuis l'interface de l'edge elle-même : l'agent les compte, le PC ne les voit pas passer
            locales = int((e.get("mesure") or {}).get("requetes_locales") or 0)
            liste.append({"id": id_, "nom": e["nom"], "en_ligne": bool(e.get("en_ligne")), "tient": tient, "aide": id_ in aides,
                          "disque": disque, "disque_possible": disque_possible,
                          "charge": moteur.get("etat") == "pret" and moteur.get("modele") == modele_id,
                          "file": self.file.get(id_, 0) + occupe + locales, "locales": locales,
                          "vitesse": E.vitesse_estimee(modele["taille_octets"], (e.get("fiche") or {}).get("bande_passante_go_s"),
                                                       e.get("rendement") or O.RENDEMENT_DEFAUT.get(e.get("acceleration"), 0.45),
                                                       modele["format"], (e.get("moteur_choisi") or {}).get("compat"))})
        return RT.classer(liste, forcer)

    def bilan_decoupage(self, groupe_id, modele_id, streaming=False, manuel=None):
        """Un groupe compte comme un seul appareil : le modèle est découpé entre ses edges en ligne.
        streaming : s'il dépasse la mémoire du groupe, le principal lit sur son disque ce que les aides ne portent pas.
        -> {ids: [principal, aides...] ou None si impossible, plan, annonces: [ce qu'il faut savoir],
            streaming: le plan en streaming quand il serait possible mais n'est pas demandé, couches: par edge de ids}.
        manuel : {id d'edge: couches} choisies par l'utilisateur, à la place de la répartition recommandée."""
        liste = self.candidats_groupe(groupe_id, modele_id)
        return self._bilan([c["id"] for c in liste if c["en_ligne"]], modele_id, streaming, manuel)

    def aides_automatiques(self, d):
        """Discussion sur un seul edge : None si rien ne change (aides choisis à la main, streaming demandé, modèle qui tient
        seul ou découpage impossible) ; [] si des aides ajoutés automatiquement ne servent plus (le modèle tient de
        nouveau seul) ; sinon [edge, aides...] choisis par _bilan, l'edge de la discussion restant le principal."""
        reglages = d.get("reglages") or {}
        if reglages.get("streaming") or (reglages.get("aides") and not reglages.get("aides_auto")):
            return None
        modele = self.stockage.modele(d["modele"])
        if not modele:
            return None
        try:
            self.reglages_complets(d["appareil"], modele, {})
            return [] if reglages.get("aides_auto") else None
        except ErreurAppareil as e:
            if e.code != "trop_gros":
                return None
        autres = [i for i in self.edges_en_ligne() if i != d["appareil"]]
        if not autres:
            return None
        b = self._bilan([d["appareil"], *autres], d["modele"], principal=d["appareil"])
        return b["ids"] if b.get("ids") and b["ids"][0] == d["appareil"] else None

    def apercu_decoupage(self, appareil_id, modele_id):
        """Ce que fera la discussion si le modèle ne tient pas sur cet edge : {ids, noms, couches, tokens_s, annonces},
        ids None si aucun découpage n'est possible (les annonces disent pourquoi) ; seul=True s'il tient finalement sur
        l'edge (moteur récent sur le processeur, qui laisse plus de mémoire que l'ancien moteur CUDA)."""
        modele = self.stockage.modele(modele_id)
        try:
            self.reglages_complets(appareil_id, modele, {})
            return {"ids": None, "seul": True, "noms": [], "couches": None, "tokens_s": None, "annonces": []}
        except ErreurAppareil:
            pass
        b = self._bilan([appareil_id, *[i for i in self.edges_en_ligne() if i != appareil_id]], modele_id, principal=appareil_id)
        ids = b.get("ids") if b.get("ids") and b["ids"][0] == appareil_id else None
        couches = b.get("couches") if ids else None
        regle = None
        # déjà chargé sur ces edges : les couches réglées par la mesure, pas la répartition prédite
        rep = self._decoupage_vivant(appareil_id)
        if ids and rep and rep.get("modele") == modele_id:
            lignes = [x for x in (rep.get("plan") or {}).get("appareils") or [] if x["couches"]]
            if [x["id"] for x in lignes] == ids:
                couches, regle = [x["couches"] for x in lignes], (rep.get("plan") or {}).get("reglage")
        return {"ids": ids, "noms": [(self.c.etat(i) or {}).get("nom") or i for i in ids or []], "couches": couches,
                "tokens_s": ((b.get("plan") or {}).get("vitesse") or {}).get("tokens_s") if ids else None,
                "regle": regle, "annonces": b.get("annonces") or []}

    def edges_en_ligne(self):
        """Tous les edges approuvés et en ligne : le découpage automatique d'une discussion sur un seul edge y puise."""
        return [e["id"] for e in self.c.etats() if e.get("statut") == "approuve" and e.get("en_ligne")]

    def _bilan(self, membres, modele_id, streaming=False, manuel=None, principal=None):
        """bilan_decoupage sur une liste d'edges en ligne. Sans répartition manuelle, les edges sont CHOISIS : parmi les
        ensembles où le modèle tient en mémoire, le plus rapide prévu (repartition.meilleur_ensemble : le plus rapide
        rempli d'abord, les edges inutiles laissés de côté). principal : edge imposé pour écrire la réponse."""
        modele = self.stockage.modele(modele_id)
        rien = lambda *textes, plan=None: {"ids": None, "plan": plan, "annonces": list(textes)}  # noqa: E731
        if not (modele.get("architecture") or {}).get("num_layers"):
            return rien("Ce modèle ne se découpe pas : son nombre de couches est inconnu.")
        etats = [e for i in membres if (e := self.c.etat(i)) and e.get("en_ligne")]
        if len(etats) < 2:
            return rien("Il faut au moins deux edges en ligne pour découper le modèle.")
        etats.sort(key=lambda e: (e["id"] != principal, -RP.profil(e)["utilisable"]))
        voulu = None
        if not manuel:
            choisis = self._choisir_edges(etats, modele, principal)
            if choisis:
                etats = choisis
        problemes = RP.verifier(etats[0], etats[1:])
        if problemes:
            return rien(*problemes)
        variantes = RP.moteurs_du_groupe(etats)[0]
        profils = [RP.profil(e, variantes.get(e["id"]) == MO.GROUPE) for e in etats]
        auto = not manuel
        if manuel:
            if not set(manuel) <= {e["id"] for e in etats}:
                return rien("La répartition choisie compte un edge hors ligne ou hors du groupe.")
            voulu = [int(manuel.get(e["id"], 0)) for e in etats]
            if not voulu[0]:
                return rien(f"{etats[0]['nom']} doit garder au moins une couche : c'est lui qui écrit la réponse.")

        def planifier(en_streaming):
            try:
                r = self.reglages_complets(etats[0]["id"], modele, {"aides": [e["id"] for e in etats[1:]], "streaming": en_streaming})
            except (ErreurAppareil, AttributeError, KeyError):
                r = {}
            if en_streaming and not r:
                return None         # même le streaming est refusé (fichier plus grand que le disque du principal)
            p = RP.plan(arch_du(modele), modele["taille_octets"], r.get("contexte", 4096), r.get("type_k", "f16"),
                        profils, r.get("micro_lot", 512), r.get("flash", False), manuel=voulu,
                        disque_go_s=debit_disque(etats[0]) if en_streaming else None, rapide_d_abord=auto)
            # le principal lit sur son disque : même recalage que seul (lectures dispersées mesurées sur cet appareil)
            k = self.calibrage_streaming(etats[0]["id"]) if p.get("streaming") else None
            if k and (p.get("vitesse") or {}).get("tokens_s"):
                p["vitesse"] = {**p["vitesse"], "tokens_s": round(p["vitesse"]["tokens_s"] * k["vitesse"], 4)}
                p["premier_mot_s"] = round(p["premier_mot_s"] * k["premier_mot"])
                p["calibre"] = k["mesures"]
            return p
        try:
            p = planifier(False)
        except RP.ErreurRepartition as e:
            return rien(str(e))
        textes = RP.annonces(p, variantes, {e["id"]: e.get("acceleration") for e in etats},
                             lents=sans_dotprod_au_calcul(etats, variantes), format_=modele.get("format"))
        if not p["possible"]:
            try:
                st = planifier(True)
            except RP.ErreurRepartition as e:
                return rien(str(e), plan=p)
            if not (st and st["possible"]):
                if voulu:
                    return rien("Avec cette répartition, un edge dépasse sa mémoire : donnez-lui moins de couches.", plan=st or p)
                return rien("Même découpé entre ces edges, le modèle ne tient pas en mémoire, ni en le lisant sur le disque.", plan=p)
            annonces = RP.annonces(st, variantes, {e["id"]: e.get("acceleration") for e in etats})
            if not streaming:
                return {**rien("Le modèle dépasse la mémoire du groupe : il peut tourner en lisant ses poids sur le disque (streaming).",
                               plan=p), "streaming": st, "annonces_streaming": annonces}
            ids = [etats[0]["id"]] + [e["id"] for e, ligne in zip(etats[1:], st["appareils"][1:]) if ligne["couches"]]
            return {"ids": ids, "plan": st, "annonces": annonces, "streaming": st, "couches": [x["couches"] for x in st["appareils"] if x["couches"]]}
        ids = [etats[0]["id"]] + [e["id"] for e, ligne in zip(etats[1:], p["appareils"][1:]) if ligne["couches"]]
        return {"ids": ids if len(ids) > 1 else None, "plan": p, "annonces": textes,
                "couches": [x["couches"] for x in p["appareils"] if x["couches"]]}

    def _choisir_edges(self, etats, modele, principal=None):
        """Les edges du découpage le plus rapide prévu (principal d'abord), ou None si aucun ensemble ne porte le modèle
        en mémoire (le streaming garde alors tous les edges). Chaque ensemble est planifié avec ses propres réglages."""
        par_id = {e["id"]: e for e in etats}

        def planifier(liste):
            sous = [par_id[x["id"]] for x in liste]
            if RP.verifier(sous[0], sous[1:]):
                return None
            variantes = RP.moteurs_du_groupe(sous)[0]
            profils = [RP.profil(e, variantes.get(e["id"]) == MO.GROUPE) for e in sous]
            try:
                r = self.reglages_complets(sous[0]["id"], modele, {"aides": [e["id"] for e in sous[1:]]})
            except (ErreurAppareil, AttributeError, KeyError):
                return None
            try:
                return RP.plan(arch_du(modele), modele["taille_octets"], r.get("contexte", 4096), r.get("type_k", "f16"),
                               profils, r.get("micro_lot", 512), r.get("flash", False), rapide_d_abord=True)
            except RP.ErreurRepartition:
                return None
        liste, _plan = RP.meilleur_ensemble([RP.profil(e) for e in etats], planifier, principal)
        return [par_id[x["id"]] for x in liste] if liste else None

    def decoupage_groupe(self, groupe_id, modele_id, streaming=False):
        """[principal, aides...] si le groupe peut découper le modèle (en streaming : [principal] seul si aucun aide ne
        peut porter de couche), sinon None (les requêtes sont alors réparties)."""
        for principal in list(self.repartitions):
            rep = self._decoupage_vivant(principal)
            if rep and rep["modele"] == modele_id and {principal, *rep["demandes"]} <= set(self.stockage.groupe(groupe_id)["membres"]):
                return [principal, *rep["demandes"]]
        for principal in self.stockage.groupe(groupe_id)["membres"] if streaming else []:
            lien = self.c.liens.get(principal)
            if (self.streaming.get(principal) or {}).get("modele") == modele_id \
                    and ((lien.moteur if lien else None) or {}).get("etat") == "pret":
                return [principal]          # déjà lancé seul en streaming : on ne replanifie pas à chaque message
        return self.bilan_decoupage(groupe_id, modele_id, streaming)["ids"]

    def _ordre(self, d, groupe_id, exclus):
        """Edges à essayer pour cette discussion, dans l'ordre : ceux du groupe classés par le répartiteur (sauf ceux déjà
        essayés), ou l'appareil de la discussion."""
        if not groupe_id:
            return [d["appareil"]] if d["appareil"] not in exclus else []
        r = self.stockage.discussion(d["id"])["reglages"] or {}
        return [c["id"] for c in self.candidats_groupe(groupe_id, d["modele"], r.get("forcer"), bool(r.get("streaming")))
                if not c["exclu"] and c["id"] not in exclus]

    def pourquoi_personne(self, groupe_id, modele_id, streaming=False):
        """Message d'erreur quand aucun edge du groupe ne peut répondre : la raison de chacun."""
        try:
            raisons = [f"{c['nom']} : {c['exclu']}" for c in self.candidats_groupe(groupe_id, modele_id, None, streaming) if c["exclu"]]
        except ErreurAppareil:
            raisons = []
        return "aucun edge du groupe ne peut répondre" + (f" ({' ; '.join(raisons)})" if raisons else "")

    def lancer_reponse(self, discussion_id, contenu, image=None, relancer=False):
        """Répond au message. relancer : redemande une réponse au dernier message, resté sans réponse (après un
        échec), sans l'ajouter une seconde fois."""
        d = self.stockage.discussion(discussion_id)
        if not d:
            raise ErreurAppareil("discussion introuvable", "introuvable")
        dernier = (d.get("messages") or [None])[-1]
        if relancer and dernier and dernier["role"] == "assistant":
            # Régénérer : la dernière réponse est retirée, la question qui la précède repart
            self.stockage.supprimer_message(dernier["id"])
            d = self.stockage.discussion(discussion_id)
            dernier = (d.get("messages") or [None])[-1]
        if relancer:
            if not dernier or dernier["role"] != "user":
                raise ErreurAppareil("aucun message sans réponse à relancer", "introuvable")
            contenu = dernier["contenu"]
        groupe_id = (d["reglages"] or {}).get("groupe")
        decouper = groupe_id and self.mode_groupe(d["reglages"] or {}, d["modele"]) != "repartir"
        choisies = (d["reglages"] or {}).get("couches_choisies") if decouper else None
        couches_voulues = None
        if choisies:
            # répartition choisie par l'utilisateur : gardée d'un message à l'autre
            b = self.bilan_decoupage(groupe_id, d["modele"], bool((d["reglages"] or {}).get("streaming")), choisies)
            if not b["ids"]:
                raise ErreurAppareil(" ".join(b["annonces"]) or "la répartition choisie n'est pas possible", "repartition")
            decoupe, couches_voulues = b["ids"], b["couches"]
        else:
            decoupe = self.decoupage_groupe(groupe_id, d["modele"], bool((d["reglages"] or {}).get("streaming"))) if decouper else None
        # un seul edge choisi et un modèle trop gros pour lui : les autres edges en ligne l'aident, choisis tout seuls
        auto_aides = False
        if not groupe_id:
            decoupe_auto = self.aides_automatiques(d)
            if decoupe_auto is not None:
                decoupe, auto_aides = decoupe_auto or None, True
        premier = decoupe[:1] if decoupe else self._ordre(d, groupe_id, [])      # refuse tout de suite si personne ne peut répondre
        if not premier:
            raise ErreurAppareil(self.pourquoi_personne(groupe_id, d["modele"], bool((d["reglages"] or {}).get("streaming"))), "hors_ligne")
        if not relancer:
            self.stockage.ajouter_message(discussion_id, "user", contenu, {"image": bool(image)} if image else None)
        if not d["titre"]:
            self.stockage.modifier_discussion(discussion_id, titre=contenu.strip().splitlines()[0][:60])

        async def travail(ctx):
            reglages = d["reglages"] or {}
            if groupe_id or auto_aides:      # le découpage se décide à chaque réponse : on oublie celui de la précédente
                reglages = {k: v for k, v in reglages.items() if k not in ("aides", "couches", "aides_auto")}
                if decoupe:
                    reglages["aides"] = decoupe[1:]
                    if auto_aides:
                        reglages["aides_auto"] = True
                if couches_voulues and len(decoupe) > 1:
                    reglages["couches"] = couches_voulues
                # écrit avant le chargement (qui peut être long) : le panneau montre tout de suite les edges concernés
                self.stockage.modifier_discussion(discussion_id, reglages=reglages)
            essayes = []
            enrichi = None      # (texte, sources) : recherche dans les documents faite une seule fois, même en cas de reprise
            while True:
                # le choix et la réservation dans la file se font sans attente entre les deux : des requêtes
                # simultanées voient chacune la file telle que les précédentes l'ont laissée
                ordre = [a for a in decoupe[:1] if a not in essayes] if decoupe else self._ordre(d, groupe_id, essayes)
                if not ordre:
                    raise ErreurAppareil(self.pourquoi_personne(groupe_id, d["modele"], bool(reglages.get("streaming"))), "hors_ligne")
                appareil = ordre[0]
                essayes.append(appareil)
                self.file[appareil] = self.file.get(appareil, 0) + 1
                recu = False
                ecrit = ["", ""]      # texte et réflexion déjà reçus : gardés si la réponse s'interrompt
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
                    if self.documents and enrichi is None:
                        enrichi = await self.documents.enrichir(reglages, messages, ctx.evenement)
                    if enrichi and enrichi[0]:
                        messages[-1]["content"] = enrichi[0]
                    await ctx.evenement({"type": "etape", "etape": "generation"})
                    self.c.definir_activite(appareil, "discussion", discussion_id, ctx.id)

                    async def morceau(m, p):
                        nonlocal recu
                        recu = True
                        ecrit[0] += m or ""
                        ecrit[1] += p or ""
                        await ctx.evenement({"type": "token", "texte": m, "pense": p})
                    try:
                        r = await self.generer(appareil, {"messages": messages, "temperature": reglages.get("temperature", 0.7),
                                                          "max_tokens": reglages.get("max_tokens", 1024),
                                                          "cache_prompt": True}, morceau,
                                               discussion={"id": discussion_id, "titre": self.stockage.discussion(discussion_id)["titre"]},
                                               sur_lecture=lambda fait, total: ctx.evenement({"type": "lecture", "fait": fait, "total": total}))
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
                        if ecrit[0].strip():
                            # en streaming, une réponse peut durer une heure : ce qui est écrit reste dans la discussion
                            self.stockage.ajouter_message(discussion_id, "assistant", ecrit[0], {
                                "interrompu": str(erreur), "raisonnement": ecrit[1] or None,
                                "appareil": {"id": appareil, "nom": (self.c.etat(appareil) or {}).get("nom")}})
                        raise
                    journal.warning("edge %s en échec, reprise sur un autre edge du groupe", appareil)
                except asyncio.CancelledError:
                    # bouton Arrêter : la génération s'arrête, ce qui est déjà écrit reste dans la discussion
                    if ecrit[0].strip() or ecrit[1].strip():
                        self.stockage.ajouter_message(discussion_id, "assistant", ecrit[0], {
                            "interrompu": "arrêtée", "raisonnement": ecrit[1] or None,
                            "appareil": {"id": appareil, "nom": (self.c.etat(appareil) or {}).get("nom")}})
                    raise
                finally:
                    self.file[appareil] = max(0, self.file.get(appareil, 1) - 1)
            sp = r["mesures"].get("speculatif")
            if sp and sp.get("sans") and sp["avec"] < 0.95 * sp["sans"]:
                # plus lent qu'une réponse sans brouillon : retiré pour la suite de la discussion
                sp["retire"] = True
                reg = {**(self.stockage.discussion(discussion_id)["reglages"] or {}), "speculatif": False}
                self.stockage.modifier_discussion(discussion_id, reglages=reg)
            r["mesures"]["chargement_s"] = dem.get("chargement_s")
            # moteur choisi pour cette réponse (choix_moteur) et version de llama.cpp qui a tourné
            if (cm := getattr(self, "choix_moteurs", {}).get(appareil)):
                raison = f"{cm['raison']} · {cm['couches']}" if cm.get("couches") else cm["raison"]
                r["mesures"]["moteur_ia"] = {"nom": cm["nom"], "raison": raison, "mur": cm["mur"], "source": cm["source"],
                                             "repli": CM.MOTEURS[cm["repli"]]["nom"] if cm.get("repli") else None,
                                             "ecartes": cm["ecartes"], "version": self._version_moteur(appareil)}
            if groupe_id:
                r["mesures"]["appareil"] = {"id": appareil, "nom": (self.c.etat(appareil) or {}).get("nom")}
            if enrichi and enrichi[1]:
                r["mesures"]["sources"] = enrichi[1]
            id_msg = self.stockage.ajouter_message(discussion_id, "assistant", r["texte"],
                                                   {**r["mesures"], "raisonnement": r["raisonnement"] or None})
            return {"message": id_msg, "mesures": r["mesures"]}

        return self.taches.lancer("discussion", travail, appareil=premier[0], modele=d["modele"],
                                  parametres={"discussion": discussion_id})
