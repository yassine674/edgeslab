// Onglets en haut de la fenêtre, dans le moule de Cherry Studio (AppShellTabBar.tsx) :
// chaque page ouverte reste en onglet, la navigation à l'intérieur d'une page met à jour son onglet.
import { PanelLeftClose, FlaskConical, Gauge, GraduationCap, House, MessagesSquare, MonitorSmartphone, Package, Plus, Settings2, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useEtat } from "../api";
import { t } from "../i18n";
import { naviguer, useRoute } from "../outils";
import { BarreFenetre } from "./BarreFenetre";

// cote : page affichée dans la moitié droite (écran partagé)
type Onglet = { id: string; chemin: string; cote?: string };
const CLE = "edgeslab.onglets";
const SECTIONS: Record<string, { nom: string; icone: typeof House }> = {
  "": { nom: "Accueil", icone: House },
  discuter: { nom: "Discuter", icone: MessagesSquare },
  modeles: { nom: "Modèles", icone: Package },
  appareils: { nom: "Appareils", icone: MonitorSmartphone },
  benchmark: { nom: "Benchmark", icone: Gauge },
  entrainer: { nom: "Entraîner", icone: GraduationCap },
  tests: { nom: "Tests", icone: FlaskConical },
  parametres: { nom: "Paramètres", icone: Settings2 },
};
const section = (c: string) => c.split("?")[0].split("/")[1] ?? "";
const ici = () => location.pathname + location.search;

let etat: { onglets: Onglet[]; actif: string } = (() => {
  try {
    const e = JSON.parse(localStorage.getItem(CLE) || "");
    if (e.onglets?.length) return e;
  } catch { /* premier lancement */ }
  return { onglets: [{ id: "1", chemin: ici() }], actif: "1" };
})();
const abonnes = new Set<() => void>();
function poser(e: typeof etat) {
  etat = e;
  try { localStorage.setItem(CLE, JSON.stringify(e)); } catch { /* stockage indisponible */ }
  abonnes.forEach((f) => f());
}
const nouvelId = () => String(Date.now() + Math.random());

// ouvre une page depuis la barre latérale : même section → dans l'onglet ; sinon l'onglet de cette section, ou un nouveau
export function ouvrir(chemin: string) {
  const actif = etat.onglets.find((o) => o.id === etat.actif);
  // l'accueil est un point de départ (comme un nouvel onglet de navigateur) : la page s'ouvre dans le même onglet
  if (actif && !actif.cote && (section(actif.chemin) === "" || section(actif.chemin) === section(chemin))) return naviguer(chemin);
  const existant = etat.onglets.find((o) => !o.cote && section(o.chemin) === section(chemin));
  if (existant) poser({ ...etat, actif: existant.id });
  else {
    const o = { id: nouvelId(), chemin };
    poser({ onglets: [...etat.onglets, o], actif: o.id });
  }
  naviguer(chemin);
}

// ouvre toujours dans un nouvel onglet (menu « Nouvel onglet »)
export function ouvrirOnglet(chemin: string) {
  const o = { id: nouvelId(), chemin };
  poser({ onglets: [...etat.onglets, o], actif: o.id });
  naviguer(chemin);
}

