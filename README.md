# EdgesLab

Choisir, optimiser, faire tourner et mesurer des LLM **locaux** sur des **edge devices**
(Raspberry Pi, Jetson, autres cartes ARM, Mac), depuis un PC.

- **Le PC fait tout** : l'application, la gestion, le stockage des données, le téléchargement des
  modèles, la quantification et la mesure de qualité. Il tourne dans Docker, en arrière-plan.
- **Chaque edge n'a qu'un petit agent** (Go, un seul fichier d'environ 6 Mo, environ 10 Mo de RAM, aucun port ouvert),
  pour laisser la mémoire au modèle. Le moteur d'inférence est **llama.cpp**.

## Sur un appareil : ouvrir le menu de l'agent

À copier-coller sur la Jetson ou la Pi (il faut Internet sur l'appareil) :

```bash
curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh -o install.sh && bash install.sh
```

Le menu (flèches et Entrée) : voir l'état, afficher l'adresse, appairer avec le PC par un code,
Tailscale (installer, connecter, garder allumé, remettre à la demande, retirer), mettre à jour,
redémarrer, désinstaller. Pour ajouter l'appareil dans EdgesLab, gardez « Ajouter un appareil »
ouvert sur le PC : l'appareil est accepté tout seul.

## Ce que fait la première version

L'interface suit ce que l'on fait : utiliser un modèle, préparer, mesurer.

| Menu | Rôle |
|---|---|
| Accueil | État de chaque edge (en train de travailler, travail terminé, au repos, hors ligne), dernière discussion, tâches récentes |
| Discuter | Les discussions (dictée par micro, réponses en flux, mesures et diagnostic de chaque réponse, panneau en direct de l'appareil ; la réponse continue si l'onglet est fermé) et « Nouvelle discussion » : un modèle téléchargé, un appareil, réglages automatiques |
| Images | Créer une image sur un edge (stable-diffusion.cpp, SD-Turbo), mesures et galerie |
| Préparer · Modèles | *Mes modèles* (téléchargés sur le PC, et sur quels appareils), *Catalogue* (sélection pour les edges, recherche Hugging Face, fiche détaillée), *Choisir pour moi* (assistant) ; *Optimiser* un modèle pour un appareil : proposition selon l'objectif (équilibré, le plus rapide, moins de mémoire, moins d'énergie), avec les raisons, tout est modifiable, puis « Lancer la discussion » |
| Préparer · Appareils | Liste, fiche matériel détectée, moteur, modèles présents, santé et mesures en direct, estimation contre mesure, partage d'écran à la demande, ajout d'un appareil |
| Mesurer · Tests | Rapide, général, et 7 tests ciblés (contexte long, limite mémoire, chauffe, carte graphique, démarrage, énergie, quantification), en arrière-plan, avec leur diagnostic |
| Mesurer · Résultats | Meilleur résultat par appareil, comparaisons, estimation contre mesure, part du cache KV, contexte, chauffe, qualité contre vitesse, couches GPU, énergie ; rapport PDF |

Interface en français et en anglais, thème clair et sombre.

## Choisir un modèle

Page Modèles, « Quel modèle choisir ? » : on dit ce qu'on veut faire (discuter, rédiger et
résumer, écrire du code, raisonner, comprendre des images, chercher dans des documents), si on a
besoin du français, sa priorité (rapidité, qualité, économie) et la longueur des textes. EdgesLab
classe les modèles de la sélection pour chaque appareil (`serveur/edgeslab/assistant.py`) :

- usages et langues relevés dans les fiches officielles des modèles (`selection.json` : `usages`,
  `francais`, `source_langues`) ; les modèles qui ne parlent qu'anglais sont écartés si le français
  est demandé ;
- version, contexte et mémoire calculés comme dans Modèles > Optimiser ; les versions de moins de
  3,5 bits par poids ne passent que si rien d'autre ne tient, et c'est signalé ;
- vitesse mesurée si un test rapide ou général a déjà tourné sur l'appareil avec cette version,
  sinon estimée (≈) d'après la bande passante mémoire de la carte ;
- note : qualité (taille du modèle, compression) et vitesse pesées selon la priorité.

## Parole et images

- **Dictée** (bouton micro dans Discuter) : le PC enregistre la voix (WAV 16 kHz mono, fait par le
  navigateur), l'appareil la transcrit avec whisper.cpp, le texte arrive dans le message. Durée et
  rapport au temps réel affichés.
- **Images** (menu Images) : l'appareil crée une image 512 x 512 avec stable-diffusion.cpp et
  SD-Turbo, en 1 à 8 étapes ; temps par étape et mémoire maximale mesurés, images gardées sur le PC.
- Modèles (Paramètres > Modèles et stockage > Parole et images) : Whisper tiny, base et small (versions q5_1,
  31 à 181 Mio, multilingues) ; SD-Turbo q8_0 (1,9 Go, licence Stability AI Community, environ
  3 Go de mémoire libre nécessaires).
