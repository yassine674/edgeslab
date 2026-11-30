# diffusion d'événements vers l'interface (Server-Sent Events) : état des appareils,
# mesures en direct, avancement des tâches. Chaque onglet ouvert est un abonné.
import asyncio
import json


class Diffuseur:
    def __init__(self):
        self.abonnes = set()

    def abonner(self):
        q = asyncio.Queue(maxsize=500)
        self.abonnes.add(q)
        return q

    def desabonner(self, q):
        self.abonnes.discard(q)

    def publier(self, type_, donnees, bruyant=False):
        if donnees is None:
            return
        message = {"type": type_, "donnees": donnees}
        for q in list(self.abonnes):
            if q.full():
                if bruyant:
                    continue  # un onglet lent perd quelques mesures, jamais un changement d'état
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(message)

    async def flux(self, q):
        try:
            yield "retry: 2000\n\n"
            while True:
                try:
                    message = await asyncio.wait_for(q.get(), timeout=20)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
                    continue
                yield f"data: {json.dumps(message, default=str)}\n\n"
        finally:
            self.desabonner(q)
