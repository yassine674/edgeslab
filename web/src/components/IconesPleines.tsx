// Icône de la page active : exactement le même dessin au trait que l'icône au repos (tracés Lucide),
// avec seulement un remplissage gris doux derrière les formes fermées. Pas de changement de forme
// ni de taille : on voit la même icône, « allumée ».
type Teinte = [d: string, opacite: number];
const ICONES: Record<string, { trait: string[]; rect?: [number, number, number, number, number]; teintes: Teinte[] }> = {
  "/": {
    trait: ["M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8", "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
    teintes: [["M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M9 21v-8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v8z", 0.3]],
  },
  "/discuter": {
    trait: ["M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z", "M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"],
    teintes: [
      ["M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z", 0.34],
      ["M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-5h6a2 2 0 0 0 2-2V9z", 0.16],
    ],
  },
  "/modeles": {
    trait: ["M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z", "M12 22V12", "M3.29 7 12 12l8.71-5", "m7.5 4.27 9 5.15"],
    teintes: [
      ["M12 12 3.29 7 11 2.27a2 2 0 0 1 2 0L20.71 7z", 0.4],
      ["M3.29 7 12 12v10l-8-4.27A2 2 0 0 1 3 16V8a2 2 0 0 1 .29-1z", 0.22],
      ["M20.71 7 12 12v10l8-4.27A2 2 0 0 0 21 16V8a2 2 0 0 0-.29-1z", 0.1],
    ],
  },
  "/appareils": {
    trait: ["M10 14v4", "M18 5a2 2 0 00-2-2H4a2 2 0 00-2 2v7a2 2 0 002 2h7", "M7 18h4"],
    rect: [15, 9, 7, 12, 2],
    teintes: [
      ["M4 3h12a2 2 0 0 1 2 2v4h-1a2 2 0 0 0-2 2v3H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", 0.2],
      ["M17 9h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z", 0.38],
    ],
  },
  "/benchmark": {
    trait: ["m12 14 4-4", "M3.34 19a10 10 0 1 1 17.32 0"],
    teintes: [["M3.34 19a10 10 0 1 1 17.32 0z", -0.3]],
  },
  "/entrainer": {
    trait: ["M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z", "M22 10v6", "M6 12.5V16a6 3 0 0 0 12 0v-3.5"],
    teintes: [
      ["M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z", 0.34],
      ["M6 12.5V16a6 3 0 0 0 12 0v-3.5l-5.17 2.32a2 2 0 0 1-1.66 0z", 0.16],
    ],
  },
};

export function IconePleine({ chemin, taille }: { chemin: string; taille: number }) {
  const i = ICONES[chemin];
  const id = `fondu-${chemin.slice(1) || "accueil"}`;
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {/* opacité négative = teinte en fondu vers le bas (jauge : pas de bord droit visible sous l'arc) */}
      <defs><linearGradient id={id} x1="0" y1="3" x2="0" y2="19" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="currentColor" stopOpacity=".34" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
      {i.teintes.map(([d, o]) => <path key={d} d={d} fill={o < 0 ? `url(#${id})` : "currentColor"} fillOpacity={o < 0 ? 1 : o} fillRule="evenodd" stroke="none" />)}
      {i.trait.map((d) => <path key={d} d={d} />)}
      {i.rect && <rect x={i.rect[0]} y={i.rect[1]} width={i.rect[2]} height={i.rect[3]} rx={i.rect[4]} />}
    </svg>
  );
}
