import { useId } from "react";
import { LOGOS_ACTIVITES, LOGOS_APPAREILS } from "./logosSvg";

// SVG brut, identifiants de dégradé préfixés pour qu'ils restent uniques quand le logo est affiché plusieurs fois
function Svg({ src, taille, className = "" }: { src: string; taille: number; className?: string }) {
  const p = useId().replace(/[^a-zA-Z0-9]/g, "");
  const html = src.replace(/id="([^"]+)"/g, `id="${p}$1"`).replace(/url\(#([^)]+)\)/g, `url(#${p}$1)`);
  return (
    <span aria-hidden="true" className={`logo-svg block shrink-0 overflow-hidden ${className}`}
      style={{ width: taille, height: taille, borderRadius: Math.round(taille * 0.29) }}
      dangerouslySetInnerHTML={{ __html: html }} />
  );
}

// famille de la fiche serveur (materiel.identifier) -> logo
export function logoDeFamille(famille?: string): string {
  if (famille === "jetson") return "jetson";
  if (famille === "raspberry" || famille === "sbc") return "raspberry";
  if (famille === "pro" || famille === "mac") return "pro";
  if (famille === "portable") return "portable";
  return "pc";
}

export function LogoAppareil({ famille, taille = 56, className }: { famille?: string; taille?: number; className?: string }) {
  return <Svg src={LOGOS_APPAREILS[logoDeFamille(famille)]} taille={taille} className={`logo-appareil ${className ?? ""}`} />;
}

export function LogoGroupe({ taille = 56, className }: { taille?: number; className?: string }) {
  return <Svg src={LOGOS_APPAREILS.groupe} taille={taille} className={`logo-appareil ${className ?? ""}`} />;
}

// le PC qui héberge EdgesLab
export function LogoPC({ taille = 56, className }: { taille?: number; className?: string }) {
  return <Svg src={LOGOS_APPAREILS.portable} taille={taille} className={`logo-appareil ${className ?? ""}`} />;
}

export type Activite = "discussion" | "test" | "transfert" | "erreur" | "ok" | "ajouter";
export function LogoActivite({ type, taille = 30, className }: { type: Activite; taille?: number; className?: string }) {
  return <Svg src={LOGOS_ACTIVITES[type]} taille={taille} className={`logo-activite ${className ?? ""}`} />;
}

// logos des questions du Benchmark, même style que LogoActivite : fond pastel, forme en dégradé
const G = (id: string, a: string, b: string) => `<defs><linearGradient id="${id}" x1="10" y1="8" x2="46" y2="48" gradientUnits="userSpaceOnUse"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>`;
const LOGOS_TESTS: Record<string, string> = {
  vitesse: `<svg viewBox="0 0 56 56" width="100%" height="100%">${G("tv", "#6EE7B7", "#059669")}<rect width="56" height="56" fill="#E6F7EF"/><path d="M12 36a16 16 0 1 1 32 0" stroke="url(#tv)" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M28 36l8-10" stroke="#047857" stroke-width="3.6" stroke-linecap="round"/><circle cx="28" cy="36" r="3.6" fill="#047857"/></svg>`,
  conversation: `<svg viewBox="0 0 56 56" width="100%" height="100%">${G("tc", "#C4B5FD", "#7C3AED")}<rect width="56" height="56" fill="#F1ECFF"/><rect x="10" y="12" width="26" height="14" rx="5" fill="url(#tc)" opacity=".55"/><rect x="20" y="24" width="26" height="14" rx="5" fill="url(#tc)"/><path d="M25 31h16" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M14 44h28" stroke="#7C3AED" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 5"/></svg>`,
  endurance: `<svg viewBox="0 0 56 56" width="100%" height="100%">${G("te", "#FDBA74", "#EA580C")}<rect width="56" height="56" fill="#FFF0E6"/><path d="M28 10c2 7 11 11 11 21a11 11 0 0 1-22 0c0-5 3-8 5-10 0 4 2 6 4 6-1-6 0-12 2-17z" fill="url(#te)"/><path d="M28 31c1 3 5 4 5 8a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3 0-5 1-7z" fill="#FFF0E6" opacity=".85"/></svg>`,
  reglages: `<svg viewBox="0 0 56 56" width="100%" height="100%">${G("tr", "#67E8F9", "#0891B2")}<rect width="56" height="56" fill="#E5F7FA"/><path d="M13 18h30M13 28h30M13 38h30" stroke="#0891B2" stroke-opacity=".3" stroke-width="3" stroke-linecap="round"/><circle cx="34" cy="18" r="4.6" fill="url(#tr)"/><circle cx="21" cy="28" r="4.6" fill="url(#tr)"/><circle cx="38" cy="38" r="4.6" fill="url(#tr)"/></svg>`,
};
const TEINTES: Record<string, string> = { vitesse: "#10b981", conversation: "#8b5cf6", endurance: "#f97316", reglages: "#06b6d4" };
export function LogoTest({ question, taille = 30, className }: { question: string; taille?: number; className?: string }) {
  return (
    <span className="logo-test shrink-0" style={{ ["--teinte" as any]: TEINTES[question] ?? TEINTES.vitesse }}>
      <Svg src={LOGOS_TESTS[question] ?? LOGOS_TESTS.vitesse} taille={taille} className={className} />
    </span>
  );
}

// moteur d'inférence -> logo (public/moteurs, voir SOURCES.txt), ou monogramme pour ceux qui n'en publient pas
const LOGOS_MOTEURS: [RegExp, string][] = [
  [/ollama/i, "ollama.svg"], [/lm ?studio/i, "lmstudio.svg"], [/vllm/i, "vllm.svg"], [/sglang/i, "sglang.png"],
  [/omlx/i, "omlx.svg"], [/^mlx|mlx-lm/i, "mlx.png"], [/mistral\.?rs/i, "mistralrs.svg"],
  [/distributed-llama|dllama/i, "dllama.png"], [/bitnet/i, "microsoft.svg"], [/prima/i, "prima.png"], [/llama\.?cpp|llama-server|^ggml/i, "llamacpp.svg"],
];
const MONOGRAMMES: [RegExp, string][] = [
  [/strata/i, "St"], [/basalt/i, "Ba"],
  [/splash/i, "Sp"],
];
export function LogoMoteur({ moteur, taille = 32, className = "" }: { moteur?: string | null; taille?: number; className?: string }) {
  const m = moteur ?? "";
  const fichier = LOGOS_MOTEURS.find(([r]) => r.test(m))?.[1];
  const rayon = Math.round(taille * 0.27);
  if (fichier) {
    const plein = fichier.endsWith(".png") || ["llamacpp.svg", "mistralrs.svg", "omlx.svg"].includes(fichier);
    return (
      <span aria-hidden="true" className={`grid shrink-0 place-items-center overflow-hidden border-[0.5px] border-black/10 bg-white ${className}`}
        style={{ width: taille, height: taille, borderRadius: rayon }}>
        <img src={`/moteurs/${fichier}`} alt="" draggable={false} style={{ width: plein ? "100%" : "62%", height: plein ? "100%" : "62%", objectFit: "contain" }} />
      </span>
    );
  }
  const mono = MONOGRAMMES.find(([r]) => r.test(m))?.[1] ?? (m.replace(/[^A-Za-z]/g, "").slice(0, 2) || "?");
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center bg-foreground/[0.07] font-semibold tracking-[-0.02em] text-foreground/75 ${className}`}
      style={{ width: taille, height: taille, borderRadius: rayon, fontSize: Math.round(taille * 0.38) }}>
      {mono}
    </span>
  );
}
