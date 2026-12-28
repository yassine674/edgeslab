# le stock du PC : modèles téléchargés une seule fois puis envoyés aux appareils, versions
# fabriquées sur le PC (llama-quantize), qualité mesurée sur le PC (llama-perplexity), et
# moteurs llama.cpp préparés pour chaque type d'appareil.
#
# Toute la partie lourde (quantifier, mesurer la qualité) tourne sur le PC : les edges ne
# font que la vitesse, la mémoire et l'énergie.
import asyncio
import os
import re
import shutil
from pathlib import Path

import httpx

from .catalogue import URL_HF, depot_valide

VERSION_LLAMA = os.environ.get("EDGESLAB_LLAMA_VERSION", "b13743")
URL_LLAMA = f"https://github.com/ggml-org/llama.cpp/releases/download/{VERSION_LLAMA}"
# glibc des versions toutes prêtes de llama.cpp (compilées sur Ubuntu 22.04)
REFERENCE_QUALITE = Path(__file__).parent / "donnees" / "reference_qualite.txt"


class ErreurStock(Exception):
    def __init__(self, message, code="erreur"):
        super().__init__(message)
        self.code = code


def identifiant(depot, format_):
    return f"{depot}:{format_}"


def dossier_modele(id_):
    """'bartowski/Qwen2.5-0.5B-Instruct-GGUF:Q4_K_M' -> 'bartowski--Qwen2.5-0.5B-Instruct-GGUF--Q4_K_M'."""
    return re.sub(r"[^A-Za-z0-9._-]", "--", id_.replace("/", "--").replace(":", "--"))


def memoire_disponible_pc():
    try:
        for ligne in Path("/proc/meminfo").read_text().splitlines():
            if ligne.startswith("MemAvailable:"):
                return int(ligne.split()[1]) * 1024
    except OSError:
        pass
    return None



def verifier_place(racine, octets):
    """Refuse avant de commencer si le disque du PC n'a pas la place (5 % de marge), avec les chiffres."""
    libre = shutil.disk_usage(racine).free
    if libre < octets * 1.05:
        raise ErreurStock(f"pas assez de place sur le disque du PC : il faut {octets * 1.05 / 1e9:.1f} Go, "
                          f"{libre / 1e9:.1f} Go libres", "disque")

