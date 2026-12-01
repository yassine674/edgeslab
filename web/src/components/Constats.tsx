// Diagnostic : ce qui freine l'appareil (swap, bridage, alimentation, cœurs éteints...), avec la
// mesure qui le prouve et un conseil. Les textes viennent du serveur (serveur/edgeslab/diagnostic.py).
import { Copier } from "./commun";
import { langueActuelle } from "../i18n";

export type Constat = {
  code: string;
  niveau: "probleme" | "attention";
  titre: string;
  detail: string;
  conseil: string;
  commande?: string | null;
  preuves?: Record<string, unknown>;
};

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function compteConstats(liste?: Constat[] | null) {
  const n = liste?.length ?? 0;
  const problemes = liste?.filter((c) => c.niveau === "probleme").length ?? 0;
  if (!n) return null;
  if (problemes)
    return { classe: "trop", texte: problemes > 1 ? fr(`${problemes} problèmes`, `${problemes} problems`) : fr("1 problème", "1 problem") };
  return { classe: "juste", texte: n > 1 ? fr(`${n} points à surveiller`, `${n} things to watch`) : fr("1 point à surveiller", "1 thing to watch") };
}

export function Constats({ liste }: { liste: Constat[] }) {
  return (
    <ul className="constats">
      {liste.map((c, i) => (
        <li key={c.code} className="constat">
          <span className={`point ${c.niveau === "probleme" ? "erreur" : "attente"}`} aria-hidden />
          <div className="constat-texte">
            <span className="constat-titre">{c.titre}</span>
            <span className="constat-detail">{c.detail}</span>
            {/* un même conseil pour plusieurs constats de suite : écrit une fois, sous le dernier */}
            {liste[i + 1]?.conseil !== c.conseil && <span className="constat-conseil">{c.conseil}</span>}
            {c.commande && (
              <span className="constat-commande">
                <span className="code-bloc">{c.commande}</span>
                <Copier texte={c.commande} />
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

// sous une réponse de la discussion : une ligne, le détail se déplie
export function ConstatsReponse({ liste }: { liste?: Constat[] | null }) {
  const compte = compteConstats(liste);
  if (!liste || !compte) return null;
  return (
    <details className="constats-reponse">
      <summary>
        <span className={`etiquette ${compte.classe}`}>{compte.texte}</span>
        <span className="constats-resume">{liste[0].titre}</span>
      </summary>
      <Constats liste={liste} />
    </details>
  );
}
