# EdgesLab sur le PC : interface web + agents des appareils + outils de parole et d'images des
# appareils + serveur Python + outils llama.cpp
# (quantification et mesure de qualité, qui tournent sur le PC, jamais sur les edges).

# 1. interface web (TypeScript -> fichiers statiques)
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# 2. agent des appareils (Go, un fichier par type d'appareil), copié sur l'appareil par SSH
FROM golang:1.25-alpine AS agent
WORKDIR /agent
COPY agent/go.mod agent/go.sum ./
RUN go mod download
COPY agent/ ./
RUN for c in linux/arm64 linux/amd64 linux/arm darwin/arm64; do \
      os=${c%/*}; ar=${c#*/}; \
      CGO_ENABLED=0 GOOS=$os GOARCH=$ar GOARM=7 go build -trimpath -ldflags="-s -w" -o dist/edgeslab-agent-$os-$ar . ; \
    done

# 3. serveur
FROM python:3.14-slim
ARG LLAMA=b12852
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgomp1 fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
# outils de parole (whisper.cpp) et d'images (stable-diffusion.cpp) pour les edges : compilés une fois
# par .github/workflows/outils.yml (aucun binaire ARM Linux n'est publié par ces projets)
ARG OUTILS=outils-2
ARG DEPOT=yassine674/edgeslab
RUN mkdir -p /opt/outils-media && for a in arm64 amd64; do curl -fsSL -o /opt/outils-media/outils-linux-$a.tar.gz \
      "https://github.com/${DEPOT}/releases/download/${OUTILS}/outils-linux-$a.tar.gz"; done
RUN mkdir -p /opt/llama && curl -fsSL \
      "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-ubuntu-x64.tar.gz" \
    | tar -xz -C /opt/llama --strip-components=1
WORKDIR /app
COPY serveur/ ./serveur/
RUN pip install --no-cache-dir ./serveur
COPY --from=web /web/dist /opt/web
COPY --from=agent /agent/dist /opt/agents
COPY agent/install.sh /opt/agents/install.sh
ENV EDGESLAB_DONNEES=/donnees EDGESLAB_WEB=/opt/web EDGESLAB_AGENTS=/opt/agents EDGESLAB_OUTILS_MEDIA=/opt/outils-media \
    EDGESLAB_OUTILS_LLAMA=/opt/llama EDGESLAB_LLAMA_VERSION=${LLAMA} EDGESLAB_PORT=8484 \
    HOME=/tmp PYTHONDONTWRITEBYTECODE=1
# EdgesLab ne tourne jamais en root : un utilisateur sans droits (uid 1000, celui de la
# plupart des PC Linux à un seul utilisateur), propriétaire du seul dossier où il écrit.
RUN useradd --uid 1000 --user-group --no-create-home --shell /usr/sbin/nologin edgeslab \
    && mkdir -p /donnees && chown edgeslab:edgeslab /donnees
USER edgeslab
VOLUME /donnees
EXPOSE 8484
CMD ["edgeslab"]
