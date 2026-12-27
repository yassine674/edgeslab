# tests de performance, toujours dans les mêmes conditions pour pouvoir comparer :
# température 0, graine fixe, longueur de réponse imposée (ignore_eos), cache du prompt désactivé.
#
#   rapide  (~1 min)  : vitesse de lecture et d'écriture, premier mot, mémoire, énergie si mesurable
#   general (~3 min)  : rapide + trois tailles de texte + démarrage à froid
#   ciblés            : une question précise chacun (contexte long, limite mémoire, chauffe,
#                       carte graphique, démarrage, énergie, quantification)
import asyncio
import statistics
import time
from pathlib import Path

from . import autoptimiseur as AO
from . import diagnostic as D
from . import estimation as E
from .appareils import ErreurAppareil
from .stock import VERSION_LLAMA

TEXTE = (Path(__file__).parent / "donnees" / "reference_qualite.txt").read_text()

TESTS = {
    "rapide": {"groupe": "base", "duree": "≈ 1 min"},
    "general": {"groupe": "base", "duree": "≈ 3 min"},
    "contexte_long": {"groupe": "cible", "duree": "≈ 3 min"},
    "limite_memoire": {"groupe": "cible", "duree": "≈ 5 min"},
    "chauffe": {"groupe": "cible", "duree": "5 min"},
    "gpu": {"groupe": "cible", "duree": "≈ 3 min", "accel": True},
    "demarrage": {"groupe": "cible", "duree": "≈ 2 min"},
    "energie": {"groupe": "cible", "duree": "≈ 2 min"},
    "quantification": {"groupe": "cible", "duree": "≈ 2 min par version"},
    "optimisation": {"groupe": "cible", "duree": "≈ 5 à 10 min"},
}


