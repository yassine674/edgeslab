// Onglets en haut de la fenêtre, dans le moule de Cherry Studio (AppShellTabBar.tsx) :
// chaque page ouverte reste en onglet, la navigation à l'intérieur d'une page met à jour son onglet.
import { FlaskConical, Gauge, House, MessagesSquare, MonitorSmartphone, Package, PanelLeft, Plus, Settings2, X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { useEtat } from "../api";
import { t } from "../i18n";
import { naviguer, useRoute } from "../outils";
import { BarreFenetre } from "./BarreFenetre";

type Onglet = { id: string; chemin: string };
const CLE = "edgeslab.onglets";
const SECTIONS: Record<string, { nom: string; icone: typeof House }> = {
  "": { nom: "Accueil", icone: House },
  discuter: { nom: "Discuter", icone: MessagesSquare },
  modeles: { nom: "Modèles", icone: Package },
  appareils: { nom: "Appareils", icone: MonitorSmartphone },
  benchmark: { nom: "Benchmark", icone: Gauge },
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
  if (actif && section(actif.chemin) === section(chemin)) return naviguer(chemin);
  const existant = etat.onglets.find((o) => section(o.chemin) === section(chemin));
  if (existant) poser({ ...etat, actif: existant.id });
  else {
    const o = { id: nouvelId(), chemin };
    poser({ onglets: [...etat.onglets, o], actif: o.id });
  }
  naviguer(chemin);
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

export function BarreOnglets({ replie, basculer, largeur }: { replie: boolean; basculer: () => void; largeur: number }) {
  const { chemin } = useRoute();
  const e = useSyncExternalStore((f) => (abonnes.add(f), () => abonnes.delete(f)), () => etat);
  const appareils = useEtat((s) => s.appareils);
  // la navigation dans la page (liens, retour arrière) met à jour l'onglet actif
  useEffect(() => {
    const c = ici();
    if (e.onglets.find((o) => o.id === e.actif)?.chemin !== c)
      poser({ ...e, onglets: e.onglets.map((o) => (o.id === e.actif ? { ...o, chemin: c } : o)) });
  }, [chemin]); // eslint-disable-line react-hooks/exhaustive-deps

  const titre = (c: string) => {
    const s = section(c), id = c.split("?")[0].split("/")[2];
    if (s === "appareils" && id && appareils[id]) return appareils[id].nom;
    return t(SECTIONS[s]?.nom ?? "EdgesLab");
  };
  return (
    <div data-tauri-drag-region className="flex h-11 shrink-0 items-center">
      <div data-tauri-drag-region className="flex shrink-0 items-center gap-2 pl-3 transition-[width] duration-200" style={{ width: replie ? 50 : largeur }}>
        <button type="button" onClick={basculer} aria-label={t(replie ? "Déplier la barre latérale" : "Replier la barre latérale")}
          className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/8 hover:text-foreground">
          <PanelLeft size={16} strokeWidth={1.7} />
        </button>
      </div>
      <div data-tauri-drag-region className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pr-2 [&::-webkit-scrollbar]:hidden">
        {e.onglets.map((o, i) => {
          const actif = o.id === e.actif;
          const I = SECTIONS[section(o.chemin)]?.icone ?? House;
          const voisinActif = actif || e.onglets[i - 1]?.id === e.actif;
          return (
            <div key={o.id} className="flex items-center">
              {i > 0 && <span aria-hidden className={`mx-0.5 h-4 w-px bg-border transition-opacity ${voisinActif ? "opacity-0" : ""}`} />}
              <button type="button" onClick={() => activer(o)} onAuxClick={(ev) => ev.button === 1 && fermer(o)}
                className={`group flex h-8 w-[168px] min-w-[56px] items-center gap-1.5 rounded-[10px] px-2.5 text-[12.5px] transition-colors ${actif ? "bg-background text-foreground shadow-[0_0_0_0.5px_var(--border)]" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"}`}>
                <I size={14} strokeWidth={1.7} className="shrink-0" />
                <span className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left" style={{ maskImage: "linear-gradient(to right, black 80%, transparent)" }}>{titre(o.chemin)}</span>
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
    </div>
  );
}
