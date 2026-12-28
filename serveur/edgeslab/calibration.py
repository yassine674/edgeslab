# Calibration automatique des moteurs d'inférence : dès qu'un appareil est joint (et au démarrage pour les moteurs du
# PC), EdgesLab mesure chaque moteur possible sur un petit modèle de référence, sans attendre les discussions, et garde
# le plus rapide. Rien de nouveau dans la décision : les réponses passent par le chemin habituel (Execution.demarrer
# puis generer, qui enregistre la vitesse avec le moteur), et la règle de la mesure (moteurs.choix_mesure, 3 mesures par
# moteur, 10 % de gain pour changer) fait essayer chaque candidat à tour de rôle. La calibration s'arrête quand plus
# aucun candidat n'attend de mesure ; un moteur ajouté plus tard (nouvelle version, Vulkan...) la relance tout seul.
import asyncio
import statistics
import time

from . import essais as ES
from . import moteurs as MO
from .appareils import ErreurAppareil
from .stock import identifiant

DEPOT, FORMAT = "bartowski/SmolLM2-135M-Instruct-GGUF", "Q4_0"   # 92 Mo : tient partout, se charge en quelques secondes
REFERENCE = identifiant(DEPOT, FORMAT)
N_PROMPT, N_GEN = 64, 128           # réponse courte, longueur fixe (ignore_eos) : écriture comparable d'un moteur à l'autre
ATTENTE_CONNEXION_S = 45            # laisse l'agent se mettre à jour et le moteur s'installer après la connexion
INACTIF_S = 120                     # pas de calibration pendant qu'on se sert de l'appareil


