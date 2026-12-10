// Paramètres de l'application : comptes et clés, apparence, réseau, stockage, à propos.
// Seuls les réglages qui font vraiment quelque chose ici sont proposés. Rien ne demande de compte :
// EdgesLab est une application locale, les clés ne servent qu'à débloquer des options.
import { Download, ExternalLink, FolderOpen, Info, KeyRound, Languages, Moon, Network, Palette, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast } from "../api";
import { Barre, Copier } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";
import { changerLangue, useLangue } from "../i18n";
import { lien, useRoute } from "../outils";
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
        <div className="contenu pm">
          <nav className="pm-nav" aria-label={fr("Sections des paramètres", "Settings sections")}>
            {SECTIONS.map(({ id, nom, icone: I }) => (
              <a key={id} href={`/parametres/${id}`} className="pm-item" aria-current={id === section.id ? "page" : undefined} onClick={(e) => lien(e, `/parametres/${id}`)}>
                <I size={16} strokeWidth={1.8} />
                <span>{fr(nom[0], nom[1])}</span>
              </a>
            ))}
          </nav>
          <div className="pm-corps">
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

function Segments<T extends string>({ valeur, options, changer }: { valeur: T; options: [T, string][]; changer: (v: T) => void }) {
  return (
    <span className="pm-seg" role="radiogroup">
      {options.map(([v, nom]) => (
        <button key={v} type="button" role="radio" aria-checked={v === valeur} className={v === valeur ? "actif" : undefined} onClick={() => changer(v)}>
          {nom}
        </button>
      ))}
    </span>
  );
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
    try {
      localStorage.setItem("edgeslab.theme", x);
    } catch {
      /* rien */
    }
    setTheme(x);
  };
  return (
    <Groupe>
      <Rangee
        icone={theme === "dark" ? <Moon size={20} strokeWidth={1.6} /> : <Sun size={20} strokeWidth={1.6} />}
        titre={fr("Thème", "Theme")}
        description={fr("Sombre ou clair, retenu sur ce navigateur", "Dark or light, remembered in this browser")}
        droite={<Segments valeur={theme} options={[["dark", fr("Sombre", "Dark")], ["light", fr("Clair", "Light")]]} changer={regler} />}
      />
      <Rangee
        icone={<Palette size={20} strokeWidth={1.6} />}
        titre={fr("Couleur d'accent", "Accent colour")}
        description={fr("Boutons, sélections et étapes de toute l'application", "Buttons, selections and steps across the whole app")}
        droite={
          <span className="pm-couleurs" role="radiogroup" aria-label={fr("Couleur d'accent", "Accent colour")}>
            {COULEURS.map(([k, f, e, c], i) => {
              const nom = i === 0 ? `${fr(f, e)} (${fr("par défaut", "default")})` : fr(f, e);
              const pastille = <button key={k} type="button" role="radio" aria-checked={accent === k} aria-label={nom} title={nom} className="pm-couleur" style={{ ["--c" as any]: c }} onClick={() => reglerCouleur(k)} />;
              return i === 0 ? <span key={k} className="pm-defaut">{pastille}<small>{fr("Par défaut", "Default")}</small></span> : pastille;
            })}
          </span>
        }
      />
      <Rangee
        icone={<Languages size={20} strokeWidth={1.6} />}
        titre={fr("Langue", "Language")}
        description={fr("Langue de l'interface", "Interface language")}
        droite={<Segments valeur={langue} options={[["fr", "Français"], ["en", "English"]]} changer={changerLangue} />}
      />
    </Groupe>
  );
}

const POLITIQUES: Record<string, [string, string, string, string]> = {
  auto: ["Auto", "Auto", "La plus rapide ; à vitesse proche, la moins exposée", "Fastest; when speeds are close, the least exposed"],
  rapide: ["Rapide", "Fast", "Toujours la route la plus rapide", "Always the fastest route"],
  sur: ["Sûre", "Safe", "La moins exposée d'abord, même un peu plus lente", "Least exposed first, even if slightly slower"],
};

function Reseau() {
  const [p, setP] = useParametres();
  if (!p) return null;
  const regler = (v: string) =>
    api<Param>("/api/parametres", { methode: "PUT", corps: { politique_defaut: v } }).then(setP, (e) => toast(e.message, "erreur"));
  const [, , df, de] = POLITIQUES[p.politique_defaut] ?? POLITIQUES.auto;
  return (
    <Groupe titre={fr("Route vers les edges", "Route to the edges")}>
      <Rangee
        icone={<Network size={20} strokeWidth={1.6} />}
        titre={fr("Politique par défaut", "Default policy")}
        description={`${fr(df, de)}. ${fr("Chaque edge peut avoir la sienne, sur sa page.", "Each edge can have its own, on its page.")}`}
        droite={<Segments valeur={p.politique_defaut} options={p.politiques.map((x) => [x, fr(POLITIQUES[x][0], POLITIQUES[x][1])] as [string, string])} changer={regler} />}
      />
    </Groupe>
  );
}

function Stockage() {
  const [p] = useParametres();
  if (!p) return null;
  return (
    <>
      <p className="petit tres-faible" style={{ margin: "0 0 18px", maxWidth: 640 }}>
        {fr(
          "Où EdgesLab range ses données sur ce PC. Pour changer d'emplacement, lancez le serveur avec la variable EDGESLAB_DONNEES.",
          "Where EdgesLab keeps its data on this PC. To change the location, start the server with the EDGESLAB_DONNEES variable.",
        )}
      </p>
      <Groupe>
        <Rangee icone={<FolderOpen size={20} strokeWidth={1.6} />} titre={fr("Données (base, clés, discussions)", "Data (database, keys, chats)")}
                description={<span className="num">{p.dossier_donnees}</span>} droite={<Copier texte={p.dossier_donnees} />} />
        <Rangee icone={<Download size={20} strokeWidth={1.6} />} titre={fr("Stock de modèles et moteurs", "Model and engine stock")}
                description={<span className="num">{p.dossier_stock}</span>} droite={<Copier texte={p.dossier_stock} />} />
      </Groupe>
      <ModelesMedia />
    </>
  );
}

function APropos() {
  const [p] = useParametres();
  if (!p) return null;
  return (
    <Groupe>
      <Rangee icone={<Info size={20} strokeWidth={1.6} />} titre={`EdgesLab ${p.version}`}
              description={fr("Application locale : elle gère vos edges depuis ce PC, sans compte.", "Local app: it manages your edges from this PC, no account.")} />
      <Rangee icone={<ExternalLink size={20} strokeWidth={1.6} />} titre="GitHub" description="github.com/yassine674/edgeslab"
              droite={<a className="btn" href="https://github.com/yassine674/edgeslab" target="_blank" rel="noreferrer">{fr("Ouvrir", "Open")}</a>} />
    </Groupe>
  );
}
