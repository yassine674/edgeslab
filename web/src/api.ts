// accès au serveur du PC + état partagé en direct (événements SSE).
import { useSyncExternalStore } from "react";
import type { Constat } from "./components/Constats";

export type Mesure = {
  couches_ram?: number[];   // part de chaque couche du modèle lancé en mémoire (%)
  couches_lues?: number[];  // couches lues sur le disque depuis la seconde précédente
  t: number;
  ram_totale: number;
  ram_disponible: number;
  ram_utilisee: number;
  swap_utilise: number;
  cpu_pct: number;
  freq_mhz?: number;
  temp_c?: number;
  temp_gpu_c?: number;
  gpu_pct?: number;
  puissance_w?: number;
  bridage?: boolean;
  alertes?: string[];
  moteur_rss?: number;
  disque_libre: number;
  agent_rss: number;
  aide_rss?: number;
};

export type Appareil = {
  id: string;
  nom: string;
  statut: "approuve";
  en_ligne: boolean;
  vu: number | null;
  materiel: any;
  fiche: { nom_carte: string; famille: string; bande_passante_go_s: number | null; type_memoire: string | null };
  acceleration: "cpu" | "cuda" | "vulkan" | "metal";
  rendement: number | null;
  surcout_moteur?: number | null;
  sante?: Constat[];
  aide?: { actif: boolean; hote?: string; port?: number } | null;
  agent?: { version: string | null; a_jour: boolean } | null;
  compat?: string | null;
  moteur: {
    etat: string;
    modele?: string;
    args?: string[];
    detail?: string;
    chargement_s?: number;
    memoire_octets?: number;
    tampons?: { poids?: number; cache_kv?: number; calcul?: number; sortie?: number } | null;
    couches_gpu?: [number, number] | null;
    arret?: string;
    journal?: string[];
  };
  modeles_locaux: { chemin: string; taille: number }[];
  mesure: Mesure | null;
  liaison: { type: "local" | "passerelle" | "distant" | "direct" | "via" | "pont" | "iroh" | "tailscale"; via?: string; adresse?: string; route?: string } | null;
  activite: { type: string; libelle: string; tache: string; depuis: number } | null;
  moteur_choisi: { variante: string; acceleration: string; titre?: string; ok: boolean; sortie?: string; diagnostic?: { explication: string; commande: string | null } | null } | null;
  connexion: { hote: string; utilisateur: string; port: number; via: string | null; empreinte: string | null; route?: string | null; politique?: string } | null;
  probleme: { code: string; message: string; t?: number } | null;
  installes?: string[];
  observations?: any[];
};

export type Tache = {
  id: string;
  type: string;
  sous_type: string | null;
  appareil: string | null;
  modele: string | null;
  etat: "en_cours" | "termine" | "erreur" | "annule";
  progression: number;
  message: string | null;
  parametres: any;
  resultat: any;
  cree: number;
  fini: number | null;
};

export type ModeleStock = {
  id: string;
  depot: string;
  format: string;
  fichiers: string[];
  taille_octets: number;
  architecture: any;
  categorie: string | null;
  origine: string;
  perplexite: number | null;
  cree: number;
  projecteur?: { fichier: string; taille_octets: number } | null;
};

// modèles de parole (Whisper) et d'images (SD-Turbo) : dans le stock, mais pas des LLM
export const CATEGORIES_MEDIA = ["parole", "generation"];
export const estLLM = (m: Pick<ModeleStock, "categorie">) => !CATEGORIES_MEDIA.includes(m.categorie ?? "");

export class ErreurApi extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

export async function api<T = any>(chemin: string, options: { methode?: string; corps?: any } = {}): Promise<T> {
  const r = await fetch(chemin, {
    method: options.methode ?? (options.corps !== undefined ? "POST" : "GET"),
    headers: options.corps !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: options.corps !== undefined ? JSON.stringify(options.corps) : undefined,
  });
  const texte = await r.text();
  const donnees = texte ? JSON.parse(texte) : null;
  if (!r.ok) {
    throw new ErreurApi(donnees?.erreur ?? donnees?.detail ?? `HTTP ${r.status}`, donnees?.code ?? String(r.status));
  }
  return donnees as T;
}

// --- état partagé -----------------------------------------------------------------------
type Etat = {
  pret: boolean;
  connecte: boolean;
  version: string;
  adresse: string;
  appareils: Record<string, Appareil>;
  taches: Record<string, Tache>;
  stock: ModeleStock[];
  tests: Record<string, { groupe: string; duree: string; accel?: boolean }>;
};

const HISTO = 600;
let etat: Etat = { pret: false, connecte: false, version: "", adresse: "", appareils: {}, taches: {}, stock: [], tests: {} };
const series: Record<string, Mesure[]> = {};
let versionSeries = 0;
const abonnes = new Set<() => void>();

