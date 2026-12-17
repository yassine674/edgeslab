// Orbe d'état d'un edge : les « thinking orbs » de Jakub Antalik (bibliothèque thinking-orbs, MIT,
// https://orbs.jakubantalik.com), des animations de points sur canvas, une par activité de l'edge.
// Adapté du composant AiOrb (shadcn) sans Tailwind ni motion : la teinte vient des variables CSS du thème,
// le changement d'état se fait en fondu (CSS), les états de repos bougent 5 s puis s'immobilisent,
// et « mouvement réduit » donne une image fixe.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import type { Appareil, Tache } from "../api";
import { langueActuelle } from "../i18n";
import { etatEdge } from "../outils";

export type EtatOrbe = "ecrit" | "teste" | "pense" | "charge" | "transfert" | "aide" | "repos" | "hors" | "erreur" | "attente" | "occupe";

type Ton = "accent" | "ok" | "muet" | "danger" | "alerte";

// état de l'edge -> animation, teinte, vitesse ; « repos » : bouge au début puis s'arrête
const VISUELS: Record<EtatOrbe, { orbe: OrbState; ton: Ton; vitesse: number; fige?: boolean; repos?: boolean }> = {
  ecrit: { orbe: "composing", ton: "accent", vitesse: 1 },          // écrit une réponse
  teste: { orbe: "solving", ton: "accent", vitesse: 1 },            // tests de mesure
  pense: { orbe: "working", ton: "accent", vitesse: 1 },            // autre travail
  charge: { orbe: "working", ton: "accent", vitesse: 1.2 },         // charge un modèle en mémoire
  transfert: { orbe: "connecting", ton: "accent", vitesse: 1 },     // reçoit un fichier
  aide: { orbe: "weaving", ton: "ok", vitesse: 0.7 },               // porte des couches d'un modèle découpé
  repos: { orbe: "breathing", ton: "ok", vitesse: 0.32 },            // respiration lente et ample, sans à-coups
  occupe: { orbe: "breathing", ton: "muet", vitesse: 1, fige: true }, // groupe dont un membre travaille seul : inutilisable             // respire lentement, sans s'arrêter
  attente: { orbe: "shaping", ton: "alerte", vitesse: 0.6 },
  hors: { orbe: "searching", ton: "muet", vitesse: 0.5, repos: true },
  erreur: { orbe: "breathing", ton: "danger", vitesse: 1, fige: true },
};

const JETONS: Record<Ton, string> = { accent: "--el-accent", ok: "--ok-fonce", muet: "--ink-3", danger: "--danger", alerte: "--warn" };

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function etatOrbe(a: Appareil, taches: Record<string, Tache>): EtatOrbe {
  const e = etatEdge(a, taches);
  if (e === "hors") return "hors";
  if (e === "erreur") return "erreur";
  const type = a.activite?.type;
  if (type === "chargement") return "charge";
  if (type === "envoi") return "transfert";
  if (type === "discussion" || type === "image") return "ecrit";
  if (type === "test") return "teste";
  if (type) return "pense";
  if (a.aide?.actif) return "aide";
  return "repos";
}

export function libelleOrbe(e: EtatOrbe): string {
  return {
    ecrit: fr("Écrit une réponse", "Writing an answer"),
    teste: fr("Tests en cours", "Running tests"),
    pense: fr("Au travail", "Working"),
    charge: fr("Charge un modèle", "Loading a model"),
    transfert: fr("Reçoit un fichier", "Receiving a file"),
    aide: fr("Porte des couches d'un modèle découpé", "Holds layers of a split model"),
    repos: fr("Disponible", "Available"),
    hors: fr("Hors connexion", "Offline"),
    erreur: fr("Erreur", "Error"),
    attente: fr("En attente d'approbation", "Waiting for approval"),
    occupe: fr("Indisponible : un membre travaille seul", "Unavailable: a member is busy on its own"),
  }[e];
}

