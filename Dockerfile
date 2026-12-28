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

# 3. moteur de groupe (llama.cpp à la version du PC, avec RPC, processeur) pour les arm64 anciens (glibc 2.31) :
# la Jetson Nano en a besoin pour travailler avec d'autres edges. Compilé en croisé, une dizaine de minutes la première fois.
FROM ubuntu:20.04 AS groupe
ARG LLAMA=b13743
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl make python3-pip g++-10-aarch64-linux-gnu gcc-10-aarch64-linux-gnu binutils-aarch64-linux-gnu && pip3 install -q cmake==3.28.4
RUN mkdir /src && curl -fsSL "https://github.com/ggml-org/llama.cpp/archive/refs/tags/${LLAMA}.tar.gz" | tar -xz -C /src --strip-components=1
RUN cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
      -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc-10 -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++-10 \
      -DBUILD_SHARED_LIBS=OFF -DGGML_RPC=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF \
      -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_UI=OFF -DCMAKE_EXE_LINKER_FLAGS="-static-libstdc++ -static-libgcc" \
    && cmake --build /build -j"$(nproc)" --target llama-server ggml-rpc-server
RUN n="groupe-arm64-${LLAMA}"; mkdir -p "/sortie/$n" && cp /build/bin/llama-server /build/bin/ggml-rpc-server "/sortie/$n/" \
    && aarch64-linux-gnu-strip "/sortie/$n/"* && tar -czf "/sortie/$n.tar.gz" -C /sortie "$n" && rm -rf "/sortie/$n"

# 3 bis. distributed-llama (b4rtaz, MIT) pour le découpage tensoriel entre edges ARM : racine (dllama-api) et worker
# (dllama), compilés pour ARMv8.0 générique (Cortex-A53 du Raspberry Pi 3, A57 de la Jetson Nano), glibc 2.27 ou plus
FROM groupe AS dllama
ARG DLLAMA=v0.17.3
RUN mkdir /dl && curl -fsSL "https://github.com/b4rtaz/distributed-llama/archive/refs/tags/${DLLAMA}.tar.gz" | tar -xz -C /dl --strip-components=1 \
    && cd /dl && make -j"$(nproc)" TERMUX_VERSION=1 CXX="aarch64-linux-gnu-g++-10 -march=armv8-a -static-libstdc++ -static-libgcc" dllama dllama-api \
    && n="dllama-arm64-${DLLAMA}"; mkdir -p "/sortie/$n" && cp dllama dllama-api LICENSE "/sortie/$n/" \
    && aarch64-linux-gnu-strip "/sortie/$n/dllama" "/sortie/$n/dllama-api" && tar -czf "/sortie/$n.tar.gz" -C /sortie "$n" && rm -rf "/sortie/$n"

# 3 bis bis. prima.cpp (OpenCPIL, MIT, ICLR 2026) pour découper un modèle llama ou qwen2 entre edges en anneau : chaque
# appareil calcule sa fenêtre de couches et ne passe que les activations au suivant. Mesuré le 28/12/2026 sur Nano + Pi 3 :
# 2,2 à 2,3 fois plus rapide que le RPC de llama.cpp à répartition égale. Version processeur, ARMv8.0 générique, ZeroMQ
# compilé en statique. Pas de HiGHS : EdgesLab donne lui-même les couches de chaque appareil (-lw), prima.cpp ne profile
# donc rien (pas de fio, pas de fichier de test de 1 Go). Seule retouche : écouter sur l'adresse donnée par le PC
# (EDGESLAB_HOTE) au lieu de toutes les adresses, comme le RPC de llama.cpp.
FROM groupe AS prima
ARG PRIMA=288df6a2cc2120387e12d6f40798f30cc525c9ea
ARG ZMQ=4.3.5
RUN curl -fsSL "https://github.com/zeromq/libzmq/releases/download/v${ZMQ}/zeromq-${ZMQ}.tar.gz" | tar -xz -C / \
    && cmake -S /zeromq-${ZMQ} -B /zmq -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/deps -DCMAKE_SYSTEM_NAME=Linux \
      -DCMAKE_SYSTEM_PROCESSOR=aarch64 -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc-10 -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++-10 \
      -DBUILD_SHARED=OFF -DBUILD_STATIC=ON -DWITH_LIBSODIUM=OFF -DENABLE_CURVE=OFF -DWITH_DOCS=OFF -DBUILD_TESTS=OFF \
      -DENABLE_DRAFTS=OFF -DWITH_LIBBSD=OFF -DWITH_TLS=OFF -DWITH_NSS=OFF \
    && cmake --build /zmq -j"$(nproc)" && cmake --install /zmq
