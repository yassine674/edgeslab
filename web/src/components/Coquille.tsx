import { BarreFenetre, bureau } from "./BarreFenetre";
// Coquille d'EdgesLab dans le moule de Cherry Studio (AGPL-3.0) : leur barre latérale (src/renderer/components/Sidebar)
// et leur zone de contenu arrondie (src/renderer/components/layout/AppShell.tsx), remplies avec nos pages et nos edges.
import { IconeGroupe } from "./IconeEdge";
import { Gauge, House, MessagesSquare, MonitorSmartphone, Package, Plus, Settings2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@cherrystudio/ui/components/primitives/button";
import { Sidebar } from "../cherry/Sidebar/Sidebar";
import { SidebarTooltip } from "../cherry/Sidebar/Tooltip";
import type { ResolvedSidebarEntry } from "../cherry/Sidebar/types";
import { api, useEtat } from "../api";
import { t } from "../i18n";
import { naviguer, nomModele, octets, useRoute } from "../outils";
import { MarqueAppareil } from "./commun";
import { Orbe, etatOrbe, libelleOrbe } from "./Orbe";

// icônes de Cherry Studio : contour au repos, pleines sur la page active
const PAGES = [
  { chemin: "/", nom: "Accueil", icone: House },
  { chemin: "/discuter", nom: "Discuter", icone: MessagesSquare },
  { chemin: "/modeles", nom: "Modèles", icone: Package },
  { chemin: "/appareils", nom: "Appareils", icone: MonitorSmartphone },
  { chemin: "/benchmark", nom: "Benchmark", icone: Gauge },
] as const;
const CLE_LARGEUR = "edgeslab.sidebar.largeur";

// Barre fine en haut : « Hors ligne » quand le navigateur perd Internet, « De nouveau connecté » 3 s au retour.
function BarreHorsLigne() {
  const [etat, setEtat] = useState<"ok" | "hors" | "retour">(navigator.onLine ? "ok" : "hors");
  useEffect(() => {
    const hors = () => setEtat("hors");
    const retour = () => {
      setEtat("retour");
      setTimeout(() => setEtat((e) => (e === "retour" ? "ok" : e)), 3000);
    };
    addEventListener("offline", hors);
    addEventListener("online", retour);
    return () => {
      removeEventListener("offline", hors);
      removeEventListener("online", retour);
    };
  }, []);
  if (etat === "ok") return null;
  return (
    <div className={`barre-reseau ${etat}`} role="status">
      {etat === "hors" ? t("Hors ligne : les appareils du réseau local restent joignables") : t("De nouveau connecté")}
    </div>
  );
}

export function Coquille({ children }: { children: ReactNode }) {
  const { chemin, parties } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const actif = (c: string) => (c === "/" ? chemin === "/" : chemin.startsWith(c) || (c === "/benchmark" && chemin.startsWith("/tests")));
  const [groupes, setGroupes] = useState<{ id: string; nom: string; membres: string[]; memoire?: number }[]>([]);
  useEffect(() => {
    api<typeof groupes>("/api/groupes").then(setGroupes, () => {});
  }, [chemin, liste.length]);
  const [largeur, setLargeur] = useState(() => Number(localStorage.getItem(CLE_LARGEUR)) || 200);
  const changerLargeur = (l: number) => {
    setLargeur(l);
    try { localStorage.setItem(CLE_LARGEUR, String(l)); } catch { /* stockage indisponible */ }
  };

  const entrees: ResolvedSidebarEntry[] = [
    ...PAGES.map(({ chemin: c, nom, icone }) => ({
      key: c,
      label: t(nom),
      renderIcon: ({ glyphSize, active }: { glyphSize: number; active?: boolean }) => { const I = icone; return <I size={glyphSize} strokeWidth={active ? 2.2 : 1.6} />; },
      isActive: actif(c),
      onOpen: () => naviguer(c),
    })),
    ...liste.map((a, i) => {
      const e = etatOrbe(a, taches);
      return {
        sectionTitle: i === 0 ? t("Vos edges") : undefined,
        description: a.activite ? (a.activite.type === "test" ? `${t("Tests")} · ${a.activite.libelle}` : libelleOrbe(e))
          : a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : a.aide?.actif ? t("Aide d'un modèle réparti") : libelleOrbe(e),
        suffix: <Orbe etat={e} />,
        key: `appareil:${a.id}`,
        label: a.nom,
        statusLabel: a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : libelleOrbe(e),
        renderIcon: () => (
          <MarqueAppareil a={a} petite />
        ),
        isActive: parties[0] === "appareils" && parties[1] === a.id,
        onOpen: () => naviguer(`/appareils/${a.id}`),
      };
    }),
    ...groupes.map((g, i) => ({
      key: `groupe:${g.id}`,
      label: g.nom,
      sectionTitle: i === 0 && !liste.length ? t("Vos edges") : undefined,
      description: `${g.membres.length} edges${g.memoire ? ` · ${octets(g.memoire)}` : ""}`,
      suffix: <Orbe etat={g.membres.some((m) => appareils[m]?.activite) ? "pense" : g.membres.some((m) => appareils[m]?.en_ligne) ? "repos" : "hors"} />,
      statusLabel: `${g.membres.length} edges${g.memoire ? ` · ${octets(g.memoire)}` : ""}`,
      renderIcon: () => <span className="inline-flex size-5 items-center justify-center text-foreground-secondary"><IconeGroupe taille={18} /></span>,
      isActive: false,
      onOpen: () => naviguer(`/discuter?appareil=groupe:${g.id}`),
    })),
  ];

  const bouton = (titre: string, icone: ReactNode, aller: string, layout: string) =>
    layout === "icon" ? (
      <SidebarTooltip content={titre}>
        <Button type="button" variant="ghost" size="icon" aria-label={titre} onClick={() => naviguer(aller)} className="shell-navigation-item rounded-md">
          {icone}
        </Button>
      </SidebarTooltip>
    ) : (
      <Button type="button" variant="ghost" onClick={() => naviguer(aller)} className="shell-navigation-item h-9 w-full justify-start gap-2 rounded-lg px-2.5 text-[13px]">
        {icone}
        <span>{titre}</span>
      </Button>
    );

  return (
    <div data-ui="app.shell" className="flex h-screen w-screen flex-row overflow-hidden bg-sidebar text-foreground">
      <BarreHorsLigne />
      <Sidebar
        width={largeur}
        setWidth={changerLargeur}
        entries={entrees}
        user={{ name: "EdgesLab", avatar: "/icone.svg", onClick: () => naviguer("/") }}
        actions={(layout) => (
          <div className={layout === "icon" ? "flex flex-col items-center gap-1" : "flex flex-col gap-0.5 px-1.5"}>
            {bouton(t("Ajouter un appareil"), <Plus size={16} strokeWidth={1.6} />, "/appareils?ajouter=1", layout)}
            {bouton(t("Paramètres"), <Settings2 size={16} strokeWidth={1.6} />, "/parametres", layout)}
          </div>
        )}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <BarreFenetre />
        <div className={`flex min-h-0 min-w-0 flex-1 flex-col pr-1.5 pb-1.5 ${bureau ? "" : "pt-1.5"}`}>
          <main data-ui="app.content" className="main relative min-h-0 flex-1 overflow-auto rounded-[12px] border-[0.5px] border-border bg-background">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
