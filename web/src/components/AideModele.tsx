// Nouvelle discussion : la bande collée au-dessus de la barre de saisie quand le modèle ne tient pas (les solutions
// en pastilles, dont le streaming) et, pour un groupe en découpage, la répartition des couches entre les edges.
import { Box, Feather, HardDrive, Info, Layers, RotateCcw, TriangleAlert } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { lien, nombre, octets } from "../outils";
import type { Plan } from "./Repartition";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
// gris de l'app, du plus foncé au plus clair : un par edge (suit le thème clair / sombre)
const GRIS = [85, 32, 58, 16].map((p) => `color-mix(in oklab, var(--color-foreground) ${p}%, transparent)`);

type Streaming = { tokens_s?: number | null; premier_mot_s?: number | null; lent?: boolean };

const vitesse = (v?: number | null) => (!v ? "–" : v >= 1 ? `${nombre(v, 1)} t/s` : `${nombre(1 / v, 0)} s/token`);

function Pastille({ icone, children, sous, actif, onClick, href }: { icone: ReactNode; children: ReactNode; sous?: string; actif?: boolean; onClick?: () => void; href?: string }) {
  const cls = `flex h-7 items-center gap-1.5 rounded-full border-[0.5px] px-3 text-[12.5px] hover:no-underline ${actif ? "border-foreground bg-foreground text-background" : "border-border bg-background text-foreground hover:bg-accent"}`;
  const corps = <>{icone}{children}{sous && <span className={`text-[11.5px] ${actif ? "text-background/70" : "text-muted-foreground"}`}>{sous}</span>}</>;
  return href ? <a className={cls} href={href} onClick={(e) => lien(e, href)}>{corps}</a> : <button type="button" className={cls} aria-pressed={actif} onClick={onClick}>{corps}</button>;
}

// Le modèle ne tient pas : une ligne pour le problème, puis les solutions en pastilles. Se pose au-dessus de la
// barre de saisie (qui la recouvre de quelques pixels, comme une languette).
export function TropGros({ taille, cible, libre, st, streaming, basculer, groupe, choisirGroupe, versions, autre }: {
  taille?: number; cible: string; libre?: number | null; st: Streaming | null; streaming: boolean; basculer: (v: boolean) => void;
  groupe?: string | null; choisirGroupe?: () => void; versions: string; autre: string;
}) {
  return (
    <div className="mx-2.5 -mb-3.5 rounded-t-[20px] border-[0.5px] border-b-0 border-border bg-background-subtle px-4 pt-2.5 pb-6">
      <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
        <TriangleAlert size={15} strokeWidth={1.8} className="text-orange-600" />
        <span className="font-medium">{fr(`Ne tient pas sur ${cible}`, `Does not fit on ${cible}`)}</span>
        {taille ? <span className="text-muted-foreground">{libre ? fr(`${octets(taille)} pour ${octets(libre)} libres`, `${octets(taille)} for ${octets(libre)} free`) : octets(taille)}</span> : null}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {st && (
          <Pastille icone={<HardDrive size={14} strokeWidth={1.7} />} actif={streaming} onClick={() => basculer(!streaming)}
            sous={`≈ ${vitesse(st.tokens_s)}${st.premier_mot_s != null && streaming ? fr(` · 1er mot ≈ ${Math.round(st.premier_mot_s / 60)} min`, ` · 1st word ≈ ${Math.round(st.premier_mot_s / 60)} min`) : ""}`}>
            {fr("Lire sur le disque", "Read from disk")}
          </Pastille>
        )}
        {groupe && choisirGroupe && <Pastille icone={<Layers size={14} strokeWidth={1.7} />} onClick={choisirGroupe}>{fr(`Découper sur ${groupe}`, `Split on ${groupe}`)}</Pastille>}
        <Pastille icone={<Feather size={14} strokeWidth={1.7} />} href={versions}>{fr("Version plus légère", "Lighter version")}</Pastille>
        <Pastille icone={<Box size={14} strokeWidth={1.7} />} href={autre}>{fr("Autre modèle", "Another model")}</Pastille>
      </div>
    </div>
  );
}

// Groupe : quels edges peuvent vraiment répondre avec ce modèle, et pourquoi les autres non
export function NoteGroupe({ membres, streaming, basculer }: { membres: any[]; streaming: boolean; basculer: (v: boolean) => void }) {
  const exclus = membres.filter((m) => m.exclu);
  const ok = membres.filter((m) => !m.exclu && m.en_ligne);
  const disque = membres.filter((m) => m.disque_possible && m.en_ligne);
  if (!exclus.length && !membres.some((m) => m.disque)) return null;
  const noms = (l: any[]) => l.map((m) => m.nom).join(", ");
  return (
    <div className="mx-2.5 -mb-3.5 rounded-t-[20px] border-[0.5px] border-b-0 border-border bg-background-subtle px-4 pt-2.5 pb-6 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-2">
        <TriangleAlert size={15} strokeWidth={1.8} className={ok.length ? "text-muted-foreground" : "text-orange-600"} />
        <span className="font-medium">
          {ok.length
            ? fr(`Seul${ok.length > 1 ? "s" : ""} ${noms(ok)} ${ok.length > 1 ? "répondront" : "répondra"}`, `Only ${noms(ok)} will answer`)
            : fr("Aucun edge du groupe ne peut porter ce modèle", "No edge in the group can run this model")}
        </span>
      </div>
      <ul className="mt-1.5 space-y-0.5 text-muted-foreground">
        {exclus.map((m) => <li key={m.id}>{m.nom} : {m.exclu}</li>)}
      </ul>
      {disque.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Pastille icone={<HardDrive size={14} strokeWidth={1.7} />} actif={streaming} onClick={() => basculer(!streaming)}
            sous={fr(`${noms(disque)}, lent`, `${noms(disque)}, slow`)}>
            {fr("Lire sur le disque", "Read from disk")}
          </Pastille>
        </div>
      )}
    </div>
  );
}

