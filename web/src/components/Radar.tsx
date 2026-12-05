// Le radar : composant « integrations-5 » (21st.dev) choisi par l'utilisateur, repris tel quel
// (mêmes classes, mêmes arcs dégradés, même faisceau qui tourne, voir radar.css), avec les changements
// demandés : cercle complet, centre sans logo, pastilles avec un motif d'appareil, fils de connexion.
// Disque extérieur = Internet (boîte aux lettres), disque intérieur = réseau local.
import { useMemo } from "react";
import "./radar.css";

export type Genre = "edge" | "pc" | "tel" | "serveur";
export type EtatPoint = "detecte" | "attente" | "connecte" | "hors";
export type PointRadar = { cle: string; nom: string; sous: string; genre: Genre; etat: EtatPoint; lien: "local" | "internet" };

export function genreDe(texte: string): Genre {
  const t = texte.toLowerCase();
  if (/raspberry|rpi|\bpi ?[0-9]|bcm27|jetson|tegra|orin|nano|nvidia/.test(t)) return "edge";
  if (/iphone|ipad|android|pixel|galaxy|phone|mobile/.test(t)) return "tel";
  if (/laptop|desktop|macbook|windows|thinkpad|ubuntu|debian|fedora|\bpc\b|workstation/.test(t)) return "pc";
  return "serveur";
}

// Dégradés des motifs : définis une seule fois (ids partagés par tout le radar et par la liste).
export function Degrades() {
  const g = (id: string, stops: [number, string][], v = false) => (
    <linearGradient id={id} x1="0" y1="0" x2={v ? "0" : "1"} y2="1">
      {stops.map(([o, c]) => (
        <stop key={o} offset={o} stopColor={c} />
      ))}
    </linearGradient>
  );
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <defs>
        {g("gd-plaque", [[0, "#464d68"], [1, "#171b2d"]])}
        {g("gd-argent", [[0, "#f3f5ff"], [1, "#8d98c4"]], true)}
        {g("gd-metal", [[0, "#4b5272"], [1, "#151829"]], true)}
        {g("gd-rack", [[0, "#505873"], [1, "#1a1e33"]], true)}
        {g("gd-fond-tel", [[0, "#2e3759"], [1, "#0f1225"]])}
        {g("gd-fond-pc", [[0, "#37446e"], [1, "#12162c"]])}
        <linearGradient id="gd-reflet" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
    </svg>
  );
}

// Les quatre appareils sont de petites illustrations détaillées (viewBox 32 x 32) : carte edge vue de dessus,
// téléphone, portable, baie de serveur. Couleurs propres à chaque type, filets clairs sur les bords.
const FILET = { stroke: "#fff", strokeOpacity: 0.28, strokeWidth: 0.5 };

