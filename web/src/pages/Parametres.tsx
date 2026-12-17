// Paramètres de l'application, au moule de Cherry Studio : navigation à gauche (icônes en tuiles), à droite un
// en-tête et des cartes. Comptes et clés, apparence, réseau, stockage, à propos.
// Seuls les réglages qui font vraiment quelque chose ici sont proposés. Rien ne demande de compte.
import { BookOpen, Download, FolderOpen, Info, KeyRound, Network, Palette } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast } from "../api";
import { Barre, Copier } from "../components/commun";
import { ApercuTheme, Carte, Choix, EnTete, Ligne, LogoMarque, PILL, Tuile } from "../components/Reglages";
import { changerLangue, useLangue } from "../i18n";
import { lien, useRoute } from "../outils";
import { ouvrirGuide } from "../components/Guide";
import { ModelesMedia } from "../components/ModelesMedia";
import { ComptesContenu } from "./Comptes";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

const SECTIONS = [
  { id: "comptes", nom: ["Comptes et clés", "Accounts and keys"], icone: KeyRound },
  { id: "apparence", nom: ["Apparence et langue", "Appearance and language"], icone: Palette },
  { id: "reseau", nom: ["Réseau", "Network"], icone: Network },
  { id: "stockage", nom: ["Modèles et stockage", "Models and storage"], icone: Download },
  { id: "apropos", nom: ["À propos", "About"], icone: Info },
] as const;

