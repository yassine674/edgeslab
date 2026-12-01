# met à jour la sélection "Recommandés pour les edges" (edgeslab/donnees/selection.json) :
# pour chaque dépôt choisi à la main, relève sur Hugging Face les tailles exactes des versions
# et l'architecture (en-tête GGUF). À relancer quand on change la liste.
#   python scripts/maj_selection.py
import asyncio
import json
from pathlib import Path

from edgeslab.catalogue import Catalogue, ErreurCatalogue

SORTIE = Path(__file__).resolve().parents[1] / "edgeslab" / "donnees" / "selection.json"

# (dépôt, catégorie, nom affiché, description FR, description EN)
CHOIX = [
    ("ggml-org/gemma-3-270m-it-GGUF", "texte", "Gemma 3 270M",
     "Le plus petit Gemma 3 : tient sur n'importe quelle carte, réponses simples.",
     "The smallest Gemma 3: fits on any board, simple answers."),
    ("Qwen/Qwen2.5-0.5B-Instruct-GGUF", "texte", "Qwen2.5 0.5B",
     "Très petit modèle multilingue, bon point de départ pour une Raspberry Pi.",
     "Very small multilingual model, a good starting point for a Raspberry Pi."),
    ("unsloth/Qwen3-0.6B-GGUF", "texte", "Qwen3 0.6B",
     "Qwen3 en version minuscule, avec un mode raisonnement.",
     "Tiny Qwen3 with a reasoning mode."),
    ("ggml-org/gemma-3-1b-it-GGUF", "texte", "Gemma 3 1B",
     "Gemma 3 en 1 milliard de paramètres : bon équilibre taille et qualité.",
     "Gemma 3 at 1 billion parameters: a good size/quality balance."),
    ("bartowski/Llama-3.2-1B-Instruct-GGUF", "texte", "Llama 3.2 1B",
     "Le petit Llama de Meta, pensé pour les appareils embarqués.",
     "Meta's small Llama, designed for on-device use."),
    ("Qwen/Qwen2.5-1.5B-Instruct-GGUF", "texte", "Qwen2.5 1.5B",
     "Plus capable que le 0.5B, reste léger : adapté à une Jetson ou une Pi 4/5.",
     "More capable than 0.5B and still light: suits a Jetson or a Pi 4/5."),
    ("unsloth/Qwen3-1.7B-GGUF", "texte", "Qwen3 1.7B",
     "Qwen3 de taille moyenne pour l'edge, avec raisonnement.",
     "Mid-size Qwen3 for the edge, with reasoning."),
    ("bartowski/SmolLM2-1.7B-Instruct-GGUF", "texte", "SmolLM2 1.7B",
     "Modèle compact de Hugging Face, entraîné pour les petits appareils.",
     "Compact Hugging Face model trained for small devices."),
    ("bartowski/Llama-3.2-3B-Instruct-GGUF", "texte", "Llama 3.2 3B",
     "Le Llama 3B : nettement meilleur, demande environ 2 Go en Q4.",
     "The 3B Llama: clearly better, needs about 2 GB at Q4."),
    ("Qwen/Qwen2.5-3B-Instruct-GGUF", "texte", "Qwen2.5 3B",
     "Très bon modèle généraliste de 3 milliards de paramètres.",
     "A strong 3-billion-parameter general model."),
    ("unsloth/Qwen3-4B-GGUF", "texte", "Qwen3 4B",
     "Le plus capable de la sélection ; pour une Jetson ou une carte de 8 Go.",
     "The most capable in the selection; for a Jetson or an 8 GB board."),
    ("ggml-org/SmolVLM-256M-Instruct-GGUF", "image", "SmolVLM 256M",
     "Comprend les images avec seulement 256 millions de paramètres.",
     "Understands images with only 256 million parameters."),
    ("ggml-org/SmolVLM-500M-Instruct-GGUF", "image", "SmolVLM 500M",
     "Description d'images et questions sur une photo, très léger.",
     "Image description and visual questions, very light."),
    ("ggml-org/SmolVLM2-2.2B-Instruct-GGUF", "image", "SmolVLM2 2.2B",
     "Compréhension d'image plus fine, pour une Jetson.",
     "Finer image understanding, for a Jetson."),
    ("ggml-org/Qwen2.5-VL-3B-Instruct-GGUF", "image", "Qwen2.5-VL 3B",
     "Lit le texte dans les images, décrit des scènes complexes.",
     "Reads text in images, describes complex scenes."),
    ("ggml-org/gemma-3-4b-it-GGUF", "image", "Gemma 3 4B",
     "Gemma 3 avec la vision : texte et images dans le même modèle.",
     "Gemma 3 with vision: text and images in one model."),
    ("ggml-org/embeddinggemma-300M-GGUF", "embeddings", "EmbeddingGemma 300M",
     "Transforme un texte en vecteur pour la recherche de documents, multilingue.",
     "Turns text into vectors for document search, multilingual."),
    ("nomic-ai/nomic-embed-text-v1.5-GGUF", "embeddings", "Nomic Embed v1.5",
     "Embeddings anglais reconnus, très petits.",
     "Well-known English embeddings, very small."),
    ("Qwen/Qwen3-Embedding-0.6B-GGUF", "embeddings", "Qwen3 Embedding 0.6B",
     "Embeddings multilingues de bonne qualité.",
     "Good-quality multilingual embeddings."),
]


async def main():
    cat = Catalogue()
    sortie = []
    # usages et langues : relevés à la main dans les fiches officielles des modèles, gardés tels quels
    gardes = {m["depot"]: {k: m[k] for k in ("usages", "francais", "source_langues") if k in m}
              for m in (json.loads(SORTIE.read_text()) if SORTIE.exists() else [])}
    for depot, categorie, nom, fr, en in CHOIX:
        try:
            f = await cat.fiche(depot)
        except ErreurCatalogue as e:
            print(f"  ignoré {depot} : {e}")
            continue
        a = f.get("architecture") or {}
        sortie.append({
            "depot": depot, "categorie": categorie, "nom": nom, "description": {"fr": fr, "en": en},
            "nb_param": a.get("nb_param"), "contexte_max": a.get("context_max"), "licence": f.get("licence"),
            "telechargements": f.get("telechargements"), "vision": f.get("vision"),
            "versions": [{"format": v["format"], "taille_octets": v["taille_octets"]} for v in f["versions"]],
            "architecture": a, **gardes.get(depot, {}),
        })
        print(f"  {nom:24} {len(f['versions'])} versions, {a.get('nb_param')} paramètres")
    SORTIE.write_text(json.dumps(sortie, ensure_ascii=False, indent=1))
    print(f"{len(sortie)} modèles -> {SORTIE}")
    await cat.fermer()


if __name__ == "__main__":
    asyncio.run(main())
