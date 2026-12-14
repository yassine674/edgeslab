# parole (whisper.cpp) et images (stable-diffusion.cpp) sur les edges.
#
# Les outils whisper-cli et sd-cli n'ont pas de binaire ARM publié : EdgesLab les compile
# (media/construire.sh, étape du Dockerfile) et le PC les envoie à l'appareil à la première
# utilisation, comme un moteur llama.cpp (outils-vider / outils-recevoir / outils-valider).
# Les modèles (Whisper, SD-Turbo) passent par le stock du PC puis sont envoyés à l'appareil.
import base64
import random
import io
import json
import time
import wave
from pathlib import Path

from . import estimation as E
from .appareils import ErreurAppareil, commande_json, pousser_fichier
from .execution import chemin_sur_appareil

CATALOGUE = json.loads((Path(__file__).parent / "donnees" / "media.json").read_text())
CATEGORIES = ("parole", "generation")
ABSENTS = "outils de parole et d'images absents"


def fiche(id_):
    return next((m for m in CATALOGUE if m["id"] == id_), None)


def duree_wav(octets):
    """Durée d'un enregistrement WAV (secondes) ; None s'il est illisible."""
    try:
        with wave.open(io.BytesIO(octets)) as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, EOFError, ZeroDivisionError):
        return None