RUN mkdir /pr && curl -fsSL "https://github.com/OpenCPIL/prima.cpp/archive/${PRIMA}.tar.gz" | tar -xz -C /pr --strip-components=1 \
    && cd /pr && sed -i 's|^static uint32_t map_rank_to_port(|static std::string edgeslab_ecoute() { const char * h = std::getenv("EDGESLAB_HOTE"); return std::string("tcp://") + (h \&\& *h ? h : "*") + ":"; }\n\nstatic uint32_t map_rank_to_port(|' src/llama.cpp \
    && sed -i 's|"tcp://\*:" *+|edgeslab_ecoute() +|' src/llama.cpp && test "$(grep -c 'edgeslab_ecoute() +' src/llama.cpp)" = 2 \
    && sed -i 's/-mcpu=native/-march=armv8-a/' Makefile \
    && make -j"$(nproc)" UNAME_M=aarch64 UNAME_P=aarch64 LLAMA_NO_CCACHE=1 GGML_NO_OPENMP=1 \
      CC=aarch64-linux-gnu-gcc-10 CXX=aarch64-linux-gnu-g++-10 \
      CPPFLAGS="-I/deps/include" LDFLAGS="-L/deps/lib -static-libstdc++ -static-libgcc -lpthread" llama-server llama-cli
RUN n="prima-arm64-$(echo ${PRIMA} | cut -c1-7)"; mkdir -p "/sortie/$n" && cp /pr/llama-server /pr/llama-cli /pr/LICENSE "/sortie/$n/" \
    && aarch64-linux-gnu-strip "/sortie/$n/llama-server" "/sortie/$n/llama-cli" && tar -czf "/sortie/$n.tar.gz" -C /sortie "$n" && rm -rf "/sortie/$n"

# 3 ter. le même llama.cpp avec le backend Vulkan, pour le GPU des arm64 anciens (Jetson Nano : son CUDA 10.2 ne
# compile pas le llama.cpp récent, écrit en C++17 avec bf16 ; son pilote Vulkan 1.2 suffit). Chargeur Vulkan arm64
# d'Ubuntu 20.04 (glibc 2.31), glslc du SDK LunarG pour les shaders. Mesuré le 28/12/2026 sur la Nano, SmolLM2-135M :
# 36 tokens/s contre 29 sur le processeur et 24 avec le CUDA b5050. Une demi-heure de compilation la première fois.
FROM ubuntu:20.04 AS vulkan
ARG LLAMA=b13743
ARG VK=1.4.335.0
RUN sed -i 's/^deb /deb [arch=amd64] /' /etc/apt/sources.list && dpkg --add-architecture arm64 \
    && printf 'deb [arch=arm64] http://ports.ubuntu.com/ubuntu-ports focal main universe\ndeb [arch=arm64] http://ports.ubuntu.com/ubuntu-ports focal-updates main universe\n' > /etc/apt/sources.list.d/arm64.list \
    && apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl make xz-utils python3 \
      g++-10 g++-10-aarch64-linux-gnu gcc-10-aarch64-linux-gnu binutils-aarch64-linux-gnu libvulkan-dev:arm64 \
    && curl -fsSL https://github.com/Kitware/CMake/releases/download/v3.28.4/cmake-3.28.4-linux-x86_64.tar.gz | tar -xz -C /opt \
    && ln -s /opt/cmake-3.28.4-linux-x86_64/bin/cmake /usr/local/bin/cmake \
    && curl -fsSL "https://sdk.lunarg.com/sdk/download/${VK}/linux/vulkansdk-linux-x86_64-${VK}.tar.xz" | tar -xJ -C /opt \
    && ln -s /opt/${VK}/x86_64 /opt/vksdk \
    && printf 'set(CMAKE_C_COMPILER gcc-10)\nset(CMAKE_CXX_COMPILER g++-10)\n' > /hote.cmake
RUN mkdir /src && curl -fsSL "https://github.com/ggml-org/llama.cpp/archive/refs/tags/${LLAMA}.tar.gz" | tar -xz -C /src --strip-components=1
RUN cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
      -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc-10 -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++-10 \
      -DGGML_VULKAN=ON -DVulkan_INCLUDE_DIR=/opt/vksdk/include -DVulkan_LIBRARY=/usr/lib/aarch64-linux-gnu/libvulkan.so \
      -DVulkan_GLSLC_EXECUTABLE=/opt/vksdk/bin/glslc -DGGML_VULKAN_SHADERS_GEN_TOOLCHAIN=/hote.cmake \
      -DBUILD_SHARED_LIBS=OFF -DGGML_RPC=ON -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF \
      -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_UI=OFF -DCMAKE_EXE_LINKER_FLAGS="-static-libstdc++ -static-libgcc" \
    && cmake --build /build -j"$(nproc)" --target llama-server ggml-rpc-server
