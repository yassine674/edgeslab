// français / anglais : un seul dictionnaire, la clé est le texte français court.
import { useSyncExternalStore } from "react";

export type Langue = "fr" | "en";

const EN: Record<string, string> = {
  Accueil: "Home",
  Modèles: "Models",
  Appareils: "Devices",
  Exécuter: "Run",
  Tests: "Tests",
  "en ligne sur": "online of",
  "Tester": "Test",
  "Changer les réglages": "Change settings",
  "Régler": "Tune",
  "Disponible": "Available",
  Benchmark: "Benchmark",
  "Tableau de bord": "Dashboard",
  "Exécuter un modèle": "Run a model",
  "Ajouter un appareil": "Add a device",
  "Choisir un modèle": "Pick a model",
  "Vos edges": "Your edges",
  "Dernière discussion": "Last chat",
  Reprendre: "Resume",
  "Tâches récentes": "Recent tasks",
  "Aucune tâche pour l'instant.": "No tasks yet.",
  "En train de travailler": "Working",
  "Travail terminé": "Work done",
  "Au repos": "Idle",
  "Hors ligne": "Offline",
  "Hors connexion": "Disconnected",
  "Hors ligne : les appareils du réseau local restent joignables": "Offline: devices on the local network stay reachable",
  "De nouveau connecté": "Back online",
  "En attente d'approbation": "Waiting for approval",
  "Modèle chargé": "Model loaded",
  "Aucun modèle chargé": "No model loaded",
  "Réseau local": "Local network",
  "À distance": "Remote",
  via: "via",
  "Chercher un modèle sur Hugging Face": "Search a model on Hugging Face",
  Tous: "All",
  Texte: "Text",
  Image: "Image",
  Embeddings: "Embeddings",
  "Recommandés pour les edges": "Recommended for edges",
  "Choisis pour bien tourner sur de petits appareils, tailles relevées sur Hugging Face.":
    "Picked to run well on small devices, sizes read from Hugging Face.",
  "Résultats Hugging Face": "Hugging Face results",
  "Téléchargements": "Downloads",
  "Populaires": "Popular",
  "Les plus aimés": "Most liked",
  "Récents": "Recent",
  "paramètres": "parameters",
  contexte: "context",
  Contexte: "Context",
  versions: "versions",
  "Sur vos appareils": "On your devices",
  Versions: "Versions",
  Format: "Format",
  Taille: "Size",
  "Bits/poids": "Bits/weight",
  "Perte de qualité": "Quality loss",
  "Dans le stock du PC": "In the PC stock",
  "Télécharger sur le PC": "Download to the PC",
  "À fabriquer sur le PC": "To build on the PC",
  Description: "Description",
  "Fiche du modèle d'origine": "Original model card",
  "Aucune description disponible.": "No description available.",
  Licence: "License",
  Auteur: "Author",
  "Modèle de base": "Base model",
  "Tient": "Fits",
  "Juste": "Tight",
  "Trop gros": "Too big",
  "Streaming": "Streaming",
  "Présentation": "Overview",
  "Utiliser sur": "Use on",
  "Trop gros pour la mémoire, mais il peut tourner en lisant ses poids depuis le disque": "Too big for memory, but it can run by reading its weights from disk",
  "débit du disque mesuré": "measured disk speed",
  "débit du disque supposé": "assumed disk speed",
  "Rien ne tient sur cet appareil.": "Nothing fits on this device.",
  "Objectif": "Goal",
  "Équilibré": "Balanced",
  "Le plus rapide": "Fastest",
  "Moins de mémoire": "Least memory",
  "Moins d'énergie": "Least energy",
  "Proposition d'EdgesLab": "EdgesLab proposal",
  "Pourquoi ces réglages": "Why these settings",
  Réglages: "Settings",
  Quantification: "Quantization",
  "Cache KV": "KV cache",
  "Couches sur le GPU": "Layers on the GPU",
  Couches: "Layers",
  "Limite utilisable": "Usable limit",
  Mesures: "Measurements",
  Paramètres: "Parameters",
  "Pas de GPU sur cet appareil": "No GPU on this device",
  "Estimé contre mesuré": "Estimated vs measured",
  Threads: "Threads",
  "Micro-lot": "Micro-batch",
  "Flash attention": "Flash attention",
  Poids: "Weights",
  Calcul: "Compute",
  Moteur: "Engine",
  "Marge système": "System margin",
  "Utilisé par le système": "Used by the system",
  Libre: "Free",
  "Mémoire estimée": "Estimated memory",
  "Mémoire mesurée": "Measured memory",
  "Vitesse estimée": "Estimated speed",
  "Vitesse mesurée": "Measured speed",
  "Lancer la discussion": "Start chatting",
  "Télécharger puis lancer": "Download then start",
  "Lancer un test": "Run a test",
  "Ligne de commande": "Command line",
  "Toutes les versions sur cet appareil": "All versions on this device",
  "Choisissez un modèle": "Choose a model",
  "Choisissez un appareil": "Choose a device",
  Appareil: "Device",
  Modèle: "Model",
  "Aucun appareil approuvé.": "No approved device.",
  "Ajoutez un edge pour commencer : une commande à copier, et il apparaît ici.":
    "Add an edge to begin: copy one command and it shows up here.",
  "Mesures en direct": "Live metrics",
  Mémoire: "Memory",
  Processeur: "CPU",
  Température: "Temperature",
  GPU: "GPU",
  Puissance: "Power",
  Swap: "Swap",
  "Partage d'écran": "Screen sharing",
  "Voir l'écran": "View screen",
  "Fermer l'écran": "Close screen",
  "Le partage ne tourne que pendant que ce panneau est ouvert.":
    "Sharing only runs while this panel is open.",
  Matériel: "Hardware",
  Carte: "Board",
  "Cœurs": "Cores",
  RAM: "RAM",
  Accélération: "Acceleration",
  Système: "System",
  Disque: "Disk",
  "Modèles sur l'appareil": "Models on the device",
  Historique: "History",
  "Estimation contre mesure": "Estimate vs measurement",
  Approuver: "Approve",
  Oublier: "Forget",
  Renommer: "Rename",
  Copier: "Copy",
  Copié: "Copied",
  "Collez cette commande dans un terminal de l'appareil (SSH ou clavier).":
    "Paste this command in a terminal on the device (SSH or keyboard).",
  "L'appareil apparaîtra tout seul ici. Le jeton expire dans 30 minutes.":
    "The device will show up here by itself. The token expires in 30 minutes.",
  "Nouveaux appareils détectés": "New devices detected",
  "Vérifiez que le même code s'affiche sur l'appareil.":
    "Check that the same code shows on the device.",
  Code: "Code",
  Envoyer: "Send",
  "Écrivez un message": "Write a message",
  Arrêter: "Stop",
  "Arrêter le moteur": "Stop the engine",
  "Envoi du modèle": "Sending the model",
  "Préparation du moteur": "Preparing the engine",
  "Chargement du modèle": "Loading the model",
  Génération: "Generating",
  "tokens/s": "tokens/s",
  "Premier mot": "First token",
  Lecture: "Prompt",
  Écriture: "Writing",
  Chargement: "Load",
  Énergie: "Energy",
  Rapide: "Quick",
  Général: "General",
  "Tests de base": "Base tests",
  "Tests ciblés": "Targeted tests",
  Lancer: "Run",
  "En cours": "Running",
  Terminé: "Done",
  Erreur: "Error",
  Annulé: "Cancelled",
  Annuler: "Cancel",
  Score: "Score",
  Simple: "Simple",
  Avancé: "Advanced",
  "Aucun résultat pour l'instant": "No results yet",
  "Lancez un test sur un appareil : les résultats s'affichent ici et se comparent entre appareils.":
    "Run a test on a device: results show up here and compare across devices.",
  "Stock du PC": "PC stock",
  "Langue": "Language",
  "Thème": "Theme",
  Clair: "Light",
  Sombre: "Dark",
  "Nouvelle discussion": "New chat",
  Discussions: "Chats",
  "Effacer": "Delete",
  "Fermer": "Close",
  "Connexion…": "Connecting…",
  "Aucun appareil pour l'instant.": "No device yet.",
  "Moteur d'inférence": "Inference engine",
  "Détails": "Details",
  "Mesuré": "Measured",
  "Estimé": "Estimated",
  "Écart": "Gap",
  "Mémoire au chargement": "Memory at load",
  "Moteur, colonne llama.cpp : mémoire mesurée moins les tampons rapportés (processus, tokenizer, pilote GPU).": "Engine, llama.cpp column: measured memory minus reported buffers (process, tokenizer, GPU driver).",
  "Surcoût du moteur mesuré sur cet appareil": "Engine overhead measured on this device",
  Diagnostic: "Diagnosis",
  Images: "Images",
  "Pas encore de discussion.": "No chat yet.",
  "Aide d'un modèle réparti": "Helping a split model",
  "Démarrage des appareils aides": "Starting helper devices",
  "Préparer": "Prepare",
  "Mesurer": "Measure",
  "Comptes et clés": "Accounts and keys",
  "Résultats": "Results",
  "Mes modèles": "My models",
  "Catalogue": "Catalog",
  "Explorer": "Explore",
  "Choisir pour moi": "Choose for me",
  "Rechercher": "Search",
  "Rechercher un modèle": "Search a model",
  "Optimiser": "Optimize",
  "Commencer": "Start",
  "Régler l'optimisation": "Tune the settings",
  "Supprimer": "Delete",
  "Quel modèle choisir ?": "Which model should I pick?",
  "Dites ce que vous voulez faire : EdgesLab classe les modèles pour chacun de vos appareils.": "Say what you want to do: EdgesLab ranks the models for each of your devices.",
  "Rien à signaler": "All clear",
  "Santé de l'appareil": "Device health",
  "Ni swap, ni bridage, ni coupure d'alimentation pendant ce test : l'appareil a tourné à plein régime.": "No swap, no throttling, no power drop during this test: the device ran at full speed.",
  "Qualité mesurée sur le PC": "Quality measured on the PC",
  "Mesurer la qualité": "Measure quality",
  "Fabriquer": "Build",
  "Recharger": "Reload",
  "Rien à afficher.": "Nothing to show.",
  "jamais": "never",
  "à l'instant": "just now",
  "il y a": "",
  "Aucun modèle dans le stock du PC.": "No model in the PC stock.",
  "Recherche impossible : ": "Search failed: ",
  "Le PC télécharge le modèle une seule fois, puis l'envoie aux appareils.":
    "The PC downloads the model once, then sends it to the devices.",
  "vitesse d'écriture": "writing speed",
  "Meilleur résultat par appareil": "Best result per device",
  "Vitesse d'écriture selon la longueur du contexte": "Writing speed by context length",
  "Ralentissement à la chauffe": "Slowdown under heat",
  "Qualité contre vitesse": "Quality vs speed",
  "Effet des couches sur le GPU": "Effect of GPU layers",
  "Énergie par token": "Energy per token",
  "Part du cache KV dans la mémoire": "KV cache share of memory",
  "Démarrage à froid et à chaud": "Cold and warm start",
  "Limite mémoire": "Memory limit",
  "mesures": "measurements",
  "Discuter": "Chat",
  "Réglages automatiques": "Automatic settings",
  "Modifié": "Edited",
  "Revenir à la proposition": "Back to the proposal",
  "pour": "for",
  "Ouvrir": "Open",
  "Code d'appairage": "Pairing code",
  "Commande d'installation": "Install command",
  "Erreur de connexion au PC": "Connection to the PC lost",
}