class Media:
    def __init__(self, stockage, concentrateur, stock, execution, taches, dossier_images, outils=None):
        self.stockage = stockage
        self.c = concentrateur
        self.stock = stock
        self.x = execution
        self.taches = taches
        self.images = Path(dossier_images)
        self.images.mkdir(parents=True, exist_ok=True)
        self.outils = Path(outils) if outils else None

    # --- préparation de l'appareil ---------------------------------------------------------------
    def archive_outils(self, appareil_id):
        m = (self.c.etat(appareil_id) or {}).get("materiel") or {}
        if not self.outils:
            return None
        p = self.outils / f"outils-{m.get('os', 'linux')}-{m.get('architecture')}.tar.gz"
        return p if p.exists() else None

    async def installer_outils(self, appareil_id):
        lien = self.c.liens.get(appareil_id)
        if not lien:
            raise ErreurAppareil("l'appareil est hors ligne", "hors_ligne")
        archive = self.archive_outils(appareil_id)
        if not archive:
            raise ErreurAppareil("pas d'outils de parole et d'images pour ce type d'appareil sur le PC", "outils")
        await commande_json(lien.conn, "outils-vider")
        await pousser_fichier(lien.conn, "outils-recevoir", archive)
        r = await commande_json(lien.conn, "outils-valider", delai=90)
        if not r.get("ok"):
            raise ErreurAppareil(f"{r.get('outil', 'outil')} ne démarre pas sur cet appareil : {(r.get('sortie') or '')[:300]}",
                                 "outils")

    async def preparer(self, ctx, appareil_id, modele_id):
        """Le modèle doit être dans le stock du PC ; il est envoyé à l'appareil s'il n'y est pas."""
        modele = self.stockage.modele(modele_id)
        if not modele or modele.get("categorie") not in CATEGORIES:
            raise ErreurAppareil("modèle absent du stock du PC : téléchargez-le dans Modèles > Mes modèles", "introuvable")
        if not self.x.present(appareil_id, modele):
            await self.x.envoyer(ctx, appareil_id, modele_id)
        return modele

    async def _appel_avec_outils(self, appareil_id, appel):
        """Lance l'appel ; si les outils manquent sur l'appareil, les installe puis recommence."""
        try:
            return await appel()
        except ErreurAppareil as e:
            if ABSENTS not in str(e):
                raise
            await self.installer_outils(appareil_id)
            return await appel()

    # --- parole ---------------------------------------------------------------------------------
    def _whisper_pc(self):
        """whisper-cli pour le PC (amd64), extrait une fois de l'archive des outils dans le dossier de données
        (le reste du conteneur est en lecture seule et /tmp ne permet pas d'exécuter)."""
        import platform
        import tarfile
        cible = self.images.parent / "outils" / "whisper-cli"
        if cible.exists():
            return cible
        arch = {"x86_64": "amd64", "aarch64": "arm64"}.get(platform.machine(), platform.machine())
        archive = self.outils / f"outils-linux-{arch}.tar.gz" if self.outils else None
        if not archive or not archive.exists():
            raise ErreurAppareil("whisper.cpp n'est pas disponible sur le PC", "outils")
        cible.parent.mkdir(parents=True, exist_ok=True)
        with tarfile.open(archive) as t:
            membre = t.getmember("whisper-cli")
            with t.extractfile(membre) as f:
                cible.write_bytes(f.read())
        cible.chmod(0o755)
        return cible

    async def transcrire_pc(self, modele_id, audio, langue="fr"):
        """Dictée sur le PC : plus rapide que sur un edge, et l'edge reste libre pour répondre."""
        import asyncio
        import os
        import tempfile
        modele = self.stockage.modele(modele_id)
        if not modele or modele.get("categorie") not in CATEGORIES:
            raise ErreurAppareil("modèle de dictée absent du stock du PC : téléchargez-le dans Paramètres > Stockage", "introuvable")
        binaire = self._whisper_pc()
        with tempfile.NamedTemporaryFile(suffix=".wav", dir=os.environ.get("TMPDIR", "/tmp")) as f:
            f.write(audio)
            f.flush()
            debut = time.monotonic()
            proc = await asyncio.create_subprocess_exec(
                str(binaire), "-m", str(self.stock.chemin(modele)), "-f", f.name, "-l", langue, "-nt", "-np",
                "-t", str(max(1, min(8, os.cpu_count() or 4))),
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
            sortie, erreur = await asyncio.wait_for(proc.communicate(), timeout=300)
            duree = time.monotonic() - debut
        if proc.returncode != 0:
            raise ErreurAppareil(f"la transcription a échoué : {erreur.decode(errors='replace')[-300:]}", "outils")
        audio_s = duree_wav(audio)
        return {"texte": " ".join(sortie.decode(errors="replace").split()), "duree_s": duree, "audio_s": audio_s,
                "temps_reel": (audio_s / duree) if audio_s and duree else None, "appareil": "pc", "modele": modele_id}

    async def transcrire(self, appareil_id, modele_id, audio, langue="fr"):
        """audio : WAV 16 kHz mono (octets). -> texte, durée, durée de l'audio, mémoire max."""
        modele = await self.preparer(_SansSuivi(), appareil_id, modele_id)
        chemin = chemin_sur_appareil(modele)
        etat = self.c.etat(appareil_id) or {}
        threads = (etat.get("materiel") or {}).get("coeurs_physiques") or (etat.get("materiel") or {}).get("coeurs") or 4
        params = {"modele": chemin, "audio": base64.b64encode(audio).decode(), "langue": langue, "threads": threads}
        r = await self._appel_avec_outils(appareil_id, lambda: self.c.appeler(appareil_id, "parole.transcrire", params, delai=300))
        audio_s = duree_wav(audio)
        return {"texte": r.get("texte", ""), "duree_s": r.get("duree_s"), "audio_s": audio_s,
                "temps_reel": (audio_s / r["duree_s"]) if audio_s and r.get("duree_s") else None,
                "memoire_max_octets": r.get("memoire_max_octets"), "appareil": appareil_id, "modele": modele_id}

    # --- images ---------------------------------------------------------------------------------
    def lancer_image(self, appareil_id, modele_id, reglages, discussion=None):
        async def travail(ctx):
            modele = await self.preparer(ctx, appareil_id, modele_id)
            etat = self.c.etat(appareil_id) or {}
            dispo = (etat.get("mesure") or {}).get("ram_disponible") or (etat.get("materiel") or {}).get("ram_disponible") or 0
            # mesuré sur le PC : SD-Turbo q8_0 (1,9 Go) prend environ 1,3 fois sa taille en 512 x 512
            besoin = int(modele["taille_octets"] * 1.3)
            utilisable = E.budget((etat.get("materiel") or {}).get("ram_totale") or 0, dispo)["utilisable"]
            if utilisable and besoin > utilisable:
                raise ErreurAppareil(f"pas assez de mémoire libre sur l'appareil (≈ {besoin >> 20} Mo nécessaires, "
                                     f"{utilisable >> 20} Mo utilisables)", "trop_gros")
            params = {"modele": chemin_sur_appareil(modele), "prompt": reglages.get("prompt", ""),
                      "etapes": int(reglages.get("etapes") or 4), "largeur": int(reglages.get("largeur") or 512),
                      "hauteur": int(reglages.get("hauteur") or 512), "graine": int(reglages.get("graine") or 42),
                      "cfg": float(reglages.get("cfg") or 1.0),
                      "threads": (etat.get("materiel") or {}).get("coeurs_physiques") or (etat.get("materiel") or {}).get("coeurs") or 4}
            await ctx.evenement({"type": "etape", "etape": "generation"})
            self.c.definir_activite(appareil_id, "image", modele_id, ctx.id)

            async def appel():
                fin = None
                async for msg in self.c.appeler_flux(appareil_id, "image.generer", params, delai_silence=600):
                    if msg.get("type") == "progression" and msg.get("total"):
                        await ctx.progression(msg["fait"] / msg["total"], {"etape": f"{msg['fait']}/{msg['total']}",
                                                                            "s_par_etape": msg.get("s_par_etape")})
                    elif msg.get("type") == "reponse":
                        fin = msg
                return fin or {}

            debut = time.time()
            try:
                r = await self._appel_avec_outils(appareil_id, appel)
            finally:
                self.c.definir_activite(appareil_id)
            if not r.get("image"):
                raise ErreurAppareil("l'appareil n'a pas renvoyé d'image", "image")
            (self.images / f"{ctx.id}.png").write_bytes(base64.b64decode(r["image"]))
            if discussion:
                self.noter_dans_discussion(discussion, ctx.id, params, r)
            return {"image": ctx.id, "prompt": params["prompt"], "etapes": params["etapes"], "largeur": params["largeur"],
                    "hauteur": params["hauteur"], "graine": params["graine"], "duree_s": r.get("duree_s"),
                    "s_par_etape": r.get("s_par_etape"), "memoire_max_octets": r.get("memoire_max_octets"),
                    "total_s": time.time() - debut}

        return self.taches.lancer("image", travail, appareil=appareil_id, modele=modele_id, parametres=reglages)

    # --- images dans une discussion (Discuter) ---------------------------------------------------
    def lancer_dans_discussion(self, discussion_id, contenu, reglages=None):
        """Un message d'une discussion dont le modèle crée des images : le texte est la description de l'image."""
        d = self.stockage.discussion(discussion_id)
        if not d:
            raise ErreurAppareil("discussion introuvable", "introuvable")
        if not contenu.strip():
            raise ErreurAppareil("décrivez l'image à créer", "invalide")
        self.stockage.ajouter_message(discussion_id, "user", contenu)
        if not d["titre"]:
            self.stockage.modifier_discussion(discussion_id, titre=contenu.strip().splitlines()[0][:60])
        r = {k: v for k, v in (reglages or {}).items() if k in ("etapes", "largeur", "hauteur", "graine") and v}
        return self.lancer_image(d["appareil"], d["modele"], {"graine": random.randrange(1, 10 ** 9), **r, "prompt": contenu},
                                 discussion=discussion_id)

    def noter_dans_discussion(self, discussion_id, image_id, params, reponse):
        """La réponse de l'assistant est l'image : un message sans texte, avec l'identifiant de l'image et ses mesures."""
        self.stockage.ajouter_message(discussion_id, "assistant", "", {
            "image": image_id, "prompt": params["prompt"], "etapes": params["etapes"], "graine": params["graine"],
            "duree_s": reponse.get("duree_s"), "memoire_max_octets": reponse.get("memoire_max_octets")})

    def image(self, id_):
        p = self.images / f"{Path(id_).name}.png"
        return p if p.exists() else None


class _SansSuivi:
    """Contexte de tâche vide (transcription directe, sans tâche suivie)."""
    id = None

    async def progression(self, *a, **k):
        pass

    async def evenement(self, *a, **k):
        pass