class Calibration:
    def __init__(self, stockage, concentrateur, execution, stock, catalogue, taches, essais, connexions):
        self.stockage, self.c, self.x, self.stock = stockage, concentrateur, execution, stock
        self.catalogue, self.taches, self.essais, self.connexions = catalogue, taches, essais, connexions
        self.en_cours = {}          # appareil (ou "pc") -> id de la tâche

    # --- où en est un appareil -----------------------------------------------------------------
    def _vitesses(self, appareil_id):
        return [v for v in self.stockage.vitesses(appareil_id, 300, REFERENCE) if not v.get("reparti")]

    def reste(self, appareil_id):
        """Nombre de réponses de calibration encore utiles (au moins), 0 si tout est mesuré, None sans moteur choisi.
        Même décision que l'exécution : le moteur de l'appareil d'abord (3 mesures), puis chaque candidat que
        Execution.moteur_pour demande d'essayer."""
        etat = self.c.etat(appareil_id) or {}
        principal = (etat.get("moteur_choisi") or {}).get("variante")
        if not principal:
            return None
        n = sum(1 for v in self._vitesses(appareil_id) if v.get("ecriture") and (v.get("moteur") or "").split(":", 1)[0] == principal)
        if n < MO.MESURES_MOTEUR_MIN:
            return MO.MESURES_MOTEUR_MIN - n
        m = self.stockage.modele(REFERENCE)
        if not m:
            return 1
        try:
            _, raison = self.x.moteur_pour(appareil_id, m)
        except ErreurAppareil:
            return 0
        return 1 if raison and raison.startswith("essai") else 0

    def resume(self, appareil_id):
        """Médiane mesurée de chaque moteur sur le modèle de référence, le plus rapide d'abord."""
        etat = self.c.etat(appareil_id) or {}
        par, builds = {}, {}
        for v in self._vitesses(appareil_id):
            if v.get("ecriture") and v.get("moteur"):
                k, _, b = v["moteur"].partition(":")
                par.setdefault(k, []).append(v["ecriture"])
                builds.setdefault(k, b)
        mat = etat.get("materiel") or {}

        def titre(k):    # version réellement installée (« b12852 »), pas celle du PC
            t, b = MO.titre_variante(mat, k), builds.get(k, "")
            return t.replace(MO.VERSION_LLAMA, b) if b.startswith("b") and MO.VERSION_LLAMA in t else t
        principal = (etat.get("moteur_choisi") or {}).get("variante")
        proposes = {principal, MO.GROUPE, *MO.candidats(mat, principal, True)}   # pas les versions remplacées
        return sorted(({"variante": k, "titre": titre(k), "moteur": MO.moteur_de(k),
                        "tokens_s": round(statistics.median(x), 1), "n": len(x)} for k, x in par.items() if k in proposes),
                      key=lambda r: -r["tokens_s"])

    def etat(self, appareil_id):
        tache = self.en_cours.get(appareil_id)
        t = self.stockage.tache(tache) if tache else None
        reste = self.reste(appareil_id)
        dernier = max((v["cree"] for v in self._vitesses(appareil_id)), default=None)
        return {"modele": REFERENCE, "reste": reste, "calibre": reste == 0, "en_cours": bool(t and t.get("etat") == "en_cours"),
                "tache": tache, "derniere": dernier, "mesures": self.resume(appareil_id)}

    def _libre(self, appareil_id):
        """Appareil en ligne, sans activité ni test en cours, sans réponse depuis INACTIF_S, pas aide d'un découpage."""
        etat = self.c.etat(appareil_id) or {}
        if not etat.get("en_ligne") or etat.get("activite") or etat.get("aide"):
            return False
        if any(v.locked() for k, v in getattr(self.essais, "_tours", {}).items() if k == appareil_id):
            return False
        recente = next(iter(self.stockage.vitesses(appareil_id, 1)), None)
        return not recente or time.time() - recente["cree"] > INACTIF_S

    # --- déclenchement -------------------------------------------------------------------------
    async def apres_connexion(self, appareil_id):
        """Appelée à chaque liaison établie : calibre si un moteur attend encore ses mesures."""
        await asyncio.sleep(ATTENTE_CONNEXION_S)
        if self.reste(appareil_id) and self._libre(appareil_id) and appareil_id not in self._actives():
            self.lancer(appareil_id)

    def _actives(self):
        return {a for a, t in self.en_cours.items() if (self.stockage.tache(t) or {}).get("etat") == "en_cours"}

    async def _reference(self, ctx):
        """Le modèle de référence dans le stock du PC (téléchargé la première fois, 92 Mo)."""
        m = self.stockage.modele(REFERENCE)
        if m and self.stock.chemin(m, 0).is_file():
            return m
        await ctx.evenement({"type": "etape", "etape": "reference", "detail": f"téléchargement de {DEPOT} {FORMAT} (92 Mo)"})
        fiche = await self.catalogue.fiche(DEPOT)
        version = next((v for v in fiche["versions"] if v["format"] == FORMAT), None)
        if not version:
            raise ErreurAppareil("modèle de référence introuvable sur Hugging Face", "introuvable")
        await self.stock.telecharger(ctx, DEPOT, version, fiche)
        return self.stockage.modele(REFERENCE)

    def lancer(self, appareil_id, force=False):
        """Tâche « calibration » de cet appareil. force : remesure tout (3 nouvelles mesures par moteur)."""
        if appareil_id in self._actives():
            return self.en_cours[appareil_id]
        diffuseur = getattr(self.c, "evenements", None)

        async def travail(ctx):
            await self._reference(ctx)
            verrou = self.essais._tours.setdefault(appareil_id, asyncio.Lock())
            async with verrou:              # jamais en même temps qu'un test sur la même carte
                etat = self.c.etat(appareil_id) or {}
                self.c.definir_activite(appareil_id, "test", "calibration des moteurs", ctx.id)
                try:
                    candidats = 1 + len(MO.candidats(etat.get("materiel") or {},
                                                     (etat.get("moteur_choisi") or {}).get("variante"), True))
                    maximum = MO.MESURES_MOTEUR_MIN * candidats + 2
                    if force:   # 3 nouvelles mesures par moteur : les anciennes de la référence sont oubliées
                        self.stockage.oublier_vitesses(appareil_id, REFERENCE)
                    for i in range(maximum):
                        if not self.reste(appareil_id):
                            break
                        await ctx.progression(i / max(1, maximum), {"etape": "mesure", "n": i + 1})
                        await self.x.demarrer(ctx, appareil_id, REFERENCE, {})
                        res = await self.x.generer(appareil_id, ES.corps(N_PROMPT, N_GEN, i))
                        m = res.get("mesures") or {}
                        await ctx.evenement({"type": "point", "point": {"moteur": self.x._version_moteur(appareil_id),
                                                                        "tokens_s": m.get("ecriture_tokens_s")}})
                finally:
                    self.c.definir_activite(appareil_id)
            resume = self.resume(appareil_id)
            if resume and diffuseur:
                g = resume[0]
                autres = resume[1:]
                diffuseur.publier("calibration", {"appareil": appareil_id, "nom": etat.get("nom") or appareil_id,
                                                  "famille": (etat.get("fiche") or {}).get("famille"), "cle": g["moteur"],
                                                  "titre": g["titre"], "tokens_s": g["tokens_s"],
                                                  "gain": round(g["tokens_s"] / autres[-1]["tokens_s"], 2) if autres and autres[-1]["tokens_s"] else None,
                                                  "moteurs": len(resume)})
            return {"mesures": resume, "modele": REFERENCE}

        id_ = self.taches.lancer("calibration", travail, appareil=appareil_id, modele=REFERENCE,
                                 parametres={"force": force})
        self.en_cours[appareil_id] = id_
        return id_

    # --- moteurs du PC (Machines API) -------------------------------------------------------------
    def _connexion_reference(self):
        """La connexion llama.cpp d'EdgesLab sur le PC (processeur) : elle sert toujours le modèle de référence."""
        return next((c for c in self.stockage.connexions() if (c.get("infos") or {}).get("gere")
                     and (c.get("infos") or {}).get("acceleration") == "processeur"), None)

    def reste_pc(self):
        c = self._connexion_reference()
        if not c or not self.stockage.modele(REFERENCE):
            return None
        cible, _, raison = self.connexions.choix_moteur(c["id"], REFERENCE)
        return 1 if raison and raison.startswith("essai") else 0

    async def au_demarrage(self):
        await asyncio.sleep(ATTENTE_CONNEXION_S)
        if self.reste_pc():
            self.lancer_pc()

    def lancer_pc(self):
        if "pc" in self._actives():
            return self.en_cours["pc"]
        diffuseur = getattr(self.c, "evenements", None)

        async def travail(ctx):
            await self._reference(ctx)
            c = self._connexion_reference()
            if not c:
                raise ErreurAppareil("llama.cpp n'est pas disponible sur le PC", "moteur")
            n = 0
            for n in range(12):
                cible, _, raison = self.connexions.choix_moteur(c["id"], REFERENCE)
                if not (raison and raison.startswith("essai")):
                    break
                await ctx.progression(n / 12, {"etape": "mesure", "n": n + 1, "moteur": cible["nom"]})
                async def rien(_m, _p):
                    return None
                r = await self.connexions.generer(c["id"], REFERENCE, ES.corps(N_PROMPT, N_GEN, n)["messages"], rien,
                                                  "calibration", {"temperature": 0, "max_tokens": N_GEN})
                await ctx.evenement({"type": "point", "point": {"moteur": cible["nom"],
                                                                "tokens_s": r["mesures"].get("ecriture_tokens_s")}})
            cible, _, raison = self.connexions.choix_moteur(c["id"], REFERENCE)
            if diffuseur:
                i = cible.get("infos") or {}
                diffuseur.publier("calibration", {"appareil": f"cnx:{cible['id']}", "nom": "ce PC", "famille": cible.get("genre"),
                                                  "cle": i.get("moteur"), "titre": cible["nom"], "tokens_s": None,
                                                  "raison": raison, "moteurs": None})
            return {"retenu": cible["nom"], "raison": raison}

        id_ = self.taches.lancer("calibration", travail, modele=REFERENCE, parametres={"pc": True})
        self.en_cours["pc"] = id_
        return id_
