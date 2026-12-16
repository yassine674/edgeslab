// page Benchmark : on choisit une carte ou un groupe, puis tester, optimiser, dépanner ou comparer
import { useEffect, useState } from "react";
import { api, useEtat } from "../api";
import { Barre } from "../components/commun";
import { Constats } from "../components/Constats";
import { langueActuelle, nomTest, t, useLangue } from "../i18n";
import { depuis, lien, naviguer, nomModele, useRoute } from "../outils";
import { BenchApi } from "../components/BenchApi";
import { useConnexions } from "../components/Connexions";
import { Resultats } from "./Tableau";
import { Lanceur } from "./Tests";

const ONGLETS = [
  ["tester", "Tester", "Test", "Mesurer la vitesse d'un modèle sur la cible choisie.", "Measure how fast a model runs on the chosen target."],
  ["optimiser", "Optimiser", "Optimize", "Chercher les réglages les plus rapides pour cette carte.", "Find the fastest settings for this board."],
  ["depanner", "Dépanner", "Troubleshoot", "Voir pourquoi c'est lent ou en panne, et quoi faire.", "See why it is slow or broken, and what to do."],
  ["resultats", "Résultats", "Results", "Comparer les cartes et les groupes sur le même modèle.", "Compare boards and groups on the same model."],
] as const;

type Groupe = { id: string; nom: string; membres: string[] };

export function Benchmark() {
  useLangue();
  const fr = langueActuelle() === "fr";
  const { parties, params } = useRoute();
  const onglet = ONGLETS.find((o) => o[0] === parties[1]) ?? ONGLETS[0];
  const appareils = useEtat((e) => e.appareils);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const [groupes, setGroupes] = useState<Groupe[]>([]);
  useEffect(() => {
    api<any[]>("/api/groupes").then((g) => setGroupes(g.map((x) => ({ id: x.id, nom: x.nom, membres: x.membres.map((m: any) => m.id ?? m) }))), () => {});
  }, []);

  const cible = params.get("appareil") ?? approuves.find((a) => a.en_ligne)?.id ?? approuves[0]?.id ?? "";
  const groupe = groupes.find((g) => `groupe:${g.id}` === cible);
  const connexions = useConnexions();
  const cnx = cible.startsWith("cnx:") ? connexions.find((c) => `cnx:${c.id}` === cible) : undefined;
  const adresse = (o: string, c = cible) => `/benchmark/${o}${c ? `?appareil=${encodeURIComponent(c)}` : ""}`;

  return (
    <>
      <Barre titre="Benchmark" />
      <div className="page">
        <div className="contenu large">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 12 }}>
            {onglet[0] !== "resultats" && (
              <select className="champ" style={{ width: 260 }} value={cible} onChange={(e) => naviguer(adresse(onglet[0], e.target.value))} aria-label={fr ? "Carte ou groupe" : "Board or group"}>
                {approuves.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nom}
                    {a.en_ligne ? "" : ` (${t("Hors connexion").toLowerCase()})`}
                  </option>
                ))}
                {groupes.map((g) => (
                  <option key={g.id} value={`groupe:${g.id}`}>
                    {g.nom} · {fr ? "groupe" : "group"}
                  </option>
                ))}
                {connexions.length > 0 && <optgroup label={fr ? "Machines API" : "API machines"}>
                  {connexions.map((c) => <option key={c.id} value={`cnx:${c.id}`}>{c.nom} · {c.infos?.moteur}</option>)}
                </optgroup>}
              </select>
            )}
            <span className="faible petit">{onglet[fr ? 3 : 4]}</span>
          </div>
          <nav className="onglets" style={{ marginBottom: 20 }}>
            {ONGLETS.map((o) => (
              <a key={o[0]} href={adresse(o[0])} aria-current={o === onglet ? "page" : undefined} onClick={(e) => lien(e, adresse(o[0]))}>
                {o[fr ? 1 : 2]}
              </a>
            ))}
          </nav>

          {onglet[0] === "resultats" ? (
            <Resultats />
          ) : !cible ? (
            <p className="faible">
              {fr ? "Ajoutez d'abord un appareil." : "Add a device first."}{" "}
              <a href="/appareils" onClick={(e) => lien(e, "/appareils")}>
                {t("Appareils")}
              </a>
            </p>
          ) : cible.startsWith("cnx:") ? (
            !cnx ? null : onglet[0] === "tester" ? <BenchApi c={cnx} /> : (
              <p className="faible">{fr ? "Une machine API gère elle-même son moteur : on peut la mesurer (onglet Tester), mais pas changer ses réglages ni la dépanner d'ici." : "An API machine runs its own engine: you can measure it (Test tab), but not tune or troubleshoot it from here."}</p>
            )
          ) : onglet[0] === "depanner" ? (
            <Depanner ids={groupe ? groupe.membres : [cible]} />
          ) : onglet[0] === "optimiser" && groupe ? (
            <p className="faible">{fr ? "L'optimisation se fait carte par carte : choisissez un edge dans la liste." : "Optimization works board by board: pick one edge in the list."}</p>
          ) : (
            <Lanceur key={`${cible}-${onglet[0]}`} cible={cible} groupe={groupe} onglet={onglet[0] as "tester" | "optimiser"} />
          )}
        </div>
      </div>
    </>
  );
}

