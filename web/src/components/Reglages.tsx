// Briques des Paramètres, au moule de Cherry Studio : en-tête de section, cartes à lignes séparées,
// tuiles de logo, choix illustrés. Neutre (gris), l'état se lit sur un petit point.
import { providerIconRef } from "@cherrystudio/ui/components/icons/registry";
import { useIcon } from "@cherrystudio/ui/components/icons/use-icon";

export const PILL = "inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3.5 text-[12.5px] text-foreground transition-colors hover:bg-foreground/[0.1] disabled:opacity-40";
export const PILL_PLEIN = "inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40";
export const CHAMP = "h-9 w-full rounded-xl border-[0.5px] border-border bg-foreground/[0.03] px-3 text-[13px] outline-none focus:border-foreground/30 dark:border-white/[0.1]";

export function EnTete({ titre, texte }: { titre: string; texte?: string }) {
  return (
    <div className="mb-5">
      <h1 className="m-0 text-[20px] font-semibold tracking-[-0.01em]">{titre}</h1>
      {texte && <p className="mt-1 max-w-[640px] text-[13px] leading-relaxed text-muted-foreground">{texte}</p>}
    </div>
  );
}

export function Carte({ titre, droite, children }: { titre?: string; droite?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-4 overflow-hidden rounded-2xl border-[0.5px] border-border bg-white dark:border-white/[0.08] dark:bg-[#1c1d20]">
      {titre && <div className="flex items-center justify-between px-4 pb-1 pt-3.5"><h2 className="m-0 text-[13.5px] font-semibold">{titre}</h2>{droite}</div>}
      <div className="[&>*+*]:border-t-[0.5px] [&>*+*]:border-border dark:[&>*+*]:border-white/[0.06]">{children}</div>
    </section>
  );
}

export function Ligne({ logo, titre, texte, droite }: { logo?: React.ReactNode; titre: React.ReactNode; texte?: React.ReactNode; droite?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3.5 px-4 py-3">
      {logo}
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px]">{titre}</div>
        {texte && <div className="text-[12px] leading-snug text-muted-foreground">{texte}</div>}
      </div>
      {droite && <div className="flex shrink-0 items-center gap-2">{droite}</div>}
    </div>
  );
}

// tuile carrée arrondie qui porte un logo ou une icône
export function Tuile({ children, taille = 36 }: { children: React.ReactNode; taille?: number }) {
  return <span className="grid shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80" style={{ width: taille, height: taille }}>{children}</span>;
}

export function Point({ ok, texte }: { ok: boolean | null; texte: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
      <span className={`size-1.5 rounded-full ${ok ? "bg-[var(--ok-fonce)]" : ok === false ? "bg-foreground/30" : "bg-amber-500"}`} />{texte}
    </span>
  );
}

// logos de marque (registre d'icônes de Cherry Studio)
export function LogoMarque({ cle, taille = 36 }: { cle: "huggingface" | "github" | "ollama" | "lmstudio"; taille?: number }) {
  const I = useIcon(providerIconRef(cle as any));
  return I ? <I.Avatar size={taille} /> : <Tuile taille={taille}>{cle[0].toUpperCase()}</Tuile>;
}

export function LogoTailscale({ taille = 36 }: { taille?: number }) {
  const d = [[5, 5, .35], [12, 5, .35], [19, 5, .35], [5, 12, 1], [12, 12, 1], [19, 12, 1], [5, 19, .35], [12, 19, 1], [19, 19, .35]];
  return (
    <span className="grid shrink-0 place-items-center rounded-[10px] bg-[#1f1e1e] text-white" style={{ width: taille, height: taille }}>
      <svg viewBox="0 0 24 24" width={taille * 0.55} height={taille * 0.55} fill="currentColor">{d.map(([x, y, o]) => <circle key={`${x}${y}`} cx={x} cy={y} r={2.5} opacity={o} />)}</svg>
    </span>
  );
}

export function LogoIroh({ taille = 36 }: { taille?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-[10px] bg-[#7c3aed]/90 text-white" style={{ width: taille, height: taille }}>
      <svg viewBox="0 0 24 24" width={taille * 0.55} height={taille * 0.55} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
        <circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M8.3 11 15.7 7M8.3 13l7.4 4" />
      </svg>
    </span>
  );
}

// carte de choix illustrée (thème, langue, politique réseau)
export function Choix({ actif, onClick, dessin, titre, texte }: { actif: boolean; onClick: () => void; dessin: React.ReactNode; titre: string; texte?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={actif}
      className={`flex flex-col gap-2.5 rounded-2xl border-[0.5px] bg-white p-2.5 text-left transition-colors dark:bg-[#1c1d20] ${actif ? "border-foreground/50 ring-1 ring-foreground/30" : "border-border hover:bg-foreground/[0.03] dark:border-white/[0.08]"}`}>
      <div className="overflow-hidden rounded-xl">{dessin}</div>
      <div className="px-1 pb-0.5">
        <div className="flex items-center gap-2 text-[13px] font-medium">
          <span className={`grid size-4 place-items-center rounded-full border-[1.5px] ${actif ? "border-foreground" : "border-foreground/25"}`}>{actif && <span className="size-2 rounded-full bg-foreground" />}</span>
          {titre}
        </div>
        {texte && <div className="mt-0.5 pl-6 text-[11.5px] leading-snug text-muted-foreground">{texte}</div>}
      </div>
    </button>
  );
}

// petite fenêtre dessinée : aperçu d'un thème
export function ApercuTheme({ sombre, accent }: { sombre: boolean; accent: string }) {
  const f = sombre ? "#1b1c1f" : "#f4f4f5", p = sombre ? "#26272b" : "#ffffff", l = sombre ? "rgba(255,255,255,.14)" : "rgba(0,0,0,.1)", t = sombre ? "rgba(255,255,255,.55)" : "rgba(0,0,0,.45)";
  return (
    <svg viewBox="0 0 200 110" className="block h-auto w-full">
      <rect width="200" height="110" fill={f} />
      <rect x="0" y="0" width="52" height="110" fill={f} />
      {[18, 30, 42, 54].map((y, i) => <rect key={y} x="9" y={y} width={i === 0 ? 34 : 28} height="6" rx="3" fill={i === 0 ? l : l} opacity={i === 0 ? 1 : 0.7} />)}
      <circle cx="13" cy="9" r="2.5" fill={t} />
      <rect x="52" y="6" width="142" height="98" rx="8" fill={p} />
      <rect x="64" y="18" width="70" height="7" rx="3.5" fill={t} />
      <rect x="64" y="32" width="118" height="5" rx="2.5" fill={l} />
      <rect x="64" y="42" width="100" height="5" rx="2.5" fill={l} />
      <rect x="64" y="58" width="54" height="34" rx="6" fill="none" stroke={l} />
      <rect x="126" y="58" width="56" height="34" rx="6" fill="none" stroke={l} />
      <rect x="146" y="16" width="36" height="11" rx="5.5" fill={accent} />
    </svg>
  );
}