- Outils : whisper.cpp et stable-diffusion.cpp ne publient pas de binaire Linux ARM. EdgesLab les
  compile une fois sur GitHub (`media/construire.sh`, workflow `outils.yml`, tag `outils-*`) sous Debian bullseye (glibc 2.31, celle d'une
  Jetson sous Ubuntu 20.04), pour arm64 et amd64, processeur seul, sans OpenMP ni bibliothèque à
  installer. Le PC les envoie à l'appareil à la première utilisation et les essaie avant de les garder.

## Répartir un modèle sur plusieurs appareils

Modèles > Optimiser > « Répartir sur plusieurs appareils » : pour un modèle trop gros pour un seul
edge, d'autres edges du même réseau prêtent leur mémoire (mode RPC de llama.cpp,
`serveur/edgeslab/repartition.py`).

- L'appareil choisi est le principal (llama-server) ; chaque aide fait tourner `ggml-rpc-server`,
  livré avec llama.cpp, démarré et arrêté par le PC avec la discussion.
- Les couches sont réparties au prorata de la mémoire utilisable de chaque appareil : `-ngl` donne
  aux aides leurs couches, `-ts` les partage entre elles, le reste reste sur le principal avec les
  embeddings et la sortie. Le plan (couches et mémoire ≈ par appareil) est affiché avant de lancer.
- Une barre montre les couches de chaque appareil ; un curseur par frontière permet de s'écarter de la
  répartition recommandée (le trait pointillé), avec mémoire et verdict recalculés en direct. Un
  appareil qui dépasse sa mémoire bloque le lancement.
- Vitesse prédite : chaque token relit les poids de chaque appareil (bande passante × rendement), plus
  un aller-retour réseau par aide, mesuré par le principal lui-même vers l'adresse locale de l'aide.
  Si le réseau pèse plus de la moitié du temps par token, l'interface le dit.
- Même version de llama.cpp exigée sur tous les appareils (le protocole RPC change d'une version à
  l'autre). Le principal doit joindre l'aide sur une adresse du réseau local qu'elle annonce.
- Seul le découpage par couches (pipeline) est géré. Le parallélisme tensoriel (chaque couche coupée
  entre appareils) n'est pas implémenté : il impose une synchronisation par couche, trop coûteuse
  sur un réseau.
- Sécurité : le serveur RPC n'a pas de mot de passe. Il n'écoute que sur l'adresse réseau local de
  l'aide, sur un port tiré au hasard, et seulement pendant la discussion. Rien n'est ouvert sur le PC.
- Mesuré sur deux appareils simulés limités à 260 Mo de RAM chacun, avec un modèle de 291 Mo
  (Gemma 3 270M Q8_0) : 2,3 tokens/s sur un seul (swap, modèle relu depuis le disque),
  28,8 à 30,3 tokens/s réparti sur les deux.

## Groupes d'edges : répartir les requêtes

Appareils > « Groupes d'edges » : plusieurs edges qui portent chacun le modèle en entier forment un groupe
(`serveur/edgeslab/repartiteur.py`). À ne pas confondre avec « Répartir sur plusieurs appareils » ci-dessus, qui
coupe un seul modèle entre plusieurs edges.

- Dans Discuter, le groupe apparaît dans la liste des appareils. À chaque réponse, le PC choisit l'edge qui
  l'écrira : coût = requêtes déjà en cours sur l'edge, plus une si le modèle n'y est pas encore chargé ;
  à coût égal, le plus rapide gagne. Les edges hors ligne, trop petits pour le modèle ou aides d'un modèle
  découpé sont écartés.
- L'edge qui a répondu est affiché sur chaque réponse. Le sélecteur « Auto » en haut de la discussion permet
  d'en forcer un.
- Si l'edge choisi tombe avant le premier mot, la requête repart sur un autre edge du groupe ; une fois du texte
  affiché, l'erreur est montrée (on ne recommence pas une réponse à moitié écrite).
- Limite : la file est comptée par le PC. Les requêtes envoyées directement à un edge (depuis son interface
  locale) ne comptent pas. Seul le mode « répartir » existe ; le découpage se règle dans Modèles > Optimiser.

## Paramètres

Barre latérale, en bas à gauche : Paramètres. Cinq sections : Comptes et clés (Tailscale, Hugging Face, facultatif),
Apparence et langue, Réseau (politique de route par défaut ; chaque edge peut avoir la sienne), Modèles et stockage
(emplacements des données sur le PC, à changer avec `EDGESLAB_DONNEES`), À propos. Pas de compte utilisateur :
EdgesLab est une application locale et les clés ne servent qu'à débloquer des options.

## Intelligence : roofline, causes, dérives, auto-optimisation, explication

- **Roofline** (`serveur/edgeslab/roofline.py`) : en écriture, chaque token relit les poids (et le cache KV), donc la
  vitesse est bornée par la bande passante mémoire ; en lecture du prompt, c'est le calcul qui limite. La page de
  l'appareil (« Ce que le matériel permet ») montre le plafond, la mesure et la vitesse attendue. Le rendement de
  l'appareil est recalé à chaque réponse sur la médiane des dernières mesures saines (au moins 3 ; les réponses
  pendant un swap, un bridage ou sur un modèle réparti sont gardées mais ne comptent pas). Le plafond de calcul des
  cartes n'est pas connu : la lecture est comparée au meilleur débit déjà atteint par l'appareil.