def prompt(n_tokens, decalage=0):
    """Texte d'environ n tokens (≈ 4 caractères par token en anglais technique)."""
    n_car = int(n_tokens * 4)
    debut = (decalage * 997) % max(1, len(TEXTE) - 1)
    texte = (TEXTE[debut:] + "\n\n" + TEXTE) * (1 + n_car // len(TEXTE))
    return "Summarize the following text.\n\n" + texte[:n_car]


def corps(n_prompt, n_gen, decalage=0):
    return {"messages": [{"role": "user", "content": prompt(n_prompt, decalage)}], "temperature": 0, "seed": 42,
            "max_tokens": n_gen, "ignore_eos": True, "cache_prompt": False}


def mediane(valeurs):
    v = [x for x in valeurs if x is not None]
    return statistics.median(v) if v else None


MEMOIRE_PLEINE = ("swap", "relecture_modele", "moteur_tue")


def memoire_pleine(point):
    """Le diagnostic de la réponse a vu la mémoire déborder (swap actif, modèle relu depuis le disque).
    On regarde l'activité, pas la taille du swap : un vieux swap immobile ne freine rien."""
    return any(c.get("code") in MEMOIRE_PLEINE for c in point.get("diagnostic") or [])


def score(m):
    """Score sur 100 : vitesse d'écriture (60 %, échelle log 2 -> 20 tokens/s) et réactivité
    (40 %, premier mot 10 s -> 0,5 s) ; plafonné à 60 si la mémoire a débordé. (edgefit/banc.py)"""
    import math
    tps, ttft = m.get("ecriture_tokens_s"), m.get("ttft_s")
    if not tps or not ttft:
        return None
    borne = lambda x: max(0.0, min(1.0, x))  # noqa: E731
    v = borne(math.log(tps / 2) / math.log(10))
    r = borne(math.log(10 / ttft) / math.log(20))
    s = round(100 * (0.6 * v + 0.4 * r))
    if m.get("memoire_pleine"):
        s = min(s, 60)
    return s


class Essais:
    def __init__(self, stockage, concentrateur, execution):
        self.stockage = stockage
        self.c = concentrateur
        self.x = execution
        self.constats = {}   # tâche -> diagnostics de chaque réponse du test en cours
        self._tours = {}     # appareil -> verrou : un seul test à la fois sur chaque edge, aides comprises

    def lancer(self, type_, appareil_id, modele_id, reglages, options=None):
        if type_ not in TESTS:
            raise ErreurAppareil("test inconnu", "introuvable")
        options = options or {}
        fonction = getattr(self, f"_t_{type_}")

        async def travail(ctx):
            # deux tests sur la même carte se coupaient le moteur et faussaient leurs mesures : ils passent l'un après l'autre
            tours = [self._tours.setdefault(a, asyncio.Lock()) for a in sorted({appareil_id, *(reglages.get("aides") or [])})]
            if any(v.locked() for v in tours):
                await ctx.progression(0.0, {"etape": "en attente"}, force=True)
            for v in tours:
                await v.acquire()   # toujours dans le même ordre : pas d'interblocage
            try:
                return await mesurer(ctx)
            finally:
                for v in tours:
                    v.release()

        async def mesurer(ctx):
            self.c.definir_activite(appareil_id, "test", type_, ctx.id)
            self.constats[ctx.id] = []
            try:
                res = await fonction(ctx, appareil_id, modele_id, reglages, options)
                # ce qui a freiné l'appareil pendant le test : un constat par cause, le plus grave
                res["diagnostic"] = D.fusionner(self.constats[ctx.id])
                return res
            finally:
                self.constats.pop(ctx.id, None)
                self.c.definir_activite(appareil_id)

        return self.x.taches.lancer("test", travail, sous_type=type_, appareil=appareil_id, modele=modele_id,
                                    parametres={"reglages": reglages, "options": options})

    async def _pret(self, ctx, a, m, r):
        return await self.x.demarrer(ctx, a, m, r)

    async def _mesure(self, ctx, a, n_prompt, n_gen, decalage=0, etiquette=None):
        res = await self.x.generer(a, corps(n_prompt, n_gen, decalage))
        self.constats.setdefault(ctx.id, []).append(res["mesures"].get("diagnostic"))
        point = {**res["mesures"], "etiquette": etiquette}
        await ctx.evenement({"type": "point", "point": point})
        return point

    async def _relancer(self, ctx, a, m, r, essais=15):
        """Redémarrage juste après un arrêt : la dernière mesure compte encore l'ancien moteur, et la mémoire d'un petit
        edge met quelques secondes à revenir. On attend avant de conclure que le modèle ne tient pas."""
        for reste in range(essais, 0, -1):
            try:
                return await self._pret(ctx, a, m, r)
            except ErreurAppareil as e:
                if e.code != "trop_gros" or reste == 1:
                    raise
                await asyncio.sleep(2)

    # --- tests de base ------------------------------------------------------------------------
    async def _t_rapide(self, ctx, a, m, r, o):
        dem = await self._pret(ctx, a, m, r)
        await ctx.progression(0.2, {"etape": "chauffe"})
        await self._mesure(ctx, a, 64, 16, 0, "chauffe")           # réveille les caches
        points = []
        for i in range(3):
            points.append(await self._mesure(ctx, a, 300, 64, i + 1, f"essai {i + 1}"))
            await ctx.progression(0.3 + 0.23 * (i + 1), {"etape": f"essai {i + 1}/3"})
        return self._resumer(points, dem)

    async def _t_general(self, ctx, a, m, r, o):
        dem = await self._pret(ctx, a, m, r)
        ctx_max = dem["reglages"]["contexte"]
        tailles = [("court", 128), ("moyen", 512), ("long", min(1536, ctx_max - 300))]
        await self._mesure(ctx, a, 64, 16, 0, "chauffe")
        points = []
        for i, (nom, n) in enumerate(tailles):
            for j in range(2):
                points.append(await self._mesure(ctx, a, n, 128, i * 2 + j + 1, nom))
                await ctx.progression(0.1 + 0.12 * (i * 2 + j + 1), {"etape": f"{nom} {j + 1}/2"})
        await ctx.progression(0.85, {"etape": "démarrage à froid"})
        await self.x.arreter(a)
        froid = await self._relancer(ctx, a, m, r)
        res = self._resumer([p for p in points if p["etiquette"] == "moyen"], froid)
        res["par_taille"] = {nom: self._resumer([p for p in points if p["etiquette"] == nom], None)
                             for nom, _ in tailles}
        res["points"] = points
        return res

    # --- tests ciblés -------------------------------------------------------------------------
    async def _t_contexte_long(self, ctx, a, m, r, o):
        dem = await self._pret(ctx, a, m, r)
        ctx_max = dem["reglages"]["contexte"]
        tailles = [n for n in (128, 512, 1024, 2048, 4096, 8192, 16384) if n < ctx_max - 200]
        points = []
        for i, n in enumerate(tailles):
            p = await self._mesure(ctx, a, n, 64, i, f"{n}")
            p["contexte_tokens"] = p.get("tokens_prompt") or n
            points.append(p)
            await ctx.progression((i + 1) / len(tailles), {"etape": f"{n} tokens"})
        premier, dernier = points[0].get("ecriture_tokens_s"), points[-1].get("ecriture_tokens_s")
        return {"points": points, "baisse_pct": round(100 * (1 - dernier / premier), 1) if premier and dernier else None,
                "reglages": dem["reglages"]}

    async def _t_limite_memoire(self, ctx, a, m, r, o):
        modele = self.stockage.modele(m)
        etat = self.c.etat(a)
        b = E.budget(etat["materiel"].get("ram_totale") or 0, E.ram_hors_moteur(etat))
        ctx_max = (modele["architecture"] or {}).get("context_max") or 4096
        essais, dernier_ok = [], None
        tailles = [c for c in (1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072) if c <= ctx_max]
        for i, c in enumerate(tailles):
            reg = {**r, "contexte": c}
            reg = self.x.reglages_complets(a, modele, reg, appliques=False)
            reg["contexte"] = c
            est = E.estimer(modele["architecture"], modele["taille_octets"], c, reg["type_k"], reg["type_v"],
                            reg["micro_lot"], reg["flash"], etat["acceleration"],
                            (modele.get("projecteur") or {}).get("taille_octets", 0), etat.get("compat"),
                            etat.get("surcout_moteur"))
            if est["total"] > b["utilisable"] * 1.15:
                essais.append({"contexte": c, "resultat": "evite", "estime_octets": est["total"]})
                break
            await ctx.progression(i / len(tailles), {"etape": f"contexte {c}"})
            try:
                dem = await self.x.demarrer(ctx, a, reg.get("modele") or m, {k: v for k, v in reg.items() if k != "modele"})
                p = await self._mesure(ctx, a, min(512, c - 200), 32, i, f"{c}")
            except ErreurAppareil as e:
                essais.append({"contexte": c, "resultat": "echec", "message": str(e), "estime_octets": est["total"]})
                break
            swap = memoire_pleine(p)
            essais.append({"contexte": c, "resultat": "swap" if swap else "ok", "memoire_octets": dem.get("memoire_octets"),
                           "estime_octets": est["total"], "ecriture_tokens_s": p.get("ecriture_tokens_s")})
            if swap:
                break
            dernier_ok = c
        try:
            await self.x.arreter(a)
        except ErreurAppareil:
            pass
        return {"essais": essais, "contexte_max_ok": dernier_ok}

    async def _t_chauffe(self, ctx, a, m, r, o):
        duree = min(30 * 60, max(60, int(o.get("duree_s", 300))))
        await self._pret(ctx, a, m, r)
        t0, points, i = time.time(), [], 0
        while time.time() - t0 < duree:
            p = await self._mesure(ctx, a, 200, 128, i, f"{int(time.time() - t0)} s")
            p["t_s"] = time.time() - t0
            points.append(p)
            i += 1
            await ctx.progression(min(1, (time.time() - t0) / duree), {"etape": f"{int(time.time() - t0)} / {duree} s"})
        debut = mediane(p.get("ecriture_tokens_s") for p in points[:3])
        fin = mediane(p.get("ecriture_tokens_s") for p in points[-3:])
        return {"points": points, "debut_tokens_s": debut, "fin_tokens_s": fin,
                "baisse_pct": round(100 * (1 - fin / debut), 1) if debut and fin else None,
                "temp_max_c": max((p.get("temp_max_c") or 0 for p in points), default=None),
                "bridage": any(p.get("bridage") for p in points), "duree_s": duree}

    async def _t_gpu(self, ctx, a, m, r, o):
        etat = self.c.etat(a)
        if etat["acceleration"] == "cpu":
            raise ErreurAppareil("cet appareil n'a pas de carte graphique utilisable par llama.cpp", "pas_de_gpu")
        modele = self.stockage.modele(m)
        n = (modele["architecture"] or {}).get("num_layers") or 32
        resultats = []
        for i, couches in enumerate([0, n // 2, n + 1]):
            reg = {**self.x.reglages_complets(a, modele, r, appliques=False), "couches_gpu": couches}
            await ctx.progression(i / 3, {"etape": f"{couches} couches sur le GPU"})
            await self.x.demarrer(ctx, a, m, reg)
            await self._mesure(ctx, a, 64, 16, 0, "chauffe")
            pts = [await self._mesure(ctx, a, 300, 64, k + 1, f"{couches}") for k in range(2)]
            resultats.append({"couches_gpu": couches, **self._resumer(pts, None)})
        return {"resultats": resultats}

    async def _t_demarrage(self, ctx, a, m, r, o):
        temps = []
        for i in range(3):
            await ctx.progression(i / 3, {"etape": f"démarrage {i + 1}/3"})
            try:
                await self.x.arreter(a)
            except ErreurAppareil:
                pass
            if i == 0:
                try:
                    await self.c.appeler(a, "systeme.vider_cache", {}, delai=30)
                except ErreurAppareil:
                    pass
            dem = await self._pret(ctx, a, m, r)
            temps.append({"essai": i + 1, "froid": i == 0, "chargement_s": dem.get("chargement_s"),
                          "memoire_octets": dem.get("memoire_octets")})
            await ctx.evenement({"type": "point", "point": temps[-1]})
        return {"essais": temps, "froid_s": temps[0]["chargement_s"],
                "chaud_s": mediane(t["chargement_s"] for t in temps[1:])}

    async def _t_energie(self, ctx, a, m, r, o):
        await self._pret(ctx, a, m, r)
        await asyncio.sleep(3)
        lien = self.c.liens.get(a)
        repos = [x.get("puissance_w") for x in list(lien.mesures)[-5:] if x.get("puissance_w") is not None] if lien else []
        points = []
        for i in range(3):
            points.append(await self._mesure(ctx, a, 200, 256, i, f"essai {i + 1}"))
            await ctx.progression((i + 1) / 3, {"etape": f"essai {i + 1}/3"})
        res = self._resumer(points, None)
        res["puissance_repos_w"] = mediane(repos)
        # la source dit ce que la puissance mesure (carte entière, processeur seul...) : on ne compare que des mesures de même source
        res["source_puissance"] = next((p["source_puissance"] for p in reversed(points) if p.get("source_puissance")), None)
        if j := mediane(p.get("joules_par_token_moteur") for p in points):
            res["joules_par_token_moteur"] = j
        if not res.get("joules_par_token"):
            res["mesurable"] = False
        elif res.get("puissance_repos_w") and res.get("puissance_moyenne_w") and res.get("ecriture_tokens_s"):
            res["joules_par_token_net"] = (res["puissance_moyenne_w"] - res["puissance_repos_w"]) / res["ecriture_tokens_s"]
        return res

    async def _t_quantification(self, ctx, a, m, r, o):
        modele = self.stockage.modele(m)
        versions = [x for x in self.stockage.modeles() if x["depot"] == modele["depot"]]
        if o.get("versions"):
            versions = [x for x in versions if x["id"] in o["versions"]]
        resultats = []
        for i, v in enumerate(sorted(versions, key=lambda x: x["taille_octets"])):
            await ctx.progression(i / len(versions), {"etape": v["format"]})
            reg = {k: r[k] for k in ("contexte", "objectif") if k in r}
            try:
                dem = await self.x.demarrer(ctx, a, v["id"], reg)
            except ErreurAppareil as e:
                resultats.append({"format": v["format"], "modele": v["id"], "erreur": str(e)})
                continue
            await self._mesure(ctx, a, 64, 16, 0, "chauffe")
            pts = [await self._mesure(ctx, a, 300, 64, k + 1, v["format"]) for k in range(2)]
            resultats.append({"format": v["format"], "modele": v["id"], "taille_octets": v["taille_octets"],
                              "perplexite": v.get("perplexite"), "memoire_octets": dem.get("memoire_octets"),
                              **self._resumer(pts, None)})
        return {"resultats": resultats}

    async def _t_optimisation(self, ctx, a, m, r, o):
        """Cherche les réglages les plus rapides (autoptimiseur.py) : chaque candidat redémarre le moteur et est mesuré
        deux fois, après une chauffe. Le résultat recommande des réglages ; rien n'est appliqué tout seul."""
        modele = self.stockage.modele(m)
        etat = self.c.etat(a)
        b = E.budget(etat["materiel"].get("ram_totale") or 0, E.ram_hors_moteur(etat))
        base = self.x.reglages_complets(a, modele, r, appliques=False)
        coeurs = (etat["materiel"] or {}).get("coeurs_physiques") or (etat["materiel"] or {}).get("coeurs")
        compat = (etat.get("moteur_choisi") or {}).get("compat")
        base["speculatif"] = False        # la base ne prend pas un brouillon appliqué plus tôt : il est essayé à part
        tiennent = {}

        def tient(reg):
            mod = self.stockage.modele(reg.get("modele") or m) or modele
            if mod["id"] not in tiennent:
                tiennent[mod["id"]] = AO.tient_en_memoire(mod["architecture"], mod["taille_octets"], b["utilisable"], etat["acceleration"],
                                                          compat, etat.get("surcout_moteur"), (mod.get("projecteur") or {}).get("taille_octets", 0))
            return tiennent[mod["id"]](reg)
        stock = self.stockage.modeles()
        # brouillon : publié avec le modèle ou petit modèle de sa famille dans le stock
        brouillon = bool(modele.get("brouillon") or E.brouillon_famille(modele, stock))
        # version plus légère du même dépôt déjà dans le stock : la plus proche en taille (le moins de qualité perdue)
        legeres = [x for x in stock if x["depot"] == modele["depot"] and x["id"] != m and x.get("categorie") == modele.get("categorie")
                   and x["taille_octets"] < modele["taille_octets"]]
        legere = max(legeres, key=lambda x: x["taille_octets"], default=None)
        n = {"i": 0}
        maxi = min(AO.MAX_ESSAIS, max(2, int(o.get("max_essais", AO.MAX_ESSAIS))))

        async def mesurer(reg):
            n["i"] += 1
            await ctx.progression(min(0.95, n["i"] / maxi), {"etape": f"essai {n['i']}/{maxi}"})
            dem = await self.x.demarrer(ctx, a, m, reg)
            await self._mesure(ctx, a, 64, 16, 0, "chauffe")
            pts = [await self._mesure(ctx, a, AO.PROMPT_TYPE, AO.ECRITURE_TYPE, k + 1, "mesure") for k in range(2)]
            res = self._resumer(pts, None)
            res["memoire_octets"] = dem.get("memoire_octets")
            return res

        mat = etat["materiel"] or {}
        recent = mat.get("os") == "linux" and mat.get("architecture") == "arm64" and \
            self.x.version_moteur_choisi(a) != VERSION_LLAMA
        res = await AO.explorer(base, AO.dimensions(base, coeurs, etat["acceleration"], compat, brouillon=brouillon,
                                                    legere=legere and legere["id"],
                                                    mtp=bool((modele.get("architecture") or {}).get("mtp")), recent=recent),
                                mesurer, tient, maxi)
        try:
            await self.x.arreter(a)
        except ErreurAppareil:
            pass
        if res["meilleur"] is None:
            raise ErreurAppareil("aucun réglage n'a pu être mesuré (voir les essais écartés)", "optimisation")
        meil = res["meilleur"]["reglages"]
        res["recommandation"] = {k: meil[k] for k in ("threads", "micro_lot", "type_k", "type_v", "flash", "couches_gpu", "contexte")}
        for k in ("speculatif", "moteur"):
            if meil.get(k):
                res["recommandation"][k] = meil[k]
        if meil.get("modele"):        # la version plus légère a gagné : les réglages valent pour elle
            res["modele_recommande"] = meil["modele"]
        return res

    def _resumer(self, points, demarrage):
        cles = ("prefill_tokens_s", "ecriture_tokens_s", "ttft_s", "ram_max_octets", "temp_max_c",
                "puissance_moyenne_w", "joules_par_token", "cpu_moyen_pct", "gpu_moyen_pct", "swap_max_octets")
        r = {k: mediane(p.get(k) for p in points) for k in cles}
        r = {k: v for k, v in r.items() if v is not None}
        if demarrage:
            r["chargement_s"] = demarrage.get("chargement_s")
            r["memoire_octets"] = demarrage.get("memoire_octets")
            r["reglages"] = demarrage.get("reglages")
            if demarrage.get("repartition"):          # découpé : la mémoire prise sur chaque aide compte aussi
                r["memoire_aides_octets"] = sum(x.get("mesure") or 0 for x in demarrage["repartition"]["appareils"][1:])
            if demarrage.get("estimation"):
                r["estime_octets"] = demarrage["estimation"]["total"]
            if demarrage.get("vitesse_estimee"):
                r["vitesse_estimee"] = demarrage["vitesse_estimee"]
        r["memoire_pleine"] = any(memoire_pleine(p) for p in points)
        r["score"] = score(r)
        r["bridage"] = any(p.get("bridage") for p in points)
        return r
