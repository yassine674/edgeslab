# EdgesLab

Choisir, optimiser, faire tourner et mesurer des LLM **locaux** sur des **edge devices**
(Raspberry Pi, Jetson, autres cartes ARM, Mac), depuis un PC.

- **Le PC fait tout** : l'application, la gestion, le stockage des données, le téléchargement des
  modèles, la quantification et la mesure de qualité. Il tourne dans Docker, en arrière-plan.
- **Chaque edge n'a qu'un petit agent** (Go, un seul fichier d'environ 6 Mo, environ 10 Mo de RAM),
  pour laisser la mémoire au modèle. Le moteur d'inférence est **llama.cpp**.

## Ce que fait la première version

| Écran | Rôle |
|---|---|
| Accueil | État de chaque edge (en train de travailler, travail terminé, au repos, hors ligne), dernière discussion, tâches récentes |
| Modèles | Sélection « Recommandés pour les edges », catégories (texte, compréhension d'image, embeddings), recherche Hugging Face, fiche détaillée (description du modèle d'origine, versions quantifiées, compatibilité pour chaque appareil) |
| Appareils | Liste, fiche matériel détectée, moteur, modèles présents, mesures en direct, historique, estimation contre mesure, partage d'écran à la demande, ajout d'un appareil |
| Exécuter | Proposition automatique des réglages selon l'objectif (équilibré, le plus rapide, moins de mémoire, moins d'énergie), avec les raisons ; tout est modifiable et recalculé en direct |
| Discussion | Réponses en flux, mesures de chaque réponse, panneau en direct de l'appareil ; la réponse continue si l'onglet est fermé |
| Tests | Rapide, général, et 7 tests ciblés (contexte long, limite mémoire, chauffe, carte graphique, démarrage, énergie, quantification), en arrière-plan |
| Tableau de bord | Simple (meilleur résultat par appareil, comparaisons) et Avancé (estimation contre mesure, part du cache KV, contexte, chauffe, qualité contre vitesse, couches GPU, énergie) |

Interface en français et en anglais, thème clair et sombre.

## Comment l'optimisation est calculée

1. L'agent détecte le matériel : cœurs **physiques**, RAM disponible maintenant, carte graphique
   (CUDA, Vulkan), version de glibc, bureau graphique.
2. Le PC lit l'architecture du modèle dans l'en-tête du fichier GGUF (premier mégaoctet seulement)
   et compte le nombre exact de paramètres.
3. Il estime la mémoire avec les formules de `llm_modelfit` : poids exacts du fichier, cache KV,
   plus ce que llama.cpp réserve (tampon de calcul, surcoût du moteur).
4. Il essaie toutes les combinaisons raisonnables (version, type du cache KV, contexte, micro-lot),
   garde celles qui tiennent, puis choisit selon l'objectif.
5. Il mesure ensuite sur l'appareil, et compare la mesure à l'estimation.

Si aucune version publiée ne convient, le PC peut **fabriquer** la version manquante
(`llama-quantize`). Il **mesure la qualité** de chaque version (`llama-perplexity`) : tout le
travail lourd se fait sur le PC.

## Lancer sur le PC

```bash
docker compose up -d --build      # première fois : quelques minutes
# puis ouvrir http://localhost:8484
```

Les données (base SQLite, modèles, moteurs) sont dans `./donnees`.

## Ajouter un appareil

Deux façons, avec le même script (`agent/install.sh`) :

**Depuis GitHub** (l'appareil a Internet) :

```bash
curl -fsSL https://raw.githubusercontent.com/yassine674/edgeslab/main/agent/install.sh | bash
```

Un menu s'ouvre : installer, changer l'adresse du PC, mettre à jour, voir l'état, redémarrer,
désinstaller (flèches et Entrée, ou numéros). Le script **trouve le PC tout seul** sur le réseau
local (diffusion UDP sur le port 8484). S'il n'y arrive pas, par exemple quand l'appareil est
derrière un téléphone ou un autre appareil, il demande l'adresse du PC. L'appareil apparaît
alors dans EdgesLab avec un code d'appairage à approuver.

**Depuis le PC** (l'appareil n'a pas besoin d'Internet) : dans EdgesLab, **Appareils, Ajouter
un appareil**, copiez la commande affichée. Elle contient l'adresse du PC et un jeton à usage
unique : l'appareil est approuvé tout seul.

```bash
curl -fsSL http://<adresse du PC>:8484/installer.sh | bash -s -- --jeton <jeton>
```

Sans menu, pour un script : `--installer`, `--changer-pc`, `--mettre-a-jour`, `--etat`,
`--redemarrer`, `--desinstaller`, avec `--pc http://<adresse>:8484` et `--oui` (voir `--aide`).

Si l'appareil change de réseau, l'agent retrouve le PC tout seul quand c'est possible ; sinon,
**Changer l'adresse du PC** dans le menu. Un appareil branché derrière un autre (une Jetson sur le
port Ethernet d'une Raspberry Pi) se connecte à travers lui. L'agent ne modifie ni le bureau ni le
réseau de l'appareil.

### Les edges sans Internet

Un edge n'a **pas besoin d'Internet** : il lui suffit de joindre le PC. Le PC lui envoie les
modèles (depuis son stock) et le moteur llama.cpp. Seul le PC a besoin d'Internet, et seulement
pour chercher et télécharger de nouveaux modèles sur Hugging Face.

### Publier l'agent sur GitHub

À chaque version, GitHub compile l'agent pour chaque type d'appareil et le publie
(`.github/workflows/agent.yml`) :

```bash
git tag v0.1.0 && git push origin v0.1.0
```

## Développement

```bash
# serveur
cd serveur && uv venv && uv pip install -e ".[dev]" && .venv/bin/python -m edgeslab
.venv/bin/python -m pytest          # tests des calculs
.venv/bin/python scripts/maj_selection.py   # met à jour la sélection depuis Hugging Face

# interface (proxy vers le serveur sur le port 8484)
cd web && npm install && npm run dev

# agent (compilé dans Docker, sans installer Go)
cd agent && docker run --rm -v "$PWD":/src -w /src golang:1.25-alpine \
  sh -c 'CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -o dist/edgeslab-agent-linux-arm64 .'
```

## Mesuré ou estimé

Les valeurs marquées « ≈ » sont **estimées**. Les autres sont **mesurées**.

Seules mesures faites pour l'instant, sur un agent de test placé sur le PC (i7-8650U, Qwen2.5 0.5B
Q4_K_M) : 11,2 tokens/s en écriture avec 4 threads, contre 3,5 avec 8 threads (hyperthreading).
L'agent occupe environ 9 à 13 Mo de RAM.

Aucune mesure n'a encore été faite sur la Raspberry Pi ni sur la Jetson.

## Plus tard (version avancée)

- Répartition d'un gros modèle sur plusieurs edges (mode RPC de llama.cpp).
- Assistant de choix de modèle.
- Diagnostic précis des problèmes.
- Parole (whisper.cpp) et génération d'images (stable-diffusion.cpp).
- Rapport PDF.
- Appareils hors du réseau local (Headscale).