- **Causes** (`diagnostic.causes`) : quand plusieurs constats se cumulent, la cause racine est mise en tête (mémoire
  pleine avant bridage, avant processeur occupé, avant « lent »), avec le gain attendu si on la corrige (vitesse
  attendue contre mesurée). Un modèle réparti dont le réseau prend plus de la moitié du temps par token a son
  propre constat.
- **Dérives** (`anomalies.py`) : si la médiane des 5 dernières réponses saines tombe sous 80 % de celle d'avant (même
  modèle, au moins 8 mesures d'avant), la santé de l'appareil le signale, avec la hausse de température s'il y en a une.
- **Auto-optimisation** (test « Auto-optimisation », `autoptimiseur.py`) : descente par coordonnées sur threads,
  micro-lot, type du cache KV et attention flash, 8 démarrages du moteur au plus, jamais au-delà de 85 % de la
  mémoire estimée, candidats qui font déborder la mémoire écartés. Critère : durée d'une réponse type (lire 300
  tokens, en écrire 64). Il recommande ; le bouton « Appliquer ces réglages » (page du résultat) les garde pour ce
  modèle sur cet appareil : ils servent aux lancements suivants, passent avant la proposition automatique mais pas
  avant un réglage imposé par la demande, et « Retirer » les efface. Les tests de mesure repartent toujours de la
  proposition de base.