// Le canvas prend sa teinte en hexadécimal ; le thème définit ses couleurs en n'importe quelle syntaxe CSS.
// Le navigateur résout la variable sur une sonde cachée, un canvas 1x1 la convertit. Relu au changement de thème.
let peintre: CanvasRenderingContext2D | null | undefined;
function hexDe(jeton: string, hote: HTMLElement): string | undefined {
  const sonde = document.createElement("span");
  sonde.style.display = "none";
  sonde.style.color = `var(${jeton}, transparent)`;
  hote.append(sonde);
  const calcule = getComputedStyle(sonde).color;
  sonde.remove();
  if (peintre === undefined) {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    peintre = c.getContext("2d", { willReadFrequently: true });
  }
  if (!peintre || !calcule) return undefined;
  peintre.clearRect(0, 0, 1, 1);
  peintre.fillStyle = "transparent";
  peintre.fillStyle = calcule;
  peintre.fillRect(0, 0, 1, 1);
  const [r, g, b, al] = peintre.getImageData(0, 0, 1, 1).data;
  return al ? `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}` : undefined;
}

function useTeinte(hote: RefObject<HTMLElement | null>, jeton: string) {
  const [teinte, setTeinte] = useState<string>();
  const lire = useCallback(() => hote.current && setTeinte(hexDe(jeton, hote.current)), [hote, jeton]);
  useEffect(() => {
    lire();
    const obs = new MutationObserver(lire);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme", "data-accent"] });
    return () => obs.disconnect();
  }, [lire]);
  return teinte;
}

function useMouvementReduit() {
  const [r, setR] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

// un état de repos bouge 5 s puis tient immobile (WCAG 2.2.2) ; tout changement d'état relance
function useImmobile(etat: EtatOrbe, repos: boolean, ms = 5000) {
  const [fini, setFini] = useState<EtatOrbe | null>(null);
  useEffect(() => {
    setFini(null);
    if (!repos) return;
    const t = setTimeout(() => setFini(etat), ms);
    return () => clearTimeout(t);
  }, [etat, repos, ms]);
  return repos && fini === etat;
}

/** taille : 20 (dans le texte), 32 (petit avatar) ou 64 (avatar) — les trois réglages de la bibliothèque. */
export function Orbe({ etat, taille = 20, titre, epaisseur }: { etat: EtatOrbe; taille?: 20 | 32 | 64; titre?: string; epaisseur?: number }) {
  const v = VISUELS[etat];
  const hote = useRef<HTMLSpanElement>(null);
  const teinte = useTeinte(hote, JETONS[v.ton]);
  const reduit = useMouvementReduit();
  const immobile = useImmobile(etat, !!v.repos);
  const nom = titre ?? libelleOrbe(etat);
  return (
    <span ref={hote} className={`orbe o-${etat} ${v.ton === "accent" ? "orbe-actif" : ""}`} style={{ width: taille, height: taille, ["--t" as any]: `var(${JETONS[v.ton]})` }} role="img" aria-label={nom} title={nom}>
      {teinte && (
        <span key={`${v.orbe}-${v.ton}`} className="orbe-fondu">
          {(() => {
            // préréglage 64 avec moitié moins de points (≈ 55 au lieu de 110), réduit à la taille voulue
            const base = 64, k = taille === 20 ? 1.18 : 1.3;
            return (
              <span style={{ position: "absolute", width: base, height: base, left: (taille - base) / 2, top: (taille - base) / 2, transform: `scale(${(taille * k) / base})` }}>
                <ThinkingOrb aria-hidden state={v.orbe} size={64} color={teinte} speed={v.vitesse} dotSize={epaisseur ?? (taille === 20 ? 1.4 : 1.6)} opts={v.orbe === "breathing" ? { segs: 40 } : undefined} paused={!!v.fige || reduit || immobile} />
              </span>
            );
          })()}
        </span>
      )}
    </span>
  );
}
