# EdgesLab : feuille de route

Fichier de suivi du projet : ce qui est fait, ce qui est promis, ce qu'on ne fait pas, et les
remarques. À relire au début de chaque session de travail et à mettre à jour à chaque étape.
Dernière mise à jour : 2026-12-06. **Version 1.6.0 : routes multiples (banc d'essai réseau, fenêtre Connexion). Version 1.5.0 : « Ajouter un appareil » refait (radar, lien d'accueil secret, commande GitHub, téléchargement direct des modèles, diagnostic de connexion).**

## Version 1 : fait

- Liaison PC -> appareils par SSH (port 22 déjà présent). Aucun port ouvert sur le PC :
  l'interface n'écoute que sur `localhost:8484`.
- Clé SSH du PC bridée sur chaque appareil (`restrict`, `command="edgeslab-agent ssh"`,
  `permitopen` vers l'écran local seulement). Empreinte d'hôte de chaque appareil exigée.
- Agent sans port réseau (socket Unix), mis à jour automatiquement par le PC.
- Ajout d'un appareil en 4 étapes (fenêtre à étapes) : adresse, empreinte + mot de passe une
  seule fois, détection du matériel + choix du moteur, installation et essai du moteur.
- Ajout depuis l'appareil (script GitHub `--cle-pc`), passerelle (appareil derrière un autre).
- Moteurs : llama.cpp officiel (CPU, Vulkan, CUDA, Metal), llama.cpp déjà présent sur
  l'appareil, et pour les Jetson à CUDA 10.2 la version b5050 compilée par kreier.
- Diagnostic en clair quand un moteur ne démarre pas (libgomp, libcurl, CUDA, glibc...).
- Fond d'écran de l'appareil en miniature (commande `fond`), affiché dans le mini écran.
- Partage d'écran dans le cadre de l'appareil.

## Fait après essais sur la Jetson (2026-12-03)
- Mesuré sur la Jetson Nano : Qwen2.5-3B en Q2_K donne 2,15 tokens/s (GPU à 99 %, 46 °C) ; Qwen2.5-1.5B
  en Q4_0 donne 5,71 tokens/s. Q2_K est lent sur ce GPU : l'estimation de vitesse en tient compte
  (facteur 0,5 mesuré, moteur b5050) et l'assistant ne le choisit plus quand une autre version tient.
- Les essais et une nouvelle discussion échouaient (« ne tient pas dans la mémoire ») car la mémoire du
  moteur déjà lancé n'était pas comptée comme libre : corrigé (`ram_hors_moteur`).
- Bouton « Interface graphique » (fiche de l'appareil) : arrête ou relance gdm3, lightdm ou sddm pour
  libérer jusqu'à ≈ 500 Mo ; install.sh autorise ces deux commandes seulement (sudoers).
- Bouton « Libérer la mémoire » (fiche de l'appareil) : l'agent arrête une liste fixe de services
  d'arrière-plan (docker, ollama, snapd, cups, bluetooth, mises à jour…) et les processus de confort du
  bureau, vide les caches, remet le swap à zéro (seulement si la RAM peut l'absorber), et peut relancer
  ce qu'il a arrêté. Aucun autre processus n'est touché ; sudoers limité aux commandes exactes.
- À essayer : Q4_K_M et Q8_0 sur la Jetson (non mesurés), vitesse du préremplissage (≈ 5 tokens/s).

## Ajout d'un appareil par l'accueil du PC (2026-12-05, consigne du tuteur : pratique avant tout)
- Une seule commande sur l'appareil, où qu'il soit : `curl -fsSL https://<pc>/i/<jeton> | bash`. Le PC sert le
  script et l'agent. L'appareil **appelle** le PC (agent/pont.go), apparaît en attente (notification dans
  EdgesLab), et l'utilisateur l'accepte. Plus de souci d'adresse IP ni de réseau local.
- Le PC joint ensuite l'appareil par SSH à travers un WebSocket que l'appareil garde ouvert vers l'accueil
  (serveur/edgeslab/accueil.py, port 127.0.0.1:8485 à publier avec Tailscale Funnel : `tailscale funnel --bg 8485`).
  Seul l'accueil est publié, pas l'application.
- Essayé de bout en bout sur la Jetson (serveur de test, tunnel inversé) : commande, inscription, acceptation,
  appareil en ligne, commandes et mesures par le pont. Pas encore essayé par Funnel ni sur le Pi.
- Prochaines étapes : voies de secours et panneau « Connexion » (direct, relais, iroh), téléchargement des
  modèles directement sur l'appareil, vitesse du pont à mesurer.

## Version 1 : en cours

- [x] Style plus sobre, moins collé à Windows 11 : barre latérale sans couleurs, bouton
      principal encre (blanc / noir), réglages regroupés dans une carte, logos neutres.
- [ ] Vérifier sur la vraie Jetson : fond d'écran lu (gsettings) et partage d'écran dans le cadre.
- [x] DESIGN.md et PRODUCT.md à jour (style sobre, application de bureau, rapport PDF).
- [x] Présentation à jour (version 19 : interface, fenêtre d'ajout, application de bureau,
      serveur sans root). À refaire avec des captures d'appareils réels une fois branchés.
- [ ] Essai réel sur la Jetson Nano : ajout, moteur CUDA 10.2 (b5050), discussion, mesures.
- [ ] Essai réel sur la Raspberry Pi installée par le tuteur (commande GitHub, puis ajout).
- [ ] Répétition complète de la démonstration sur le réseau du jour de la présentation.

## Promis : à faire (version 1 ou juste après)

- [x] Conteneur Docker sans droits : utilisateur non root (uid 1000), `cap_drop: ALL`,
      `no-new-privileges`, système de fichiers en lecture seule sauf `donnees/` (fait le
      2026-11-30, vérifié : aucune capacité, écriture refusée hors de `donnees/`).
- [x] Liaison SSH depuis le conteneur durci : vérifiée avec un appareil simulé (ajout, moteur,
      modèle envoyé, discussion, test rapide). Reste à refaire avec un vrai appareil.
- [x] Ne plus démarrer EdgesLab automatiquement avec le PC (`restart: "no"`), le lancer
      depuis l'application de bureau.
- [x] Application de bureau (Tauri, `bureau/`) : démarre le serveur à l'ouverture, l'arrête à
      la fermeture (3 s). Si une tâche tourne : « Continuer en arrière-plan », « Arrêter quand
      même » ou « Attendre la fin ». Paquet .deb construit dans Docker, et joint à chaque
      release GitHub. Essayé dans un écran virtuel (Xvfb) : démarrage, interface, arrêt, dialogue.
- [ ] Essayer l'application installée sur le bureau GNOME de Yassine (icône, fenêtre, dialogue).
- [x] Rapport PDF des tests (bouton du tableau de bord ; l'application de bureau le range dans
      Téléchargements et l'ouvre). Vérifié avec de vraies mesures sur un appareil simulé.

## Version 1 : ce qui reste demande les vrais appareils (avec Yassine)

Les cases encore ouvertes plus haut (Jetson, Raspberry Pi, bureau GNOME, répétition) ne se
font qu'avec le matériel branché. Elles ne bloquent pas le démarrage de la version 2.

## Version 2 : version professionnelle (à prioriser avec le tuteur)

Ordre proposé par Claude, du plus utile pour le stage au plus lourd :
1. **Recaler l'estimation sur les mesures** : fait le 2026-12-01 pour le processeur.
   - Écart de départ (appareil simulé) : ≈ 872 Mo estimés, 362 Mo mesurés (-58 %), surtout le
     tampon de calcul (logits de tout un micro-lot comptés à tort).
   - Formules refaites sur 21 chargements réels (llama.cpp b12852, 3 modèles, contextes, micro-lots,
     flash attention, cache f16/q8_0) : cache KV, sortie et calcul à moins de 3 % de ce que
     llama.cpp réserve (données : `serveur/tests/donnees/calibrage_b12852.json`, test automatique).
   - L'agent lit les tampons dans le journal de llama-server (`-lv 4`) ; chaque lancement garde
     estimé / rapporté par llama.cpp / mesuré ; le surcoût du moteur est recalé par appareil
     (médiane mesurée).
   - Affichage : page de l'appareil (« Estimation contre mesure ») et rapport PDF.
   - Reste : vérifier sur la Jetson (CUDA b5050, tampons CUDA0 et CUDA_Host) et sur la Pi.
2. **Diagnostic précis** : fait le 2026-12-01.
   - L'agent envoie l'activité du swap, les lectures du modèle depuis le disque (défauts de page
     majeurs), le temps processeur du moteur, la fréquence max, les cœurs actifs, le gouverneur, la
     pression mémoire (PSI) ; il lit les couches mises sur le GPU et la cause d'un arrêt du moteur
     (tué faute de mémoire).
   - Le PC en tire des constats (titre, mesure, conseil, commande à copier) : sous chaque réponse,
     en tête des résultats de test, « Santé de l'appareil » en direct, et dans le rapport PDF.
   - Corrigé au passage : le test « Limite mémoire », le score et la carte Swap jugeaient le swap
     sur sa taille (un vieux swap immobile comptait) ; ils regardent maintenant son activité.
   - Essayé sur l'appareil simulé : aucun constat sur un essai normal ; RAM limitée sous la taille
     du modèle : 35,5 -> 1,6 tokens/s, swap et relecture du modèle trouvés ; plus bas : moteur
     arrêté faute de mémoire, dit en clair.
   - Reste : vérifier sur la vraie Pi (alertes `vcgencmd`, bridage à 80 °C) et la vraie Jetson
     (mode 5 W : 2 cœurs sur 4, `tegrastats`, couches CUDA).
3. **Assistant de choix de modèle** : fait le 2026-12-01 (page Modèles, « Quel modèle choisir ? »).
   - Questions : usage (discuter, rédiger, code, raisonner, images, documents), français, priorité
     (rapidité, qualité, économie), longueur des textes, appareil.
   - Classement par appareil avec les raisons : langue d'après la fiche officielle du modèle (Qwen,
     Meta, Google via les copies unsloth, Hugging Face), vitesse mesurée par un test déjà fait sinon
     ≈ estimée, mémoire, versions trop compressées (moins de 3,5 bits) écartées ou signalées.
   - Corrigé au passage : `.gitignore` ignorait aussi `serveur/edgeslab/donnees/` (sélection, texte de
     référence lu au démarrage) et `serveur/tests/donnees/` : un clone GitHub ne démarrait pas.
   - Reste : vérifier les classements avec les vitesses mesurées sur la vraie Pi et la vraie Jetson.
4. **Répartir un gros modèle sur plusieurs appareils** : fait le 2026-12-01 (Modèles > Optimiser,
   « Répartir sur plusieurs appareils »).
   - Principal : llama-server avec `--rpc`, `-ngl` (couches données aux aides) et `-ts` (partage entre
     aides) ; aides : ggml-rpc-server (livré avec llama.cpp), lancé et arrêté par le PC.
   - Couches réparties au prorata de la mémoire utilisable ; même build de llama.cpp exigé partout ;
     aides joignables directement (pas derrière une passerelle).
   - Sécurité : le serveur RPC n'a pas de mot de passe ; il n'écoute que sur l'adresse réseau local de
     l'aide, port tiré au hasard, seulement pendant la discussion ; rien sur le PC.
   - Mesuré sur deux appareils simulés limités à 260 Mo chacun (modèle de 291 Mo) : 2,3 tokens/s sur un
     seul (swap, modèle relu), 28,8 à 30,3 tokens/s réparti sur deux.
   - Reste : essayer sur la vraie Pi + Jetson (attention : la Jetson b5050 et la Pi b12852 n'ont pas le
     même llama.cpp, EdgesLab refuse ce couple ; il faudra le même build des deux côtés).
5. **Interface réorganisée** (demande de Yassine, 2026-12-01) : Accueil, Discuter, Préparer (Modèles avec
   Mes modèles / Catalogue / Choisir pour moi / Optimiser, Appareils), Mesurer (Tests, Résultats).
   Anciennes adresses redirigées.
6. **Parole et images** : fait le 2026-12-01 (dictée dans Discuter, menu Images).
   - whisper.cpp v1.9.6 et stable-diffusion.cpp master-1163 compilés par EdgesLab (aucun binaire ARM
     publié), Debian bullseye (glibc 2.31), arm64 et amd64, processeur seul ; envoyés et essayés sur
     l'appareil à la première utilisation.
   - Modèles : Whisper tiny / base / small (q5_1), SD-Turbo q8_0 (1,9 Go, licence Stability AI Community).
   - Mesures : durée, rapport au temps réel (parole), secondes par étape (images), mémoire maximale.
   - Compilés une fois sur GitHub (workflow `outils.yml`, tag `outils-2` ; `outils-1` a échoué : libwebp et gcc 10, WebP désactivé), téléchargés par le Dockerfile :
     sur le PC portable, stable-diffusion.cpp seul demande environ 2 h de compilation pour l'ARM.
   - Binaires ARM vérifiés : AArch64, glibc 2.29 au plus, aucune bibliothèque à installer.
   - Essayé sur l'appareil simulé (x86_64) : ajout de l'appareil par le parcours réel, outils envoyés
     et essayés tout seuls, phrase française (voix de synthèse espeak, 6,3 s) : Whisper base 11 s,
     texte approximatif ; Whisper small 29,5 s, texte presque exact, 463 Mo de mémoire au plus.
   - Corrigé : l'agent n'acceptait que des fichiers .gguf (Whisper est en ggml-*.bin) ; un envoi refusé
     donnait une erreur 500 au lieu de la raison de l'agent.
   - Reste : essai des images (attend les binaires x86_64 de GitHub), mesures sur la vraie Pi et la vraie
     Jetson (processeur seul : la Jetson n'utilise pas son GPU pour ces deux outils).
7. **Ajout par code d'appairage** : fait le 2026-12-01 (essai sur appareil simulé, bout en bout).
   - `edgeslab-agent appairer` (lancé par install.sh) : code de 5 caractères, 10 min, un essai,
     SPAKE2 ; EdgesLab trouve l'appareil (balayage /24 + mDNS) ou on tape l'adresse.
   - Décidé avec Yassine, à faire ensuite : reconnexion automatique si l'IP change ; appareils à
     distance par iroh (dumbpipe) en secours, SSH dedans (remplace Headscale, Yassine n'a pas accès
     à la box). Plan : carriere/plans/2026-12-01-radar-appairage-iroh.md.
   - Reste : essai sur la vraie Pi / Jetson (port 47120 ouvert pendant l'appairage).
   - Appareils hors du réseau local : voir ci-dessus (iroh).
8. Industrialisation : application de bureau pour Windows et Mac, tests automatiques dans la
   publication GitHub.

## Version 2 : idées de départ (validées comme « plus tard »)

- Appareils hors du réseau local (Headscale, sans compte Tailscale personnel).

## Ce qu'on ne fait pas

- Ouvrir quoi que ce soit sur le PC personnel : aucun port, aucune règle de pare-feu, aucun
  partage de connexion. Le risque est porté par les appareils (le tuteur autorise à modifier
  leur configuration).
- Comptes utilisateurs (le tuteur : inutile pour l'instant).
- Afficher le PC comme appareil d'exécution (l'IA tourne sur les edges).
- Comparer plusieurs moteurs (llama.cpp seulement).
- Tailscale dans le produit en version 1.
- Emojis, valeurs inventées (seulement mesuré, ou estimé marqué « ≈ »).

## Ajouter un appareil : version avancée (en cours)

- Fait : lien d'accueil long et secret (`/c/<jeton>`), `LIEN_ACCUEIL` dans agent/install.sh (une seule commande
  curl depuis GitHub), code d'appairage affiché sur l'appareil et dans le radar, bouton « Générer un nouveau lien ».
- À faire : accueil dans un processus séparé et sans pouvoir, ouvert seulement quand « Ajouter un appareil » est ouvert
  ou qu'un appareil a perdu sa connexion ; modèle téléchargé directement par l'edge (SSH en secours) ;
  panneau « Connexion » de dépannage avec routes de secours (LAN direct, relais, iroh) ; refonte du reste de la page.

Plan général du travail restant (phases, ordre, décisions) : `carriere/plans/2026-12-06-plan-general.md`.

## Hors du réseau local : à terminer à 100 % (consigne de Yassine, 2026-12-06 : pas de « suffisant », on finit)

Fait : accueil par Funnel, lien secret, code d'appairage, porte fermée hors de la page Ajouter, pont WebSocket, diagnostic.
Reste, dans cet ordre :
- [ ] Essai réel Funnel + Raspberry Pi (commande GitHub) et Jetson (Yassine, 2026-12-07).
- [x] Plusieurs routes par appareil (direct, à travers un autre appareil, pont ; iroh à venir) : découverte sans
      configuration, classement auto/rapide/sûr/forcé, bascule avec hystérésis, fenêtre Connexion (v1.6.0, banc Docker
      `banc/lancer.sh` : tout passe).
- [x] Tailscale + comptes (phase 2b) : route « tailscale » (agent `tailscale.go`, moteur de routes), page « Comptes et clés »
      (Tailscale, Hugging Face), API Tailscale (appareils du tailnet, clé d'ajout), option `--tailscale` du script
      d'installation. À essayer sur un vrai tailnet (aucun compte réel dans les tests : faux serveur HTTP).
- [x] Interface de l'edge (phase 3) : site embarqué dans l'agent (`interface.go`, `discussions.go`, `interface/`), copie
      locale des discussions, vue depuis l'application (bouton « Ouvrir », accès réseau local en réglage), essai dans le
      banc. Ajouté ensuite : mode kiosque (`edgeslab-agent kiosque`, option `--kiosque`), chargement / arrêt d'un modèle
      depuis l'interface de l'edge (arguments du dernier lancement d'EdgesLab), requêtes locales comptées dans les groupes.
      Pas encore essayé sur un vrai écran.
- [x] Répartition sur plusieurs edges (phase 4) : barre de couches avec un curseur par frontière (recommandée en repère), mémoire et verdict en direct, vitesse prédite (roofline par appareil + trajet réseau mesuré par le principal), alerte quand le réseau domine, adresse de l'aide choisie parmi ses adresses locales joignables. Reste à tester sur Jetson + Pi réelles (builds llama.cpp à aligner : Jetson b5050, Pi b12852). Parallélisme tensoriel non implémenté (documenté).
- [x] Groupes d'edges (phase 5) : table `groupes`, répartiteur (`repartiteur.py`, file la plus courte + modèle chargé, départage par vitesse), reprise sur un autre edge avant le premier token, edge forçable, edge choisi affiché sur chaque réponse, gestion dans Appareils, groupe proposé dans Discuter. Testé avec des edges simulés (charges simultanées, panne) ; pas encore sur de vrais llama-server.
- [x] Intelligence (phase 6) : roofline + rendement recalé (`roofline.py`, table `vitesses`), cause racine et gain attendu, constat réseau pour les modèles répartis, dérives (`anomalies.py`), test « Auto-optimisation » (`autoptimiseur.py`), explication par le modèle de l'edge (`explication.py`). Complété le 2026-12-07 : sources de puissance (carte, capteur, Pi 5, RAPL x86 avec part du moteur à la PowerJoular), « Appliquer ces réglages » après l'auto-optimisation, explication relue (chiffres ajoutés signalés, diagnostic exact affiché). Reste : essais sur appareils réels (Pi, Jetson).
- [x] Page Paramètres : comptes et clés, apparence et langue, politique de route par défaut, emplacements, à propos.
- [x] Route iroh : agent (`iroh.go`, installation vérifiée de dumbpipe, commande `iroh`), PC (`iroh.py`), ticket annoncé et
      mémorisé, essai de bout en bout dans le banc (mesure, liaison complète, débit).
- [ ] Route de secours iroh (dumbpipe sur l'appareil, ticket envoyé à l'inscription) : le PC ne publie rien.
- [x] Mesure du débit et de la latence de chaque route (fenêtre Connexion).
- [ ] Accueil dans un processus séparé et sans pouvoir, ouvert seulement quand c'est utile.
- [ ] Nettoyage : clé de test sur la Jetson (Yassine).

## Intelligence de l'application (à cadrer avec Yassine, 2026-12-06)

Existant : assistant de choix de modèle, diagnostic à règles, estimation recalée. À ajouter, du plus fondé au plus lourd :
- [ ] Modèle de performance « roofline » : vitesse de génération prédite = bande passante / octets lus par token ;
      l'écart avec le mesuré donne l'efficacité de l'appareil et cible le diagnostic.
- [ ] Diagnostic causal à preuves : cause racine, preuves chiffrées, correction, gain attendu (via le roofline).
- [ ] Auto-optimiseur : recherche des réglages (quantification, contexte, couches GPU, cœurs, lot, cache) sous la
      contrainte de mémoire estimée, puis mesures réelles bornées.
- [ ] Détection d'anomalies sur l'historique des mesures (dégradation thermique, régression après mise à jour).
- [ ] Assistant en langage naturel qui explique les constats (ne décide pas) ; tourne sur l'edge, jamais sur le PC.
- [x] llm-modelfit v0.3.0 (dépôt séparé, à tagger par Yassine) : calibrage llama.cpp reporté (`moteur="llamacpp"`), marge d'erreur affichée, Llama/Mistral/Gemma vérifiés par test. Limites : poids >= 1 Md et surcoût CUDA/Vulkan/Metal non mesurés, Mistral v0.1 non mesuré sur un vrai chargement.

## Remarques

- Avant toute commande de tag : vérifier les tags locaux et distants, et changer la version
  dans le code (agent/main.go, agent/install.sh, serveur/edgeslab/__init__.py,
  serveur/pyproject.toml, docker-compose.yml, README, bureau/src-tauri/tauri.conf.json,
  bureau/src-tauri/Cargo.toml, bureau/package.json).
- Yassine fait lui-même `git push` et les tags.
- La Jetson du stage est sous Ubuntu 20.04 (glibc 2.31), L4T 32.6.1, CUDA 10.2, 3,9 Go de RAM.
- Le jour de la présentation : PC, Jetson et Pi sur le même réseau local.

## Détection des appareils améliorée (2026-12-07, avant la phase 8)
- [x] Radar profond (double clic sur le PC) : 10 ports + table ARP, fabricant et type probable.
- [x] Les appareils connectés servent de relais : ils balaient leurs réseaux, le PC fusionne (`radar.py`, commande `radar`).
- [x] Ajouter / appairer à travers un relais (tunnel), puis bascule automatique vers la meilleure route.
- [x] Tailscale à la demande : installé et connecté mais éteint ; allumé quand c'est la route choisie ou en secours, éteint sinon.
- [ ] À vérifier sur les vrais appareils : Raspberry Pi vue par la Jetson, démarrage/arrêt réel de tailscaled, règle sudo.

## Promis le 2026-12-07 (détail : carriere/plans/2026-12-07-raisonnement-et-ameliorations.md)
- [ ] Raisonnement visible en workflow d'étapes avec petits checks (empreinte SSH, auto-optimisation, Analyser, proposition de modèle) ; 3 variantes de design proposées, Yassine choisit.
- [ ] Catalogue guidé par appareil (fenêtre : RAM de l'edge, taille conseillée, rapidité ?), rempli à la demande, pas pré-téléchargé.
- [ ] Radar : double clic = scan normal profond, triple clic = scan ultime (Funnel, appareils en attente, appareils derrière un edge), faisceau rouge.
- [ ] Barre « hors ligne » grise en haut (PC) ; edges hors Internet : maintenir le lien par les autres routes.
- [ ] Barre latérale : retirer version et point serveur.
- [ ] Page Appareil : mesures en direct en haut, panneau de connexion modèle E (en attente de la description), boutons organisés en bas (aucune suppression sans accord).
- [x] (a) 2026-12-07 : page Appareil : mesures en direct, puis panneau Connexion « modèle E » (ouvert, remplace l'ancienne section ; adresse/utilisateur/empreinte dedans), rangée d'actions ; barre latérale sans version ni point ; barre « hors ligne » fine.
- [x] (b) 2026-12-07 : composant Raisonnement (etapes en haut, remarques en bas) branché sur l'auto-optimisation (Tests) et la vérification d'empreinte SSH (Ajouter). Reste : bouton Analyser, proposition de modèle, historique du workflow.
- [x] (d) 2026-12-07 : Whisper et SD-Turbo téléchargés dans Paramètres > Modèles et stockage ; la dictée sans Whisper propose d'ouvrir Paramètres.
- [x] (e) 2026-12-07 : Chercher pour mon besoin : /api/guide (recherche Hugging Face en direct pour l'appareil + sélection de l'app, hors ligne OK), curseur intelligence/équilibré/rapidité, phrase libre par mots-clés (« j'ai compris »), usages dictée / créer des images / voix vers voix (« pas encore disponible »), workflow de la recherche.
- [x] (f) 2026-12-07 : Discuter accepte SD-Turbo (image dans le fil, graine aléatoire par message) ; page Images retirée (adresse redirigée vers Discuter). Bouton Analyser (workflow). Barre hors ligne.
- [ ] Reste à faire : tests réels (Pi vue par la Jetson, Tailscale à la demande, création d'image dans Discuter sur l'edge), historique des workflows après « Appliquer », edge hors Internet (étiquette + maintien du lien), type de tâche plus fin dans le catalogue, SSDP/NetBIOS côté agent Go.

## Revue 8 (2026-12-07)
- [x] Saisie de Discuter, moteur installé automatiquement, limite de sessions SSH, recherche rapide avec page de résultats
- [x] Bouton Tailscale sur la fiche appareil ; accueil du PC (Funnel) en secours seulement ; téléchargements repris
- [ ] Vérification sur la vraie Nano ; avis sur le design du workflow

## Revue 9
- [x] Fiche appareil : tous les moyens de connexion affichés, y compris ceux qui manquent
- [x] Tests : seuls les modèles présents sur l'appareil sont lançables
- [x] Un groupe d'edges compte comme un appareil : mémoire totale, recherche de modèles, discussion ; découpage automatique si le modèle ne tient sur aucun membre ; moteur de groupe pour la Jetson Nano
- [ ] Essai réel du groupe et vitesse mesurée
- [x] Plan à noeuds (design reçu, couleurs de la démo officielle) à la place de l'ancienne animation ; page « Groupe » retirée
- [x] « Choisir pour moi » détaillé : phrase libre, domaines, langue, famille, taille, licence, groupe ; bouton Discuter ; recherche d'environ 6 à 18 s
- [x] Explorer (recherche complète de Hugging Face : filtres, tri, pages, logos, mixture of experts, phrase libre) avec « tient sur mes appareils » sur chaque carte
- [x] Dépannage : « Pourquoi c'est lent ? » sous chaque réponse et « Dépanner » sur l'appareil ; vérifications en clair, cause principale, corrections en un clic
- [x] Textes des plans à nœuds réécrits en phrases simples ; nœuds rouge / orange selon le résultat
- [x] Comme Ollama : « Ce qui tourne maintenant » (arrêt en un clic) et API compatible OpenAI (/v1) sur les modèles chargés
- [x] Charger un modèle à la demande depuis l'API /v1 et viser un groupe (essayé en réel sur la Nano ; découpage par l'API pas essayé)
- [ ] Télécharger un modèle par son nom court (« llama3.2 ») : à discuter
- [ ] Assistant vocal qui pilote l'application : à discuter (portée à valider avec le tuteur)

## Revue 12 (2026-12-09)
- [x] Pi « hors ligne » pour toujours : la reconnexion mourait sur une erreur du relais saturé ; corrigé + test de non-régression
- [x] Radar d'ajout : une annonce mDNS mal formée ne le fait plus planter
- [x] Fiche appareil : trois familles (réseau local, câble à travers un appareil, Internet), une ligne par relais, plus de « Non configuré », adresse réellement utilisée
- [x] Explorer : capacités de chaque modèle (vision, outils, raisonnement, code, contexte...), filtre par capacités, phrase libre comprise
- [ ] Valider tout sur les vrais appareils après `docker compose up -d` (Pi en ligne, groupe, découpage)
- [x] Câble direct PC - edge sans adresse (par l'interface réseau) : écrit et testé avec de fausses interfaces ; à essayer avec un vrai câble
- [x] « Ce PC » dans Comptes et clés : Tailscale, iroh, clé SSH, jeton Hugging Face détectés seuls
- [x] Cadenas ouvert / fermé sur les modèles protégés de l'Explorer
- [x] Bug corrigé : l'ancienne recherche (Choisir pour moi) plantait à cause d'une variable absente
- [ ] Voir le cadenas ouvert avec un vrai jeton Hugging Face ; découpage d'un gros modèle Nano + Pi par l'API
- [x] Estimation : les formats « à fabriquer » sont recalés sur les vrais fichiers du dépôt (Qwen2.5-0.5B Q4_K_S : 360 Mo estimés pour 479 Mo réels, d'où un « tient » à tort sur la Pi ; maintenant 454 Mo)
- [x] Version 1.7.0 (agent, serveur, bureau, script d'installation, image Docker) : les agents se mettent à jour à la première connexion

## Revue 13 : bilan des erreurs et refonte des écrans (2026-12-09)

- [x] Bilan de l'historique d'erreurs (tâches + journal) : cause du load balancing en échec = un fichier auxiliaire `dflash-*.gguf` pris pour le modèle ; les fichiers dflash / draft / eagle / mtp ne sont plus des versions (test ajouté). À retélécharger : le dossier `donnees/modeles/unsloth--Qwen4-35B-A3B-GGUF--Q4_K_M`
- [x] Graphify installé en local (`graphify`), graphe dans `carriere/graphify-out` (hors dépôt) ; mise à jour : `graphify update edgeslab` puis déplacer le dossier créé dans `edgeslab/`
- [x] Fiche appareil, section Connexion compacte : familles Réseau local (SSH) / Câble / Internet (iroh, Tailscale, Funnel), une ligne de 34 px par moyen, aides en infobulle, identité de l'appareil (id, empreinte) sous la liste
- [x] Nouvelle discussion à la Ollama : barre de saisie d'emblée, modèle et appareil choisis dessous, le premier message crée la discussion
- [ ] Page Modèles (Explorer + détail) plus proche de Hugging Face
- [ ] Optimisations : un parcours clair, expliqué, sans test obligatoire
- [ ] Nettoyage du code d'après le graphe : découper app.py (1484 lignes), cycle d'import moteurs <-> stock, Modeles.tsx
- [ ] « open failed » à l'installation du moteur (3 fois dans l'historique), moteur qui plante au démarrage sur la Nano avec Q2_K : à investiguer

## Revue 14 : verdict « streaming »
- [x] `estimation.streaming()` : modèle trop gros pour la RAM lu depuis le disque (mmap), vitesse = débit disque / octets relus par token (MoE : partie dense + experts actifs).
- [x] `proposer()` renvoie `streaming` quand rien ne tient ; API compat (`/api/explorer/compat`, `/api/catalogue/compatibilite`) : verdict `streaming` + tokens/s.
- [x] Explorer : badge « Streaming », filtre Tout / Tient en RAM / + Streaming.
- [ ] Mesure du débit disque par l'agent (aujourd'hui supposé : 0,25 Go/s). Puis `debit_disque_go_s` dans le profil appareil.
- [ ] Lancer réellement en streaming (options MoE de llama.cpp sur la Nano à vérifier), puis comparer estimé / mesuré.
- [ ] Refonte de l'Explorer et de la fiche modèle (onglets, pastilles de taille, verdict détaillé).

## Revue 15 : déroulés (« workflow »)
- [x] `Raisonnement` : frise verticale au lieu du plan à nœuds (texte illisible à 6 étapes) ; titre de l'étape en grand, état, et ses propres vérifications (ce qui est lu + valeur).
- [x] Dépannage : chaque vérification renvoie `lectures` (RAM libre, swap, pression, température, cœurs, gouverneur, GPU, vitesse) lues dans la dernière mesure de l'appareil, jamais inventées.
- [x] Déroulés supprimés : « Raisonnement de la proposition » (page Optimiser) et celui de l'assistant du catalogue : calcul instantané, pas un processus. Gardés : Dépannage et Auto-optimisation (vraies mesures).
- [ ] Auto-optimisation : même niveau de détail par étape (réglage essayé, vitesse, durée) à revoir sur un vrai test.

## Revue 16 : débit disque, Explorer, déroulés rétablis
- [x] Agent Go : `debitdisque.go` mesure la lecture séquentielle d'un modèle téléchargé (256 Mo max, cache de pages vidé), une fois par jour, en arrière-plan ; `disque.debit_lecture_go_s` et `disque.support` (nvme, sd_emmc, usb, sata) dans le matériel. Testé dans golang:1.25-alpine (vet, tests, builds darwin/arm64 et linux/arm).
- [x] Serveur : le verdict streaming prend le débit mesuré, sinon une valeur par support, sinon 0,25 Go/s.
- [x] Explorer : cartes (badge de taille, capacités en icônes, bloc « Sur vos appareils » : une ligne par appareil avec verdict et vitesse) ; fiche modèle : le streaming apparaît dans le panneau de chaque appareil.
- [x] Déroulé (Raisonnement) : plan à nœuds d'origine rétabli, titre de bloc en gras, vérifications groupées par étape. Supprimé : « Raisonnement de la proposition » (page Optimiser).
- [x] Références de design : carriere/design_references (Ollama, LM Studio, Hugging Face, Jan, Msty, Open WebUI, LocalAI, KoboldCpp, text-generation-webui, vLLM, llama.cpp, mlx-community).
- [x] Fiche modèle en onglets (Présentation / Versions / Sur vos appareils), badge de taille, bouton « Utiliser sur <appareil> » (appareil où ça tient le mieux, modifiable).
- [ ] Barre de recherche seule, filtres derrière un bouton ; capacités en puces au-dessus de la grille (LM Studio).
- [ ] Vérifier sur un vrai appareil que la mesure du disque s'affiche (nécessite l'agent 1.8 et un modèle téléchargé).

## Revue 17 : inspirations
- [ ] Google AI Edge Gallery (Apache 2.0, github.com/google-ai-edge/gallery) : accueil par cas d'usage avec « N modèles » par tuile, sélecteur de modèle en puce dans l'en-tête, benchmark intégré. Captures dans carriere/design_references/google_ai_edge_gallery_*.
- [x] Accueil du catalogue par cas d'usage : 8 tuiles ; un clic filtre les recommandés ou lance la recherche.
- [ ] Étudier exo et distributed-llama (répartition d'un modèle entre appareils) pour la fonction Groupe.

## Revue 18 : Explorer = recherche seule
- [x] Tuiles par cas d'usage déplacées dans « Choisir pour moi » (section « Pour quoi faire ? »).
- [x] Explorer : plus de barre latérale, de « Essayer », de « Recommandés » ni de « Guide du catalogue » (doublons de Choisir pour moi). Recherche en haut (raccourci « / »), capacités en pastilles, Tâche / Taille / Licence / Langue en listes, puis Tient sur / Tout, Tient en RAM, + Streaming / Tri.
- [x] AssistantCatalogue.tsx supprimé (remplacé par Choisir pour moi).

## Revue 19 : « Choisir pour moi » en parcours (étape B1)

- Look final (choix B de Yassine) : fenêtre de workflow (blueprint d'origine) avec les étapes Appareil → Besoin → Vitesse → Recherche → Classement, la question en cours dessous en listes plates (plus de grosses cartes colorées). Parcours en 3 étapes : Appareil (budget mémoire utilisable + débit du disque, mesuré ou supposé, pour chaque appareil et groupe), Besoin (phrase, usage, domaine, affiner), Vitesse (intelligence / équilibré / rapidité + question streaming).
- Le streaming accepté (`streaming=1`) fait chercher des modèles jusqu'à 4 × la RAM (`guide.STREAMING_FACTEUR`) et les classe avec le verdict « streaming » (`assistant._evaluer_streaming`), vitesse = débit du disque / octets lus par jeton.
- Nouvelle route `GET /api/guide/appareils` (budget et disque de chaque cible).
- À faire : B2 résultats (3 à 5 classés avec raison, un seul bouton « Lancer sur … », non-tenant repliés), B3 passerelles Explorer ↔ Choisir, B4 partage d'un groupe + historique des vitesses mesurées.

## Revue 20 : « Choisir pour moi » refait (retour de Yassine)

- Les préférences sont gardées (`localStorage`, clé `edgeslab.choisir.preferences`) : en revenant sur l'onglet on retrouve les résultats ; « Modifier mes préférences » rouvre le parcours.
- Parcours : un clic sur un appareil passe à l'étape suivante ; plus de workflow dans le parcours.
- Le workflow (Appareil, Besoin, Vitesse, Hugging Face) n'est plus qu'une courte animation au lancement de la recherche (~3 s), puis les résultats.
- `naviguer(..., true)` ne remonte plus la page (c'était le saut en haut quand on cliquait un usage).
- Résultats : un « meilleur choix » en grand, puis des cartes (mémoire, vitesse, raisons, « Lancer sur … »), onglets par appareil, les modèles qui ne tiennent pas repliés avec « Les voir en streaming ».
- À faire : passerelles Explorer ↔ Choisir, historique des vitesses mesurées, partage d'un groupe.

## Revue 21 : retours sur « Choisir pour moi »

- Le workflow reste affiché jusqu'à la vraie réponse de Hugging Face (au moins ~4 s), avec sous chaque étape les données collectées (mémoire, disque, usage, priorité, modèles trouvés, fiches lues, modèles retenus).
- Plus de modèles : 12 en cartes (au lieu de 8), jusqu'à 24 candidats lus sur Hugging Face (au lieu de 10), et les suivants en cartes derrière « Voir N modèles de plus ». Les listes en texte (« Possibles aussi », « Trop gros ») et la phrase d'avertissement sont supprimées ; les modèles trop gros se voient d'un clic en streaming.
- Écriture réduite (titres, chiffres, raisons).

## Revue 22 : workflow d'attente étape par étape, défilement des résultats

- Chaque étape du workflow (Appareil, Besoin, Vitesse, Hugging Face) a son petit texte, puis ses vérifications qui arrivent une à une ; l'étape suivante démarre quand la précédente a fini, et la dernière attend la vraie réponse de Hugging Face.
- Résultats : jusqu'à 60 candidats lus (40 par requête), tous classés ; 13 affichés d'abord, puis 12 de plus à chaque fois qu'on arrive en bas (ou bouton « Voir plus »).

## Revue 23 : workflow de recherche plus moderne

- Sous le workflow, seules les lignes de l'étape en cours sont affichées (2 à 4) ; à l'étape suivante l'écran se vide puis ses propres lignes arrivent (`Raisonnement` : `seulActif`, `ecart`).
- Look : verre dépoli, lueur sur l'étape en cours, coche verte pleine pour les étapes finies, étapes à venir en pointillés, traits fins en dégradé, fond à points qui s'efface sur les bords.

## Revue 24 : workflow de recherche, deuxième passe de look

- Fond en aurore douce animée (bleu, vert, violet) derrière une grille de points très légère ; barre de progression fine sous l'en-tête.
- Nœuds : bordure dégradée (verte quand l'étape est finie, bleu vers vert quand elle est en cours), icône propre à chaque étape (appareil, besoin, vitesse, recherche) avec une pastille d'état. Les lignes bleu vers vert entre les étapes sont gardées.

## Revue 25 : accent et fond de « Choisir pour moi »

- Plus de bleu : accent « encre » (noir en clair, blanc en sombre) limité à la rubrique (`.pv2`, `.rs`) ; le vert reste réservé aux étapes réussies, l'ambre aux alertes.
- Workflow : fond technique à quadrillage fin (deux échelles) qui s'estompe sur les bords, à la place de l'aurore colorée.

## Revue 26 : retour sur le rythme et les couleurs

- Animation de recherche raccourcie : environ 2,5 s si Hugging Face répond vite (300 ms par texte d'étape, 190 ms par vérification, 0,7 s à la fin).
- Accent corail (orange chaud) à la place de l'encre, trop terne : `#ff8a5b` en sombre, `#e2552b` en clair. Les barres de mémoire sont vertes (ça tient), le vert reste pour les étapes réussies, l'ambre pour les alertes.

## Revue 27 : couleur d'accent au choix

- Paramètres, « Apparence et langue » : 8 couleurs (Pétrole, un bleu-vert sobre, par défaut ; Menthe, Violet, Or, Cyan, Rose, Graphite, Bleu), chacune réglée pour le thème clair et sombre. Le choix vaut pour toute l'application et reste retenu sur ce navigateur.
- Les boutons principaux suivent la couleur choisie (ils étaient blancs ou noirs). Le corail de la revue 26 est retiré.
- Le vert reste réservé à « ça tient » et aux étapes réussies, l'ambre aux alertes.
