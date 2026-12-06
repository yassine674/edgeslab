import { Boxes, ChartSpline, Cpu, FlaskConical, House, Image, KeyRound, Languages, MessageSquare, Moon, Plus, Sun } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useEtat } from "../api";
import { changerLangue, t, useLangue } from "../i18n";
import { etatEdge, libelleEtat, lien, nomModele, useRoute } from "../outils";
import { BarreRam } from "./graphiques";
import { MarqueAppareil } from "./commun";

// la navigation suit ce que l'on fait : utiliser un modèle (discuter), préparer (modèles,
// appareils), mesurer (tests, résultats)
const NAV: { groupe?: string; liens: { chemin: string; nom: string; icone: typeof House }[] }[] = [
  {
    liens: [
      { chemin: "/", nom: "Accueil", icone: House },
      { chemin: "/discuter", nom: "Discuter", icone: MessageSquare },
      { chemin: "/images", nom: "Images", icone: Image },
    ],
  },
  {
    groupe: "Préparer",
    liens: [
      { chemin: "/modeles", nom: "Modèles", icone: Boxes },
      { chemin: "/appareils", nom: "Appareils", icone: Cpu },
    ],
  },
  {
    groupe: "Mesurer",
    liens: [
      { chemin: "/tests", nom: "Tests", icone: FlaskConical },
      { chemin: "/resultats", nom: "Résultats", icone: ChartSpline },
    ],
  },
  {
    groupe: "Réglages",
    liens: [{ chemin: "/comptes", nom: "Comptes et clés", icone: KeyRound }],
  },
];

function useTheme(): [string, (t: string) => void] {
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || "dark");
  return [
    theme,
    (x: string) => {
      document.documentElement.dataset.theme = x;
      try {
        localStorage.setItem("edgeslab.theme", x);
      } catch {
        /* rien */
      }
      setTheme(x);
    },
  ];
}

export function Coquille({ children }: { children: ReactNode }) {
  const { chemin, parties } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const connecte = useEtat((e) => e.connecte);
  const version = useEtat((e) => e.version);
  const langue = useLangue();
  const [theme, setTheme] = useTheme();
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const actif = (c: string) => (c === "/" ? chemin === "/" : chemin.startsWith(c));
  return (
    <div className="app">
      <aside className="sidebar" aria-label="EdgesLab">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>EdgesLab</span>
        </div>
        <nav className="nav">
          {NAV.map(({ groupe, liens }, i) => (
            <div key={i} className="nav-groupe">
              {groupe && <span className="nav-titre">{t(groupe)}</span>}
              {liens.map(({ chemin: c, nom, icone: I }) => (
                <a key={c} href={c} className="nav-item" aria-current={actif(c) ? "page" : undefined} onClick={(e) => lien(e, c)} title={t(nom)}>
                  <I size={16} strokeWidth={1.8} />
                  <span>{t(nom)}</span>
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-section">
          <span>{t("Vos edges")}</span>
          <a href="/appareils?ajouter=1" className="btn fantome petit icone" onClick={(e) => lien(e, "/appareils?ajouter=1")} title={t("Ajouter un appareil")} aria-label={t("Ajouter un appareil")}>
            <Plus size={15} />
          </a>
        </div>
        <div className="side-scroll">
          {liste.length === 0 && <p className="tres-faible petit" style={{ padding: "4px 10px" }}>{t("Aucun appareil pour l'instant.")}</p>}
          {liste.map((a) => {
            const e = etatEdge(a, taches);
            const m = a.mesure;
            return (
              <a
                key={a.id}
                href={`/appareils/${a.id}`}
                className="side-device"
                aria-current={parties[0] === "appareils" && parties[1] === a.id ? "page" : undefined}
                onClick={(ev) => lien(ev, `/appareils/${a.id}`)}
              >
                <MarqueAppareil a={a} petite />
                <span className="nom">{a.nom}</span>
                <span className={`point ${e}`} title={libelleEtat(e)} />
                <span className="sous">
                  {a.activite ? a.activite.type === "test" ? `${t("Tests")} · ${a.activite.libelle}` : libelleEtat(e) : a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : a.aide ? t("Aide d'un modèle réparti") : libelleEtat(e)}
                </span>
                {m && a.en_ligne && (
                  <span style={{ gridColumn: "2 / 4" }}>
                    <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
                  </span>
                )}
              </a>
            );
          })}
        </div>
        <div className="side-foot">
          <span className={`point ${connecte ? "pret" : "erreur"}`} title={connecte ? "PC" : t("Erreur de connexion au PC")} />
          <span className="version">EdgesLab {version}</span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
            <button className="btn fantome petit" onClick={() => changerLangue(langue === "fr" ? "en" : "fr")} title={t("Langue")} aria-label={t("Langue")}>
              <Languages size={14} /> {langue.toUpperCase()}
            </button>
            <button className="btn fantome petit icone" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} title={t("Thème")} aria-label={theme === "dark" ? t("Clair") : t("Sombre")}>
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </span>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
