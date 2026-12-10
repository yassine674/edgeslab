# tâches en arrière-plan (tests, téléchargements, envois, quantification, réponses d'une
# discussion). Une tâche continue même si l'onglet est fermé ; son "journal" d'événements
# est gardé en mémoire pour qu'un onglet qui revient (clic sur l'appareil) reprenne le flux
# là où il en était, sans rien perdre.
import asyncio
import json
import time
import traceback
import logging

from .erreurs import clair

journal_serveur = logging.getLogger("edgeslab")


class Journal:
    def __init__(self):
        self.evenements = []
        self.fini = False
        self.condition = asyncio.Condition()

    async def ajouter(self, ev):
        async with self.condition:
            self.evenements.append(ev)
            self.condition.notify_all()

    async def terminer(self):
        async with self.condition:
            self.fini = True
            self.condition.notify_all()


class Taches:
    def __init__(self, stockage, evenements):
        self.stockage = stockage
        self.evenements = evenements
        self.journaux = {}
        self.en_cours = {}

    def lancer(self, type_, coro_fabrique, sous_type=None, appareil=None, modele=None, parametres=None):
        """coro_fabrique(contexte) -> coroutine ; contexte donne progression(), evenement(), annule."""
        id_ = self.stockage.creer_tache(type_, sous_type, appareil, modele, parametres)
        journal = Journal()
        self.journaux[id_] = journal
        ctx = ContexteTache(self, id_, journal)
        self.en_cours[id_] = asyncio.create_task(self._executer(id_, ctx, coro_fabrique))
        self._publier(id_)
        # on ne garde que les 200 derniers journaux terminés
        if len(self.journaux) > 300:
            for vieux in [i for i, j in self.journaux.items() if j.fini][:100]:
                del self.journaux[vieux]
        return id_

    async def _executer(self, id_, ctx, coro_fabrique):
        try:
            resultat = await coro_fabrique(ctx)
            self.stockage.modifier_tache(id_, etat="termine", progression=1, resultat=resultat)
            await ctx.evenement({"type": "termine", "resultat": resultat})
        except asyncio.CancelledError:
            self.stockage.modifier_tache(id_, etat="annule", message="annulée")
            await ctx.journal.ajouter({"type": "annule"})
        except Exception as e:  # noqa: BLE001 : toute erreur doit finir dans la tâche, pas en silence
            code = getattr(e, "code", "erreur")
            brut = str(e) or type(e).__name__
            message = clair(brut)
            if message != brut:
                journal_serveur.warning("tâche %s : %s", id_, brut)      # le détail reste ici
            self.stockage.modifier_tache(id_, etat="erreur", message=message, resultat={"code": code})
            await ctx.journal.ajouter({"type": "erreur", "message": message, "code": code})
            if code == "erreur":
                traceback.print_exc()
        finally:
            await ctx.journal.terminer()
            self.en_cours.pop(id_, None)
            self._publier(id_)

    def annuler(self, id_):
        t = self.en_cours.get(id_)
        if t:
            t.cancel()
            return True
        return False

    def _publier(self, id_):
        self.evenements.publier("tache", self.stockage.tache(id_))

    async def flux(self, id_, depuis=0):
        """Événements de la tâche à partir de l'index `depuis`, puis en direct jusqu'à la fin."""
        journal = self.journaux.get(id_)
        if journal is None:
            t = self.stockage.tache(id_)
            if t:
                yield f"data: {json.dumps({'type': 'etat', 'tache': t}, default=str)}\n\n"
            return
        i = depuis
        while True:
            async with journal.condition:
                while i >= len(journal.evenements) and not journal.fini:
                    try:
                        await asyncio.wait_for(journal.condition.wait(), timeout=20)
                    except asyncio.TimeoutError:
                        break
                nouveaux = journal.evenements[i:]
                fini = journal.fini
            if not nouveaux and not fini:
                yield ": ping\n\n"
                continue
            for ev in nouveaux:
                yield f"id: {i}\ndata: {json.dumps(ev, default=str)}\n\n"
                i += 1
            if fini and i >= len(journal.evenements):
                return


class ContexteTache:
    def __init__(self, taches, id_, journal):
        self.taches = taches
        self.id = id_
        self.journal = journal
        self._derniere_maj = 0

    async def progression(self, valeur, message=None, force=False):
        maintenant = time.monotonic()
        await self.journal.ajouter({"type": "progression", "valeur": valeur, "message": message})
        if force or maintenant - self._derniere_maj > 0.5:
            self._derniere_maj = maintenant
            champs = {"progression": max(0.0, min(1.0, valeur))}
            if message is not None:
                champs["message"] = message if isinstance(message, str) else json.dumps(message, default=str)
            self.taches.stockage.modifier_tache(self.id, **champs)
            self.taches._publier(self.id)

    async def evenement(self, ev):
        await self.journal.ajouter(ev)
