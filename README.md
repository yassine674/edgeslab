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

Les données (base SQLite, modèles, moteurs, certificat du PC) sont dans `./donnees`.

## Sécurité sur le réseau local

| Port | Qui | Ouvert à |
|---|---|---|
| 8484 TCP | l'interface web | ce PC seulement (`localhost`) |
| 8485 TCP | les agents des appareils, chiffré (TLS) | le réseau local |
| 8484 UDP | la découverte (« EDGESLAB ? ») | le réseau local |

- **L'interface n'est jamais visible depuis le réseau** : on l'ouvre sur le PC lui-même.
- **Le port des appareils ne sert que les adresses des agents** (`/api/agent/...` et le script
  d'installation) ; tout le reste répond 404.
- **L'appareil vérifie le PC** : au premier lancement, le PC crée son certificat (`donnees/tls/`).
  Chaque appareil retient l'empreinte de sa clé publique et refuse tout serveur qui en a une autre,
  avant d'envoyer quoi que ce soit (même principe que les empreintes SSH). La découverte UDP n'est
  qu'une indication : un faux PC qui répondrait ne passerait pas cette vérification.
- **Le PC vérifie l'appareil** : chaque appareil a sa propre clé, acceptée seulement après
  approbation dans l'interface (ou avec un jeton d'installation à usage unique, valable 30 min).

Pare-feu du PC (ufw), si actif :

```bash
sudo ufw allow 8485/tcp
sudo ufw allow 8484/udp
```

## Ajouter un appareil

Deux façons, avec le même script (`agent/install.sh`) :

**Depuis GitHub** (l'appareil a Internet) :

```bash
curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash
```

Un menu s'ouvre : installer, changer l'adresse du PC, mettre à jour, voir l'état, redémarrer,
désinstaller (flèches et Entrée, ou numéros). Le script **trouve le PC tout seul** sur le réseau
local (diffusion UDP sur le port 8484). S'il n'y arrive pas, par exemple quand l'appareil est
derrière un téléphone ou un autre appareil, il demande l'adresse du PC. Il affiche ensuite
**l'empreinte du PC** : n'acceptez que si elle est identique à celle de EdgesLab, **Appareils,
Ajouter un appareil**. L'appareil apparaît alors dans EdgesLab avec un code d'appairage à approuver.

**Depuis le PC** (l'appareil n'a pas besoin d'Internet) : dans EdgesLab, **Appareils, Ajouter
un appareil**, copiez la commande affichée. Elle contient l'adresse du PC, son empreinte et un
jeton à usage unique : rien à vérifier à la main, l'appareil est approuvé tout seul.

```bash
curl -fsSLk --pinnedpubkey 'sha256//<empreinte>' https://<adresse du PC>:8485/installer.sh | bash -s -- --jeton <jeton>
```

(`-k` parce que le certificat du PC n'est signé par aucune autorité ; `--pinnedpubkey` fait la
vraie vérification : curl refuse tout autre serveur.)

Sans menu, pour un script : `--installer`, `--changer-pc`, `--mettre-a-jour`, `--etat`,
`--redemarrer`, `--desinstaller`, avec `--pc <adresse du PC>`, `--empreinte sha256//...` et `--oui`
(voir `--aide`). L'empreinte n'est jamais acceptée d'office, même avec `--oui`.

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
git tag v0.2.0 && git push origin v0.2.0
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