export function Glyphe({ genre, taille = 32 }: { genre: Genre; taille?: number }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 32 32" aria-hidden="true">
      {genre === "edge" && (
        <>
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i} stroke="#aab1cc" strokeOpacity={0.75} strokeWidth={1} strokeLinecap="round">
              <path d={`M${10.4 + i * 2.8} 2.6V6M${10.4 + i * 2.8} 26V29.4`} />
              <path d={`M2.6 ${10.4 + i * 2.8}H6M26 ${10.4 + i * 2.8}H29.4`} />
            </g>
          ))}
          <rect x={6} y={6} width={20} height={20} rx={4.4} fill="url(#gd-plaque)" />
          <rect x={6} y={6} width={20} height={20} rx={4.4} fill="url(#gd-reflet)" />
          <rect x={6} y={6} width={20} height={20} rx={4.4} fill="none" {...FILET} />
          <rect x={10.2} y={10.2} width={11.6} height={11.6} rx={2.4} fill="#0b0e1a" fillOpacity={0.55} stroke="#fff" strokeOpacity={0.22} strokeWidth={0.4} />
          <rect x={12.6} y={12.6} width={6.8} height={6.8} rx={1.5} style={{ fill: "var(--accent)" }} fillOpacity={0.9} />
          <rect x={12.6} y={12.6} width={6.8} height={6.8} rx={1.5} fill="url(#gd-reflet)" />
          <circle cx={8.6} cy={8.6} r={0.5} fill="#fff" fillOpacity={0.5} />
        </>
      )}
      {genre === "tel" && (
        <>
          <rect x={7.6} y={9} width={0.7} height={3} rx={0.35} fill="#6a7090" />
          <rect x={23.7} y={11} width={0.7} height={5} rx={0.35} fill="#6a7090" />
          <rect x={8} y={2} width={16} height={28} rx={4.6} fill="url(#gd-argent)" />
          <rect x={8.9} y={2.9} width={14.2} height={26.2} rx={3.8} fill="#0b0e1a" />
          <rect x={9.5} y={3.5} width={13} height={25} rx={3.3} fill="url(#gd-fond-tel)" />
          <path d="M9.5 8 L22.5 3.5 V12 L9.5 22 Z" fill="#fff" fillOpacity={0.07} />
          <rect x={13.6} y={5} width={4.8} height={1.4} rx={0.7} fill="#05070f" />
          <rect x={13.2} y={26.4} width={5.6} height={0.8} rx={0.4} fill="#fff" fillOpacity={0.75} />
        </>
      )}
      {genre === "pc" && (
        <>
          <rect x={5} y={4.6} width={22} height={15.2} rx={2.2} fill="url(#gd-metal)" />
          <rect x={5} y={4.6} width={22} height={15.2} rx={2.2} fill="none" {...FILET} />
          <rect x={6.3} y={5.9} width={19.4} height={12.6} rx={1.1} fill="url(#gd-fond-pc)" />
          <rect x={8.2} y={7.7} width={10.2} height={7} rx={1} fill="#fff" fillOpacity={0.88} />
          {[9.6, 11.1, 12.6].map((x) => (
            <circle key={x} cx={x} cy={9.1} r={0.42} fill="#171b2d" fillOpacity={0.4} />
          ))}
          <rect x={9.6} y={11} width={5.4} height={0.8} rx={0.4} fill="#171b2d" fillOpacity={0.5} />
          <rect x={9.6} y={12.7} width={7.2} height={0.8} rx={0.4} fill="#171b2d" fillOpacity={0.25} />
          <rect x={11.4} y={16.6} width={9.2} height={1} rx={0.5} style={{ fill: "var(--accent)" }} fillOpacity={0.8} />
          <path d="M2.6 21 H29.4 L28.1 24.2 a1.3 1.3 0 0 1-1.2 0.8 H5.1 a1.3 1.3 0 0 1-1.2-0.8 Z" fill="url(#gd-argent)" />
          <rect x={13} y={21} width={6} height={1} rx={0.5} fill="#6b7498" fillOpacity={0.6} />
        </>
      )}
      {genre === "serveur" && (
        <>
          {[3.6, 12.7, 21.8].map((y) => (
            <g key={y}>
              <rect x={3.5} y={y} width={25} height={6.6} rx={1.7} fill="url(#gd-rack)" />
              <rect x={3.5} y={y} width={25} height={6.6} rx={1.7} fill="none" {...FILET} />
              {[0, 1, 2, 3].map((i) => (
                <rect key={i} x={5.4 + i * 3.3} y={y + 1.5} width={2.7} height={3.6} rx={0.6} fill="#0b0e1a" fillOpacity={0.65} stroke="#fff" strokeOpacity={0.14} strokeWidth={0.3} />
              ))}
              <path d={`M19.6 ${y + 2.2}h3M19.6 ${y + 3.3}h3M19.6 ${y + 4.4}h3`} stroke="#fff" strokeOpacity={0.22} strokeWidth={0.5} strokeLinecap="round" />
              <circle cx={25} cy={y + 3.3} r={0.75} style={{ fill: "var(--accent)" }} />
              <circle cx={26.9} cy={y + 3.3} r={0.75} fill="#fff" fillOpacity={0.45} />
            </g>
          ))}
        </>
      )}
    </svg>
  );
}

// petite pastille d'un appareil, pour la liste
export function Icone({ genre, etat }: { genre: Genre; etat?: EtatPoint }) {
  return (
    <span className={`rd2-mini${etat ? ` ${etat}` : ""}`}>
      <Glyphe genre={genre} taille={24} />
    </span>
  );
}

const TYPES: Record<Genre, string> = { edge: "Edge", pc: "PC", tel: "Téléphone", serveur: "Serveur" };

// Repère 384 x 384 (la taille du radar à l'écran) : arc extérieur de 192 de rayon, arc intérieur de 115,2.
const C = 192;
const RAYON = { internet: 192, local: 115.2 };
// angles de pose (degrés, 90 = en haut) sur chaque disque, remplis dans cet ordre
const ANGLES = { internet: [90, 0, 180, 45, 135, -90, -45, -135], local: [90, -30, 210, 30, 150, -90] };

type Pose = { x: number; y: number; px: number; py: number; ux: number; uy: number; r: number };

function placer(points: PointRadar[]) {
  const pos = new Map<string, Pose>();
  const masques: string[] = [];
  for (const lien of ["local", "internet"] as const) {
    const liste = points.filter((p) => p.lien === lien).sort((a, b) => (a.cle < b.cle ? -1 : 1));
    liste.forEach((p, i) => {
      const angles = ANGLES[lien];
      if (i >= angles.length) return masques.push(p.cle);
      const a = (angles[i] * Math.PI) / 180;
      const R = RAYON[lien];
      const px = C + R * Math.cos(a);
      const py = C - R * Math.sin(a);
      pos.set(p.cle, { x: (px / 384) * 100, y: (py / 384) * 100, px, py, ux: Math.cos(a), uy: -Math.sin(a), r: 24 });
    });
  }
  return { pos, masques };
}