class Stock:
    PAUSES = (1, 3, 8, 15, 30)       # secondes entre deux essais d'un téléchargement coupé

    def __init__(self, racine, stockage, outils_llama=None):
        self.racine = Path(racine)
        self.modeles_dir = self.racine / "modeles"
        self.moteurs_dir = self.racine / "moteurs"
        self.modeles_dir.mkdir(parents=True, exist_ok=True)
        self.moteurs_dir.mkdir(parents=True, exist_ok=True)
        self.stockage = stockage
        self.outils = Path(outils_llama) if outils_llama else None
        self.jeton_hf = None     # saisi dans « Comptes et clés » : ajouté seulement aux requêtes vers huggingface.co
        self._http = httpx.AsyncClient(timeout=httpx.Timeout(30, read=120), follow_redirects=True,
                                       headers={"User-Agent": "edgeslab/0.1"},
                                       event_hooks={"request": [self._ajouter_jeton]})
        self.verrou_lourd = asyncio.Lock()  # une seule tâche lourde à la fois sur le PC

    async def _ajouter_jeton(self, requete):
        if self.jeton_hf and (requete.url.host == "huggingface.co" or requete.url.host.endswith(".huggingface.co")):
            requete.headers["Authorization"] = f"Bearer {self.jeton_hf}"

    def chemin(self, modele, index=0):
        return self.modeles_dir / dossier_modele(modele["id"]) / Path(modele["fichiers"][index]).name

    def chemin_projecteur(self, modele):
        p = modele.get("projecteur")
        return self.modeles_dir / dossier_modele(modele["id"]) / Path(p["fichier"]).name if p else None

    def chemin_brouillon(self, modele):
        b = modele.get("brouillon")
        return self.modeles_dir / dossier_modele(modele["id"]) / Path(b["fichier"]).name if b else None

    async def telecharger_brouillon(self, ctx, modele, brouillon):
        """Ajoute à un modèle du stock son brouillon pour le décodage spéculatif (quelques centaines de Mo)."""
        cible = self.modeles_dir / dossier_modele(modele["id"]) / Path(brouillon["fichier"]).name
        verifier_place(self.racine, brouillon["taille_octets"])
        if not cible.exists():
            await self._telecharger_fichier(f"{URL_HF}/{modele['depot']}/resolve/main/{brouillon['fichier']}", cible, ctx, 0,
                                            brouillon["taille_octets"])
        self.stockage.modifier_modele(modele["id"], brouillon=brouillon)
        return {"modele": modele["id"], "brouillon": brouillon["fichier"]}

    # --- téléchargement depuis Hugging Face -------------------------------------------------
    async def _telecharger_fichier(self, url, cible, ctx, deja, total):
        """Une coupure réseau ne fait pas échouer la tâche : on reprend là où le fichier partiel s'est arrêté.
        On abandonne seulement après plusieurs essais de suite sans un octet de plus."""
        partiel = cible.with_suffix(cible.suffix + ".partiel")
        echecs = 0
        while True:
            avant = partiel.stat().st_size if partiel.exists() else 0
            try:
                return await self._telecharger_morceau(url, cible, ctx, deja, total)
            except httpx.TransportError as e:
                apres = partiel.stat().st_size if partiel.exists() else 0
                echecs = 0 if apres > avant else echecs
                if echecs >= len(self.PAUSES):
                    raise ErreurStock("connexion coupée : cliquez sur Reprendre quand Internet est revenu "
                                      f"({type(e).__name__})", "reseau") from e
                await ctx.evenement({"type": "etape", "etape": "reprise", "detail": "connexion coupée, nouvel essai"})
                await asyncio.sleep(self.PAUSES[echecs])
                echecs += 1

    async def _telecharger_morceau(self, url, cible, ctx, deja, total):
        cible.parent.mkdir(parents=True, exist_ok=True)
        partiel = cible.with_suffix(cible.suffix + ".partiel")
        debut = partiel.stat().st_size if partiel.exists() else 0
        entetes = {"Range": f"bytes={debut}-"} if debut else {}
        async with self._http.stream("GET", url, headers=entetes) as r:
            if r.status_code == 416 and debut:       # partiel plus long que le fichier publié : on repart de zéro
                partiel.unlink()
                return await self._telecharger_morceau(url, cible, ctx, deja, total)
            if r.status_code in (401, 403):
                raise ErreurStock("modèle protégé : acceptez sa licence sur Hugging Face", "protege")
            if r.status_code >= 400:
                raise ErreurStock(f"téléchargement refusé ({r.status_code})", "indisponible")
            if r.status_code == 200:
                debut = 0  # le serveur ignore la reprise : on repart de zéro
            with open(partiel, "ab" if debut else "wb") as f:
                fait = debut
                async for morceau in r.aiter_bytes(1 << 20):
                    f.write(morceau)
                    fait += len(morceau)
                    await ctx.progression((deja + fait) / total if total else 0,
                                          {"octets": deja + fait, "total": total})
        partiel.rename(cible)

    async def telecharger(self, ctx, depot, version, fiche):
        if not depot_valide(depot):
            raise ErreurStock("dépôt invalide", "introuvable")
        id_ = identifiant(depot, version["format"])
        dossier = self.modeles_dir / dossier_modele(id_)
        fichiers = list(version["fichiers"])
        projecteur = version.get("projecteur")
        # le brouillon (décodage spéculatif) vient avec : petit, il accélère surtout les modèles lus sur le disque
        brouillon = version.get("brouillon")
        if brouillon and brouillon["taille_octets"] > 0.25 * version["taille_octets"]:
            brouillon = None
        a_telecharger = fichiers + ([projecteur["fichier"]] if projecteur else []) + ([brouillon["fichier"]] if brouillon else [])
        total = version["taille_octets"] + (projecteur["taille_octets"] if projecteur else 0) + \
            (brouillon["taille_octets"] if brouillon else 0)
        verifier_place(self.racine, total)
        deja = 0
        for f in a_telecharger:
            cible = dossier / Path(f).name
            if not cible.exists():
                await self._telecharger_fichier(f"{URL_HF}/{depot}/resolve/main/{f}", cible, ctx, deja, total)
            deja += cible.stat().st_size
        self.stockage.ajouter_modele(id=id_, depot=depot, format=version["format"], fichiers=fichiers,
                                     projecteur=projecteur, brouillon=brouillon, taille_octets=total - (brouillon["taille_octets"] if brouillon else 0),
                                     architecture=fiche.get("architecture") or {},
                                     categorie=fiche.get("categorie"), origine="huggingface")
        return {"modele": id_}

    async def telecharger_media(self, ctx, m):
        """Modèle de parole (Whisper) ou d'images (SD-Turbo) : un seul fichier, voir media.json."""
        id_ = m["id"]
        cible = self.modeles_dir / dossier_modele(id_) / m["fichier"]
        verifier_place(self.racine, m["taille_octets"])
        if not cible.exists():
            await self._telecharger_fichier(f"{URL_HF}/{m['depot']}/resolve/main/{m['fichier']}", cible, ctx, 0,
                                            m["taille_octets"])
        self.stockage.ajouter_modele(id=id_, depot=m["depot"], format=m["format"], fichiers=[m["fichier"]], projecteur=None,
                                     taille_octets=cible.stat().st_size, architecture={}, categorie=m["categorie"],
                                     origine="huggingface")
        return {"modele": id_}

    # --- fabriquer une version (quantification sur le PC) ----------------------------------
    def _outil(self, nom):
        candidats = [self.outils / nom] if self.outils else []
        candidats.append(Path(shutil.which(nom) or "/inexistant"))
        for c in candidats:
            if c.exists():
                return c
        raise ErreurStock(f"outil {nom} introuvable sur le PC", "outil")

    async def fabriquer(self, ctx, source_id, format_):
        source = self.stockage.modele(source_id)
        if not source:
            raise ErreurStock("version source absente du stock : téléchargez-la d'abord", "source")
        id_ = identifiant(source["depot"], format_)
        if self.stockage.modele(id_):
            return {"modele": id_}
        entree = self.chemin(source)
        nom = re.sub(r"(?i)(f16|bf16|f32|q8_0)(?=\.gguf$)", format_, entree.name)
        if nom == entree.name:
            nom = entree.stem + f"-{format_}.gguf"
        sortie = self.modeles_dir / dossier_modele(id_) / nom
        sortie.parent.mkdir(parents=True, exist_ok=True)
        verifier_place(self.racine, source["taille_octets"])
        async with self.verrou_lourd:
            await ctx.progression(0, {"etape": "quantification"})
            args = [str(self._outil("llama-quantize"))]
            if source["format"] not in ("F16", "BF16", "F32"):
                args.append("--allow-requantize")
            args += [str(entree), str(sortie), format_, str(max(1, (os.cpu_count() or 4) // 2))]
            proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE,
                                                        stderr=asyncio.subprocess.STDOUT, env=self._env())
            journal = []
            try:
                async for ligne in proc.stdout:
                    texte = ligne.decode(errors="replace").rstrip()
                    journal.append(texte)
                    if m := re.search(r"\[\s*(\d+)/\s*(\d+)\]", texte):
                        await ctx.progression(int(m.group(1)) / int(m.group(2)), {"etape": "quantification"})
                code = await proc.wait()
            except asyncio.CancelledError:
                proc.kill()
                sortie.unlink(missing_ok=True)
                raise
            if code != 0 or not sortie.exists():
                sortie.unlink(missing_ok=True)
                raise ErreurStock("la quantification a échoué : " + " ".join(journal[-3:]), "quantification")
        self.stockage.ajouter_modele(id=id_, depot=source["depot"], format=format_, fichiers=[nom],
                                     projecteur=source.get("projecteur"), taille_octets=sortie.stat().st_size,
                                     architecture=source["architecture"], categorie=source.get("categorie"),
                                     origine="fabrique")
        # le projecteur (modèles image) est partagé : on le copie à côté
        p_src = self.chemin_projecteur(source)
        if p_src and p_src.exists():
            p_dst = sortie.parent / p_src.name
            if not p_dst.exists():
                shutil.copy2(p_src, p_dst)
        return {"modele": id_, "taille_octets": sortie.stat().st_size}

    # --- mesurer la qualité (perplexité sur un texte de référence) -------------------------
    async def mesurer_qualite(self, ctx, modele_id, morceaux=12):
        m = self.stockage.modele(modele_id)
        if not m:
            raise ErreurStock("modèle absent du stock", "introuvable")
        dispo = memoire_disponible_pc()
        if dispo is not None and dispo < m["taille_octets"] + 1.5 * 1024 ** 3:
            raise ErreurStock("pas assez de mémoire libre sur le PC pour mesurer la qualité de ce modèle", "memoire_pc")
        async with self.verrou_lourd:
            args = [str(self._outil("llama-perplexity")), "-m", str(self.chemin(m)), "-f", str(REFERENCE_QUALITE),
                    "-c", "512", "--chunks", str(morceaux), "-t", str(max(1, (os.cpu_count() or 4) // 2)), "-ngl", "0"]
            proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE,
                                                        stderr=asyncio.subprocess.STDOUT, env=self._env())
            ppl, journal = None, []
            try:
                async for ligne in proc.stdout:
                    texte = ligne.decode(errors="replace")
                    journal.append(texte.strip())
                    vus = re.findall(r"\[(\d+)\]([\d.]+)", texte)
                    if vus:
                        await ctx.progression(int(vus[-1][0]) / morceaux, {"etape": "qualite",
                                                                            "ppl_partielle": float(vus[-1][1])})
                    if f := re.search(r"Final estimate: PPL = ([\d.]+)", texte):
                        ppl = float(f.group(1))
                await proc.wait()
            except asyncio.CancelledError:
                proc.kill()
                raise
        if ppl is None:
            raise ErreurStock("mesure de qualité impossible : " + " ".join(journal[-3:]), "qualite")
        self.stockage.modifier_modele(modele_id, perplexite=ppl)
        return {"modele": modele_id, "perplexite": ppl}

    def _env(self):
        env = dict(os.environ)
        if self.outils:
            env["LD_LIBRARY_PATH"] = f"{self.outils}:{env.get('LD_LIBRARY_PATH', '')}"
        return env

    def supprimer(self, modele_id):
        m = self.stockage.modele(modele_id)
        if not m:
            return
        dossier = self.modeles_dir / dossier_modele(modele_id)
        if dossier.exists() and dossier.resolve().is_relative_to(self.modeles_dir.resolve()):
            shutil.rmtree(dossier)
        self.stockage.supprimer_modele(modele_id)

    # --- moteurs llama.cpp pour les appareils (choix : voir moteurs.py) -----------------------
    def archive_moteur(self, nom):
        return self.moteurs_dir / Path(nom).name

    async def preparer_archive(self, ctx, nom):
        """Télécharge une fois, sur le PC, une archive officielle de llama.cpp (ou l'assemble)."""
        from . import moteurs as MO
        cible = self.archive_moteur(nom)
        if cible.exists():
            return cible
        if nom in (f"{MO.GROUPE}.tar.gz", f"{MO.GROUPE_VULKAN}.tar.gz", f"{MO.DLLAMA}.tar.gz", f"{MO.PRIMA}.tar.gz"):
            source = Path(os.environ.get("EDGESLAB_GROUPE", "/opt/groupe")) / nom
            if not source.exists():
                raise ErreurStock("moteur de groupe absent : reconstruisez EdgesLab", "introuvable")
            cible.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, cible)
        elif nom in MO.MISTRALRS_ARCHIVES.values():
            await self._telecharger_fichier(f"{MO.MISTRALRS_URL}/{nom}", cible, ctx, 0, 0)
        elif nom == f"{MO.JETSON_CUDA10}.tar.gz":
            await self._assembler_jetson_cuda10(ctx, cible)
        else:
            await self._telecharger_fichier(f"{URL_LLAMA}/{cible.name}", cible, ctx, 0, 0)
        return cible

    async def preparer_dllama(self, ctx, modele):
        """Fichiers distributed-llama (.m, .t) d'un modèle du stock, téléchargés une fois sur le PC : [(nom, chemin)]."""
        from . import moteurs as MO
        trouve = MO.modele_dllama(modele)
        if not trouve:
            raise ErreurStock("pas de version distributed-llama publiée pour ce modèle", "introuvable")
        depot, fichier_m, fichier_t = trouve
        dossier = self.modeles_dir / dossier_modele(modele["id"]) / "dllama"
        sortie = []
        for nom in (fichier_m, fichier_t):
            cible = dossier / nom
            if not cible.exists():
                await self._telecharger_fichier(f"https://huggingface.co/{depot}/resolve/main/{nom}", cible, ctx, 0, 0)
            sortie.append((nom, cible))
        return sortie

    async def _assembler_jetson_cuda10(self, ctx, cible):
        """Les fichiers du llama.cpp pour Jetson à CUDA 10, réunis en une archive comme les officielles."""
        import tarfile
        from . import moteurs as MO
        dossier = self.moteurs_dir / f"{MO.JETSON_CUDA10}.fichiers"
        for nom in MO.JETSON_CUDA10_FICHIERS:
            if not (dossier / nom).exists():
                await self._telecharger_fichier(f"{MO.JETSON_CUDA10_SOURCE}/{nom}", dossier / nom, ctx, 0, 0)
        provisoire = cible.with_suffix(".partiel")
        with tarfile.open(provisoire, "w:gz") as tar:
            for nom in MO.JETSON_CUDA10_FICHIERS:
                info = tar.gettarinfo(str(dossier / nom), arcname=f"{MO.JETSON_CUDA10}/{nom}")
                info.mode = 0o755 if nom == "llama-server" else 0o644
                with open(dossier / nom, "rb") as f:
                    tar.addfile(info, f)
        provisoire.rename(cible)
        shutil.rmtree(dossier, ignore_errors=True)

    async def fermer(self):
        await self._http.aclose()