- **Explication** (`explication.py`, bouton « Expliquer avec le modèle de l'edge ») : le modèle déjà chargé sur
  l'edge reçoit uniquement le diagnostic et rédige 4 phrases au plus ; il n'ajoute ni cause, ni chiffre, ni action.
  Il ne charge rien : sans modèle chargé ou appareil occupé, la demande est refusée. Une consigne n'est pas une
  garantie : l'application relit donc le texte, signale tout nombre absent du diagnostic, et montre exactement ce qui
  a été donné au modèle.
- **Énergie** (`agent/energie.go`) : l'agent lit la puissance là où une source existe et envoie son nom avec chaque
  mesure, car elles ne mesurent pas la même chose : `carte` (Jetson, tegrastats : la carte entière), `capteur` (hwmon
  `power1_*`), `pmic` (Raspberry Pi 5, `vcgencmd pmic_read_adc` : somme tension x courant des rails, sans les pertes
  de l'alimentation ni l'USB), `rapl` (PC x86, `/sys/class/powercap` : le processeur seul, et seulement si le noyau le
  laisse lire ; PowerJoular lit ce même compteur). Avec RAPL, la puissance du moteur est estimée comme
  PowerJoular : puissance du processeur x part du temps processeur du moteur (`joules_par_token_moteur`). Raspberry Pi
  3 et 4, ou RAPL réservé à root : pas de mesure, l'application le dit. Ne comparez des joules par token qu'entre
  appareils de même source. Non essayé sur un vrai Pi 5 ni sur un PC avec RAPL lisible : seuls l'analyse des sorties
  et le calcul de la variation du compteur sont testés.

## Diagnostic : ce qui freine un appareil

Après chaque réponse, chaque test, et en direct sur la page de l'appareil (« Santé de
l'appareil »), EdgesLab dit en clair ce qui le ralentit, avec la mesure qui le prouve et un
conseil (`serveur/edgeslab/diagnostic.py`) :

| Constat | Mesure utilisée |
|---|---|
| Mémoire pleine, le système utilise le swap | octets lus et écrits dans le swap par seconde (`/proc/vmstat`), pas la taille du swap : un vieux swap immobile ne freine rien |
| Le modèle ne tient plus en mémoire | lectures du modèle depuis la carte SD ou le disque (défauts de page majeurs de llama-server) |
| Mémoire sous pression | part du temps passé à attendre de la mémoire (PSI, noyaux récents) |
| Moteur arrêté faute de mémoire | llama-server tué par le système (SIGKILL non demandé, compteur `oom_kill`) |
| Bridage, alimentation trop faible | alertes de la Raspberry Pi (`vcgencmd get_throttled`), sinon chaleur au-delà de 80 °C avec une fréquence sous 80 % du maximum |
| Cœurs éteints, mode économie | cœurs actifs contre cœurs présents (mode basse consommation d'une Jetson), gouverneur `powersave` |
| Modèle pas entièrement sur la carte graphique | couches mises sur le GPU, lues dans le journal de llama.cpp |
| Un autre programme occupe le processeur | processeur total moins celui du moteur |
| Plus lent que prévu | écriture sous la moitié de la vitesse attendue, sans autre cause trouvée |

Essayé sur un appareil simulé (conteneur) : aucun constat sur un essai normal ; avec la RAM
limitée sous la taille du modèle, l'écriture tombe de 35,5 à 1,6 tokens/s et le diagnostic
trouve le swap et la relecture du modèle ; plus bas encore, le moteur est arrêté et l'erreur le dit.

## Comment l'optimisation est calculée

1. L'agent détecte le matériel : cœurs **physiques**, RAM disponible maintenant, carte graphique
   (CUDA, Vulkan), version de glibc, bureau graphique.
2. Le PC lit l'architecture du modèle dans l'en-tête du fichier GGUF (premier mégaoctet seulement)
   et compte le nombre exact de paramètres.
3. Il estime la mémoire : poids exacts du fichier, cache KV (cellules arrondies à 256, fenêtre
   glissante pour Gemma), tampon de sortie, tampon de calcul (masques d'attention, puis le plus
   gros moment entre attention et feed-forward), surcoût du moteur. Formules recalées sur
   21 chargements réels de llama.cpp : moins de 3 % d'écart par tampon
   (`serveur/tests/donnees/calibrage_b12852.json`).
4. Il essaie toutes les combinaisons raisonnables (version, type du cache KV, contexte, micro-lot),
   garde celles qui tiennent, puis choisit selon l'objectif.
5. Il mesure ensuite sur l'appareil : mémoire réellement prise, et tampons que llama.cpp dit
   avoir réservés. Le surcoût du moteur (processus, tokenizer, pilote GPU) est ensuite recalé
   pour chaque appareil à partir de ses propres mesures.

Si aucune version publiée ne convient, le PC peut **fabriquer** la version manquante
(`llama-quantize`). Il **mesure la qualité** de chaque version (`llama-perplexity`) : tout le
travail lourd se fait sur le PC.

## Lancer sur le PC

```bash
docker compose up -d --build      # première fois : quelques minutes
# puis ouvrir http://localhost:8484
```

Les données (base SQLite, modèles, moteurs, clé SSH du PC) sont dans `./donnees`.

Le conteneur est enfermé : il tourne avec un utilisateur sans droits (uid 1000), sans aucun
privilège Linux (`cap_drop: ALL`, `no-new-privileges`), avec un système en lecture seule ; seul
`./donnees` est modifiable. Si `./donnees` a été créé par une ancienne version (en root), le
rendre une fois à votre utilisateur :

```bash
sudo chown -R 1000:1000 donnees
```

## Application de bureau

`bureau/` contient l'application de bureau (Tauri). À l'ouverture, elle démarre le serveur
(`docker compose up -d`) et affiche l'interface dans sa propre fenêtre ; à la fermeture, elle
l'arrête (`docker compose stop`). Si une tâche tourne encore, elle propose : continuer en
arrière-plan (le serveur reste allumé), arrêter quand même, ou attendre la fin. EdgesLab ne
démarre donc plus tout seul avec le PC (`restart: "no"`).

Construire le paquet (rien à installer sur le PC, tout se fait dans Docker) :

```bash
cd bureau
docker build -f Dockerfile.construction -t edgeslab-bureau-construction .
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/src -v edgeslab-cargo:/cargo edgeslab-bureau-construction
sudo apt install ./src-tauri/target/release/bundle/deb/EdgesLab_*_amd64.deb
```

EdgesLab apparaît ensuite dans le menu des applications. Le dossier du projet est trouvé tout
seul (ou demandé une fois, puis retenu dans `~/.config/edgeslab/bureau.json`).

## Comment le PC parle aux appareils

**C'est le PC qui appelle les appareils, par SSH** (le port 22 qu'ils ont déjà), comme un
`ssh jetson@…`. **Aucun port n'est ouvert sur le PC** : l'interface (8484) n'écoute que sur le PC
lui-même (`localhost`), et rien n'est à régler dans son pare-feu.

```
PC (EdgesLab)  ──SSH, port 22──▶  appareil : sshd ──▶ agent ──▶ llama.cpp
 aucun port ouvert                  port déjà ouvert
```

- **Le PC a sa clé SSH** (`donnees/ssh/`, créée au premier lancement).
- **Le PC reconnaît chaque appareil** à l'empreinte de sa clé d'hôte SSH, acceptée une fois à
  l'ajout, puis exigée à chaque connexion : une autre machine à la même adresse est refusée.
- **Sur l'appareil, la clé du PC est bridée** dans `~/.ssh/authorized_keys` : `restrict` (pas de
  terminal, pas de transfert), `command="…/edgeslab-agent ssh"` (seul l'agent démarre, avec une
  liste fermée de demandes), `permitopen` vers le seul serveur d'écran local.
