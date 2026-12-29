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
- [x] Auto-optimiseur : recherche des réglages (version plus légère, brouillon, couches GPU, cœurs, lot, cache) sous la
      contrainte de mémoire estimée, puis mesures réelles bornées.
- [x] Détection d'anomalies sur l'historique des mesures (dégradation thermique, régression après mise à jour), chaque modèle surveillé à part.
- [x] Assistant en langage naturel qui explique les constats (ne décide pas) ; tourne sur l'edge, jamais sur le PC. Dans le panneau Optimiser, mot à mot, avec questions de suivi (2026-12-15).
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

## Revue 28 : rythme et cartes du workflow

- Animation de recherche ralentie (environ 5 à 6 s : 520 ms par texte d'étape, 330 ms par vérification, 0,9 s à la fin), la version à 2,5 s était trop rapide.
- Cartes sobres (fond uni, bordure fine) ; la couleur reste sur l'étape en cours, les traits et les coches.
- Couleur par défaut : Ardoise (gris bleuté, plus sérieux que le marine), en première place dans les Paramètres avec la mention « Par défaut » ; le pétrole reste au choix.

## Revue 29 : passerelles Explorer et « Choisir pour moi »

- Résultats de « Choisir pour moi » : « Voir tout dans l'Explorer » ouvre Hugging Face avec le même appareil, le même mot cherché et la même exigence (RAM ou streaming).
- Explorer : bouton « Choisir pour moi » ; si un appareil est sélectionné dans « Tient sur », il est repris avec les préférences déjà données.

## Revue 30 : l'Explorer, le meilleur de LM Studio, Hugging Face et Ollama

- Un clic sur un modèle ouvre un aperçu à droite (comme LM Studio) : version conseillée pour l'appareil, mémoire, vitesse, toutes les versions avec leur verdict, téléchargement, « Utiliser sur … ». La liste reste en place ; flèches haut et bas pour passer au modèle voisin, Échap pour fermer. Ctrl + clic ouvre la fiche complète.
- Rangée « Sélection EdgesLab » au-dessus des résultats quand aucune recherche n'est en cours.

## Revue 31 : le groupe se comporte comme un seul appareil

- Cause : un groupe ne découpait le modèle que si aucun edge ne pouvait le porter seul ; sinon tout allait sur la Nano.
- Désormais le groupe découpe le modèle entre ses edges par défaut (« Un modèle par edge » reste au choix).
- Avant de lancer : couches et mémoire par edge, et en clair ce qui ne va pas (edge qui ne peut prendre aucune couche, moteur de groupe sans CUDA sur la Nano).
- Chat : les deux edges sont dans le panneau de droite dès le chargement.
- Fichiers dflash-, mtp-, draft- ignorés : ils étaient pris pour le modèle (Qwen 35B).
- Message clair quand le moteur d'un appareil est trop ancien pour l'architecture (qwen35moe sur la Nano).
- À vérifier sur les vraies cartes : lancement découpé Nano + Pi 3, durée de chargement.

## Revue 32 : répartition d'un modèle (load balancing)

Corrigé :
- L'aide recevait en plus la couche de sortie (des centaines de Mio) : sur la Pi 3, swap puis erreur. Elle reste sur le principal ; chaque aide reçoit exactement ses couches (vérifié avec llama.cpp réel, 2 et 3 aides).
- Un modèle déjà découpé et chargé n'est plus rechargé d'un message à l'autre (mémoire libre qui varie, aide à 0 couche, ordre des edges dans le groupe).
- La mémoire déjà occupée par le modèle ou le serveur d'aide en place n'est plus comptée comme prise.
- Serveurs d'aide oubliés (PC redémarré, moteur planté) arrêtés ; arrêter un aide arrête le découpage ; relancer un edge seul rend la mémoire des aides.
- Deux demandes en même temps ne chargent qu'une fois.
- Aide débranché pendant une réponse : message qui le nomme.
- L'agent signale la mort de son serveur d'aide.
- L'aperçu utilise les mêmes réglages que le lancement ; la vitesse prédite n'utilise plus le rendement du GPU pour le moteur de groupe (processeur).

Ajouté : bouton « Au plus rapide » (remplit d'abord l'edge à la mémoire la plus rapide). La répartition par défaut reste selon la mémoire.

À vérifier sur les vraies cartes : lancement Nano + Pi 3, durée de chargement, vitesse. Non testé : principal avec un moteur GPU compatible RPC (pas de matériel).

## Revue 33 : la proposition tient compte du processeur (question du tuteur)

- Nano (Cortex-A57) et Pi 3 (Cortex-A53) n'ont pas DotProd : llama.cpp n'y réorganise les poids pour calculer plus vite qu'en Q4_0 et Q8_0 (lu dans son code source, b12852).
- Objectif « Le plus rapide » sur un tel processeur : Q4_0 passe devant si sa vitesse estimée reste proche. Les autres objectifs gardent la meilleure qualité et le signalent.
- Découpage : annonce quand le format choisi n'est pas accéléré sur les processeurs utilisés.
- Le gain en tokens par seconde n'est pas mesuré : à faire sur les deux cartes avec le même modèle en Q4_0 et en Q4_K_M.

## Revue 34 : essais sur les vraies cartes (Nano + Pi 3, version 1.9.1)

- Découpage par « groupe1 » : Minnow 0.5B (8 à 14 s, 7,5 tokens/s) et Qwen3.5 2B MoE (56 s avec la réponse, 2,7 tokens/s). Second message sans rechargement. La Pi prend 1 couche (environ 270 Mo libres).
- Redémarrage de l'application : le serveur d'aide de la Pi n'était plus vu (l'agent ne l'annonçait pas à la reconnexion). Corrigé et vérifié ; l'arrêt de la Nano libère la Pi.
- Fausse alerte « couches sur le GPU » sur un modèle découpé : corrigée.
- Vitesse prédite d'un découpage : 24 tokens/s annoncés pour 7 mesurés ; maintenant 7,7 pour 7,5.
- Processeur, mesuré sur la Pi 3 avec SmolLM2 135M (3 essais, médiane) : Q4_0 écrit à 4,9 tokens/s et lit le prompt à 24,5 ; Q4_K_M à 4,3 et 11,7. Mesures dispersées (Pi bridée, swap).
- Matériel : la Pi 3 signale une sous-alimentation et un bridage. Changer son alimentation avant tout nouveau chronométrage.

## Revue 35 : ce qui n'était pas clair ou pas fini

- Liaison coupée : le diagnostic essaie réellement chaque chemin, dit depuis quand, ce que la carte signalait juste avant (alimentation, chaleur, mémoire) et quoi faire, dans l'ordre. Avant, il conseillait presque toujours d'attendre.
- Auto-optimisation : la réponse d'abord (temps avant et après), réglages en français courant, tableau des essais, et il est écrit qu'aucune IA ne devine : ce sont des mesures.
- Qualité d'une version (perplexité) : bouton « Mesurer » ajouté, le serveur savait le faire sans écran.
- Conseil d'alimentation adapté au modèle de carte (il citait la Pi 5 sur une Pi 3).
- Routes remplacées (/api/assistant, /api/catalogue/recherche, /api/catalogue/compatibilite) : retirées (revue 37).
- Pas d'écran : /api/accueil/auto (accepter les appareils sans confirmation).

## Revue 36 : erreurs lisibles, historique des tests, IA du diagnostic

- Les erreurs disent ce qui s'est passé et quoi faire (modèle trop récent, mémoire, fichier abîmé, liaison coupée) au lieu du journal brut du moteur ; le détail reste dans le journal du serveur.
- Page Tests : l'historique était vide dès qu'il y avait plus de 30 discussions ; les tests sont maintenant toujours envoyés.
- « Reformuler avec l'IA de l'edge » : dit avant le clic qu'il faut un modèle chargé.

## Revue 37 : comparaison des cibles, coupure, ménage (version 1.9.2)

- Résultats : tableau « Comparaison », même modèle et même test sur chaque cible (edge seul ou découpage) : écriture, lecture, premier mot, mémoire (aides comprises), énergie, ce qui a freiné.
- Coupure reproduite avec llama.cpp réel sur le PC : aide tuée, llama-server s'arrête ; liaison gelée (carte débranchée), llama-server ne répond plus. L'application interrompt maintenant la réponse dès que l'aide disparaît et la nomme.
- Coupure non faite sur les cartes : pas d'accès sans mot de passe. À faire à la main : débrancher la Pi pendant une réponse du groupe.
- Deux tests sur la même carte passent l'un après l'autre (ils se coupaient le moteur).
- Nano : lecture de la puissance sur le capteur INA3221 quand tegrastats ne la donne pas.
- Routes inutilisées retirées.
- Rapport PDF : les essais d'un groupe étaient nommés comme ceux du Nano seul ; ils portent maintenant les deux noms.
- Test général : le redémarrage à froid attend que la mémoire revienne avant de conclure que le modèle ne tient pas.
- Mesuré (SmolLM2 135M Q4_0, test rapide) : Nano 20,2 tok/s, Nano + Pi 9,8, Pi 2,3. La Pi, à la limite de sa mémoire, refuse maintenant le test général.

## Revue 38 : maintenance depuis la carte (version 1.9.3)

- L'agent pose le script d'installation sous `~/.local/bin/edgeslab` : menu, état, mise à jour, redémarrage, sans navigateur ni GitHub.
- Interface de la carte : bouton « Maintenance de la carte » avec les commandes à copier (rien n'est exécuté depuis le web).
- Vérifié sur la Nano et la Pi (1.9.3).
- Corrigé : une discussion effacée sur le PC l'est aussi sur les cartes (à la reconnexion pour celles hors ligne).
- Rubrique « Labo » (accord de Yassine) : carte ou groupe, puis Tester, Optimiser, Dépanner, Résultats ; remplace Tests et Résultats. Un groupe se teste découpé (rapide, général).
- Dépanner : les anciens échecs sont aussi dits en clair.

## Revue 39 : clarté de l'interface

Pages relues à l'écran une par une, avec les yeux de quelqu'un qui découvre l'application.

- États des cartes : « Disponible » avec un point vert, au lieu de « Travail terminé » et « Au repos ».
- Chiffres : « Mémoire N % », « N en ligne sur M ».
- Un mot par action : « Régler » (réglages d'un modèle), « Optimiser » (Labo), « Tester ».
- Accueil : les essais de groupe portent les deux noms ; une tâche en échec dit pourquoi.
- Fiche d'une carte : santé d'abord, connexion repliée quand elle marche.
- Résultats : détails repliés sous la comparaison.
- Labo : phrase d'accueil de chaque onglet refaite, note sur les conditions de test retirée de l'onglet Optimiser, nom du modèle entier, échecs répétés montrés une fois.
- Virgule décimale dans le diagnostic.
- Vérifié : 328 tests serveur, interface reconstruite et photographiée.
- Retour de Yassine : libellés courts et usuels (« câble · X », « 35 B ») ; la clarté demandée est la facilité d'utilisation, pas des textes plus longs. Rallonges annulées.

## Revue 40 : facilité d'utilisation

- Fiche d'une carte : boutons « Discuter » et « Tester », la carte est déjà choisie.
- Accueil : tant qu'aucune discussion n'existe, les trois premiers pas (appareil, modèle, discussion), un seul bouton.
- Modèle trop gros : bouton « Choisir un autre modèle » (nouvelle discussion, discussion ouverte, test), la recherche s'ouvre sur la même cible.
- À voir en vrai : le bouton dans une discussion ouverte (pas provoqué, pour ne pas écrire dans les discussions de Yassine).

- Rubrique « Labo » renommée « Benchmark » (choix de Yassine).

## Revue 41 : streaming, recherche unique, répartition des gros modèles

- Moteur llama.cpp b13145 pour l'application, le PC et le groupe ; contrôle avant lancement que le moteur de la carte connaît l'architecture et le pré-tokeniseur du modèle (sources de chaque version lues, téléchargées à la demande).
- Streaming (poids lus sur le disque par mmap) proposé quand le modèle ne tient pas en mémoire : choix de la version selon la place disque, vitesse et délai du premier mot affichés, refus clair si le disque est trop petit.
- Streaming aussi en groupe : les aides gardent en mémoire les couches qu'elles peuvent tenir, la carte principale lit le reste sur son disque. Vitesse des MoE calculée sur la seule partie active.
- Pendant la lecture d'un long message : barre de progression (« Lecture du message x % »). Bouton « Relancer en streaming » dans une discussion.
- Une seule page « Rechercher » (remplace Explorer et Choisir) : cible, recherche Hugging Face, usages, filtre « Tient en mémoire / + Streaming / Tout », meilleurs modèles pour la cible puis tendances, une action par ligne.
- Formats ternaires (TQ1_0, TQ2_0 : BitNet b1.58) et nouveaux types Q1_0, Q2_0 reconnus.
- Fichiers auxiliaires (brouillons dflash, dspark, eagle, mtp) ignorés : la fiche d'Inkling-2-Mini lisait le brouillon de 0,3 milliard au lieu du modèle de 26 milliards.
- Étudiés, non intégrés : AirLLM (même principe que le mmap de llama.cpp, moins bon pour les MoE), LittleBit (0,1 bit par poids, demande un réentraînement et ses propres noyaux), prima.cpp et distributed-llama (moteurs trop anciens pour Qwen4, aucun gain sur Nano + Pi 3).
- À mesurer : Qwen4-35B-A3B en streaming sur la Nano, seule et en groupe (estimation ≈ 0,3 token/s, premier mot ≈ 3 min), dès que la Nano est de nouveau joignable.
- Essai réel sur le Raspberry Pi 3 (alimentation trop faible, processeur bridé), Qwen3.5-2B-MoE-A1.3B Q4_K_M en streaming : chargement 226 s, lecture du message (28 tokens) 143 s, puis environ 0,010 token/s. Première estimation 0,11 token/s : fausse, car le cache de pages (0,4 Go) ne tient pas les 0,74 Go relus à chaque token et tout est relu sur le disque. Estimation corrigée : 0,013 token/s.
- Streaming : réflexion du modèle coupée (sinon des heures de réflexion avant la réponse), pas de cache de prompt en mémoire (`--cache-ram 0`).

## Revue 42 : techniques à activer, mesures réelles du streaming

- Nouvelle discussion : bloc « Techniques ». Décodage spéculatif (brouillon du modèle, téléchargé à l'activation), répartition des couches à la main entre les edges d'un groupe (aussi en streaming : chaque aide garde ses couches en mémoire, le principal lit le reste sur son disque), version plus légère, et les techniques étudiées mais pas applicables (LittleBit, AirLLM, prima.cpp, distributed-llama).
- Brouillons reconnus dans les dépôts (dflash, dspark, eagle3) : téléchargés avec le modèle, envoyés avec lui, passés à llama.cpp (`-md`).
- Mesuré sur le PC (35B, streaming) : 2,66 token/s sans brouillon, 1,85 avec (3,2 mots par passage, 36 % acceptés). Plus lent sur un modèle à experts : chaque mot vérifié choisit ses experts. L'interface le déconseille pour ces modèles ; le gain vaut pour les modèles denses.
- Mesuré sur la Nano (35B UD-IQ1_S, streaming) : chargement 170 s, premier mot 262 s, 0,0225 token/s (44 s par mot). L'estimation (0,41) supposait le débit continu de la carte SD (92 Mo/s) ; le moteur attend en fait des lectures dispersées (56 par seconde). Changer la lecture anticipée du système demanderait sudo : écarté.
- Les estimations du streaming se recalent sur les réponses réelles de chaque appareil (médiane mesuré / estimé), seul et en groupe. Les vitesses en streaming ne faussent plus le rendement de calcul de l'appareil.
- Envoi : les fichiers déjà complets sur l'appareil ne sont ni renvoyés ni recomptés ; le projecteur d'images n'est plus exigé en streaming ; une réponse interrompue garde le texte déjà écrit.
- Piste matérielle : un SSD USB 3 sur la Nano (lectures dispersées des centaines de fois plus rapides qu'une carte SD) est le seul vrai levier pour le streaming des gros modèles à experts.

## Revue 43 : une recherche qui comprend la phrase

- Le champ de Rechercher accepte une phrase libre en français ou en anglais. Taille (« 7b », « moins de 3 Md », « entre 1 et 4 milliards », « petit », « gros »), mémoire (« dans 4 Go »), langue, licence, MoE, tri (« les plus récents »), capacités (code, vision, outils, raisonnement, sans censure...) et appareil (« pour le pi », « sur la jetson ») deviennent des filtres. Le reste est cherché dans les noms. Un lien ou un nom de dépôt Hugging Face collé ouvre sa fiche (`serveur/edgeslab/recherche.py`).
- Sous le champ, « Compris » montre chaque critère reconnu ; le retirer enlève ses mots de la phrase. Quand un critère tiré du texte ne laisse aucun résultat, il est relâché (langue, puis licence, MoE, capacités, taille) et affiché barré. Les filtres choisis dans la barre (taille, langue, licence, spécialité, MoE, tri) ne sont jamais relâchés.
- Exemples cliquables quand le champ est vide ; résultats vides : « Chercher sans « mot » » ou « Effacer les filtres ».
- Corrigé : le champ réécrivait la phrase 350 ms après chaque pause, ce qui supprimait l'espace de fin et collait le mot suivant.

## Revue 44 : connexion aux edges rapide et sans coupure

Mesuré avant : après un redémarrage du PC, la Pi revenait en 3,2 s, la Nano en 40 s. Après : la Pi en 3,2 s, la Nano en 6 s (dont 2,5 s de démarrage du serveur).

- Course entre routes (comme « happy eyeballs ») : toutes les routes sont essayées, une de plus toutes les 350 ms. La première liaison établie gagne, les autres essais sont abandonnés. Avant, elles étaient essayées l'une après l'autre, et chaque route morte coûtait 16 s.
- La route de la dernière liaison est retenue et passe devant au redémarrage. Une route directe qui marchait garde 2 s d'avance. Le secours par l'accueil du PC (Funnel) ne part qu'après 3 s.
- Les relais vus par chaque appareil sont retenus : la route « à travers la Pi » existe dès le démarrage, et le PC laisse 4 s au relais pour se connecter.
- Changement de route sans coupure : la nouvelle liaison est établie d'abord, et l'ancienne n'est fermée qu'une fois l'agent passé dessus. L'appareil ne passe plus « hors ligne » quand la route change. Aucun changement pendant un envoi, un test ou une réponse en cours.
- Latence d'une route : médiane des 5 dernières mesures. Une carte occupée un instant ne fait plus changer de route.
- Appareil hors ligne : ses routes légères (réseau local, câble, relais) sont sondées toutes les 2 s, et la reconnexion part dès qu'il répond. Après une coupure, nouvel essai au bout de 1 s, puis 5 s au plus (avant : jusqu'à 30 s).
- Fausses routes écartées : les adresses Docker (172.17.0.0/16) et toute adresse qui est aussi celle du PC. L'agent 1.9.4 n'annonce plus les adresses de ses interfaces virtuelles (Docker, VPN). La Nano était bloquée sur une route Docker « forcée ».
- Une route préférée (cliquée) ne bloque plus rien : si elle ne répond pas, le choix automatique reprend. Aucune boucle de relais : un appareil joint à travers B ne peut pas relayer B.
- Interface : « Pourquoi est-il coupé ? » (diagnostic), « La plus rapide / La plus sûre » et « Mesurer » sont retirés. Il reste « automatique : la plus rapide », une route préférée si on clique, et « Revenir à l'automatique ».
- Moins de charge sur les cartes : ticket iroh et Tailscale relus toutes les 5 min, voisins toutes les 2 min, tunnel iroh remesuré toutes les 2 min.

## Revue 45 : côtés vivants (orbes, couches, équilibrage) et installation directe sur l'edge

- Barre de gauche, tuiles de l'accueil, page d'un appareil, panneau de discussion : les points de couleur sont remplacés par des « thinking orbs » (bibliothèque `thinking-orbs` de Jakub Antalik, MIT, animations de points sur canvas), une animation par activité de l'edge : écrit une réponse (composing), tests (solving), charge un modèle (working), reçoit un fichier (connecting), porte des couches d'un modèle découpé (weaving), disponible (breathing), hors ligne (searching, gris), erreur (image figée, rouge). Teinte prise dans les couleurs du thème, fondu entre deux états, les états de repos s'immobilisent après 5 s, image fixe si le système demande moins d'animations (`components/Orbe.tsx`, adapté du composant AiOrb sans Tailwind).
- Panneau de droite d'une discussion (`components/Coulisses.tsx`, `GET /api/discussions/{id}/coulisses`) : une cellule par couche du modèle, colorée selon l'edge qui la calcule (GPU, processeur, lue sur le disque, aide). Pendant l'écriture, une onde traverse les couches à la vitesse mesurée. Un aide qui ne répond plus est hachuré en rouge. Avant le chargement, le plan prévu est affiché atténué. Temps prévu d'un token : calcul / réseau / disque. Groupe en mode « un edge par réponse » : file de chaque edge, celui qui répond, raison d'exclusion. Remplace « porte une partie des couches » et la ligne « Réparti avec ».
- Transfert (agent 1.9.5) : le téléchargement direct depuis Hugging Face tourne dans le service de l'agent (actions `telechargement` et `telechargement.etat`). Il continue si la liaison avec le PC tombe ou change de route, reprend seul après une coupure réseau (40 essais), et le PC le relance après un redémarrage de l'agent (reprise sur le `.partiel`). Jeton Hugging Face transmis pour les modèles protégés. Premier essai sans un octet reçu : repli immédiat sur l'envoi par le PC. Vitesse réelle remontée dans la progression.
- Recherche : un edge en ligne choisi, le bouton devient « Installer sur <edge> » (`POST /api/stock/installer`) : le PC et l'edge téléchargent en même temps. Essai réel : 88 Mo sur la Nano en 19 s.
- Limite mesurée, matérielle : la Nano sort sur Internet par la Pi (Ethernet 100 Mbit vers la Pi, puis Wi-Fi de la Pi), environ 5 Mo/s quel que soit le logiciel. Brancher la Nano directement sur la box. La carte SD de la Pi n'a plus que 0,34 Go libres.

## Revue 46 (2026-12-11)
- Fait : recommandations basées sur les vitesses mesurées en discussion (seul et en groupe), plancher 300 M, MoE (paramètres actifs), architectures hybrides, éditeurs reconnus, modèles spécialisés pénalisés ; débit d'un groupe = moyenne harmonique pondérée.
- Fait : la mémoire d'un serveur d'aide compte comme libre quand l'appareil est relancé seul (cause du « ne tient pas en mémoire » sur la Pi).
- Fait : toute erreur de discussion affiche sa cause et des réparations en un clic (arrêter le découpage, décharger, libérer la mémoire, supprimer un fichier abîmé, streaming, reposer la question).
- Vérifié : l'onglet Optimiser mesure déjà avant/après (gain en %, rien appliqué sans accord) ; en groupe, il renvoie vers chaque carte.
- Fait : GPU inutilisé détecté (modèle trop récent pour le moteur CUDA) ; GPU partiel -> essai mesuré avec plus de couches GPU (l'auto-optimiseur explore maintenant couches_gpu) puis comparaison des quantifications.
- Fait : Explorer pour un appareil : verdict immédiat d'après le nombre de paramètres, trop gros écartés côté PC (pages suivantes lues si besoin), tri par téléchargements quand on tape, voix/image/embeddings retirés pour discuter, nombres de paramètres GGUF aberrants ignorés.
- Fait (1.9.6) : partage d'écran de la Pi sur l'écran HDMI (wayvnc prenait le connecteur DSI vide) ; application de bureau : liens externes et « ouvrir une fenêtre » dans le navigateur du PC, micro autorisé (dictée Whisper) ; discussions : bouton Nouvelle discussion en tête, suppression, sélecteur de modèle avec recherche.
- À voir : quantification Q4 depuis Exécuter (étapes à reproduire) ; droits du bureau graphique de la Pi (relancer l'installation avec sudo).

## Revue 47 — Recherche au moule Cherry Studio (2026-12-13)
- [x] Kit `@cherrystudio/ui` (AGPL-3.0) copié dans `web/vendor/cherry-ui`, Tailwind 4 branché, thème sombre via la classe `dark`.
- [x] Onglet Rechercher = page Marketplace de Cherry (`pages/Trouver.tsx`) : usages, appareils en pastilles, cartes avec vrais logos, fiche en fenêtre.
- [ ] Coquille Cherry (barre d onglets, barre d icônes, colonne) pour toute l app.
- [ ] Catalogue local instantané + verdict 4 niveaux + score recalé sur nos mesures.
- [ ] Ajouter LICENSE AGPL-3.0 au dépôt.
- [ ] Refonte de TOUTE l app au moule Cherry : coquille, Accueil, Discuter, Appareils, Benchmark, Paramètres.

## Décodage spéculatif refait (2026-12-15)
- [x] Brouillon de la même famille pris dans le stock (même vocabulaire, au plus 35 % des paramètres), sinon celui publié avec le modèle.
- [x] Modèles à experts : 4 mots proposés au plus (12 pour un dense) ; plus de « X % plus lent » supposé.
- [x] Gain mesuré à chaque réponse contre les réponses sans brouillon ; retiré tout seul s'il ralentit.
- [x] Le proposer aussi dans Modèles › Optimiser (page Executer), quand la version proposée est dans le stock.
- [ ] Essai réel : LFM2-1.2B avec LFM2-350M en brouillon sur le nano.

## Accueil refait au moule Cherry Studio (2026-12-15)
- [x] Barre de saisie identique à « Nouvelle discussion » : le premier message ouvre la discussion.
- [x] « En cours » : schéma PC vers les edges actifs (liaison animée, étiquette), une ligne par tâche avec progression et Arrêter/Annuler.
- [x] Appareils en grille façon Launchpad, logos isométriques par type : Jetson, Raspberry Pi, edge pro (DGX Spark, Mac Studio, Ryzen AI Max), unité centrale, portable ; groupe ; ce PC.
- [x] Type d'appareil reconnu à la connexion : l'agent remonte le boîtier DMI et la batterie, le serveur en déduit « pro » ou « portable ».
- [x] Récent : discussions et tâches finies, groupées par jour.
- [ ] Vérifier « En cours » pendant une vraie tâche (aucune ne tournait au moment de la capture).
- [ ] Mettre à jour l'agent sur les edges pour qu'ils remontent le boîtier.

### Fenêtre au moule Cherry Studio (2026-12-15)
- [x] Barre de titre intégrée (sans cadre système) : réduire / agrandir / fermer dans l'application
- [x] Onglets en haut : chaque page ouverte reste en onglet, fermeture, nouvel onglet, mémorisés
- [x] Barre latérale repliable (bouton en haut à gauche)
- [x] Logo de groupe plus discret
- [x] Ouverture bloquée une fois sur deux : cause = réouverture pendant le docker compose stop de la fermeture précédente ; boucle de démarrage unique qui relance le serveur (reproduit puis corrigé, journal ~/.cache/edgeslab/bureau.log)
- [x] Repli de la barre latérale animé, icônes repliées un peu plus petites et plus espacées du logo
- [x] Barre latérale : bascule directe sans animation, toujours dépliée à l ouverture de l appli
- [x] Écran partagé (2026-12-15) : bouton sur l accueil (nouvelle discussion à droite), clic droit sur un onglet « Ouvrir à côté » / « Séparer », barre centrale réglable, chaque moitié adapte ses tailles
- [x] Accueil : bouton discussion temporaire (coin haut droit, comme Open WebUI)
- [x] Rubrique Modèles refaite (2026-12-16) : « Mes modèles » en cartes (caractéristiques, capacités, appareils en pile d icônes + liste déroulante, tient avec beaucoup d edges), téléchargements en cours / interrompus en cartes ; « Ajouter un modèle » en écran à part (grande recherche, usages en pastilles) ; bouton API.
- [x] Ajouter un modèle : classement « adapté à l edge » (vitesse estimée, taille utile, techniques GQA/MoE/hybride/MLA/fenêtre glissante, popularité), pastilles capacités et techniques, jauge mémoire grise (dépassement hachuré), menu Filtres (architecture, taille, contexte, vitesse minimum 2 tok/s par défaut), mode groupe choisi au plus rapide (équilibrage, découpage, disque) ou forcé.
- [x] Page Régler en trois étapes (Télécharger : appareil ou groupe, façon de le faire tourner, tableau des versions ; Déployer : où, objectif, contexte, cache KV, flash ; Tester). Recherche et Régler partagent rendement mesuré et surcoût mémoire.
- [ ] Régler, étape Déployer : lancer sur un groupe (découpage) depuis cette page ; décodage spéculatif à remettre.
- [x] Fiche d'un modèle refaite : description complète de Hugging Face (images, tableaux remis en forme) dans la langue de l'interface, schéma des couches lu dans config.json, cartes par appareil, fiche technique, infos Hugging Face, versions.
- [x] Logos des modèles dans toute la rubrique Modèles (icône de famille, sinon avatar Hugging Face de l'éditeur, sinon monogramme).
- [ ] Techniques lues dans les métadonnées GGUF (aujourd hui devinées d après l architecture).
- [ ] Capacités des modèles lues dans les métadonnées GGUF (aujourd hui devinées d après le nom).
- [x] Appli bureau : défilement à la molette progressif (WebKitGTK enable-smooth-scrolling)
- [x] Appli bureau : rendu par la carte graphique (DMA-BUF) réactivé ; mesuré même RAM (~550 Mo) et même processeur que le rendu logiciel, défilement fluide
- [x] Mes modèles : menu « Affichage » (regrouper par famille / éditeur / aucun, tri, capacités, taille, MoE), gardé d une visite à l autre
- [x] Mes modèles : boutons des cartes qui ne clignotent plus, bulle « Présent sur » (edges, état, lien vers l appareil), choix d appareil en liste décorée

## Connexions : moteurs joints par leur adresse (2026-12-16)

- [x] Bouton API de Mes modèles : fenêtre « Connexions » (réseau local / Internet), détail par connexion : moteur, adresse, latence, ce qui tourne (VRAM, slots), comportement 24 h / 7 j / 30 j (vitesse d'écriture, anatomie d'une requête, TTFT), activité récente, modèles servis (masquer sans supprimer).
- [x] Ajout d'une connexion : adresse avec port détecté (Ollama, llama.cpp, vLLM, LM Studio, OpenAI compatible), clé facultative, recherche sur le réseau local.
- [x] Discussions servies par une connexion (`cnx:<id>`), mesures enregistrées ; connexions listées dans « Vos edges ».
- [x] Modèles des connexions dans Mes modèles (« Sur le réseau ») et dans le sélecteur de nouvelle discussion.
- [x] « Servir EdgesLab » désactivé par défaut : Ce PC (/v1 sur 8484) ou réseau local (port 8486, clé Bearer, 2 points d'accès, 30 req/min par IP, IP privées seules), arrêt auto après inactivité, page d'analyse (KPI, graphe, par machine, par modèle, requêtes récentes).
- [x] Onglets déplaçables comme un navigateur (appuyer et tirer), trait d'insertion entre deux onglets, dépôt au centre d'un onglet = écran partagé (« Séparer » au clic droit pour défaire).
- [x] Benchmark sur une machine API : prompt court (écriture) et long (~1 000 tokens, lecture), 1 à 5 essais, sans cache de prompt, médianes et historique (tâche benchmark_cnx).

## Refonte Benchmark au moule Cherry (2026-12-16)
- [x] Liste des benchmarks à gauche (par jour, chiffre d'écriture), espace de travail à droite : Nouveau benchmark, détail, comparaison.
- [x] Quatre questions : Vitesse ; Conversation longue (Ralentissement, Contexte maximal) ; Endurance (Chauffe, Démarrage) ; Meilleurs réglages (Moteur, Quantification, GPU si la carte en a).
- [x] Retirés de l'interface : Général (doublon de Vitesse), Énergie (jamais mesurable), onglet Dépanner (déjà dans la fiche appareil). Anciens résultats toujours lisibles.
- [x] Cibles : edges, groupes (Vitesse seulement), machines API (Vitesse, essais 1/3/5).
- [x] Comparer : cocher 2 résultats ou plus, tableau côte à côte, meilleure valeur en gras, écart en %.
- [ ] Nettoyer le code mort : Lanceur (Tests.tsx), Resultats (Tableau.tsx) (le rapport PDF est dans l'en-tête de la liste).

## Refonte Appareils et suite (2026-12-17)
- [x] Page Appareils au moule de l'accueil : tuiles Edges / Groupes / Machines API, bouton retour
- [x] Bouton Tailscale en haut à droite : machines du tailnet, sinon lien vers Comptes et clés
- [x] Fiche d'un edge (page de l'appareil) au nouveau style
- [x] Fiche d'un groupe (remplace l'ancien bloc de gestion)
- [x] Fenêtres « Ajouter » : edge (page radar en cartes), groupe (fenêtre), machine API (fenêtre compacte)
- [x] Refonte des Paramètres (au moule de Cherry Studio : logos, choix illustrés)
- [x] Guide d'utilisation : 8 pages de présentation (fond noir, titres deux tons, captures réelles inclinées en 3D avec repères et logos), au premier lancement et depuis Paramètres
- [ ] Maquette d'une autre organisation de la page Appareils (proposition, sans toucher la page)

## Moteur choisi par la mesure et nettoyage du code (2026-12-27, version 1.9.14)

- [x] Le moteur llama.cpp récent (groupe arm64) est pris dès qu'il est mesuré au moins 10 % plus rapide sur l'appareil (3 mesures de chaque côté au minimum), ou quand l'auto-optimisation le recommande (`moteur=recent`).
- [x] Le moteur récent est essayé automatiquement : dès que le moteur de l'appareil a ses 3 mesures pour un modèle, les lancements suivants mesurent le moteur récent (3 fois), puis le plus rapide est gardé. Si l'essai échoue au lancement, retour au moteur de l'appareil, sans nouvel essai (règle 04 de la base de connaissances).
- [x] `-fitt` (llama.cpp choisit lui-même le nombre de couches sur le GPU) proposé comme candidat « auto » de l'auto-optimisation, mesuré comme les autres.
- [x] Décodage spéculatif sans fichier brouillon : tête MTP (`--spec-type draft-mtp`, détectée par la clé GGUF `nextn_predict_layers`) et `ngram-simple`, proposés comme candidats mesurés.
- [x] `-np 4 -kvu` : plusieurs requêtes servies en parallèle sur un cache KV partagé, sans mémoire en plus (moteurs récents seulement).
- [x] Nettoyage : copie inutilisée de l'interface Cherry Studio retirée (309 fichiers), 15 composants et pages orphelins, deux dépendances npm, 9 routes serveur que plus rien n'appelait, fonctions mortes côté Python. Environ 37 000 lignes en moins. L'agent Go était déjà sans code mort (`go vet`, `deadcode`).

## Plusieurs moteurs d'inférence, choisis selon le mode et par la mesure (2026-12-28, versions 1.10.0 à 1.10.5)

Sources croisées dans la base de connaissances : F18 (règle « un moteur par défaut, un moteur par mur »), F19 (plus de 20 moteurs comparés), F26 (moteur Rust de zéro), F27 (Rust sur GPU), F17 et F21 (pile des moteurs). Les moteurs de ces vidéos visent les cartes graphiques de PC (Strata, Basalt, vLLM) ou les Mac (Splash, OMLX) : aucun ne tourne sur la Jetson Nano (CUDA 10.2) ni sur le Raspberry Pi 3. Ils restent dans le choix pour ces cartes-là.

- [x] llama.cpp à jour : b13743 (28/12/2026) pour le PC, le moteur de groupe arm64 et les versions officielles, au lieu de b13145. Les sources de b13145 restent lues pour les appareils qui l'ont encore.
- [x] mistral.rs v0.9.5 (Rust, version officielle processeur ARMv8.0) : vrai moteur candidat sur les edges Linux à glibc 2.35 ou plus (Raspberry Pi). Installé, lancé et mesuré comme les autres candidats : gardé seulement s'il écrit au moins 10 % plus vite que llama.cpp sur l'appareil (3 mesures de chaque côté). Pas pour le streaming, le spéculatif ni les images. Mesuré sur le PC (x86, SmolLM2-135M Q4_0) : 40 tokens/s contre 106 à 114 pour llama.cpp.
- [x] distributed-llama v0.17.3 (découpage tensoriel) compilé par le Dockerfile pour arm64 (glibc 2.27 : Nano et Pi). En découpage, quand le modèle a une version convertie publiée par son auteur (Qwen3 0.6B/1.7B/8B, Llama 3.2 1B/3B, Llama 3.1 8B, DeepSeek R1 Distill 8B) et que le nombre de cartes convient (1, 2, 4… et au plus une par tête KV) : essai mesuré de distributed-llama, puis du RPC de llama.cpp, et le plus rapide est gardé. Le principal porte le fichier ; les aides lancent un worker sur leur adresse IPv4 du réseau local. Si distributed-llama échoue, retour au RPC sans nouvel essai.
- [x] Équilibrage : chaque carte garde le moteur le plus rapide mesuré pour sa copie du modèle.
- [x] Le moteur lancé et la raison (mesure, essai, mur) sont annoncés à chaque lancement et affichés sous chaque réponse.
- [x] Mesuré sur les vraies cartes le 28/12/2026 (versions 1.10.1 et 1.10.2) :
  - Raspberry Pi 3, SmolLM2-135M Q4_0 : llama.cpp b13743 installé et essayé tout seul, 1,2 fois plus rapide que b12852 sur les premières mesures (environ 10 contre 8,5 tokens/s), puis à égalité (1,07, sous le seuil de 10 %) : le Pi chauffe à 84-87 °C et toutes ses mesures sont bridées.
  - mistral.rs sur le Pi 3 : le modèle se charge puis « Instruction non permise » (code 132) ; la version publiée emploie des instructions (dotprod) absentes du Cortex-A53, comme du Cortex-A57 de la Nano. Écarté d'office sur ces processeurs, retiré du Pi.
  - Jetson Nano seule, SmolLM2-135M : llama.cpp b13743 sur processeur gardé, 1,2 fois plus rapide que le moteur CUDA b5050.
  - Nano + Pi 3 découpés, Qwen3-0.6B : distributed-llama 3,24 à 3,37 tokens/s (4 mesures), RPC de llama.cpp 5,31 à 5,43 tokens/s (5 mesures) : le RPC est gardé pour ce groupe. Premier chargement de distributed-llama : 25 min (958 Mo envoyés à la Nano à environ 1 Mo/s), puis 72 s par réponse.
- [x] Corrigé pendant ces essais : les mesures toujours bridées (Pi 3) empêchaient toute comparaison ; un serveur déjà chargé aux arguments identiques était réutilisé même quand l'essai demandait un autre moteur ; le premier candidat gagnant empêchait d'essayer les suivants ; un découpage chargé n'était jamais remplacé par l'autre moteur de découpage ; vérification de dllama (code 1 sur ARM) ; l'agent refusait les fichiers .m/.t de distributed-llama.
- [ ] mistral.rs sur les Cortex-A53/A57 : seulement en le compilant sans dotprod ; pas prévu (40 contre 110 tokens/s pour llama.cpp sur le PC).
- [x] llama.cpp récent avec CUDA 10.2 pour le GPU de la Nano : essayé le 28/12/2026 (compilation croisée, CUDA 10.2 de NVIDIA pour Ubuntu 18.04), impossible. Le code CUDA de llama.cpp récent est écrit en C++17 (494 « if constexpr ») et emploie le type bf16 (cuda_bf16.h, 47 fichiers) ; nvcc 10.2 ne connaît que le C++14 et n'a pas bf16. NVIDIA ne publie pas de CUDA plus récent pour la Nano (JetPack 4.6 est le dernier). Autre voie pour son GPU : le backend Vulkan de llama.cpp récent (pilote Vulkan 1.2 de la Nano).
- [x] Page de l'appareil, « Combinaison de moteurs » : le moteur retenu dans chaque situation (carte seule, modèle trop gros, découpage entre cartes, équilibrage des requêtes, plusieurs utilisateurs) avec sa raison, mesurée quand il y a des mesures.
- [x] Page de l'appareil, « Tous les moteurs » : chaque moteur de la base (toutes les versions et accélérations de llama.cpp, mistral.rs, distributed-llama, RPC, Strata, Basalt, MLX, Splash, OMLX, vLLM), son état (moteur de l'appareil, possible, pas encore intégré, version précédente, impossible), la raison, la vitesse mesurée par modèle et le moteur gardé pour chaque modèle.
- [x] llama.cpp b13743 Vulkan compilé par EdgesLab pour glibc 2.31 (étape « vulkan » du Dockerfile) : candidat mesuré sur la Jetson Nano à côté du CUDA b5050 et du processeur récent. Essai à la main le 28/12/2026, SmolLM2-135M Q4_0, 256 tokens : 36 tokens/s en écriture et 127 en lecture du prompt (processeur récent : 29 ; CUDA b5050 : 24).
- [x] llama.cpp lancé par EdgesLab sur le PC (« ce-pc-llama.cpp ») : llama-server du conteneur, sur le processeur, n'écoutant que sur 127.0.0.1 (port 18484), avec les modèles GGUF du stock (4,5 Go au plus, le conteneur étant limité à 6 Go). Lancé à la première requête, changé de modèle à la demande, arrêté après 15 minutes sans requête.
- [x] Choix du moteur sur le PC par la mesure : en discussion, parmi les moteurs de la même machine qui servent le même modèle (Ollama, llama.cpp d'EdgesLab, LM Studio...), chacun est mesuré 3 fois, puis le plus rapide répond s'il écrit au moins 10 % plus vite que celui choisi. Le moteur qui a répondu et la raison sont affichés sous la réponse.
- [x] GPU Intel du PC (Vulkan) : le conteneur reçoit seulement /dev/dri/renderD128 et le groupe render (docker-compose.yml), avec le pilote Vulkan de Mesa et le llama.cpp b13743 Vulkan officiel. Deuxième connexion « ce-pc-llama.cpp-vulkan » (port 18485), comparée par la mesure comme les autres. Mesuré le 28/12/2026 sur l'Intel UHD 620 : SmolLM2-135M 21 à 27 tokens/s (processeur 50), LFM2-1.2B Q4_K_M 6,7 tokens/s (processeur 10,1). Le processeur est gardé tout seul : ce GPU intégré partage la mémoire du processeur et n'apporte rien en écriture sur ce PC.
- [x] GPU du PC détecté automatiquement par l'application de bureau à chaque ouverture (au lieu de lignes écrites à la main dans docker-compose.yml) : nœuds de rendu Intel/AMD avec le groupe qui les possède, carte NVIDIA réservée par Docker si nvidia-container-toolkit est installé, nom lu dans la base pci.ids. Le tout va dans docker-compose.override.yml ; le serveur vérifie ce que le conteneur a vraiment reçu et l'affiche dans « Moteurs sur ce PC ». Les deux llama.cpp du PC sont distingués par leur accélération (processeur, Vulkan).
- [x] Étude de prima.cpp (OpenCPIL, MIT, ICLR 2026), code lu et essai mesuré à la main le 28/12/2026 sur Nano + Pi 3 : à répartition égale, son anneau écrit 2,2 à 2,3 fois plus vite que le RPC de llama.cpp (15,3 contre 7,1 tokens/s sur SmolLM2-135M Q8_0 ; 4,9 contre 2,1 sur Qwen2.5-0.5B), et sa version CUDA compile avec CUDA 10.2. Limites : architectures llama et qwen2 seulement, base llama.cpp de 2024, formats Q4_K/Q5_K/Q6_K/Q8_0 (pas Q4_0) pour sa répartition automatique, qui retire le Pi. Détails : knowledge_base/projets_open_source/prima_cpp.md.
- [x] Intégrer prima.cpp comme moteur de découpage mesuré (architectures llama et qwen2), à côté du RPC et de distributed-llama (1.10.6). Le serveur construit prima.cpp pour arm64 (version processeur, ZeroMQ statique, sans HiGHS ni fio : EdgesLab donne lui-même la répartition `-lw`, donc prima ne profile rien et n'écrit aucun fichier de 1 Go). Chaque rang n'écoute que sur son adresse du réseau local (EDGESLAB_HOTE), l'API reste sur 127.0.0.1, le PC n'est jamais un rang. Le choix entre prima.cpp, distributed-llama et le RPC se fait par la mesure : 3 essais de chacun, puis la meilleure médiane. Vérifié le 28/12/2026 sur Nano + Pi 3, SmolLM2-135M Q4_0 : prima.cpp 17,3 tokens/s, RPC 15,3, prima gardé. Corrigé au passage : la raison affichée suit le décompte des essais (« 2/3 », « 3/3 ») au lieu de rester sur celle du premier chargement.
- [x] Repérage d'autres projets pour l'IA sur petits appareils (ik_llama.cpp, llamafile, bitnet.cpp, T-MAC, PowerInfer, Cake, Parallax), clonés dans sources/ et ajoutés au catalogue de la base. Rien n'est repris sans l'accord de Yassine.
- [x] ik_llama.cpp et llamafile essayés pour les edges (28/12/2026), non intégrés. ik_llama.cpp n'active ses noyaux rapides qu'avec l'instruction dotprod, absente du Nano (Cortex-A57) et du Pi 3 (Cortex-A53). Llamafile 0.10.7 mesuré contre llama.cpp b13743 (SmolLM2-135M Q4_0) : 16,4 contre 45,3 tokens/s sur le Nano, 4,5 contre 10,9 sur le Pi 3. Détails : knowledge_base/inference_optimisation/application_edgeslab.md.
- [x] bitnet.cpp essayé sur le Nano (28/12/2026), non intégré : BitNet b1.58 2B-4T en I2_S écrit 0,56 token/s, contre 5,4 pour Llama-3.2-1B Q4_0 avec llama.cpp. Ses gains supposent l'instruction dotprod, absente du Cortex-A57.
- [x] Gros modèle sur plusieurs edges, automatique (1.10.7). Sur une discussion à un seul edge, un modèle trop gros pour lui appelle tout seul les autres edges en ligne ; l'edge choisi reste le principal. Dans un groupe comme sur un seul edge, EdgesLab choisit l'ensemble d'edges le plus rapide prévu parmi ceux où le modèle tient (comme l'ordonnanceur de prima.cpp, les edges lents inutiles sont laissés de côté), remplit d'abord le plus rapide, prend le principal parmi les plus rapides, puis choisit le moteur de découpage par la mesure (prima.cpp, distributed-llama, RPC). L'API /v1 fait de même quand aucun edge ne porte le modèle seul. prima.cpp est écarté si un aide n'a pas la place du fichier GGUF sur son disque (le RPC n'en a pas besoin). La page de discussion annonce avant l'envoi « découpé sur nano 24 + raspberrypi 4 couches · edges choisis automatiquement », ou « tient sur nano avec llama.cpp récent sur le processeur ».
- [x] Corrigé (1.10.7) : la mémoire rendue par l'arrêt du moteur en cours était surestimée. Les poids lus en mmap, déjà comptés dans MemAvailable, étaient recomptés via le VmRSS : 5,3 Go « utilisables » sur le Nano de 4 Go, Qwen2.5-7B Q4_0 lancé en découpage Nano + Pi et llama-server tué par le noyau faute de mémoire (28/12/2026). L'agent mesure maintenant à part ce que l'arrêt rend (mémoire anonyme ou baisse de MemAvailable, dont la mémoire CUDA de la Jetson), et le serveur borne à la RAM. Le même modèle est maintenant refusé en mémoire (seul le streaming est proposé).
- [x] Couches d'un découpage réglées par la mesure (1.10.7), comme l'auto-optimisation d'un edge seul. Une fois le moteur de découpage choisi (prima.cpp ou RPC), la répartition prédite est mesurée sur 3 réponses, puis ses voisines (un huitième des couches passé du principal à un aide, ou l'inverse). La plus rapide mesurée devient le nouveau point de départ, et la recherche s'arrête quand aucune voisine possible ne reste à mesurer (6 répartitions au plus). Une autre répartition ne remplace la prédite que si elle écrit au moins 5 % plus vite. Chaque vitesse garde les couches de chaque edge. Le moteur de découpage est comparé à sa meilleure répartition, pour que les essais moins bons ne le fassent pas changer. Une répartition choisie par l'utilisateur n'est jamais touchée. La raison est affichée sous chaque réponse, et l'aperçu de la discussion montre les couches réellement chargées. Mesuré le 28/12/2026 sur Nano + Pi 3, SmolLM2-135M Q4_0 avec prima.cpp : prédite nano 25 + pi 5, 19,7 tokens/s ; nano 21 + pi 9, 15,2 ; nano 29 + pi 1, 24,9 (+26 %), gardée.
- [x] Corrigé (1.10.7) : en rechargeant prima.cpp avec une autre répartition, le rang du Pi mourait pendant la première réponse (« raspberrypi s'est déconnecté »). L'ancienne tête du Nano tournait encore, ZeroMQ la reconnectait au nouveau rang, et son signal d'arrêt traversait l'anneau. L'ancienne tête est maintenant arrêtée avant le lancement des nouveaux rangs ; vérifié sur deux rechargements.
- [x] Bugs C3, C10, C11 (1.10.8). C3 : la fiche d'un modèle à tête MTP affiche « 64 + 1 MTP » au lieu de 65 couches (block_count du GGUF compte la couche MTP). C11 : constat durable « Souvent bridé par la chaleur » dans la santé de l'appareil, tiré des 30 dernières réponses (sur le Pi : 24 sur 30 à 80 °C ou plus, jusqu'à 88 °C). C10 : la reconnexion lente venait de l'envoi du nouvel agent sur un lien lent (6,3 Mo en 38 s vers la Nano) ; l'agent qui l'annonce le reçoit compressé en gzip (7,4 Mo -> 3,0 Mo ; Nano 36 s -> 26 s). Vérifié lors de la mise à jour 1.10.8 -> 1.10.9 : Nano de retour en 33 s au lieu de 50, Pi en 42 s au lieu de 67.
- [x] C4 (1.10.9) : page Discussion avec une seule colonne de navigation (le menu de l'application se replie en icônes, un clic le redéplie pour la visite) et un seul sélecteur « modèle · appareil » dans la zone de saisie : modèles à gauche avec le logo de leur éditeur, appareils à droite avec leur logo et l'état du modèle choisi sur chacun (chargé, tient et vitesse, ne tient pas et mémoire libre), groupes et connexions API. Variante B choisie par Yassine parmi 3 maquettes. L'Accueil et le Benchmark gardent pour l'instant leurs deux menus séparés.
- [x] C4 (1.10.10) : retour au modèle en haut et à l'appareil dans la zone de saisie, préférence de Yassine. Les gains de la 1.10.9 restent : une seule colonne de navigation, logos des modèles et des appareils, et pour chaque edge du menu des appareils, l'indication « ne tient pas » ou la vitesse estimée du modèle choisi.
- [x] Machines API (1.10.11) : le PC qui sert plusieurs moteurs (Ollama, llama.cpp, llama.cpp Vulkan) n'apparaît plus qu'une fois, sous le nom « Ce PC », dans le menu des appareils, la barre latérale et la page Appareils. Dans le menu, un clic prend le moteur le plus rapide mesuré, et une pastille par moteur (logo et vitesse) permet d'en choisir un autre. Logos ajoutés pour distributed-llama, mistral.rs, OMLX et BitNet ; Strata, Basalt et Splash gardent un monogramme faute de logo publié.
- [ ] Limite constatée : avec un Nano 4 Go et un Pi 3 1 Go, presque aucun modèle n'a besoin des deux (le Pi n'apporte que 0,5 Go). Le découpage automatique ne sera vraiment utile qu'avec des edges plus grands (Orin, Pi 5 8 Go).
- [x] Logos des moteurs d'inférence (llama.cpp : icône officielle ggml-org/llama-brand ; Ollama, LM Studio, vLLM : LobeHub, MIT ; MLX, SGLang : avatars de leurs organisations ; monogramme pour les autres), sur la page de l'appareil, les Machines API et sous chaque réponse. « Combinaison de moteurs » en cartes, « Tous les moteurs » avec barre de vitesse relative.
- [x] Calibration automatique des moteurs : 45 secondes après la connexion d'un appareil (s'il est libre depuis 2 minutes), et au démarrage pour le PC, chaque moteur candidat est mesuré 3 fois sur un petit modèle de référence (SmolLM2-135M Q4_0, 64 tokens lus, 128 écrits), puis le plus rapide est retenu. Rien n'est relancé tant que les mesures existent ; « Recalibrer » efface les mesures et recommence. Mesuré le 28/12/2026 sur la Jetson Nano, lancé tout seul après la reconnexion : llama.cpp b13743 processeur 37,0 tokens/s, Vulkan 35,9, CUDA b5050 24,3 ; Raspberry Pi 3 : b13743 9,2, b12852 8,6.
- [x] Notifications avec image : moteur changé sur un appareil ou une machine API (logo du moteur, nouveau, ancien, pourquoi) ; appareil connecté ou déconnecté, et changement de liaison (logo de l'appareil).
- [x] Machines API (« Moteurs sur ce PC ») : tous les moteurs qui tournent sur la machine d'une connexion (ports habituels sondés), leur vitesse mesurée par modèle, la comparaison sur les mêmes modèles et le plus rapide ; un moteur trouvé mais pas encore joint s'ajoute d'un clic ; les moteurs de la base absents sont listés avec ce qu'il leur faut.

## Spécialiser les modèles et mieux présenter les benchmarks (promis le 2026-12-28)

Plan détaillé : `carriere/plans/2026-12-28-specialiser-les-modeles.md` (hors dépôt public).
- [x] Récolte (1.11.0) : pouce haut, pouce bas et correction sous chaque réponse ; chaque note garde une copie de la conversation (relancer la réponse ou supprimer la discussion n'efface pas les données) ; page Entraîner avec le résumé par modèle et l'export JSONL au format MiniMind (SFT) et DPO. Vérifié : les deux fichiers exportés s'entraînent tels quels avec `train_lora.py` et `train_dpo.py` de MiniMind.
- [x] Connaissances sans entraînement (1.13.0) : collections de documents (PDF, texte, Markdown, code) sur la page Entraîner, découpées en morceaux de 800 caractères (chevauchement 100), vectorisées par embeddinggemma-300M servi par un llama-server du PC (port 18486, 127.0.0.1 seulement), recherche par cosinus en Python pur (4 morceaux, seuil 0,3) ; collections choisies dans le menu + de la discussion, sources numérotées sous la réponse. Collection Mémoire : une réponse notée bonne ou corrigée y entre toute seule, et en sort si la note est retirée. Vérifié sur le Nano (LFM2-1.2B) : avec une fiche du labo, réponse juste avec [1] ; sans, réponse inventée. Coût mesuré : le préremplissage du contexte ajouté fait monter le TTFT (30 s sur le Nano pour 4 morceaux).
- [x] Atelier d'entraînement MiniMind (1.13.0) : conteneur à part `edgeslab-entrainement` (dossier `entrainement/` : PyTorch 2.16 processeur, MiniMind, conversion GGUF de llama.cpp b13743), sans réseau, qui ne partage que `donnees/entrainement` avec EdgesLab (demande, progression ligne par ligne, GGUF). Page Entraîner : téléchargement de MiniMind-3 (138 Mo), LoRA / SFT complet / DPO, données = réponses notées ou fichier JSONL, nombre de passes choisi pour faire environ 90 pas, exemples généraux mélangés contre l'oubli, courbe de perte en direct avec le temps restant, essai avant / après sur les mêmes questions, modèle rangé dans le stock (`edgeslab/minimind-3-<nom>:Q8_0`). Mesuré : 12 exemples, LoRA 30 passes, 14 min sur le PC, perte de 1,2 à 0,016, 8 questions sur 8 apprises ; sur le Nano 67 à 71 t/s, sur le Pi 3 16 à 17 t/s, bonnes réponses, et « 2 + 3 = 5 » gardé. Limite constatée : une question reformulée hors des données (« On which port does EdgesLab run? ») n'est pas retrouvée : il faut plusieurs formulations par fait.
- [x] Boucle (1.14.0) : les entraînements d'un même nom forment une lignée (versions successives) ; une version est servie (bouton Essayer, API /v1 sous le nom court `minimind-3-<nom>`). Les retours donnés aux réponses de ses versions (et ceux du modèle de départ quand elle est partie des réponses notées) sont comptés depuis le dernier entraînement ; à partir du seuil (10 par défaut, réglable), un nouvel entraînement est proposé, lancé seulement sur clic, toujours depuis le modèle de base sur toutes les données. L'ancienne et la nouvelle version répondent aux mêmes questions (16 au plus) : la nouvelle n'est servie que si sa proximité moyenne avec les réponses attendues est meilleure ; sinon elle reste dans le stock, servable à la main. La version servie ne peut pas être supprimée.
- [ ] Benchmark : score unique par appareil et modèle (formule LocalScore), neuf profils prompt/écriture, tokens par joule, place de l'appareil dans les tableaux publics de llama.cpp (référence `knowledge_base/projets_open_source/benchmarks_materiel_tableaux_de_bord.md`).
- [ ] Historique des appareils en paliers (méthode beszel : 1 min sur 1 h jusqu'à 8 h sur 30 jours).
- [ ] Second avis d'estimation avec gguf-parser-go (mémoire à distance avant téléchargement, mémoire par machine pour le découpage).
