# EdgesLab sur le PC : interface web + agents des appareils + serveur Python + outils llama.cpp
# (quantification et mesure de qualité, qui tournent sur le PC, jamais sur les edges).

# 1. interface web (TypeScript -> fichiers statiques)
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# 2. agent des appareils (Go, un fichier par type d'appareil)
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
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgomp1 \
    && rm -rf /var/lib/apt/lists/*
RUN mkdir -p /opt/llama && curl -fsSL \
      "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-ubuntu-x64.tar.gz" \
    | tar -xz -C /opt/llama --strip-components=1
WORKDIR /app
COPY serveur/ ./serveur/
RUN pip install --no-cache-dir ./serveur
COPY --from=web /web/dist /opt/web
COPY --from=agent /agent/dist /opt/agents
COPY agent/install.sh /opt/agents/install.sh
ENV EDGESLAB_DONNEES=/donnees EDGESLAB_WEB=/opt/web EDGESLAB_AGENTS=/opt/agents \
    EDGESLAB_OUTILS_LLAMA=/opt/llama EDGESLAB_LLAMA_VERSION=${LLAMA} EDGESLAB_PORT=8484 EDGESLAB_PORT_AGENTS=8485
VOLUME /donnees
EXPOSE 8484 8485
CMD ["edgeslab"]