- **L'agent n'écoute sur aucun port** : son service écoute sur une socket Unix (un fichier lisible
  par son utilisateur seul). Le PC y arrive à travers SSH.
- **Dans la connexion SSH passent** : les mesures (1 par seconde), les ordres (démarrer
  llama.cpp, générer), les modèles et le moteur (poussés par le PC, reprise si coupure), le
  partage d'écran (transfert de port SSH, seulement pendant que le panneau est ouvert).
- **Coupure** : le PC se reconnecte tout seul. Si l'appareil a changé d'adresse, il le retrouve
  par son nom mDNS (`nano.local`) ; l'empreinte garantit que c'est le même.
- **Mise à jour** : si l'agent d'un appareil est plus ancien que celui du PC, le PC envoie le
  nouveau à la connexion ; il est essayé avant de remplacer l'ancien.

## Routes : plusieurs chemins vers un appareil

Un appareil n'a pas un chemin, mais plusieurs, et EdgesLab choisit le meilleur. La liaison SSH est la
même sur toutes les routes (même clé du PC, même empreinte d'hôte vérifiée) : seul le chemin change.

| Route | Chemin | Exposition |
|---|---|---|
| Réseau local | le PC joint une adresse locale de l'appareil | rien d'ouvert |
| À travers un appareil | un autre appareil déjà joint voit la cible (ex. la Jetson en RJ45 sur la Pi) | par un autre appareil |
| Tailscale | SSH par le tailnet (adresse 100.x), si Tailscale est installé des deux côtés (option) | sans adresse publique |
| iroh | tunnel chiffré (dumbpipe), sans port ouvert ni adresse publique | sans adresse publique |
| Accueil du PC | l'appareil appelle l'accueil publié par Tailscale Funnel : sert à l'appairage, puis de **secours seulement** (jamais choisi à la main, quitté dès qu'une autre route répond) | adresse publique |

- **Aucune configuration de montage** : chaque appareil joint teste les adresses locales que les autres annoncent
  (`sonder`, une connexion TCP chacune, aucun balayage). S'il en voit une, il devient un relais possible.
