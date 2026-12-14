// les mêmes essais, le même modèle, chaque cible côte à côte : un edge seul ou un découpage sur plusieurs edges
import { useEffect, useState } from "react";
import { api } from "../api";
import { langueActuelle } from "../i18n";
import { duree, lien, nombre, nomModele, octets } from "../outils";

const FREINS: Record<string, [string, string]> = {
  alimentation: ["Alimentation trop faible", "Power supply too weak"],
  bridage: ["Processeur bridé", "Processor throttled"],
  temperature: ["Très chaud", "Very hot"],
  swap: ["Mémoire pleine (swap)", "Memory full (swap)"],
  relecture_modele: ["Modèle relu sur le disque", "Model re-read from disk"],
  moteur_tue: ["Moteur arrêté (mémoire)", "Engine killed (memory)"],
  reseau: ["Réseau limitant", "Network bound"],
};

const aidesDe = (x: any): string[] => [...(x.parametres?.reglages?.aides ?? [])].sort();
export const cibleDe = (x: any) => [x.appareil, ...aidesDe(x)].join("+");

// au moins un modèle mesuré sur deux cibles avec le même test
export const comparaisonPossible = (tests: any[]) => {
  const cibles = new Map<string, Set<string>>();
  for (const x of tests) {
    if ((x.sous_type !== "rapide" && x.sous_type !== "general") || !x.resultat?.ecriture_tokens_s) continue;
    const cle = `${x.modele}|${x.sous_type}`;
    (cibles.get(cle) ?? cibles.set(cle, new Set()).get(cle)!).add(cibleDe(x));
  }
  return [...cibles.values()].some((c) => c.size > 1);
};

type Ligne = { nom: string; valeur: (r: any) => number | null | undefined; texte: (v: number) => string; mieux?: "haut" | "bas" };

export function Comparaison({ tests, nomA }: { tests: any[]; nomA: (id: string) => string }) {
  const fr = langueActuelle() === "fr";
  const [groupes, setGroupes] = useState<any[]>([]);
  useEffect(() => {
    api<any[]>("/api/groupes").then(setGroupes, () => {});
  }, []);

  // par modèle : le dernier essai de chaque type sur chaque cible
  const modeles = new Map<string, Map<string, Map<string, any>>>();
  for (const x of [...tests].sort((a, b) => a.cree - b.cree)) {
    if ((x.sous_type !== "rapide" && x.sous_type !== "general") || !x.resultat?.ecriture_tokens_s) continue;
    const parType = modeles.get(x.modele) ?? modeles.set(x.modele, new Map()).get(x.modele)!;
    const parCible = parType.get(x.sous_type) ?? parType.set(x.sous_type, new Map()).get(x.sous_type)!;
    parCible.set(cibleDe(x), x);
  }
  // on compare un seul type d'essai à la fois, celui qui couvre le plus de cibles (à égalité, le général)
  const comparables = [...modeles.entries()]
    .map(([modele, parType]) => {
      const [type, parCible] = [...parType.entries()].sort((a, b) => b[1].size - a[1].size || (a[0] === "general" ? -1 : 1))[0];
      return { modele, type, essais: [...parCible.values()], date: Math.max(...[...parCible.values()].map((x) => x.cree)) };
    })
    .filter((c) => c.essais.length > 1)
    .sort((a, b) => b.essais.length - a.essais.length || b.date - a.date);

  const nomCible = (x: any) => {
    const aides = aidesDe(x);
    if (!aides.length) return nomA(x.appareil);
    const ids = [x.appareil, ...aides].sort().join();
    const g = groupes.find((g) => g.membres.map((m: any) => m.id ?? m).sort().join() === ids);
    return g ? g.nom : [x.appareil, ...aides].map(nomA).join(" + ");
  };

  const lignes: Ligne[] = [
    { nom: fr ? "Écriture" : "Writing", valeur: (r) => r.ecriture_tokens_s, texte: (v) => `${nombre(v, 1)} tok/s`, mieux: "haut" },
    { nom: fr ? "Lecture de la question" : "Reading the prompt", valeur: (r) => r.prefill_tokens_s, texte: (v) => `${nombre(v, 0)} tok/s`, mieux: "haut" },
    { nom: fr ? "Attente du premier mot" : "Wait for first word", valeur: (r) => r.ttft_s, texte: duree, mieux: "bas" },
    // découpé : mémoire du modèle sur le principal et sur chaque aide
    { nom: fr ? "Mémoire du modèle" : "Model memory", valeur: (r) => r.memoire_octets && r.memoire_octets + (r.memoire_aides_octets ?? 0), texte: octets },
    { nom: fr ? "Énergie par token" : "Energy per token", valeur: (r) => r.joules_par_token, texte: (v) => `${nombre(v, 2)} J`, mieux: "bas" },
  ];

  if (!comparables.length) return null;
  return (
    <>
      {comparables.map(({ modele, type, essais }) => {
        const tries = [...essais].sort((a, b) => b.resultat.ecriture_tokens_s - a.resultat.ecriture_tokens_s);
        return (
          <div className="section comparaison" key={modele}>
            <div className="section-tete">
              <h2>
                {fr ? "Comparaison" : "Comparison"} · {nomModele(modele)}
              </h2>
              <span className="aide">
                {type === "general" ? (fr ? "même test général sur chaque cible" : "same general test on each target") : fr ? "même test rapide sur chaque cible" : "same quick test on each target"}
              </span>
            </div>
            <div className="cadre" style={{ overflowX: "auto" }}>
              <table className="donnees">
                <thead>
                  <tr>
                    <th />
                    {tries.map((x) => (
                      <th key={x.id} className="d">
                        <a href={`/tests/${x.id}`} onClick={(e) => lien(e, `/tests/${x.id}`)}>
                          {nomCible(x)}
                        </a>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l) => {
                    const v = tries.map((x) => l.valeur(x.resultat) || null);
                    const connus = v.filter((n): n is number => n != null);
                    const meilleur = l.mieux && connus.length > 1 ? (l.mieux === "haut" ? Math.max(...connus) : Math.min(...connus)) : null;
                    return (
                      <tr key={l.nom}>
                        <td>{l.nom}</td>
                        {v.map((n, i) => (
                          <td key={tries[i].id} className="d num" style={n != null && n === meilleur ? { fontWeight: 650, color: "var(--el-accent)" } : undefined}>
                            {n != null ? l.texte(n) : <span className="tres-faible">{fr ? "non mesurable" : "not measurable"}</span>}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  <tr>
                    <td>{fr ? "Pendant le test" : "During the test"}</td>
                    {tries.map((x) => {
                      const freins = [...new Set((x.resultat.diagnostic ?? []).map((c: any) => c.code))].filter((c) => FREINS[c as string]) as string[];
                      return (
                        <td key={x.id} className="d petit">
                          {freins.length ? freins.map((c) => <div key={c}>{FREINS[c][fr ? 0 : 1]}</div>) : <span className="tres-faible">{fr ? "rien d'anormal" : "nothing unusual"}</span>}
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </>
  );
}
