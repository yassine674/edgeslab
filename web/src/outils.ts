// formats (octets, durées, nombres), routeur minimal, identité des appareils.
import { useSyncExternalStore } from "react";
import { langueActuelle, t } from "./i18n";
import type { Appareil, Tache } from "./api";

const GIO = 1024 ** 3;
const MIO = 1024 ** 2;

export function octets(n: number | null | undefined, decimales = 1): string {
  if (n == null || !isFinite(n)) return "–";
  const sep = langueActuelle() === "fr" ? "," : ".";
  const f = (x: number, d: number) => x.toFixed(d).replace(".", sep);
  if (Math.abs(n) >= GIO) return `${f(n / GIO, n >= 10 * GIO ? 0 : decimales)}\u00a0${langueActuelle() === "fr" ? "Go" : "GB"}`;
  if (Math.abs(n) >= MIO) return `${f(n / MIO, 0)}\u00a0${langueActuelle() === "fr" ? "Mo" : "MB"}`;
  return `${f(n / 1024, 0)}\u00a0${langueActuelle() === "fr" ? "ko" : "KB"}`;
}

export function nombre(n: number | null | undefined, decimales = 1): string {
  if (n == null || !isFinite(n)) return "–";
  return n.toLocaleString(langueActuelle() === "fr" ? "fr-FR" : "en-US", {
    maximumFractionDigits: decimales,
    minimumFractionDigits: decimales,
  });
}

export function entier(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return "–";
  return Math.round(n).toLocaleString(langueActuelle() === "fr" ? "fr-FR" : "en-US");
}

export function compact(n: number | null | undefined): string {
  if (n == null) return "–";
  return new Intl.NumberFormat(langueActuelle() === "fr" ? "fr-FR" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function parametres(n: number | null | undefined): string {
  if (!n) return "–";
  if (n >= 0.95e9) return `${nombre(n / 1e9, n >= 1e10 ? 0 : 1)} B`;
  return `${entier(n / 1e6)} M`;
}

export function duree(s: number | null | undefined): string {
  if (s == null || !isFinite(s)) return "–";
  if (s < 1) return `${entier(s * 1000)} ms`;
  if (s < 60) return `${nombre(s, s < 10 ? 2 : 1)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s % 60)} s`;
}

// vitesse d'écriture lisible, même très lente (poids lus sur le disque) : « 2,4 tok/s », « 4 s/token », « 2 min/token »
export function vitesse(tokS: number | null | undefined): string {
  if (!tokS || !isFinite(tokS)) return "–";
  if (tokS >= 1) return `${nombre(tokS, 1)} tok/s`;
  if (tokS >= 1 / 60) return `${nombre(1 / tokS, 0)} s/token`;
  return `${nombre(1 / tokS / 60, 0)} min/token`;
}

// attente approximative : « 40 s », « 3 min », « 1 h 10 »
export function attente(s: number | null | undefined): string {
  if (s == null || !isFinite(s)) return "–";
  if (s < 60) return `${Math.max(1, Math.round(s / 5) * 5)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

export function depuis(ts: number | null | undefined): string {
  if (!ts) return t("jamais");
  const s = Date.now() / 1000 - ts;
  const rtf = new Intl.RelativeTimeFormat(langueActuelle() === "fr" ? "fr" : "en", { numeric: "auto" });
  if (s < 45) return t("à l'instant");
  if (s < 3600) return rtf.format(-Math.round(s / 60), "minute");
  if (s < 86400) return rtf.format(-Math.round(s / 3600), "hour");
  return rtf.format(-Math.round(s / 86400), "day");
}

export function nomModele(id: string | null | undefined): string {
  if (!id) return "–";
  const [depot, format] = id.split(":");
  const nom = depot.split("/").pop()!.replace(/-GGUF$/i, "").replace(/-gguf$/i, "");
  return format ? `${nom} ${format}` : nom;
}

// --- identité des appareils : une teinte stable par appareil ---------------------------------
export function identite(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--id-${h % 6})`;
}

export type EtatEdge = "travail" | "termine" | "repos" | "hors" | "attente" | "erreur";

export function etatEdge(a: Appareil, taches: Record<string, Tache>): EtatEdge {
  if (!a.en_ligne) return "hors";
  if (a.activite) return "travail";
  if (a.moteur?.etat === "erreur") return "erreur";
  const recente = Object.values(taches)
    .filter((x) => x.appareil === a.id && x.etat === "termine" && x.fini && Date.now() / 1000 - x.fini < 15 * 60)
    .sort((x, y) => (y.fini ?? 0) - (x.fini ?? 0))[0];
  if (recente) return "termine";
  return "repos";
}

export function libelleEtat(e: EtatEdge): string {
  return {
    travail: t("En train de travailler"),
    termine: t("Disponible"),
    repos: t("Disponible"),
    hors: t("Hors connexion"),
    attente: t("En attente d'approbation"),
    erreur: t("Erreur"),
  }[e];
}

// --- routeur ------------------------------------------------------------------------------------
const abonnes = new Set<() => void>();
window.addEventListener("popstate", () => abonnes.forEach((f) => f()));

export function naviguer(chemin: string, remplacer = false) {
  if (chemin === location.pathname + location.search) return;
  if (remplacer) history.replaceState(null, "", chemin);
  else history.pushState(null, "", chemin);
  abonnes.forEach((f) => f());
  // un simple réglage (remplacer) ne doit pas faire remonter la page ; un vrai changement de page, si
  if (!remplacer) document.querySelector(".page")?.scrollTo(0, 0);
}

export function useRoute(): { chemin: string; parties: string[]; params: URLSearchParams } {
  const cle = useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => abonnes.delete(f);
    },
    () => location.pathname + location.search,
  );
  const url = new URL(cle, location.origin);
  return { chemin: url.pathname, parties: url.pathname.split("/").filter(Boolean), params: url.searchParams };
}

export function lien(e: React.MouseEvent, chemin: string) {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  naviguer(chemin);
}

// Ce que mesure la puissance selon sa source (voir agent/energie.go) : on ne compare pas des joules de sources différentes.
const SOURCES_PUISSANCE: Record<string, [string, string]> = {
  carte: ["carte entière", "whole board"],
  capteur: ["capteur de la carte", "board sensor"],
  pmic: ["alimentation du Pi 5, hors USB", "Pi 5 power chip, USB excluded"],
  rapl: ["processeur seul (RAPL)", "CPU only (RAPL)"],
};
export function sourcePuissance(source: string | null | undefined, fr: boolean): string {
  const s = source ? SOURCES_PUISSANCE[source] : null;
  return s ? s[fr ? 0 : 1] : "";
}

// Le modèle (tous ses fichiers) est-il déjà sur l'appareil ? Même nom de dossier que stock.dossier_modele côté PC.
export function surAppareil(a: { modeles_locaux?: { chemin: string }[] } | undefined, m: { id: string; fichiers: string[]; projecteur?: { fichier: string } | null }) {
  const dossier = m.id.replace(/[\/:]/g, "--").replace(/[^A-Za-z0-9._-]/g, "--");
  const presents = new Set((a?.modeles_locaux ?? []).map((f) => f.chemin));
  return [...m.fichiers, ...(m.projecteur ? [m.projecteur.fichier] : [])].every((f) => presents.has(`${dossier}/${f.split("/").pop()}`));
}
