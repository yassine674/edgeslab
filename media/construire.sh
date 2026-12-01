#!/bin/sh
# Compile les outils de parole (whisper.cpp) et d'images (stable-diffusion.cpp) pour les edges.
# Les projets ne publient pas de binaires Linux ARM : on les compile ici, une fois par architecture,
# sous Debian bullseye (glibc 2.31, celle d'une Jetson sous Ubuntu 20.04), processeur seul :
#   - bibliothèque C++ intégrée (-static-libstdc++) et sans OpenMP : rien à installer sur l'appareil ;
#   - ARMv8.0 de base (Cortex-A57 de la Jetson Nano, A72 de la Pi 4, A76 de la Pi 5).
# Sortie : $SORTIE/outils-linux-<arch>.tar.gz avec whisper-cli et sd-cli.
# Long (environ 30 min par architecture sur 4 cœurs) : fait une seule fois sur GitHub
# (.github/workflows/outils.yml), le Dockerfile télécharge ensuite les archives.
set -eu
WHISPER=${WHISPER:-v1.9.6}
SD=${SD:-master-1163-0915ceb}
SORTIE=${SORTIE:-/sortie}
SRC=${SRC:-/src}
ARCHS=${ARCHS:-arm64 amd64}
mkdir -p "$SORTIE" "$SRC"
[ -d "$SRC/whisper.cpp" ] || git clone -q --depth 1 -b "$WHISPER" https://github.com/ggml-org/whisper.cpp "$SRC/whisper.cpp"
[ -d "$SRC/sd.cpp" ] || git clone -q --depth 1 --recurse-submodules --shallow-submodules -b "$SD" https://github.com/leejet/stable-diffusion.cpp "$SRC/sd.cpp"

COMMUN="-DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF
  -DCMAKE_EXE_LINKER_FLAGS=-static-libgcc\ -static-libstdc++"

for arch in $ARCHS; do
  if [ "$arch" = arm64 ]; then
    CROISE="-DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 -DCMAKE_C_COMPILER=aarch64-linux-gnu-gcc
      -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++ -DGGML_CPU_ARM_ARCH=armv8-a"
  else
    CROISE=""   # x86_64 : ggml active déjà AVX2 / FMA / F16C quand GGML_NATIVE est désactivé
  fi
  b="$SRC/build-$arch"
  eval cmake -S "$SRC/whisper.cpp" -B "$b/whisper" $COMMUN $CROISE -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF
  cmake --build "$b/whisper" -j"$(nproc)" --target whisper-cli
  eval cmake -S "$SRC/sd.cpp" -B "$b/sd" $COMMUN $CROISE -DSD_BUILD_SHARED_LIBS=OFF -DSD_WEBP=OFF -DSD_WEBM=OFF
  cmake --build "$b/sd" -j"$(nproc)" --target sd-cli
  mkdir -p "$b/paquet"
  cp "$b/whisper/bin/whisper-cli" "$b/sd/bin/sd-cli" "$b/paquet/"
  tar -czf "$SORTIE/outils-linux-$arch.tar.gz" -C "$b/paquet" whisper-cli sd-cli
done
ls -la "$SORTIE"