RUN n="groupe-vulkan-arm64-${LLAMA}"; mkdir -p "/sortie/$n" && cp /build/bin/llama-server /build/bin/ggml-rpc-server "/sortie/$n/" \
    && aarch64-linux-gnu-strip "/sortie/$n/"* && tar -czf "/sortie/$n.tar.gz" -C /sortie "$n" && rm -rf "/sortie/$n"

# 4. serveur
FROM python:3.14-slim
ARG LLAMA=b13743
# libvulkan1 + mesa-vulkan-drivers : llama.cpp Vulkan sur le GPU intégré du PC (Intel, AMD), si /dev/dri est donné
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgomp1 fonts-dejavu-core \
      libvulkan1 mesa-vulkan-drivers \
    && rm -rf /var/lib/apt/lists/*
# outils de parole (whisper.cpp) et d'images (stable-diffusion.cpp) pour les edges : compilés une fois
# par .github/workflows/outils.yml (aucun binaire ARM Linux n'est publié par ces projets)
ARG OUTILS=outils-2
ARG DEPOT=yassine674/edgeslab
RUN mkdir -p /opt/outils-media && for a in arm64 amd64; do curl -fsSL -o /opt/outils-media/outils-linux-$a.tar.gz \
      "https://github.com/${DEPOT}/releases/download/${OUTILS}/outils-linux-$a.tar.gz"; done
# ce que chaque moteur connaît (architectures, découpeurs de mots) : lu dans ses sources (serveur/edgeslab/support.py) ;
# b5050 est le moteur CUDA des Jetson Nano
RUN for v in ${LLAMA} b13145 b12852 b5050; do mkdir -p /opt/llama-support/$v && for f in llama-arch.cpp llama-vocab.cpp; do \
      curl -fsSL -o /opt/llama-support/$v/$f "https://raw.githubusercontent.com/ggml-org/llama.cpp/$v/src/$f"; done; done
RUN mkdir -p /opt/llama && curl -fsSL \
      "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-ubuntu-x64.tar.gz" \
    | tar -xz -C /opt/llama --strip-components=1
RUN mkdir -p /opt/llama-vulkan && curl -fsSL \
      "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA}/llama-${LLAMA}-bin-ubuntu-vulkan-x64.tar.gz" \
    | tar -xz -C /opt/llama-vulkan --strip-components=1
# route iroh : tunnel chiffré vers les appareils sans adresse publique (dumbpipe, n0-computer), empreinte vérifiée
ARG DUMBPIPE=v0.40.3
RUN set -e; m="$(uname -m)"; \
    case "$m" in \
      x86_64) h=c6677ab6fc621daa2e6f72a5c35673719455673a06e2c9fe6501c66dfdb5d445 ;; \
      aarch64) h=15d9a084538dddc92149716ea1f12af1b3911de2c312609b8eea2a732310f2ba ;; \
      *) echo "pas de dumbpipe pour $m"; exit 0 ;; \
    esac; \
    mkdir -p /opt/dumbpipe && curl -fsSL -o /tmp/dp.tgz "https://github.com/n0-computer/dumbpipe/releases/download/${DUMBPIPE}/dumbpipe-${DUMBPIPE}-linux-${m}.tar.gz" \
    && echo "$h  /tmp/dp.tgz" | sha256sum -c - && tar -xzf /tmp/dp.tgz -C /opt/dumbpipe ./dumbpipe && rm /tmp/dp.tgz
WORKDIR /app
COPY serveur/ ./serveur/
RUN pip install --no-cache-dir ./serveur
COPY --from=web /web/dist /opt/web
COPY --from=agent /agent/dist /opt/agents
COPY agent/install.sh /opt/agents/install.sh
COPY --from=dllama /sortie /opt/groupe
COPY --from=prima /sortie /opt/groupe
COPY --from=vulkan /sortie /opt/groupe
ENV EDGESLAB_DONNEES=/donnees EDGESLAB_WEB=/opt/web EDGESLAB_AGENTS=/opt/agents EDGESLAB_OUTILS_MEDIA=/opt/outils-media \
    EDGESLAB_OUTILS_LLAMA=/opt/llama EDGESLAB_LLAMA_VULKAN=/opt/llama-vulkan EDGESLAB_LLAMA_VERSION=${LLAMA} EDGESLAB_SUPPORT_TELECHARGER=1 EDGESLAB_PORT=8484 \
    HOME=/tmp PYTHONDONTWRITEBYTECODE=1
# EdgesLab ne tourne jamais en root : un utilisateur sans droits (uid 1000, celui de la
# plupart des PC Linux à un seul utilisateur), propriétaire du seul dossier où il écrit.
RUN useradd --uid 1000 --user-group --no-create-home --shell /usr/sbin/nologin edgeslab \
    && mkdir -p /donnees && chown edgeslab:edgeslab /donnees
USER edgeslab
VOLUME /donnees
EXPOSE 8484
CMD ["edgeslab"]
