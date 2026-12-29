# Atelier d'entraînement d'EdgesLab : PyTorch (processeur), MiniMind et la conversion GGUF de llama.cpp.
# Image à part pour ne pas alourdir celle d'EdgesLab (PyTorch seul pèse près de 1 Go).
# Construite par `docker compose up -d` (service « entrainement » de docker-compose.yml), une fois.
FROM python:3.12-slim

# PyTorch pour processeur seulement (pas de CUDA : le PC n'a pas de carte NVIDIA, et l'image resterait énorme)
RUN pip install --no-cache-dir torch==2.16.* --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir "transformers>=5,<6" "numpy>=2" safetensors sentencepiece protobuf jinja2

# MiniMind (jingyaogong/minimind, Apache-2.0) : modèle, LoRA, découpage des données, conversion vers transformers
ARG MINIMIND=6c774d858ac7069e89c45c9968420438df8d0bb8
ADD https://github.com/jingyaogong/minimind/archive/${MINIMIND}.tar.gz /tmp/minimind.tar.gz
RUN mkdir -p /opt/minimind && tar -xzf /tmp/minimind.tar.gz -C /opt/minimind --strip-components=1 \
      --wildcards '*/model' '*/scripts' '*/LICENSE' && rm /tmp/minimind.tar.gz

# conversion GGUF de llama.cpp, à la même version que le llama.cpp d'EdgesLab (Dockerfile principal, ARG LLAMA)
ARG LLAMA=b13743
ADD https://github.com/ggml-org/llama.cpp/archive/refs/tags/${LLAMA}.tar.gz /tmp/llama.tar.gz
RUN mkdir -p /opt/llama-conversion && tar -xzf /tmp/llama.tar.gz -C /opt/llama-conversion --strip-components=1 \
      --wildcards '*/convert_hf_to_gguf.py' '*/conversion' '*/gguf-py' '*/LICENSE' 2>/dev/null \
   || tar -xzf /tmp/llama.tar.gz -C /opt/llama-conversion --strip-components=1 --wildcards '*/convert_hf_to_gguf.py' '*/gguf-py' '*/LICENSE'; \
    pip install --no-cache-dir /opt/llama-conversion/gguf-py && rm /tmp/llama.tar.gz

COPY atelier.py /opt/atelier/atelier.py
ENV PYTHONUNBUFFERED=1 HF_HOME=/tmp/hf OMP_NUM_THREADS=6
WORKDIR /opt/atelier
CMD ["python", "atelier.py"]
