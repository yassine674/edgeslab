import { Guide } from "./Guide";
import { FenetreConnexions, grouperParMachine, libelleMoteur, MarqueConnexion, ouvrirConnexion, useConnexions } from "./Connexions";
import { IconePleine } from "./IconesPleines";
import { BarreOnglets, ouvrir, suivreVolets, useOngletActif } from "./Onglets";
// Coquille d'EdgesLab dans le moule de Cherry Studio (AGPL-3.0) : leur barre latérale (src/renderer/components/Sidebar)
// et leur zone de contenu arrondie (src/renderer/components/layout/AppShell.tsx), remplies avec nos pages et nos edges.
import { IconeGroupe } from "./IconeEdge";
import { Gauge, GraduationCap, House, MessagesSquare, MonitorSmartphone, Package, Plus, Settings2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@cherrystudio/ui/components/primitives/button";
import { Sidebar } from "../cherry/Sidebar/Sidebar";
import { SidebarTooltip } from "../cherry/Sidebar/Tooltip";
import type { ResolvedSidebarEntry } from "../cherry/Sidebar/types";
import { api, useEtat } from "../api";
import { t } from "../i18n";
import { nomModele, octets, useRoute } from "../outils";
import { MarqueAppareil } from "./commun";
import { Orbe, etatOrbe, libelleOrbe } from "./Orbe";

// icônes de Cherry Studio : contour au repos, pleines sur la page active
const PAGES = [
  { chemin: "/", nom: "Accueil", icone: House },
  { chemin: "/discuter", nom: "Discuter", icone: MessagesSquare },
  { chemin: "/modeles", nom: "Modèles", icone: Package },
  { chemin: "/appareils", nom: "Appareils", icone: MonitorSmartphone },
  { chemin: "/benchmark", nom: "Benchmark", icone: Gauge },
  { chemin: "/entrainer", nom: "Entraîner", icone: GraduationCap },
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

// une moitié d'écran partagé : la page seule, sans barre latérale ni onglets (elle tourne dans un cadre)
export const volet = window.name.startsWith("volet");
if (volet) document.documentElement.classList.add("volet");

export function Coquille({ children }: { children: ReactNode }) {
  if (volet) return <main data-ui="app.content" className="main relative h-screen overflow-auto bg-background">{children}</main>;
  return <CoquillePleine>{children}</CoquillePleine>;
}

// écran partagé : chaque moitié est un cadre, la page s'y adapte à sa propre largeur
function Partage({ id, chemin, cote }: { id: string; chemin: string; cote: string }) {
  const g = useRef<HTMLIFrameElement>(null), d = useRef<HTMLIFrameElement>(null);
  const boite = useRef<HTMLDivElement>(null);
  const [part, setPart] = useState(0.5);
  const [glisse, setGlisse] = useState(false);
  const [depart] = useState({ chemin, cote });
  useEffect(() => {
    const lire = (f: HTMLIFrameElement | null, defaut: string) => { try { const l = f?.contentWindow?.location; return l && l.pathname !== "blank" && l.href !== "about:blank" ? l.pathname + l.search : defaut; } catch { return defaut; } };
    const minuterie = setInterval(() => suivreVolets(id, lire(g.current, chemin), lire(d.current, cote)), 400);
    return () => clearInterval(minuterie);
  }, [id, chemin, cote]);
  const tirer = (ev: React.PointerEvent) => {
    setGlisse(true);
    const r = boite.current!.getBoundingClientRect();
    const bouger = (e: PointerEvent) => setPart(Math.min(0.8, Math.max(0.2, (e.clientX - r.left) / r.width)));
    const fin = () => { setGlisse(false); removeEventListener("pointermove", bouger); removeEventListener("pointerup", fin); };
    addEventListener("pointermove", bouger);
    addEventListener("pointerup", fin);
    ev.preventDefault();
  };
  return (
    <div ref={boite} className="flex h-full" style={{ pointerEvents: glisse ? "none" : undefined }}>
      <iframe ref={g} name={`volet-g-${id}`} src={depart.chemin} title="gauche" className="h-full border-0" style={{ width: `${part * 100}%` }} />
      <div onPointerDown={tirer} className="group relative w-px shrink-0 cursor-col-resize bg-border" style={{ pointerEvents: "auto" }}>
        <div className="absolute inset-y-0 -left-1.5 -right-1.5" />
      </div>
      <iframe ref={d} name={`volet-d-${id}`} src={depart.cote} title="droite" className="h-full min-w-0 flex-1 border-0" />
    </div>
  );
}

function CoquillePleine({ children }: { children: ReactNode }) {
  const onglet = useOngletActif();
  const { chemin, parties } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const actif = (c: string) => (c === "/" ? chemin === "/" : chemin.startsWith(c) || (c === "/benchmark" && chemin.startsWith("/tests")));
  const [groupes, setGroupes] = useState<{ id: string; nom: string; membres: string[]; memoire?: number }[]>([]);
  useEffect(() => {
    api<typeof groupes>("/api/groupes").then(setGroupes, () => {});
  }, [chemin, liste.length]);
  // moteurs joints par leur adresse (fenêtre Connexions de Mes modèles) : section « API » de la barre
  const connexions = useConnexions();
  // à l'ouverture de l'appli, la barre est toujours dépliée (la largeur dépliée choisie est gardée)
  const [largeur, setLargeur] = useState(() => { const l = Number(localStorage.getItem(CLE_LARGEUR)); return l >= 120 ? l : 200; });
  // page Discussion : le menu se replie en barre d'icônes, une seule colonne (celle des discussions) reste dépliée
  // (synthèse 02, R1 ; C4 variante B). Le bouton ou un glissement le redéplie pour cette visite.
  const surDiscussion = chemin.startsWith("/discuter");
  const [deplieIci, setDeplieIci] = useState(false);
  useEffect(() => { if (!surDiscussion) setDeplieIci(false); }, [surDiscussion]);
  const affichee = surDiscussion && !deplieIci ? 64 : largeur;
  const replie = affichee < 120;
  const [largeurDepliee, setLargeurDepliee] = useState(largeur);
  const basculer = () => {
    if (surDiscussion) { setDeplieIci(!deplieIci); if (largeur < 120) changerLargeur(largeurDepliee >= 120 ? largeurDepliee : 200); return; }
    changerLargeur(replie ? largeurDepliee : 64);
  };

  const changerLargeur = (l: number) => {
    if (l >= 120) setLargeurDepliee(l);
    if (surDiscussion) {
      setDeplieIci(l >= 120);
      if (l < 120) return;          // replié ici seulement : les autres pages gardent leur largeur
    }
    setLargeur(l);
    try { localStorage.setItem(CLE_LARGEUR, String(l)); } catch { /* stockage indisponible */ }
  };

  const entrees: ResolvedSidebarEntry[] = [
    ...PAGES.map(({ chemin: c, nom, icone }) => ({
      key: c,
      label: t(nom),
      renderIcon: ({ glyphSize, active }: { glyphSize: number; active?: boolean }) => { const I = icone; return active ? <IconePleine chemin={c} taille={glyphSize} /> : <I size={glyphSize} strokeWidth={1.6} />; },
      isActive: actif(c),
      onOpen: () => ouvrir(c),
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
        onOpen: () => ouvrir(`/appareils/${a.id}`),
      };
    }),
    ...groupes.map((g, i) => ({
      key: `groupe:${g.id}`,
      label: g.nom,
      sectionTitle: i === 0 && !liste.length ? t("Vos edges") : undefined,
      description: `${g.membres.length} edges${g.memoire ? ` · ${octets(g.memoire)}` : ""}`,
      suffix: <Orbe etat={g.membres.some((m) => appareils[m]?.aide?.actif) ? "aide" : g.membres.some((m) => appareils[m]?.activite) ? "occupe" : g.membres.some((m) => appareils[m]?.en_ligne) ? "repos" : "hors"} />,
      statusLabel: `${g.membres.length} edges${g.memoire ? ` · ${octets(g.memoire)}` : ""}`,
      renderIcon: () => <span className="inline-flex size-5 items-center justify-center text-foreground-secondary"><IconeGroupe taille={18} /></span>,
      isActive: false,
      onOpen: () => ouvrir(`/discuter?appareil=groupe:${g.id}`),
    })),
    // une machine API une seule fois (le PC sert souvent plusieurs moteurs : Ollama, llama.cpp, llama.cpp Vulkan)
    ...grouperParMachine(connexions.filter((c) => c.actif)).map((g, i) => ({
      key: `machine:${g.cle}`,
      label: g.nom,
      sectionTitle: i === 0 ? "API" : undefined,
      description: g.connexions.length > 1 ? `${g.connexions.length} ${t("moteurs")}` : libelleMoteur(g.connexions[0]),
      statusLabel: g.connexions.map(libelleMoteur).join(" · "),
      renderIcon: () => <span className="inline-flex size-5 items-center justify-center"><MarqueConnexion genre={g.connexions[0].genre} /></span>,
      isActive: false,
      onOpen: () => ouvrirConnexion(g.connexions[0].id),
    })),
  ];

  const bouton = (titre: string, icone: ReactNode, aller: string, layout: string) =>
    layout === "icon" ? (
      <SidebarTooltip content={titre}>
        <Button type="button" variant="ghost" size="icon" aria-label={titre} onClick={() => ouvrir(aller)} className="shell-navigation-item rounded-md">
          {icone}
        </Button>
      </SidebarTooltip>
    ) : (
      <Button type="button" variant="ghost" onClick={() => ouvrir(aller)} className="shell-navigation-item h-9 w-full justify-start gap-2 rounded-lg px-2.5 text-[13px]">
        {icone}
        <span>{titre}</span>
      </Button>
    );

  return (
    <div data-ui="app.shell" className={`flex h-screen w-screen flex-col overflow-hidden bg-sidebar text-foreground`}>
      <BarreHorsLigne />
      <FenetreConnexions />
      <Guide />
      <BarreOnglets replie={replie} largeur={affichee} basculer={basculer} />
      <div className="flex min-h-0 flex-1 flex-row overflow-hidden">
        <div className="flex shrink-0">
        <Sidebar
          width={affichee}
          setWidth={changerLargeur}
          entries={entrees}
          actions={(layout) => (
            <div className={layout === "icon" ? "flex flex-col items-center gap-2" : "flex flex-col gap-0.5 px-1.5"}>
              {bouton(t("Ajouter un appareil"), <Plus size={16} strokeWidth={1.6} />, "/appareils?ajouter=1", layout)}
              {bouton(t("Paramètres"), <Settings2 size={16} strokeWidth={1.6} />, "/parametres", layout)}
            </div>
          )}
        />
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pr-1.5 pb-1.5">
          <main data-ui="app.content" className="main relative min-h-0 flex-1 overflow-auto rounded-[12px] border-[0.5px] border-border bg-background">
            {onglet?.cote ? <Partage key={onglet.id} id={onglet.id} chemin={onglet.chemin} cote={onglet.cote} /> : children}
          </main>
        </div>
      </div>
    </div>
  );
}
