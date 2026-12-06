#!/usr/bin/env bash
# Construit l'agent, lance le banc (PC, Pi, Jetson simulés) et rejoue les essais de routes.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p cles
[ -f cles/pc ] || ssh-keygen -q -t ed25519 -N '' -C edgeslab@pc -f cles/pc
docker run --rm -v "$PWD/../agent":/src -w /src -e CGO_ENABLED=0 golang:1.25-alpine \
  sh -c 'go build -trimpath -ldflags="-s -w" -o dist/edgeslab-agent-linux-amd64 .'
# dumbpipe (route iroh) pour le PC du banc : même archive, même empreinte que dans le Dockerfile
if [ ! -x dumbpipe ]; then
  curl -fsSL -o dumbpipe.tgz https://github.com/n0-computer/dumbpipe/releases/download/v0.40.3/dumbpipe-v0.40.3-linux-x86_64.tar.gz
  echo "c6677ab6fc621daa2e6f72a5c35673719455673a06e2c9fe6501c66dfdb5d445  dumbpipe.tgz" | sha256sum -c - >/dev/null
  tar -xzf dumbpipe.tgz ./dumbpipe && rm dumbpipe.tgz
fi
docker compose up -d --build --force-recreate
trap 'docker compose down -v >/dev/null 2>&1' EXIT
docker compose exec -T pc sh -c 'pip install -q --no-cache-dir /tmp/serveur-copie 2>/dev/null || (cp -r /serveur /tmp/serveur-copie && pip install -q --no-cache-dir /tmp/serveur-copie)'
sleep 8
# identité et clé SSH de chaque appareil simulé (comme les montre « edgeslab-agent --adresse » sur un vrai appareil)
python3 - <<'PY'
import json, subprocess
def sortie(*cmd): return subprocess.run(["docker", "compose", "exec", "-T", *cmd], capture_output=True, text=True, check=True).stdout.strip()
r = {}
for n in ("pi", "jet"):
    ident = json.loads(sortie("-u", "edge", "-e", "SSH_ORIGINAL_COMMAND=identite", n, "/home/edge/.local/bin/edgeslab-agent", "ssh").splitlines()[-1])
    cle = sortie(n, "sh", "-c", "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub")
    r[n] = {"id": ident["id"], "cle_hote": cle}
open("cles/appareils.json", "w").write(json.dumps(r))
PY
docker compose exec -T pc python /banc/essai_routes.py