// Découpage d'un modèle entre les edges d'un groupe : une barre fine, un gris par edge, une poignée par frontière
export function RepartitionCouches({ plan, couches, changer, annonces, seul, mesure }: {
  plan: Plan; couches: number[] | null; changer: (c: number[] | null) => void; annonces: string[]; seul?: { nom: string; tokens_s?: number | null; mesuree?: boolean } | null; mesure?: number | null;
}) {
  const appareils = useEtat((e) => e.appareils);
  const barre = useRef<HTMLDivElement>(null);
  const L = plan.couches;
  const n = couches ?? plan.appareils.map((x) => x.couches);
  const frontieres = n.slice(0, -1).map((_, i) => n.slice(0, i + 1).reduce((a, b) => a + b, 0));
  function deplacer(i: number, valeur: number) {
    const f = [...frontieres];
    f[i] = Math.max(i ? f[i - 1] : 1, Math.min(valeur, i < f.length - 1 ? f[i + 1] : L));     // le principal garde au moins une couche
    changer([f[0], ...f.slice(1).map((x, k) => x - f[k]), L - f[f.length - 1]]);
  }
  function glisser(i: number, e: React.PointerEvent) {
    const el = barre.current;
    if (!el) return;
    e.preventDefault();
    const bouger = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      deplacer(i, Math.round(((ev.clientX - r.left) / r.width) * L));
    };
    const finir = () => { window.removeEventListener("pointermove", bouger); window.removeEventListener("pointerup", finir); };
    window.addEventListener("pointermove", bouger);
    window.addEventListener("pointerup", finir);
  }
  const lieu = (x: Plan["appareils"][number]) => x.role !== "aide" ? fr("processeur", "CPU") : (appareils[x.id]?.acceleration ?? "cpu") !== "cpu" ? "GPU" : fr("processeur", "CPU");
  // une vitesse mesurée sur les dernières réponses découpées vaut mieux que l'estimation (souvent trop optimiste)
  const v = mesure ?? plan.vitesse?.tokens_s;
  return (
    <div className="w-full rounded-2xl border-[0.5px] border-border bg-background-subtle px-4 py-3">
      <div className="flex items-center gap-1.5 text-[13px]">
        <span className="font-medium">{fr("Couches", "Layers")}</span>
        <span className="text-[12.5px] text-muted-foreground">{L} · {fr("glissez pour répartir", "drag to split")}</span>
        <button type="button" disabled={!couches} onClick={() => changer(null)} className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-40">
          <RotateCcw size={13} />{fr("Recommandée", "Recommended")}
        </button>
      </div>
      <div ref={barre} className="relative mt-3.5 mb-1.5 flex h-2 touch-none select-none">
        {n.map((c, i) => (
          <span key={i} className={`h-full ${i === 0 ? "rounded-l-full" : ""} ${i === n.length - 1 ? "rounded-r-full" : ""}`} style={{ width: `${(c / L) * 100}%`, background: GRIS[i % GRIS.length] }} />
        ))}
        {frontieres.map((f, i) => (
          <span key={i} role="slider" tabIndex={0} aria-label={`${plan.appareils[i].nom} / ${plan.appareils[i + 1].nom}`} aria-valuemin={1} aria-valuemax={L} aria-valuenow={f}
            onPointerDown={(e) => glisser(i, e)}
            onKeyDown={(e) => { if (e.key === "ArrowLeft") deplacer(i, f - 1); if (e.key === "ArrowRight") deplacer(i, f + 1); }}
            className="absolute -top-[5px] size-[18px] cursor-ew-resize rounded-full border-[0.5px] border-border bg-background shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ left: `calc(${(f / L) * 100}% - 9px)` }} />
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-muted-foreground">
        {plan.appareils.map((x, i) => (
          <span key={x.id} className="flex items-center gap-1.5">
            <span className="size-2 rounded-full" style={{ background: GRIS[i % GRIS.length] }} />
            <b className="font-medium text-foreground">{x.nom}</b> {n[i]} {fr("couches", "layers")} · {lieu(x)} · {octets(x.memoire)} / {octets(x.utilisable)}
          </span>
        ))}
      </div>
      {(v || seul?.tokens_s) && (
        <div className="mt-1.5 flex flex-wrap gap-x-5 text-[12.5px] text-muted-foreground">
          {v ? <span>{fr("découpé", "split")} <b className="font-medium text-foreground">{mesure ? "" : "≈ "}{vitesse(v)}</b> {mesure ? fr("mesuré", "measured") : fr("estimé", "estimated")}</span> : null}
          {seul?.tokens_s ? <span>{seul.nom} {fr("seul", "alone")} <b className="font-medium text-foreground">{seul.mesuree ? "" : "≈ "}{vitesse(seul.tokens_s)}</b> {seul.mesuree ? fr("mesuré", "measured") : fr("estimé", "estimated")}</span> : null}
        </div>
      )}
      {annonces.length > 0 && (
        <div className="mt-2.5 flex gap-1.5 border-t-[0.5px] border-border pt-2.5 text-[12px] text-muted-foreground">
          <Info size={14} className="mt-px shrink-0" /><span>{annonces.join(" ")}</span>
        </div>
      )}
    </div>
  );
}