// écran partagé : la page s'ouvre dans la moitié droite de l'onglet actif
export function partager(chemin = "/discuter") {
  poser({ ...etat, onglets: etat.onglets.map((o) => (o.id === etat.actif ? { ...o, cote: chemin } : o)) });
}
// un autre onglet rejoint l'onglet actif, à droite
function aCote(o: Onglet) {
  poser({ ...etat, onglets: etat.onglets.filter((x) => x !== o).map((x) => (x.id === etat.actif ? { ...x, cote: o.chemin } : x)) });
}
// glisser-déposer : déplacer un onglet à la place n, ou le poser sur un autre (écran partagé)
function deplacer(id: string, n: number) {
  const liste = [...etat.onglets];
  const i = liste.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [o] = liste.splice(i, 1);
  liste.splice(n > i ? n - 1 : n, 0, o);
  poser({ ...etat, onglets: liste });
}
function fusionner(id: string, cible: string) {
  const o = etat.onglets.find((x) => x.id === id), c = etat.onglets.find((x) => x.id === cible);
  if (!o || !c || o.cote || c.cote) return;
  poser({ onglets: etat.onglets.filter((x) => x !== o).map((x) => (x === c ? { ...x, cote: o.chemin } : x)), actif: c.id });
  naviguer(c.chemin);
}
function separer(o: Onglet) {
  if (!o.cote) return;
  const n = { id: nouvelId(), chemin: o.cote };
  const i = etat.onglets.indexOf(o);
  const liste = etat.onglets.map((x) => (x === o ? { id: x.id, chemin: x.chemin } : x));
  liste.splice(i + 1, 0, n);
  poser({ onglets: liste, actif: o.id });
  naviguer(o.chemin);
}
// les pages des deux moitiés naviguent seules : on suit leur adresse
export function suivreVolets(id: string, chemin: string, cote: string) {
  const o = etat.onglets.find((x) => x.id === id);
  if (o && (o.chemin !== chemin || o.cote !== cote)) poser({ ...etat, onglets: etat.onglets.map((x) => (x.id === id ? { ...x, chemin, cote } : x)) });
}
export function useOngletActif() {
  const e = useSyncExternalStore((f) => (abonnes.add(f), () => abonnes.delete(f)), () => etat);
  return e.onglets.find((o) => o.id === e.actif);
}

function activer(o: Onglet) {
  poser({ ...etat, actif: o.id });
  naviguer(o.chemin);
}
function fermer(o: Onglet) {
  const i = etat.onglets.indexOf(o);
  const reste = etat.onglets.filter((x) => x !== o);
  if (!reste.length) {
    const n = { id: nouvelId(), chemin: "/" };
    poser({ onglets: [n], actif: n.id });
    return naviguer("/");
  }
  if (o.id !== etat.actif) return poser({ ...etat, onglets: reste });
  const suivant = reste[Math.min(i, reste.length - 1)];
  poser({ onglets: reste, actif: suivant.id });
  naviguer(suivant.chemin);
}