function notifier() {
  abonnes.forEach((f) => f());
}
function maj(p: Partial<Etat>) {
  etat = { ...etat, ...p };
  notifier();
}

export function useEtat<T>(choix: (e: Etat) => T): T {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => choix(etat),
  );
}

export function useSeries(id: string | null | undefined): Mesure[] {
  useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => versionSeries,
  );
  return id ? (series[id] ?? []) : [];
}

export async function rechargerStock() {
  const s = await api<{ modeles: ModeleStock[] }>("/api/stock");
  maj({ stock: s.modeles });
}

async function chargerSeries(id: string) {
  try {
    const m = await api<Mesure[]>(`/api/appareils/${id}/mesures`);
    series[id] = m.slice(-HISTO);
    versionSeries++;
    notifier();
  } catch {
    /* hors ligne */
  }
}

export async function demarrer() {
  const e = await api<any>("/api/etat");
  const appareils: Record<string, Appareil> = {};
  for (const a of e.appareils) appareils[a.id] = a;
  const taches: Record<string, Tache> = {};
  for (const t of e.taches) taches[t.id] = t;
  maj({ pret: true, version: e.version, adresse: e.adresse, appareils, taches, stock: e.stock, tests: e.tests });
  Object.keys(appareils).forEach(chargerSeries);
  ecouter();
}

const abonnesJournal = new Set<(l: { suivi: string; ligne: string; genre: string; remplace?: boolean }) => void>();
export function suivreJournal(suivi: string, f: (l: { ligne: string; genre: string; remplace?: boolean }) => void) {
  const g = (l: any) => l.suivi === suivi && f(l);
  abonnesJournal.add(g);
  return () => void abonnesJournal.delete(g);
}

let nbAttente = 0;
let source: EventSource | null = null;
function ecouter() {
  source?.close();
  source = new EventSource("/api/evenements");
  source.onopen = () => maj({ connecte: true });
  source.onerror = () => maj({ connecte: false });
  source.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "appareil") {
      const a = m.donnees as Appareil;
      const avant = etat.appareils[a.id];
      const nouveau = !avant;
      if (avant && avant.en_ligne !== a.en_ligne && a.en_ligne !== undefined) {
        notification({ titre: a.nom, famille: a.fiche?.famille, etat: a.en_ligne ? "ok" : "hors",
          texte: a.en_ligne ? (enFr() ? "Connecté" : "Connected") : (enFr() ? "Déconnecté" : "Disconnected"),
          detail: a.en_ligne && a.liaison ? `${enFr() ? "Liaison" : "Link"} : ${liaison(a.liaison.type)}${a.liaison.adresse ? ` · ${a.liaison.adresse}` : ""}` : null });
      } else if (avant?.en_ligne && a.en_ligne && avant.liaison?.type && a.liaison?.type && avant.liaison.type !== a.liaison.type) {
        notification({ titre: a.nom, famille: a.fiche?.famille, etat: "change",
          texte: `${enFr() ? "Liaison" : "Link"} : ${liaison(a.liaison.type)}`,
          detail: `${enFr() ? "remplace" : "replaces"} ${liaison(avant.liaison.type)}` });
      }
      maj({ appareils: { ...etat.appareils, [a.id]: { ...etat.appareils[a.id], ...a } } });
      if (nouveau) chargerSeries(a.id);
    } else if (m.type === "moteur") {
      const d = m.donnees;
      notification({ titre: `${enFr() ? "Moteur changé" : "Engine changed"} · ${d.nom}`, moteur: d.cle, famille: d.famille,
        etat: "change", texte: d.apres, detail: `${enFr() ? "remplace" : "replaces"} ${d.avant}${d.raison ? ` — ${d.raison}` : ""}` });
    } else if (m.type === "calibration") {
      const d = m.donnees;
      notification({ titre: `${enFr() ? "Calibration terminée" : "Calibration done"} · ${d.nom}`, moteur: d.cle, famille: d.famille, etat: "ok",
        texte: d.titre + (d.tokens_s ? ` · ${d.tokens_s} tok/s` : ""),
        detail: d.raison ?? (d.moteurs ? (enFr() ? `le plus rapide de ${d.moteurs} moteurs mesurés${d.gain ? `, ${d.gain} fois le plus lent` : ""}` : `fastest of ${d.moteurs} measured engines`) : null) });
    } else if (m.type === "appareil_supprime") {
      const copie = { ...etat.appareils };
      delete copie[m.donnees.id];
      maj({ appareils: copie });
    } else if (m.type === "mesures") {
      const { appareil, mesure } = m.donnees;
      const s = (series[appareil] ??= []);
      s.push(mesure);
      if (s.length > HISTO) s.splice(0, s.length - HISTO);
      versionSeries++;
      const a = etat.appareils[appareil];
      if (a) etat = { ...etat, appareils: { ...etat.appareils, [appareil]: { ...a, mesure } } };
      notifier();
    } else if (m.type === "attente") {
      const liste = m.donnees as { nom: string }[];
      if (liste.length > nbAttente) toast(`${liste[liste.length - 1].nom} demande à rejoindre EdgesLab : Appareils, Ajouter un appareil.`);
      nbAttente = liste.length;
    } else if (m.type === "journal") {
      abonnesJournal.forEach((f) => f(m.donnees));
    } else if (m.type === "tache") {
      const t = m.donnees as Tache;
      maj({ taches: { ...etat.taches, [t.id]: t } });
      if (t.etat !== "en_cours" && (t.type === "telechargement" || t.type === "quantification" || t.type === "qualite")) {
        rechargerStock();
      }
    }
  };
}