const TESTS_FR: Record<string, [string, string]> = {
  rapide: ["Vitesse", "Vitesse de lecture et d'écriture, premier mot, mémoire."],
  general: ["Vitesse (ancien test complet)", "Le rapide, avec trois tailles de texte et un démarrage à froid."],
  contexte_long: ["Conversation longue · Ralentissement", "La vitesse baisse-t-elle quand la conversation s'allonge ?"],
  limite_memoire: ["Conversation longue · Contexte maximal", "Quel est le plus grand contexte possible avant de saturer ?"],
  chauffe: ["Endurance · Chauffe", "L'appareil ralentit-il après quelques minutes ?"],
  gpu: ["Meilleurs réglages · GPU", "Gain avec 0, la moitié ou toutes les couches sur le GPU."],
  demarrage: ["Endurance · Démarrage", "Combien de temps pour charger le modèle, à froid et à chaud ?"],
  energie: ["Énergie (ancien test)", "Combien de tokens par joule ?"],
  quantification: ["Meilleurs réglages · Quantification", "Q4 contre Q8 : vitesse, mémoire et qualité."],
  optimisation: ["Meilleurs réglages · Moteur", "Quels réglages font répondre ce modèle le plus vite sur cette carte ?"],
};
const TESTS_EN: Record<string, [string, string]> = {
  rapide: ["Speed", "Prompt and writing speed, first token, memory."],
  general: ["Speed (old full test)", "The quick test, with three text sizes and a cold start."],
  contexte_long: ["Long conversation · Slowdown", "Does speed drop as the conversation grows?"],
  limite_memoire: ["Long conversation · Max context", "What is the largest context before saturating?"],
  chauffe: ["Endurance · Heat", "Does the device slow down after a few minutes?"],
  gpu: ["Best settings · GPU", "Gain with 0, half or all layers on the GPU."],
  demarrage: ["Endurance · Startup", "How long to load the model, cold and warm?"],
  energie: ["Energy (old test)", "How many tokens per joule?"],
  quantification: ["Best settings · Quantization", "Q4 vs Q8: speed, memory and quality."],
  optimisation: ["Best settings · Engine", "Which settings (threads, micro-batch, KV cache) answer fastest?"],
};

