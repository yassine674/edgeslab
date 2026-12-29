"""Atelier d'entraînement (plan « spécialiser les modèles », phase 3), côté EdgesLab.

L'entraînement lui-même tourne dans le conteneur « entrainement » (dossier entrainement/ du dépôt : PyTorch,
MiniMind, conversion GGUF), sans réseau. Les deux conteneurs ne partagent que donnees/entrainement :
EdgesLab y écrit une demande et les données, l'atelier y écrit sa progression ligne par ligne puis le GGUF,
qu'EdgesLab range dans le stock comme n'importe quel modèle (envoi aux edges, Benchmark).
"""
import asyncio
import json
import re
import shutil
import time
import uuid
from pathlib import Path

from . import gguf as G
from .stock import dossier_modele

URL_BASE = "https://huggingface.co/jingyaogong/minimind-3-pytorch/resolve/main/full_sft_768.pth"
TAILLE_BASE = 137_683_346
VIVANT_S = 20            # l'atelier réécrit vivant.json toutes les 5 s
METHODES = {"lora": "LoRA", "sft": "SFT complet", "dpo": "DPO"}
REGLAGES = {             # passes : None = choisies par l'atelier pour faire assez de pas (voir PAS_VISES d'atelier.py)
    "lora": {"passes": None, "lr": 5e-4},
    "sft": {"passes": None, "lr": 1e-5},
    "dpo": {"passes": None, "lr": 1e-6},
}


class ErreurAtelier(Exception):
    def __init__(self, message, code="atelier"):
        super().__init__(message)
        self.code = code


def verifier_donnees(texte, methode):
    """Lignes JSONL valides pour la méthode -> nombre d'exemples ; ValueError sinon."""
    n = 0
    for i, ligne in enumerate(texte.splitlines(), 1):
        if not ligne.strip():
            continue
        try:
            x = json.loads(ligne)
        except ValueError:
            raise ValueError(f"ligne {i} : JSON illisible")
        cles = ("chosen", "rejected") if methode == "dpo" else ("conversations",)
        for c in cles:
            conv = x.get(c) if isinstance(x, dict) else None
            if not isinstance(conv, list) or len(conv) < 2 or conv[-1].get("role") != "assistant" \
                    or not all(isinstance(m, dict) and m.get("role") and isinstance(m.get("content"), str) for m in conv):
                attendu = '{"chosen": [...], "rejected": [...]}' if methode == "dpo" else '{"conversations": [{"role": "user", ...}, {"role": "assistant", ...}]}'
                raise ValueError(f"ligne {i} : format attendu {attendu}")
        n += 1
    if not n:
        raise ValueError("aucun exemple")
    return n


def nom_modele(nom):
    return re.sub(r"[^a-z0-9]+", "-", nom.lower()).strip("-")[:40] or "perso"


