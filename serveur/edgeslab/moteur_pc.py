# llama.cpp lancé par EdgesLab sur le PC lui-même (llama-server de /opt/llama, la version du PC), pour le comparer
# par la mesure aux moteurs que l'utilisateur fait déjà tourner sur ce PC (Ollama, LM Studio...) et garder le plus
# rapide. Il tourne dans le conteneur d'EdgesLab, sur le processeur, et n'écoute que sur 127.0.0.1 : rien n'est ouvert
# vers le réseau. Il apparaît comme une connexion de plus (« ce-pc-llama.cpp »), avec les modèles GGUF du stock.
# Deux variantes : processeur, et Vulkan (GPU Intel, AMD ou NVIDIA du PC, donné au conteneur par l'application de
# bureau qui le détecte, voir gpu_pc.py) ; elles sont comparées par la mesure comme tout autre moteur de la machine.
import asyncio
import os
import time
from pathlib import Path

import httpx

from . import gpu_pc
from .stock import VERSION_LLAMA

VARIANTES = {   # variante -> (port, nom de la connexion, accélération)
    "cpu": (18484, "ce-pc-llama.cpp", "processeur"),
    "vulkan": (18485, "ce-pc-llama.cpp-vulkan", "Vulkan (GPU du PC)"),
    # modèle d'embeddings pour les documents (documents.py) : pas une connexion, jamais proposé pour discuter
    "embeddings": (18486, "ce-pc-embeddings", "processeur"),
}
# le conteneur est limité à 6 Go (docker-compose.yml) : modèle, cache KV et serveur doivent y tenir
TAILLE_MAX = int(4.5e9)
INACTIF_S = 15 * 60          # arrêté après 15 minutes sans requête : la mémoire revient au PC
CONTEXTE = 4096


class MoteurPC:
    def __init__(self, stockage, stock, dossier_llama, variante="cpu"):
        self.stockage, self.stock, self.variante = stockage, stock, variante
        self.port, self.nom, self.acceleration = VARIANTES[variante]
        self.url = f"http://127.0.0.1:{self.port}"
        self.programme = Path(dossier_llama or "/opt/llama") / "llama-server"
        self.proc = None
        self.modele = None
        self.dernier = 0.0
        self.verrou = asyncio.Lock()
        self._veille = None

    def disponible(self):
        ok = self.programme.is_file() and os.access(self.programme, os.X_OK)
        return ok and (self.variante != "vulkan" or gpu_pc.vulkan_possible())

    def modeles(self):
        """Modèles du stock que llama-server peut ouvrir ici : un seul fichier GGUF, présent, assez petit."""
        out = []
        for m in self.stockage.modeles():
            if (m.get("categorie") == "embeddings") != (self.variante == "embeddings"):
                continue
            f = m.get("fichiers") or []
            if len(f) != 1 or not str(f[0]).endswith(".gguf") or (m.get("taille_octets") or 0) > TAILLE_MAX:
                continue
            if self.stock.chemin(m, 0).is_file():
                out.append(m)
        return out

    def infos(self, modele_public):
        """Infos de connexion (même forme que Connexions._sonder_base)."""
        return {"url": self.url, "type": "openai", "moteur": "llama.cpp", "version": VERSION_LLAMA, "gere": True,
                "acceleration": self.acceleration, "latence_ms": 0, "cle_requise": False, "hors_ligne": False,
                "modeles": [modele_public(m["id"], m.get("format"), m.get("taille_octets")) for m in self.modeles()]}

    def en_marche(self):
        return self.proc is not None and self.proc.returncode is None

    async def assurer(self, modele_id):
        """llama-server prêt avec ce modèle (relancé si un autre est chargé). Erreur si le modèle n'est pas ici."""
        async with self.verrou:
            self.dernier = time.time()
            if self.en_marche() and self.modele == modele_id:
                return
            m = next((x for x in self.modeles() if x["id"] == modele_id), None)
            if not m:
                raise RuntimeError(f"{modele_id} n'est pas dans le stock du PC (ou trop gros pour llama.cpp sur le PC)")
            await self._arreter()
            coeurs = os.cpu_count() or 4
            args = [str(self.programme), "-m", str(self.stock.chemin(m, 0)), "--host", "127.0.0.1", "--port", str(self.port),
                    "-c", str(CONTEXTE), "-np", "1", "-t", str(max(1, coeurs // 2)), "--no-webui",
                    "-ngl", "99" if self.variante == "vulkan" else "0"]
            if self.variante == "embeddings":
                # un texte entier doit tenir dans un lot (-ub) pour être vectorisé ; 2 048 = contexte d'embeddinggemma
                args[args.index("-c") + 1] = "2048"
                args += ["--embedding", "-b", "2048", "-ub", "2048"]
            journal = open(Path(os.environ.get("EDGESLAB_DONNEES", "/donnees")) / f"moteur_pc_{self.variante}.log", "ab")
            self.proc = await asyncio.create_subprocess_exec(*args, stdout=journal, stderr=journal,
                                                             env={**os.environ, "LD_LIBRARY_PATH": str(self.programme.parent)})
            journal.close()
            self.modele = modele_id
            async with httpx.AsyncClient(timeout=2) as h:
                for _ in range(240):
                    if self.proc.returncode is not None:
                        raise RuntimeError(f"llama-server s'est arrêté au chargement (code {self.proc.returncode}, "
                                           f"journal : donnees/moteur_pc_{self.variante}.log)")
                    try:
                        if (await h.get(f"{self.url}/health")).status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    await asyncio.sleep(0.5)
                else:
                    await self._arreter()
                    raise RuntimeError("llama-server ne répond pas après 2 minutes de chargement")
            if self._veille is None or self._veille.done():
                self._veille = asyncio.create_task(self._surveiller())

    async def _surveiller(self):
        while self.en_marche():
            await asyncio.sleep(60)
            if time.time() - self.dernier > INACTIF_S:
                async with self.verrou:
                    await self._arreter()

    async def _arreter(self):
        if self.en_marche():
            self.proc.terminate()
            try:
                await asyncio.wait_for(self.proc.wait(), 10)
            except asyncio.TimeoutError:
                self.proc.kill()
                await self.proc.wait()
        self.proc, self.modele = None, None

    async def fermer(self):
        async with self.verrou:
            await self._arreter()
        if self._veille:
            self._veille.cancel()