// fil de connexion : une courbe douce du PC à l'appareil, en dégradé, avec une comète qui la parcourt
function Fil({ id, q }: { id: string; q: Pose }) {
  const x1 = C + q.ux * 42;
  const y1 = C + q.uy * 42;
  const x2 = q.px - q.ux * (q.r + 3);
  const y2 = q.py - q.uy * (q.r + 3);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const cx = (x1 + x2) / 2 - dy * 0.12;
  const cy = (y1 + y2) / 2 + dx * 0.12;
  const d = `M${x1} ${y1} Q${cx} ${cy} ${x2} ${y2}`;
  return (
    <g>
      <defs>
        <linearGradient id={`gf-${id}`} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
          <stop offset="0" stopColor="var(--ok)" stopOpacity="0" />
          <stop offset="0.45" stopColor="var(--ok)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--ok)" stopOpacity="0.85" />
        </linearGradient>
      </defs>
      <path className="rd3-fil" d={d} stroke={`url(#gf-${id})`} />
      <path className="rd3-comete" d={d} pathLength={100} />
      <circle className="rd3-fil-bout" cx={x2} cy={y2} r={2} />
    </g>
  );
}

export function Radar({ points, actif, onActif, onChoisir, balaye, onScan, titrePc }: {
  points: PointRadar[];
  actif: string | null;
  onActif: (cle: string | null) => void;
  onChoisir: (cle: string) => void;
  balaye: boolean;
  onScan: () => void;
  titrePc: string;
}) {
  const { pos, masques } = useMemo(() => placer(points), [points]);
  return (
    <div className={`rd3${balaye ? " balaye" : ""}`}>
      <Degrades />
      <div className="aspect-square group relative mx-auto flex max-w-[22rem] items-center justify-center sm:max-w-sm" role="group" aria-label={titrePc}>
        <div role="presentation" className="bg-linear-to-b border-foreground/5 absolute inset-0 z-10 aspect-square animate-spin items-center justify-center rounded-full border-t from-lime-500/15 to-transparent to-25% opacity-0 duration-[3.5s]" />
        <div role="presentation" className="bg-linear-to-b border-foreground/5 absolute inset-16 z-10 aspect-square scale-90 animate-spin items-center justify-center rounded-full border-t from-blue-500/15 to-transparent to-25% opacity-0 duration-[3.5s]" />
        <div className="rd3-disque bg-linear-to-b from-muted-foreground/15 absolute inset-0 flex aspect-square items-center justify-center rounded-full border to-transparent to-25%" />
        <div className="rd3-disque bg-linear-to-b from-muted-foreground/15 absolute inset-16 flex aspect-square scale-90 items-center justify-center rounded-full border to-transparent to-25%" />

        <svg className="rd3-fils" viewBox="0 0 384 384" aria-hidden="true">
          {points
            .filter((p) => p.etat === "connecte" && pos.has(p.cle))
            .map((p) => (
              <Fil key={p.cle} id={p.cle.replace(/[^a-z0-9]/gi, "")} q={pos.get(p.cle)!} />
            ))}
        </svg>

        {points
          .filter((p) => pos.has(p.cle))
          .map((p) => {
            const q = pos.get(p.cle)!;
            return (
              <button
                key={p.cle}
                type="button"
                className={`rd3-point rd3-place ${p.etat}${actif === p.cle ? " actif" : ""} z-30 flex size-12 rounded-full border bg-white shadow-sm shadow-black/5 dark:bg-white/5 dark:backdrop-blur-md`}
                style={{ left: `${q.x}%`, top: `${q.y}%` }}
                onMouseEnter={() => onActif(p.cle)}
                onMouseLeave={() => onActif(null)}
                onFocus={() => onActif(p.cle)}
                onBlur={() => onActif(null)}
                onClick={() => onChoisir(p.cle)}
                aria-label={`${p.nom}, ${p.sous}`}
              >
                <Glyphe genre={p.genre} />
                <span className="rd3-nom">
                  {p.nom}
                  <span className="rd3-type">{TYPES[p.genre]}</span>
                </span>
              </button>
            );
          })}

        <div className="absolute inset-0 m-auto flex size-fit items-center justify-center">
          <div className="bg-muted relative z-20 rounded-full border p-1">
            <button
              type="button"
              className="rd3-centre relative z-30 flex rounded-full border bg-white dark:backdrop-blur-md shadow-black-950/10 dark:bg-background size-16 border-black/20 shadow-xl dark:border-white/25 dark:shadow-white/15"
              onClick={onScan}
              disabled={balaye}
              title={balaye ? "Scan en cours…" : "Lancer un scan"}
              aria-label={balaye ? "Scan en cours" : "Lancer un scan du réseau"}
            >
              <div className="m-auto size-fit">
                <Glyphe genre="pc" taille={38} />
              </div>
            </button>
          </div>
        </div>
      </div>
      {masques.length > 0 && <p className="rd2-plus">+{masques.length}</p>}
    </div>
  );
}