// ce que chaque carte signale maintenant, sa liaison si elle est coupée, et ses derniers échecs
function Depanner({ ids }: { ids: string[] }) {
  const fr = langueActuelle() === "fr";
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 820 }}>
      {ids.map((id) => {
        const a = appareils[id];
        if (!a) return null;
        const sante = a.sante ?? [];
        const echecs = Object.values(taches)
          .filter((x) => x.appareil === id && x.etat === "erreur")
          .sort((x, y) => y.cree - x.cree)
          // le même échec répété n'apprend rien de plus : on garde le plus récent
          .filter((x, i, l) => l.findIndex((y) => y.modele === x.modele && y.message === x.message) === i)
          .slice(0, 3);
        return (
          <section key={id} className="cadre cadre-corps" style={{ display: "grid", gap: 12 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
              <h2 style={{ fontSize: 16, margin: 0 }}>{a.nom}</h2>
              <span className={`etiquette ${!a.en_ligne ? "erreur" : sante.length ? "attente" : "ok"}`}>
                {!a.en_ligne ? t("Hors connexion") : sante.length ? (fr ? "À corriger" : "Needs attention") : t("Rien à signaler")}
              </span>
            </div>
            {!a.en_ligne ? (
              <p className="petit faible" style={{ margin: 0 }}>
                {fr ? "Reconnexion automatique : l'appareil est guetté toutes les 2 secondes et repris dès qu'il répond." : "Automatic reconnection: the device is checked every 2 seconds and resumed as soon as it answers."}
              </p>
            ) : sante.length ? (
              <Constats liste={sante} appareil={id} />
            ) : (
              <p className="faible petit" style={{ margin: 0 }}>
                {fr ? "Ni swap, ni bridage, ni sous-tension en ce moment." : "No swap, throttling or undervoltage right now."}
              </p>
            )}
            {echecs.length > 0 && (
              <div className="petit">
                <span className="faible">{fr ? "Derniers échecs" : "Latest failures"}</span>
                {echecs.map((x) => (
                  <div key={x.id}>
                    <b>{x.type === "test" ? nomTest(x.sous_type ?? "") : x.type.charAt(0).toUpperCase() + x.type.slice(1)}</b>
                    {x.modele ? ` · ${nomModele(x.modele)}` : ""} · <span className="tres-faible">{depuis(x.cree)}</span>
                    <div className="faible">{typeof x.message === "string" ? x.message : ""}</div>
                  </div>
                ))}
              </div>
            )}
            <a className="petit" href={`/appareils/${id}`} onClick={(e) => lien(e, `/appareils/${id}`)}>
              {fr ? "Fiche complète de la carte" : "Full device page"}
            </a>
          </section>
        );
      })}
    </div>
  );
}
