import os

import uvicorn


def main():
    uvicorn.run("edgeslab.app:app", host=os.environ.get("EDGESLAB_HOTE", "0.0.0.0"),
                port=int(os.environ.get("EDGESLAB_PORT", "8484")), log_level="info", ws_ping_interval=20)


if __name__ == "__main__":
    main()