// flux d'une tâche (rejoue tout depuis le début, puis en direct)
export function suivreTache(id: string, surEvenement: (ev: any) => void): () => void {
  const s = new EventSource(`/api/taches/${id}/flux`);
  s.onmessage = (e) => {
    const ev = JSON.parse(e.data);
    surEvenement(ev);
    if (ev.type === "termine" || ev.type === "erreur" || ev.type === "annule" || ev.type === "etat") s.close();
  };
  s.onerror = () => {
    // la fin du flux ferme la connexion : on ne relance pas
    s.close();
  };
  return () => s.close();
}

// --- petits événements d'interface (toasts) ----------------------------------------------
// notification riche : logo (moteur d'inférence ou appareil), titre, ligne principale, détail
export type Toast = { id: number; texte: string; type?: "erreur" | "info"; titre?: string; detail?: string | null;
  moteur?: string | null; famille?: string | null; etat?: "ok" | "hors" | "change" };
let toasts: Toast[] = [];
const abonnesToasts = new Set<() => void>();
function pousser(t: Omit<Toast, "id">, duree: number) {
  const id = Date.now() + Math.random();
  toasts = [...toasts.slice(-3), { ...t, id }];
  abonnesToasts.forEach((f) => f());
  setTimeout(() => fermerToast(id), duree);
}
export function fermerToast(id: number) {
  toasts = toasts.filter((x) => x.id !== id);
  abonnesToasts.forEach((f) => f());
}
export function toast(texte: string, type: "erreur" | "info" = "info") {
  pousser({ texte, type }, 5200);
}
export function notification(n: Omit<Toast, "id" | "type">) {
  pousser(n, 8000);
}
const enFr = () => document.documentElement.lang !== "en";
const LIAISONS: Record<string, [string, string]> = {
  local: ["réseau local", "local network"], passerelle: ["passerelle", "gateway"], distant: ["à distance", "remote"],
  direct: ["liaison directe", "direct link"], via: ["relais par un autre appareil", "relayed by another device"],
  pont: ["pont", "bridge"], iroh: ["tunnel iroh", "iroh tunnel"], tailscale: ["Tailscale", "Tailscale"],
};
const liaison = (t?: string) => (t ? (LIAISONS[t]?.[enFr() ? 0 : 1] ?? t) : "");
export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (f) => {
      abonnesToasts.add(f);
      return () => abonnesToasts.delete(f);
    },
    () => toasts,
  );
}

// --- explication du diagnostic par le modèle de l'edge (flux NDJSON, mot à mot) ---------------
export type FinExplication = { texte: string; diagnostic: string; ecarts: string[]; modele: string };
export async function expliquer(appareil: string, corps: any, surMorceau: (t: string) => void): Promise<FinExplication> {
  const r = await fetch(`/api/appareils/${appareil}/expliquer`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  if (!r.ok || !r.body) {
    const d = await r.json().catch(() => null);
    throw new ErreurApi(d?.erreur ?? d?.detail ?? `HTTP ${r.status}`, d?.code ?? String(r.status));
  }
  const lecteur = r.body.getReader();
  const dec = new TextDecoder();
  let reste = "";
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    reste += dec.decode(value, { stream: true });
    let i;
    while ((i = reste.indexOf("\n")) >= 0) {
      const ligne = reste.slice(0, i).trim();
      reste = reste.slice(i + 1);
      if (!ligne) continue;
      const x = JSON.parse(ligne);
      if (x.t) surMorceau(x.t);
      else if (x.erreur) throw new ErreurApi(x.erreur, "explication");
      else if (x.fin) return x as FinExplication;
    }
  }
  throw new ErreurApi("explication interrompue", "explication");
}