- **Choix** (fiche de l'appareil > Connexion) : *Automatique* (la plus rapide, la moins exposée à égalité à 20 %),
  *La plus rapide*, *La plus sûre* (la moins exposée), ou une route forcée. Chaque route montre sa latence, son
  débit (bouton « Débit »), son niveau d'exposition et, si elle est en panne, la raison.
- **Bascule** : toutes les 30 s le PC mesure les routes ; il ne change que pour un vrai gain (60 % du coût) ou si
  la route utilisée tombe, et revient à la meilleure dès qu'elle remarche. Les derniers changements sont notés.
- **iroh** : l'agent télécharge tout seul `dumbpipe` (version fixée, empreinte SHA-256 vérifiée) s'il a Internet, le lance
  vers son SSH local et annonce un ticket au PC. Le PC lance son propre `dumbpipe` (inclus dans l'image Docker) et se
  connecte à travers : même SSH, même clé, même empreinte vérifiée. Les deux bouts se trouvent par leur identité ; si
  aucun chemin direct n'existe, le trafic (chiffré de bout en bout) passe par les relais publics du projet iroh.
- **Sécurité** : une autre machine à une adresse apprise présente une autre empreinte SSH : la route est écartée,
  jamais utilisée. Un relais ne passe jamais par la cible elle-même.
- **Banc d'essai** : `banc/lancer.sh` monte PC, Pi et Jetson simulés dans Docker (la Jetson n'est branchée que sur
  la Pi) avec les vrais agents et rejoue la découverte, la liaison à travers le relais et les mesures.

## Groupe : un modèle découpé entre plusieurs edges

Page « Groupe » : choisissez au moins deux appareils en ligne qui se voient sur un réseau local ; EdgesLab liste les
modèles que le groupe peut faire tourner (« seulement en groupe » : trop gros pour le principal seul), montre les couches
et la mémoire de chacun, puis lance la discussion (mode RPC de llama.cpp). La Jetson Nano (moteur b5050 sans RPC) reçoit
au premier lancement un « moteur de groupe » (même version que le PC, processeur seul, compilé par le Dockerfile) ; hors
groupe, elle garde son moteur GPU. Chaque token traverse le réseau : un groupe permet un plus gros modèle, pas une
réponse plus rapide.

## Comptes et clés (facultatif)

Page « Comptes et clés » : chaque personne y saisit SES clés, qui débloquent des options. Sans clé, tout le reste marche.
Les clés restent dans la base du PC et ne sont jamais renvoyées au navigateur (4 derniers caractères seulement).

- **Tailscale** (jeton d'API `tskey-api-…`) : liste des appareils du tailnet rapprochés des edges, et clé d'ajout à usage
  unique (1 h) pour un edge. La route « Tailscale » apparaît toute seule quand un edge annonce son adresse 100.x.
- **Hugging Face** (`hf_…`) : modèles à accès restreint et limites de téléchargement plus larges (remplace la variable `HF_TOKEN`).

Tailscale sur un edge est une **option du script d'installation**, jamais lancée par défaut (il occupe de la mémoire) :
`install.sh --tailscale [--cle-tailscale <clé>]`. L'agent détecte ensuite Tailscale tout seul. Une fois l'appareil dans le tailnet, le
script **éteint** le service Tailscale (il garde l'installation et la connexion) et autorise l'agent à le rallumer, rien
d'autre (règle sudo `/etc/sudoers.d/edgeslab-tailscale` : `systemctl start|stop tailscaled`). EdgesLab l'allume quand
« Tailscale » est la route choisie (ou quand toutes les autres routes ont échoué, en secours) et l'éteint dès qu'une autre
route prend le relais. Pour le laisser allumé en permanence : `--tailscale-toujours`. Limite : pour le rallumer, il faut
un lien déjà ouvert avec l'appareil (par une autre route). Funnel (adresse publique de
l'accueil) reste à la charge de l'utilisateur : son propre Funnel ou son propre domaine.

Sur la fiche de l'appareil (Connexion), un bouton **Allumer Tailscale / Éteindre** apparaît dès que Tailscale y est
installé : allumé à la main, il reste allumé jusqu'à ce qu'on l'éteigne.

Un téléchargement coupé par le réseau reprend tout seul là où il s'est arrêté ; s'il échoue quand même, il reste dans
Mes modèles sous « Interrompus » avec un bouton **Reprendre**.

## Interface de l'edge

Chaque agent sert un petit site web (embarqué dans le binaire) pour voir et mener des discussions avec le modèle qui
tourne sur l'appareil, **même quand le PC est éteint** :

- l'appareil garde une copie de ses discussions (`~/.local/share/edgeslab/discussions/`, un fichier JSON chacune) : celles
  menées depuis EdgesLab y sont recopiées au passage, celles menées depuis l'interface de l'edge y sont écrites ;
- elle n'écoute que `127.0.0.1:7865` (devant l'appareil, ou par SSH) ; l'accès depuis le réseau local est un réglage par
  appareil (fiche de l'appareil > « Accessible depuis le réseau local »), éteint par défaut ; le nom d'hôte et l'origine de
  chaque requête sont vérifiés ;
- depuis EdgesLab, le bouton « Ouvrir » (fiche de l'appareil) la montre à travers la liaison déjà établie (SSH, quelle que
  soit la route : réseau local, relais, iroh) : aucun port n'est ouvert sur l'appareil ;
- pour envoyer un message, un modèle doit être chargé sur l'appareil (EdgesLab le démarre) ; sans modèle, l'interface
  affiche les discussions mais refuse l'envoi avec un message clair ;
- **charger un modèle depuis l'edge** : la liste « Modèles sur cet appareil » propose Charger / Arrêter, PC éteint. Le
  navigateur ne choisit qu'un modèle déjà présent ; les arguments sont ceux du dernier lancement réussi par EdgesLab
  (`derniers_lancements.json`), jamais ceux du navigateur. Un modèle qu'EdgesLab n'a jamais lancé ici, ou réparti sur
  plusieurs appareils, ne peut pas être lancé d'ici. Refusé tant qu'EdgesLab utilise l'appareil ou qu'une réponse est
  en cours ;
- **requêtes locales** : l'agent compte celles de l'interface de l'edge (`requetes_locales` dans ses mesures) ; le PC
  les ajoute à la file de l'appareil quand il répartit les requêtes d'un groupe ;
- **mode kiosque** : `edgeslab-agent kiosque activer` (ou `--kiosque` à l'installation) écrit un démarrage automatique
  de session qui ouvre l'interface en plein écran (chromium, google-chrome ou firefox, sans droit root, toujours
  via 127.0.0.1) ; `desactiver` le retire. La page `/?kiosque=1` agrandit le texte et les boutons pour un écran
  tactile. Non essayé sur un vrai écran.

## Ajouter un appareil

Il faut que SSH soit actif sur l'appareil (c'est le cas par défaut sur une Jetson ; sur une
Raspberry Pi, il s'active à l'installation du système ou avec `sudo systemctl enable --now ssh`).

**Depuis n'importe où, avec une seule commande** (l'appareil a besoin d'Internet, le PC publie son accueil) :

1. Sur le PC, une fois : `sudo tailscale funnel --bg 8485`, puis, dans **Ajouter un appareil > Commande**,
   collez l'adresse https. Copiez la ligne `LIEN_ACCUEIL="…"` dans `agent/install.sh` et publiez le script.
2. Laissez la page **Ajouter un appareil** ouverte (sinon la porte d'inscription est fermée), puis sur l'appareil :
   `curl -fsSL https://raw.githubusercontent.com/yassine674/edgeslab/master/agent/install.sh | bash`
3. L'appareil apparaît sur le radar, en attente, avec le même code que dans son terminal : **Accepter**.

Le lien est long et secret ; s'il fuit, **Générer un nouveau lien**. Les modèles sont téléchargés par
l'appareil lui-même depuis Hugging Face s'il a Internet, sinon le PC les envoie par SSH. Appareil hors ligne :
**Diagnostiquer la connexion** sur sa page.

**Avec un code d'appairage** (le plus simple, l'appareil a besoin d'Internet) :

1. Sur l'appareil : `curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash -s -- --installer`
   (agent déjà installé : `~/.local/bin/edgeslab-agent appairer`). Il affiche un code de 5
   caractères, valable 10 minutes, un seul essai.
2. Dans EdgesLab : **Appareils, Ajouter un appareil** : l'appareil trouvé sur le réseau local est
   proposé (sinon tapez son adresse), saisissez le code, **Appairer**, puis choisissez le moteur.

Le code ne circule jamais : les deux côtés le prouvent par SPAKE2, puis échangent, chiffrés, la clé
d'hôte SSH de l'appareil et la clé publique du PC. Pendant ces 10 minutes seulement, l'appareil
écoute sur le port 47120 ; rien n'est ouvert sur le PC. La suite passe par SSH. La recherche couvre
le réseau /24 du PC (et les adresses annoncées en mDNS).

**Depuis EdgesLab avec le mot de passe** (sans Internet sur l'appareil) : **Appareils, Ajouter un
appareil**, puis, dans l'ordre :

1. **Où est l'appareil** : choisi dans la liste des machines qui s'annoncent sur le réseau (mDNS),
   ou adresse tapée. Option : branché derrière un autre appareil (une Jetson sur le port Ethernet
   d'une Raspberry Pi) ; le PC passe alors par lui, qui n'autorise que le SSH de cette adresse.
2. **Est-ce bien lui** : EdgesLab affiche l'empreinte SSH de l'appareil (à comparer avec
   `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` sur l'appareil), puis demande l'utilisateur
   et le mot de passe. **Le mot de passe ne sert qu'une fois et n'est jamais enregistré.**
3. **Matériel détecté et moteur d'inférence** : le PC copie l'agent, qui détecte la carte, le
   processeur et ses instructions, la RAM, le système (glibc), le GPU (CUDA, Vulkan) et un
   llama.cpp déjà présent. EdgesLab liste les moteurs possibles (processeur, Vulkan, CUDA, Metal,
   ou le llama.cpp de l'appareil), dit pourquoi un moteur est impossible (glibc trop ancienne,
   CUDA trop ancien...) et recommande le plus rapide. Le choix reste modifiable. Pour les Jetson à
   CUDA 10.2 (Nano, TX1, TX2 sous JetPack 4), EdgesLab propose une version de llama.cpp compilée
   exprès pour leur GPU (b5050, par [kreier](https://github.com/kreier/llama.cpp-jetson), licence MIT),
   installée dans le dossier d'EdgesLab sans rien toucher au système.
4. **Installation** : clé du PC déposée (bridée), service de l'agent, connexion vérifiée avec la
   seule clé, puis le moteur est envoyé et **essayé sur l'appareil** (`llama-server --version` et
   `--list-devices`). S'il ne démarre pas, EdgesLab explique pourquoi en clair et donne la
   commande à taper (par exemple `sudo apt install libgomp1`).

Le moteur se change plus tard depuis la page de l'appareil (« Changer de moteur »).

**Depuis l'appareil** (il lui faut Internet) : la commande est affichée dans EdgesLab, sous
« Autre façon », avec la clé du PC :

```bash
curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash -s -- --cle-pc '<clé du PC>'
```

Le script installe l'agent, vérifie que SSH est actif (et propose de l'activer, seulement avec votre
accord), autorise la clé du PC (bridée), puis affiche l'adresse, l'utilisateur et l'empreinte à
donner à EdgesLab ; l'ajout se fait alors sans mot de passe. Sans argument, un menu s'ouvre : état,
adresse pour EdgesLab, mise à jour, redémarrage, désinstallation (qui retire aussi la clé du PC).
Options : `--installer`, `--etat`, `--adresse`, `--mettre-a-jour`, `--redemarrer`,
`--desinstaller`, `--cle-pc`, `--oui` (voir `--aide`).

Retirer un appareil dans EdgesLab efface aussi la clé du PC sur l'appareil.

### Les edges sans Internet

Un edge n'a **pas besoin d'Internet** : il suffit que le PC puisse le joindre en SSH. Le PC lui
envoie l'agent, les modèles (depuis son stock) et le moteur llama.cpp. Seul le PC a besoin
d'Internet, et seulement pour chercher et télécharger de nouveaux modèles ou moteurs.

### Publier l'agent sur GitHub

À chaque version, GitHub compile l'agent pour chaque type d'appareil et le publie
(`.github/workflows/agent.yml`) :

```bash
git tag v1.6.0 && git push origin v1.6.0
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

- Route iroh (tunnel sans adresse publique) : voir `FEUILLE_DE_ROUTE.md`.

## Radar : détection simple, profonde et à travers les appareils connectés

- **Clic sur le PC** au centre du radar : balayage simple (appareils EdgesLab à appairer, machines SSH).
- **Double clic** : balayage profond (10 ports, plus tout ce que la table ARP du PC connaît : téléphones, téléviseurs...).
  Le fabricant est reconnu pour Raspberry Pi et NVIDIA ; une adresse MAC aléatoire est signalée comme téléphone ou
  portable probable (liste courte, pas une base complète).
- **Relais** : chaque appareil déjà connecté balaie ses propres réseaux (commande `radar` de l'agent) et le PC fusionne.
  Une Raspberry Pi branchée en RJ45 sur la Jetson apparaît ainsi, « vue par Jetson ». **Ajouter** ou **Appairer** passe
  alors par la Jetson (tunnel ouvert par le relais), la route « via Jetson » est créée, et le moteur de routes bascule
  tout seul vers une route meilleure (directe, iroh, Tailscale) dès qu'elle fonctionne.
- Un relais qui ne peut pas balayer est signalé sous le radar. API : `GET /api/radar?profond=true`.
- **Une ligne par appareil** (`serveur/edgeslab/classement.py`) : un même edge vu par son adresse locale, son adresse
  Tailscale (100.x) et à travers un relais est réuni (même adresse MAC, même nom, ou adresse d'un appareil déjà ajouté),
  avec toutes ses routes en puces. `GET /api/radar` renvoie `appareils` (fusionnés) en plus des `hotes` bruts.
- **Noms** : annonces mDNS (ordinateurs, téléphones, imprimantes, téléviseurs), DNS inverse, NetBIOS ; sans nom, le
  fabricant (base `donnees/oui.tsv`, générée par `serveur/scripts/generer_oui.py` depuis la base IEEE).
- **Classement** : edges, serveurs et cartes Linux, ordinateurs, réseau et autres, téléphones (repliés). Le nom prime sur
  l'adresse MAC aléatoire : un « MacBook Air » n'est plus pris pour un téléphone.
- Un relais lent (plus de 15 s en simple, 45 s en profond) est signalé mais ne bloque plus le PC ; en cas d'erreur du
  scan, la liste précédente est conservée.

## Raisonnement visible, Chercher pour mon besoin, Discuter généraliste (2026-12-07)

- **Raisonnement visible** : un workflow d'étapes en haut (encadrées en vert une fois passées), les remarques en bas. Même composant
  (`web/src/components/Raisonnement.tsx`) pour l'auto-optimisation (Tests), la vérification de l'empreinte SSH (Ajouter un
  appareil), le bouton **Analyser** (page Appareil, `GET /api/appareils/{id}/analyse`) et la recherche de modèles.
  Les lignes viennent des mesures réelles, jamais d'un texte écrit en dur.
- **Page Appareil** : mesures en direct, puis le panneau Connexion (routes, mesures, adresse, utilisateur, empreinte), puis une rangée de boutons.
- **Radar** : 2 clics sur le PC = scan du réseau (et des edges relais) ; 3 clics = scan **ultime** (ping, UDP pour remplir l'ARP,
  SSDP, NetBIOS, relais, vérification de Funnel avec avertissement), faisceau rouge. Un seul clic ne fait rien.
  Si le Wi-Fi isole les appareils entre eux (école), le PC ne peut pas les voir : l'application le signale.
- **Chercher pour mon besoin** (Modèles > Choisir pour moi) : `POST /api/guide`. Cherche sur Hugging Face au moment de la demande, pour
  l'appareil choisi (RAM réelle), complète avec la sélection de l'application (marche hors ligne), classe selon le curseur
  Intelligence / Équilibré / Rapidité. Une phrase libre (« résumer des PDF en français, rapide ») remplit les critères par mots-clés et
  montre ce qui a été compris. Voix vers voix : « pas encore disponible ».
- **Discuter** accepte aussi un modèle d'images (SD-Turbo) : le message est la description, la réponse est l'image. La page Images
  n'existe plus (l'ancienne adresse renvoie vers Discuter). Whisper et SD-Turbo se téléchargent dans Paramètres > Modèles et stockage.
- **Barre hors ligne** en haut quand le navigateur perd Internet ; la barre latérale n'affiche plus la version ni l'état du serveur.
