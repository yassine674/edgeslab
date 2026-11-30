import os

import uvicorn


def main():
    # l'interface n'écoute que sur ce PC : personne sur le réseau ne peut l'ouvrir. Les appareils,
    # eux, ne se connectent jamais au PC : c'est le PC qui les appelle par SSH.
    uvicorn.run("edgeslab.app:app", host=os.environ.get("EDGESLAB_HOTE", "127.0.0.1"),
                port=int(os.environ.get("EDGESLAB_PORT", "8484")), log_level="info", ws_ping_interval=20,
                # la page garde un flux d'événements ouvert : on ne l'attend pas plus de 3 s à l'arrêt
                timeout_graceful_shutdown=3)


if __name__ == "__main__":
    main()
