import { Boxes, Cpu, FlaskConical, House, MessageSquare, Plus, Settings, Layers } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { api, useEtat } from "../api";
import { t } from "../i18n";
import { lien, nomModele, useRoute, octets } from "../outils";
import { BarreRam } from "./graphiques";
import { MarqueAppareil } from "./commun";
import { Orbe, etatOrbe, libelleOrbe } from "./Orbe";

// la navigation suit ce que l'on fait : utiliser un modèle (discuter), préparer (modèles,
// appareils), mesurer (tests, résultats)
const NAV: { groupe?: string; liens: { chemin: string; nom: string; icone: typeof House }[] }[] = [
  {
    liens: [
      { chemin: "/", nom: "Accueil", icone: House },
      { chemin: "/discuter", nom: "Discuter", icone: MessageSquare },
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
      { chemin: "/benchmark", nom: "Benchmark", icone: FlaskConical },
    ],
  },
];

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
  return (
    <div className="app">
      <BarreHorsLigne />
      <aside className="sidebar" aria-label="EdgesLab">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>EdgesLab</span>
        </div>
        <a href="/discuter" className="btn principal nouvelle-discussion" onClick={(e) => lien(e, "/discuter")}>
          <MessageSquare size={15} /> <span>{t("Nouvelle discussion")}</span>
        </a>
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
            const e = etatOrbe(a, taches);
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
                <Orbe etat={e} />
                <span className="sous">
                  {a.activite ? a.activite.type === "test" ? `${t("Tests")} · ${a.activite.libelle}` : libelleOrbe(e) : a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : a.aide?.actif ? t("Aide d'un modèle réparti") : libelleOrbe(e)}
                </span>
                {m && a.en_ligne && (
                  <span style={{ gridColumn: "2 / 4" }}>
                    <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
                    <span className="tres-faible" style={{ fontSize: 11 }}>{t("Mémoire")} {Math.round((100 * m.ram_utilisee) / Math.max(1, m.ram_totale))} %</span>
                  </span>
                )}
              </a>
            );
          })}
          {groupes.map((g) => (
            <a key={g.id} href={`/discuter?appareil=groupe:${g.id}`} className="side-device" onClick={(ev) => lien(ev, `/discuter?appareil=groupe:${g.id}`)}>
              <span className="side-groupe"><Layers size={15} strokeWidth={1.7} /></span>
              <span className="nom">{g.nom}</span>
              <Orbe etat={g.membres.some((m) => appareils[m]?.activite) ? "pense" : g.membres.some((m) => appareils[m]?.en_ligne) ? "repos" : "hors"} />
              <span className="sous">{`Groupe · ${g.membres.length} edges${g.memoire ? ` · ${octets(g.memoire)}` : ""}`}</span>
            </a>
          ))}
        </div>
        <div className="side-foot">
          <a href="/parametres" className="side-param" aria-current={chemin.startsWith("/parametres") ? "page" : undefined} onClick={(e) => lien(e, "/parametres")} title={t("Paramètres")}>
            <Settings size={16} strokeWidth={1.8} />
            <span>{t("Paramètres")}</span>
          </a>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