export function BarreOnglets({ replie, largeur, basculer }: { replie: boolean; largeur: number; basculer: () => void }) {
  const { chemin } = useRoute();
  const e = useSyncExternalStore((f) => (abonnes.add(f), () => abonnes.delete(f)), () => etat);
  const appareils = useEtat((s) => s.appareils);
  // la navigation dans la page (liens, retour arrière) met à jour l'onglet actif
  useEffect(() => {
    const c = ici();
    if (e.onglets.find((o) => o.id === e.actif)?.chemin !== c)
      poser({ ...e, onglets: e.onglets.map((o) => (o.id === e.actif ? { ...o, chemin: c } : o)) });
  }, [chemin]); // eslint-disable-line react-hooks/exhaustive-deps

  // raccourcis comme dans Cherry / un navigateur : Ctrl+W ferme, Ctrl+T ouvre, Ctrl+Tab passe au suivant
  useEffect(() => {
    const touche = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      const k = ev.key.toLowerCase();
      const i = etat.onglets.findIndex((o) => o.id === etat.actif);
      if (k === "w") { ev.preventDefault(); if (i >= 0) fermer(etat.onglets[i]); }
      else if (k === "t") { ev.preventDefault(); ouvrirOnglet("/"); }
      else if (ev.key === "Tab") {
        ev.preventDefault();
        const n = etat.onglets.length;
        activer(etat.onglets[(i + (ev.shiftKey ? n - 1 : 1)) % n]);
      }
    };
    addEventListener("keydown", touche);
    return () => removeEventListener("keydown", touche);
  }, []);

  const [menu, setMenu] = useState<{ o: Onglet; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const f = () => setMenu(null);
    addEventListener("click", f);
    return () => removeEventListener("click", f);
  }, [menu]);
  // comme un navigateur : on appuie, on tire, l'onglet suit le pointeur
  type Glisse = { id: string; x: number; dx: number; largeur: number; cible: { n: number } | { sur: string } | null };
  const [g, setG] = useState<Glisse | null>(null);
  const gRef = useRef<Glisse | null>(null);
  gRef.current = g;
  const cases = useRef(new Map<string, HTMLDivElement>());
  const ignorerClic = useRef(false);
  const viser = (o: Onglet, x: number): Glisse["cible"] => {
    const liste = etat.onglets;
    for (let i = 0; i < liste.length; i++) {
      const el = cases.current.get(liste[i].id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x > r.right) continue;
      const f = (x - r.left) / r.width;
      if (liste[i].id !== o.id && !o.cote && !liste[i].cote && f > 0.3 && f < 0.7) return { sur: liste[i].id };
      return { n: f < 0.5 ? i : i + 1 };
    }
    return { n: liste.length };
  };
  const appuyer = (o: Onglet, ev: React.PointerEvent) => {
    if (ev.button !== 0 || (ev.target as HTMLElement).closest('[role="button"]')) return;
    const x0 = ev.clientX, y0 = ev.clientY;
    const r = cases.current.get(o.id)!.getBoundingClientRect();
    let actif = false;
    const lancer = (x: number) => { actif = true; setG({ id: o.id, x, dx: x0 - r.left, largeur: r.width, cible: viser(o, x) }); };
    const bouger = (e: PointerEvent) => {
      if (!actif) { if (Math.abs(e.clientX - x0) > 4 || Math.abs(e.clientY - y0) > 4) lancer(e.clientX); else return; }
      setG((p) => p && { ...p, x: e.clientX, cible: viser(o, e.clientX) });
    };
    const fin = () => {
      removeEventListener("pointermove", bouger); removeEventListener("pointerup", lacher); removeEventListener("pointercancel", fin);
    };
    const lacher = () => {
      fin();
      if (!actif) return;
      ignorerClic.current = true; setTimeout(() => (ignorerClic.current = false), 0);
      const p = gRef.current;
      setG(null);
      if (p?.cible && "sur" in p.cible) fusionner(p.id, p.cible.sur);
      else if (p?.cible && "n" in p.cible) deplacer(p.id, p.cible.n);
    };
    addEventListener("pointermove", bouger); addEventListener("pointerup", lacher); addEventListener("pointercancel", fin);
  };
  const titre = (c: string) => {
    const s = section(c), id = c.split("?")[0].split("/")[2];
    if (s === "appareils" && id && appareils[id]) return appareils[id].nom;
    return t(SECTIONS[s]?.nom ?? "EdgesLab");
  };
  return (
    <div data-tauri-drag-region className="flex h-11 shrink-0 items-center">
      <div data-tauri-drag-region className="flex shrink-0 items-center" style={{ width: replie ? 64 : largeur, justifyContent: replie ? "center" : undefined, paddingLeft: replie ? 0 : 14, paddingRight: replie ? 0 : 8 }}>
        <button type="button" onClick={basculer} title={t(replie ? "Déplier la barre latérale" : "Replier la barre latérale")}
          className={`group flex h-8 items-center gap-2 rounded-lg hover:bg-foreground/5 ${replie ? "w-9 justify-center" : "flex-1 pr-1.5"}`}>
          <img src="/logo-trait.svg" alt="EdgesLab" className="size-7" />
          {!replie && <><span className="flex-1 text-left text-[14px] font-semibold tracking-[-0.01em] text-foreground">EdgesLab</span><PanelLeftClose size={15} strokeWidth={1.8} className="text-muted-foreground group-hover:text-foreground" /></>}
        </button>

      </div>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden pr-2">
        {e.onglets.map((o, i) => {
          const actif = o.id === e.actif;
          const I = SECTIONS[section(o.chemin)]?.icone ?? House;
          const voisinActif = actif || e.onglets[i - 1]?.id === e.actif;
          return (
            <div key={o.id} ref={(el) => { if (el) cases.current.set(o.id, el); else cases.current.delete(o.id); }}
              className={`relative flex min-w-0 max-w-[184px] flex-1 basis-0 items-center ${g?.id === o.id ? "opacity-30" : ""}`}>
              {g?.cible && "n" in g.cible && g.cible.n === i && <span aria-hidden className="absolute -left-0.5 top-1.5 bottom-1.5 w-0.5 rounded-full bg-foreground" />}
              {g?.cible && "n" in g.cible && g.cible.n === i + 1 && i === e.onglets.length - 1 && <span aria-hidden className="absolute -right-0.5 top-1.5 bottom-1.5 w-0.5 rounded-full bg-foreground" />}
              {g?.cible && "sur" in g.cible && g.cible.sur === o.id && <span aria-hidden className="pointer-events-none absolute inset-y-1 left-1 right-0 rounded-[10px] border border-dashed border-foreground/50 bg-foreground/[0.04]" />}
              {i > 0 && <span aria-hidden className={`mx-0.5 h-4 w-px bg-border transition-opacity ${voisinActif ? "opacity-0" : ""}`} />}
              <button type="button" onPointerDown={(ev) => appuyer(o, ev)} onClick={() => !ignorerClic.current && activer(o)} onAuxClick={(ev) => ev.button === 1 && fermer(o)}
                onContextMenu={(ev) => { ev.preventDefault(); setMenu({ o, x: ev.clientX, y: ev.clientY }); }}
                className={`group flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] transition-colors ${actif ? "onglet-actif font-medium text-foreground" : "text-muted-foreground hover:bg-foreground/6 hover:text-foreground"}`}>
                <I size={14} strokeWidth={1.7} className="shrink-0" />
                <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left" style={{ maskImage: "linear-gradient(to right, black 80%, transparent)" }}>{titre(o.chemin)}{o.cote && <><span className="mx-1.5 opacity-40">|</span>{titre(o.cote)}</>}</span>
                <span role="button" tabIndex={0} aria-label={t("Fermer l'onglet")}
                  onClick={(ev) => { ev.stopPropagation(); fermer(o); }}
                  className={`grid size-[18px] shrink-0 place-items-center rounded-sm hover:bg-foreground/10 ${actif ? "" : "opacity-0 group-hover:opacity-100"}`}>
                  <X size={11} />
                </span>
              </button>
            </div>
          );
        })}
        <button type="button" aria-label={t("Nouvel onglet")} onClick={() => { const o = { id: nouvelId(), chemin: "/" }; poser({ onglets: [...etat.onglets, o], actif: o.id }); naviguer("/"); }}
          className="ml-1 grid size-7 shrink-0 place-items-center rounded-[10px] text-muted-foreground hover:bg-foreground/8 hover:text-foreground">
          <Plus size={14} />
        </button>
      </div>
      <BarreFenetre />
      {g && (() => {
        const o = e.onglets.find((x) => x.id === g.id);
        if (!o) return null;
        const I = SECTIONS[section(o.chemin)]?.icone ?? House;
        const sur = g.cible && "sur" in g.cible;
        return (
          <div className="pointer-events-none fixed top-1.5 z-50 flex h-8 items-center gap-1.5 rounded-[10px] border-[0.5px] border-border bg-popover px-2.5 text-[12.5px] font-medium shadow-lg"
            style={{ left: g.x - g.dx, width: g.largeur, transform: "rotate(-1.5deg) scale(1.03)" }}>
            <I size={14} strokeWidth={1.7} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{titre(o.chemin)}</span>
            {sur && <span className="shrink-0 text-[10.5px] font-normal text-muted-foreground">{t("Écran partagé")}</span>}
          </div>
        );
      })()}
      {menu && (
        <div className="fixed z-50 min-w-[170px] rounded-lg border-[0.5px] border-border bg-popover p-1 text-[13px] shadow-xl" style={{ left: menu.x, top: menu.y }}>
          {menu.o.cote ? (
            <button type="button" className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-accent" onClick={() => separer(menu.o)}>{t("Séparer")}</button>
          ) : menu.o.id !== e.actif && !e.onglets.find((x) => x.id === e.actif)?.cote ? (
            <button type="button" className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-accent" onClick={() => aCote(menu.o)}>{t("Ouvrir à côté")}</button>
          ) : null}
          <button type="button" className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-accent" onClick={() => fermer(menu.o)}>{t("Fermer l'onglet")}</button>
        </div>
      )}
    </div>
  );
}