class Atelier:
    def __init__(self, stockage, stock, taches, racine):
        self.stockage, self.stock, self.taches = stockage, stock, taches
        self.racine = Path(racine)
        self.travaux = self.racine / "travaux"
        self.base = self.racine / "base" / "full_sft_768.pth"

    # --- état ----------------------------------------------------------------------------------------------------
    def vivant(self):
        try:
            v = json.loads((self.racine / "vivant.json").read_text())
        except (OSError, ValueError):
            return None
        return v if time.time() - v.get("t", 0) < VIVANT_S else None

    def etat(self):
        v = self.vivant()
        return {"vivant": bool(v), "occupe": (v or {}).get("occupe"), "fils": (v or {}).get("fils"),
                "base": self.base.exists(), "taille_base": TAILLE_BASE, "methodes": METHODES, "reglages": REGLAGES,
                "entrainements": self.stockage.entrainements()}

    async def telecharger_base(self, ctx):
        self.base.parent.mkdir(parents=True, exist_ok=True)
        if not self.base.exists():
            await self.stock._telecharger_fichier(URL_BASE, self.base, ctx, 0, TAILLE_BASE)
        return {"base": str(self.base.name)}

    # --- lancer et suivre ----------------------------------------------------------------------------------------
    def lancer(self, nom, methode, donnees, reglages):
        if methode not in METHODES:
            raise ErreurAtelier("méthode : lora, sft ou dpo", "methode")
        if not self.base.exists():
            raise ErreurAtelier("le modèle de base MiniMind-3 n'est pas encore téléchargé", "base")
        if not self.vivant():
            raise ErreurAtelier("l'atelier ne répond pas : son conteneur (edgeslab-entrainement) est arrêté", "arrete")
        n = verifier_donnees(donnees, methode)
        id_ = uuid.uuid4().hex[:12]
        dossier = self.travaux / id_
        dossier.mkdir(parents=True)
        (dossier / "donnees.jsonl").write_text(donnees, encoding="utf-8")
        regl = {**REGLAGES[methode], **{k: v for k, v in reglages.items() if k in ("passes", "lr", "melange") and v is not None}}
        if regl["passes"] is not None:
            regl["passes"] = max(1, min(50, int(regl["passes"])))
        demande = {"methode": methode, **regl}
        (dossier / "demande.json").write_text(json.dumps(demande))       # en dernier : l'atelier la prend dès qu'elle existe
        self.stockage.creer_entrainement(id_, nom, methode, n, demande)
        tache = self.taches.lancer("entrainement", lambda ctx: self.suivre(ctx, id_), modele=nom,
                                   parametres={"entrainement": id_})
        self.stockage.modifier_entrainement(id_, tache=tache)
        return id_, tache

    async def suivre(self, ctx, id_):
        dossier = self.travaux / id_
        progres = dossier / "progres.jsonl"
        lu, courbe, total, sans_vie = 0, [], None, 0
        self.stockage.modifier_entrainement(id_, etat="attente")
        try:
            while True:
                lignes = progres.read_text(encoding="utf-8").splitlines() if progres.exists() else []
                for ligne in lignes[lu:]:
                    ev = json.loads(ligne)
                    if ev["type"] == "perte":
                        total = ev["total"]
                        courbe.append([ev["pas"], ev["perte"]])
                        await ctx.evenement(ev)
                        await ctx.progression(ev["pas"] / ev["total"], {"etape": "entrainement", "reste_s": ev["reste_s"]})
                    elif ev["type"] == "etape":
                        self.stockage.modifier_entrainement(id_, etat="en_cours")
                        await ctx.evenement(ev)
                        await ctx.progression(1 if ev["etape"] == "export" else (len(courbe) / total if total else 0),
                                              {"etape": ev["etape"]}, force=True)
                    elif ev["type"] == "fin":
                        modele = self.ranger(id_, ev["resultat"])
                        self.stockage.modifier_entrainement(id_, etat="termine", courbe=courbe, resultat=ev["resultat"],
                                                            modele=modele, fini=time.time())
                        return {"entrainement": id_, "modele": modele}
                    elif ev["type"] == "erreur":
                        raise ErreurAtelier(ev["message"], "entrainement")
                    elif ev["type"] == "annule":
                        raise asyncio.CancelledError()
                if len(lignes) > lu:
                    self.stockage.modifier_entrainement(id_, courbe=courbe)
                lu = len(lignes)
                sans_vie = 0 if self.vivant() else sans_vie + 1
                if sans_vie > 15:          # 30 s sans signe de vie : le conteneur a été arrêté
                    raise ErreurAtelier("l'atelier s'est arrêté pendant l'entraînement", "arrete")
                await asyncio.sleep(2)
        except asyncio.CancelledError:
            try:
                (dossier / "annuler").write_text("1")
            except OSError:
                pass
            self.stockage.modifier_entrainement(id_, etat="annule", courbe=courbe, fini=time.time())
            raise
        except Exception as e:
            self.stockage.modifier_entrainement(id_, etat="erreur", erreur=str(e)[:300], courbe=courbe, fini=time.time())
            raise

    def ranger(self, id_, resultat):
        """Le GGUF produit entre dans le stock du PC : EdgesLab l'envoie ensuite aux edges comme les autres."""
        e = self.stockage.entrainement(id_)
        base = f"minimind-3-{nom_modele(e['nom'])}"
        depot, i = f"edgeslab/{base}", 1
        while self.stockage.modele(f"{depot}:Q8_0"):
            i += 1
            depot = f"edgeslab/{base}-{i}"
        mid = f"{depot}:Q8_0"
        fichier = f"{depot.split('/')[1]}-Q8_0.gguf"
        cible = self.stock.modeles_dir / dossier_modele(mid) / fichier
        cible.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(self.travaux / id_ / resultat["gguf"]), cible)
        try:
            with open(cible, "rb") as f:
                meta, _ = G.lire_entete(f.read(8 << 20))
        except G.ErreurGGUF:
            meta = {}
        self.stockage.ajouter_modele(id=mid, depot=depot, format="Q8_0", fichiers=[fichier], projecteur=None,
                                     taille_octets=cible.stat().st_size, architecture=G.architecture(meta),
                                     categorie="texte", origine="entrainement")
        return mid

    def reprendre(self):
        """Au démarrage d'EdgesLab : les entraînements encore en cours sont de nouveau suivis."""
        for e in self.stockage.entrainements():
            if e["etat"] in ("attente", "en_cours") and (self.travaux / e["id"]).exists():
                tache = self.taches.lancer("entrainement", lambda ctx, i=e["id"]: self.suivre(ctx, i), modele=e["nom"],
                                           parametres={"entrainement": e["id"]})
                self.stockage.modifier_entrainement(e["id"], tache=tache)
            elif e["etat"] in ("attente", "en_cours"):
                self.stockage.modifier_entrainement(e["id"], etat="erreur", erreur="dossier de travail disparu")

    def supprimer(self, id_):
        e = self.stockage.entrainement(id_)
        if e and e.get("tache"):
            self.taches.annuler(e["tache"])
        shutil.rmtree(self.travaux / id_, ignore_errors=True)
        self.stockage.supprimer_entrainement(id_)