export function Parametres() {
  const { parties } = useRoute();
  useLangue();
  const section = SECTIONS.find((s) => s.id === parties[1]) ?? SECTIONS[0];
  return (
    <>
      <Barre titre={fr("Paramètres", "Settings")} />
      <div className="page">
        <div className="mx-auto flex max-w-[1100px] gap-8 px-2 pb-10 pt-2">
          <nav className="sticky top-0 flex w-[220px] shrink-0 flex-col gap-0.5 self-start" aria-label={fr("Sections des paramètres", "Settings sections")}>
            {SECTIONS.map(({ id, nom, icone: I }) => {
              const ici = id === section.id;
              return (
                <a key={id} href={`/parametres/${id}`} aria-current={ici ? "page" : undefined} onClick={(e) => lien(e, `/parametres/${id}`)}
                  className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-[13.5px] no-underline transition-colors ${ici ? "bg-foreground/[0.07] font-medium text-foreground" : "text-foreground/80 hover:bg-foreground/[0.04]"}`}>
                  <span className={`grid size-7 place-items-center rounded-lg ${ici ? "bg-foreground text-background" : "bg-foreground/[0.06]"}`}><I size={15} strokeWidth={1.8} /></span>
                  {fr(nom[0], nom[1])}
                </a>
              );
            })}
            <button type="button" onClick={ouvrirGuide} className="mt-3 flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-left text-[13px] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground">
              <span className="grid size-7 place-items-center rounded-lg border-[0.5px] border-dashed border-foreground/20"><BookOpen size={14} strokeWidth={1.8} /></span>
              {fr("Guide d'utilisation", "User guide")}
            </button>
          </nav>
          <div className="min-w-0 flex-1">
            {section.id === "comptes" && <ComptesContenu />}
            {section.id === "apparence" && <Apparence />}
            {section.id === "reseau" && <Reseau />}
            {section.id === "stockage" && <Stockage />}
            {section.id === "apropos" && <APropos />}
          </div>
        </div>
      </div>
    </>
  );
}

type Param = { politique_defaut: string; politiques: string[]; dossier_donnees: string; dossier_stock: string; version: string };

function useParametres() {
  const [p, setP] = useState<Param | null>(null);
  useEffect(() => {
    api<Param>("/api/parametres").then(setP, (e) => toast(e.message, "erreur"));
  }, []);
  return [p, setP] as const;
}

const COULEURS: [string, string, string, string][] = [
  ["ardoise", "Ardoise", "Slate", "#475569"], ["marine", "Marine", "Navy", "#2f5bc4"], ["petrole", "Pétrole", "Petrol", "#1d7f8c"], ["menthe", "Menthe", "Mint", "#3ecf8e"], ["violet", "Violet", "Violet", "#8b6cff"], ["or", "Or", "Gold", "#f5b942"], ["cyan", "Cyan", "Cyan", "#2fc4dc"],
  ["rose", "Rose", "Pink", "#f0568a"], ["graphite", "Graphite", "Graphite", "#71717a"], ["bleu", "Bleu", "Blue", "#5a78f0"],
];

function Apparence() {
  const langue = useLangue();
  const [accent, setAccent] = useState(document.documentElement.dataset.accent || "ardoise");
  const reglerCouleur = (x: string) => {
    document.documentElement.dataset.accent = x;
    try { localStorage.setItem("edgeslab.accent", x); } catch { /* rien */ }
    setAccent(x);
  };
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "dark");
  const regler = (x: string) => {
    document.documentElement.dataset.theme = x;
    try { localStorage.setItem("edgeslab.theme", x); } catch { /* rien */ }
    setTheme(x);
  };
  const couleur = COULEURS.find(([k]) => k === accent)?.[3] ?? COULEURS[0][3];
  const Langue = ({ code, nom }: { code: string; nom: string }) => (
    <div className="grid h-[70px] place-items-center bg-foreground/[0.04]">
      <span className="text-[22px] font-semibold tracking-tight text-foreground/70">{code}</span>
      <span className="sr-only">{nom}</span>
    </div>
  );
  return (
    <>
      <EnTete titre={fr("Apparence et langue", "Appearance and language")} texte={fr("Retenus sur ce navigateur.", "Remembered in this browser.")} />
      <Carte titre={fr("Thème", "Theme")}>
        <div className="grid grid-cols-2 gap-3 p-4 pt-2 sm:max-w-[520px]">
          <Choix actif={theme === "light"} onClick={() => regler("light")} dessin={<ApercuTheme sombre={false} accent={couleur} />} titre={fr("Clair", "Light")} />
          <Choix actif={theme === "dark"} onClick={() => regler("dark")} dessin={<ApercuTheme sombre accent={couleur} />} titre={fr("Sombre", "Dark")} />
        </div>
      </Carte>
      <Carte titre={fr("Couleur d'accent", "Accent colour")}>
        <div className="px-4 pb-4 pt-1">
          <p className="m-0 mb-3 text-[12px] text-muted-foreground">{fr("Boutons, sélections et étapes de toute l'application.", "Buttons, selections and steps across the whole app.")}</p>
          <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label={fr("Couleur d'accent", "Accent colour")}>
            {COULEURS.map(([k, f, e, c], i) => (
              <button key={k} type="button" role="radio" aria-checked={accent === k} title={i === 0 ? `${fr(f, e)} (${fr("par défaut", "default")})` : fr(f, e)} onClick={() => reglerCouleur(k)}
                className={`flex flex-col items-center gap-1.5 rounded-xl p-1.5 text-[11px] ${accent === k ? "bg-foreground/[0.06] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.03]"}`}>
                <span className={`grid size-8 place-items-center rounded-full ${accent === k ? "ring-2 ring-foreground/40 ring-offset-2 ring-offset-[var(--ground)]" : ""}`} style={{ background: c }} />
                {fr(f, e)}
              </button>
            ))}
          </div>
        </div>
      </Carte>
      <Carte titre={fr("Langue", "Language")}>
        <div className="grid grid-cols-2 gap-3 p-4 pt-2 sm:max-w-[520px]">
          <Choix actif={langue === "fr"} onClick={() => changerLangue("fr")} dessin={<Langue code="Aa · Fr" nom="Français" />} titre="Français" />
          <Choix actif={langue === "en"} onClick={() => changerLangue("en")} dessin={<Langue code="Aa · En" nom="English" />} titre="English" />
        </div>
      </Carte>
    </>
  );
}

const POLITIQUES: Record<string, [string, string, string, string]> = {
  auto: ["Auto", "Auto", "La plus rapide ; à vitesse proche, la moins exposée", "Fastest; when speeds are close, the least exposed"],
  rapide: ["Rapide", "Fast", "Toujours la route la plus rapide", "Always the fastest route"],
  sur: ["Sûre", "Safe", "La moins exposée d'abord, même un peu plus lente", "Least exposed first, even if slightly slower"],
};

// petit schéma PC -> edge : deux routes, celle choisie par la politique en trait plein
function DessinRoute({ type }: { type: string }) {
  const haut = type === "rapide" || type === "auto";   // route directe (rapide)
  const bas = type === "sur" || type === "auto";       // route protégée (moins exposée)
  return (
    <svg viewBox="0 0 200 70" className="block h-[70px] w-full bg-foreground/[0.04] text-foreground">
      <rect x="18" y="24" width="26" height="20" rx="4" fill="none" stroke="currentColor" strokeOpacity=".55" strokeWidth="1.5" />
      <rect x="156" y="24" width="26" height="20" rx="4" fill="none" stroke="currentColor" strokeOpacity=".55" strokeWidth="1.5" />
      <path d="M44 30 Q100 6 156 30" fill="none" stroke="currentColor" strokeWidth={haut ? 2 : 1.2} strokeOpacity={haut ? 0.8 : 0.2} strokeDasharray={haut ? undefined : "3 4"} />
      <path d="M44 38 Q100 64 156 38" fill="none" stroke="currentColor" strokeWidth={bas ? 2 : 1.2} strokeOpacity={bas ? 0.8 : 0.2} strokeDasharray={bas ? undefined : "3 4"} />
      <path d="M100 13 l-4 6h4l-2 6 6-8h-4l2-4z" fill="currentColor" opacity={haut ? 0.8 : 0.25} />
      <path d="M100 49 l5 2v4c0 3-2.5 5-5 6-2.5-1-5-3-5-6v-4z" fill="none" stroke="currentColor" strokeWidth="1.3" opacity={bas ? 0.8 : 0.25} />
    </svg>
  );
}

function Reseau() {
  const [p, setP] = useParametres();
  if (!p) return null;
  const regler = (v: string) =>
    api<Param>("/api/parametres", { methode: "PUT", corps: { politique_defaut: v } }).then(setP, (e) => toast(e.message, "erreur"));
  return (
    <>
      <EnTete titre={fr("Réseau", "Network")} texte={fr("Comment EdgesLab choisit la route vers un edge quand plusieurs répondent. Chaque edge peut avoir la sienne, dans sa fiche.", "How EdgesLab picks the route to an edge when several answer. Each edge can have its own, on its page.")} />
      <Carte titre={fr("Politique par défaut", "Default policy")}>
        <div className="grid grid-cols-1 gap-3 p-4 pt-2 sm:grid-cols-3">
          {p.politiques.map((x) => {
            const [f, e, df, de] = POLITIQUES[x] ?? [x, x, "", ""];
            return <Choix key={x} actif={p.politique_defaut === x} onClick={() => regler(x)} dessin={<DessinRoute type={x} />} titre={fr(f, e)} texte={fr(df, de)} />;
          })}
        </div>
      </Carte>
    </>
  );
}

function Stockage() {
  const [p] = useParametres();
  if (!p) return null;
  return (
    <>
      <EnTete titre={fr("Modèles et stockage", "Models and storage")} texte={fr("Où EdgesLab range ses données sur ce PC. Pour changer d'emplacement, lancez le serveur avec la variable EDGESLAB_DONNEES.", "Where EdgesLab keeps its data on this PC. To change the location, start the server with the EDGESLAB_DONNEES variable.")} />
      <Carte titre={fr("Dossiers", "Folders")}>
        <Ligne logo={<Tuile><FolderOpen size={18} strokeWidth={1.7} /></Tuile>} titre={fr("Données", "Data")} texte={<span className="font-mono text-[11.5px]">{p.dossier_donnees}</span>} droite={<Copier texte={p.dossier_donnees} />} />
        <Ligne logo={<Tuile><Download size={18} strokeWidth={1.7} /></Tuile>} titre={fr("Stock de modèles et moteurs", "Model and engine stock")} texte={<span className="font-mono text-[11.5px]">{p.dossier_stock}</span>} droite={<Copier texte={p.dossier_stock} />} />
      </Carte>
      <ModelesMedia />
    </>
  );
}

function APropos() {
  const [p] = useParametres();
  if (!p) return null;
  return (
    <>
      <EnTete titre={fr("À propos", "About")} />
      <Carte>
        <div className="flex items-center gap-5 px-5 py-6">
          <img src="/icone.svg" alt="" className="size-16 rounded-2xl" />
          <div className="flex-1">
            <div className="text-[18px] font-semibold">EdgesLab</div>
            <div className="text-[12.5px] text-muted-foreground">{fr("Version", "Version")} {p.version}</div>
            <div className="mt-1 text-[12.5px] text-muted-foreground">{fr("Application locale : elle gère vos edges depuis ce PC, sans compte.", "Local app: it manages your edges from this PC, no account.")}</div>
          </div>
        </div>
      </Carte>
      <Carte titre={fr("Aide", "Help")}>
        <Ligne logo={<Tuile><BookOpen size={18} strokeWidth={1.7} /></Tuile>} titre={fr("Guide d'utilisation", "User guide")} texte={fr("Les écrans principaux en 8 étapes, avec des captures.", "The main screens in 8 steps, with screenshots.")}
          droite={<button type="button" className={PILL} onClick={ouvrirGuide}>{fr("Ouvrir le guide", "Open the guide")}</button>} />
      </Carte>
      <Carte titre={fr("Liens", "Links")}>
        <Ligne logo={<LogoMarque cle="github" />} titre="GitHub" texte="github.com/yassine674/edgeslab"
          droite={<a className={PILL} href="https://github.com/yassine674/edgeslab" target="_blank" rel="noreferrer">{fr("Ouvrir", "Open")}</a>} />
      </Carte>
    </>
  );
}
