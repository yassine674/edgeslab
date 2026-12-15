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