const RAISONS: Record<string, { fr: (p: any) => string; en: (p: any) => string }> = {
  objectif_equilibre: {
    fr: () => "La meilleure qualité qui garde au moins 60 % de la vitesse maximale et 15 % de marge mémoire.",
    en: () => "The best quality that keeps at least 60% of the top speed and a 15% memory margin.",
  },
  objectif_rapide: {
    fr: () => "Le plus de tokens par seconde, sans descendre sous environ 4,5 bits par poids.",
    en: () => "The most tokens per second, without going below about 4.5 bits per weight.",
  },
  objectif_memoire: {
    fr: () => "Le moins de mémoire possible, au même plancher de qualité.",
    en: () => "The least memory possible, at the same quality floor.",
  },
  objectif_energie: {
    fr: () => "Sur un même appareil, finir plus vite consomme moins par token : à confirmer par le test Énergie.",
    en: () => "On the same device, finishing faster costs less per token: confirm with the Energy test.",
  },
  processeur_q4_0: {
    fr: () => "Processeur sans DotProd (Cortex-A53, A57) : llama.cpp y accélère le Q4_0, pas le Q4_K_M.",
    en: () => "CPU without DotProd (Cortex-A53, A57): llama.cpp speeds up Q4_0 there, not Q4_K_M.",
  },
  processeur_comparer_q4_0: {
    fr: (p) => `Processeur sans DotProd : llama.cpp n'y accélère pas le ${p.format}. Pour la vitesse, essayez la version Q4_0.`,
    en: (p) => `CPU without DotProd: llama.cpp does not speed up ${p.format} there. For speed, try the Q4_0 version.`,
  },
  version_a_fabriquer: {
    fr: (p) => `La version ${p.format} n'existe pas sur Hugging Face : le PC la fabriquera depuis ${p.depuis}.`,
    en: (p) => `No ${p.format} file on Hugging Face: the PC will build it from ${p.depuis}.`,
  },
  contexte_reduit: {
    fr: (p) => `Contexte réduit de ${p.demande} à ${p.retenu} tokens pour tenir en mémoire.`,
    en: (p) => `Context reduced from ${p.demande} to ${p.retenu} tokens to fit in memory.`,
  },
  kv_quantifie: {
    fr: (p) => `Cache KV en ${p.type} : moitié moins de mémoire qu'en f16, perte négligeable (demande la flash attention).`,
    en: (p) => `KV cache in ${p.type}: half the memory of f16, negligible loss (needs flash attention).`,
  },
  micro_lot_reduit: {
    fr: (p) => `Micro-lot de ${p.valeur} : le tampon de calcul rétrécit, la lecture du prompt est un peu plus lente.`,
    en: (p) => `Micro-batch of ${p.valeur}: the compute buffer shrinks, prompt reading is a bit slower.`,
  },
  gpu_complet: {
    fr: (p) => `Toutes les couches (${p.couches}) sur la carte graphique (${p.acceleration.toUpperCase()}).`,
    en: (p) => `All layers (${p.couches}) on the graphics card (${p.acceleration.toUpperCase()}).`,
  },
  cpu_seul: {
    fr: (p) => `Pas de carte graphique utilisable : ${p.threads} threads, un par cœur physique (l'hyperthreading ralentit llama.cpp).`,
    en: (p) => `No usable graphics card: ${p.threads} threads, one per physical core (hyperthreading slows llama.cpp down).`,
  },
  energie_threads: {
    fr: (p) => `Le GPU fait le travail : ${p.threads} threads suffisent côté processeur.`,
    en: (p) => `The GPU does the work: ${p.threads} CPU threads are enough.`,
  },
  sous_plancher_qualite: {
    fr: () => "Seules des versions sous 4,5 bits tiennent : la qualité baisse nettement.",
    en: () => "Only versions under 4.5 bits fit: quality drops noticeably.",
  },
  rien_ne_tient: {
    fr: () => "Aucune version ne tient dans la mémoire disponible, même au plus petit contexte.",
    en: () => "No version fits in the available memory, even at the smallest context.",
  },
};

let langue: Langue = ((): Langue => {
  try {
    const l = localStorage.getItem("edgeslab.langue");
    if (l === "fr" || l === "en") return l;
  } catch {
    /* stockage indisponible */
  }
  return navigator.language?.startsWith("fr") ? "fr" : "en";
})();
const abonnes = new Set<() => void>();

export function changerLangue(l: Langue) {
  langue = l;
  document.documentElement.lang = l;
  try {
    localStorage.setItem("edgeslab.langue", l);
  } catch {
    /* rien */
  }
  abonnes.forEach((f) => f());
}

export function useLangue(): Langue {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => langue,
  );
}

export function t(fr: string): string {
  return langue === "fr" ? fr : (EN[fr] ?? fr);
}
export function langueActuelle(): Langue {
  return langue;
}
export function nomTest(type: string): string {
  return (langue === "fr" ? TESTS_FR : TESTS_EN)[type]?.[0] ?? type;
}
export function questionTest(type: string): string {
  return (langue === "fr" ? TESTS_FR : TESTS_EN)[type]?.[1] ?? "";
}
export function raison(code: string, params: any = {}): string {
  const r = RAISONS[code];
  return r ? r[langue](params) : code;
}
