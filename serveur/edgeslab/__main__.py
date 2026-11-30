import asyncio
import os

import uvicorn

from . import app as application
from .securite import SeulementAgents, certificat


async def lancer():
    # 1. l'interface web : seulement sur le PC lui-même
    interface = uvicorn.Server(uvicorn.Config(
        application.app, host=os.environ.get("EDGESLAB_HOTE", "127.0.0.1"), port=application.PORT,
        log_level="info", ws_ping_interval=20))
    # 2. les appareils : sur le réseau local, chiffré (TLS), uniquement les adresses des agents
    cert, cle, _ = certificat(application.DONNEES)
    agents = uvicorn.Server(uvicorn.Config(
        SeulementAgents(application.app), host="0.0.0.0", port=application.PORT_AGENTS,
        ssl_certfile=str(cert), ssl_keyfile=str(cle), lifespan="off", log_level="info", ws_ping_interval=20))

    t_interface = asyncio.create_task(interface.serve())
    while not interface.started and not t_interface.done():   # les agents attendent que tout soit prêt
        await asyncio.sleep(0.05)
    t_agents = asyncio.create_task(agents.serve())
    await asyncio.wait([t_interface, t_agents], return_when=asyncio.FIRST_COMPLETED)
    interface.should_exit = agents.should_exit = True
    await asyncio.gather(t_interface, t_agents, return_exceptions=True)


def main():
    asyncio.run(lancer())


if __name__ == "__main__":
    main()
