// Raisonnement visible : les étapes en haut sur un plan à noeuds (un clic n'en garde qu'une), et en bas, sous un titre
// par étape, ses propres vérifications (ce qui a été lu et la valeur trouvée). Les données viennent toujours du code (mesures réelles), jamais d'un texte écrit
// en dur. Un clic sur une étape ne montre que ses lignes. Maquette : carriere/plans/maquettes_workflow/workflow.html
import { type ReactNode, useState } from "react";
import WorkflowBlueprint, { type EtatNoeud } from "./ui/interactive-workflow-blueprint";

export type EtapeRz = { cle: string; titre: string; sous: string };
export type LigneRz = { etape: string; niveau: "ok" | "mal" | "info" | "attention" | "lu"; texte: string; valeur?: string };

export function Raisonnement({ titre, sous, etapes, lignes, actif, pied, actions, seulActif = false, ecart = 222, icones }: {
  titre: string;
  sous?: string;
  etapes: EtapeRz[];
  lignes: LigneRz[];
  actif: number;               // index de l'étape en cours ; >= etapes.length : tout est fini
  pied?: ReactNode;            // phrase de résultat
  actions?: ReactNode;         // boutons (Appliquer, Interrompre...)
  icones?: Record<string, ReactNode>;   // une icône par étape (clé de l'étape)
  ecart?: number;              // distance entre deux étapes sur le plan
  seulActif?: boolean;         // ne montrer que les lignes de l'étape en cours (les autres réapparaissent quand leur tour vient)
}) {
  const [sel, setSel] = useState<string | null>(null);
  const fini = actif >= etapes.length;
  const etatDe = (i: number): EtatNoeud => (i < actif ? "fait" : i === actif ? "cours" : "attente");
  return (
    <section className="rz" aria-label={titre} style={{ ["--rz-prog" as any]: Math.min(1, actif / etapes.length) }}>
      <header className="rz-tete">
        <span><i className={`rz-pt${fini ? " fini" : ""}`} />{titre}</span>
        {sous && <span className="mono">{sous}</span>}
      </header>
      <WorkflowBlueprint
        label={titre}
        onChoisir={(cle) => setSel(sel === cle ? null : cle)}
        nodes={etapes.map((e, i) => {
          const dernier = [...lignes].reverse().find((l) => l.etape === e.cle);
          const pire = lignes.filter((l) => l.etape === e.cle).some((l) => l.niveau === "mal") ? "mal" : lignes.some((l) => l.etape === e.cle && l.niveau === "attention") ? "attention" : "ok";
          return {
            id: e.cle, type: "blueprint" as const, position: { x: i * ecart, y: i % 2 ? 56 : 0 },
            data: { role: e.titre, label: e.sous, etat: etatDe(i), choisi: sel === e.cle, detail: dernier?.texte, puce: dernier?.valeur, niveau: pire as "ok" | "attention" | "mal", icone: icones?.[e.cle] },
          };
        })}
        edges={etapes.slice(1).map((e, i) => ({ id: e.cle, source: etapes[i].cle, target: e.cle, type: "blueprint", data: { etat: etatDe(i + 1) } }))}
      />
      <div className="rz-lignes">
        {etapes.map((e, i) => {
          if (sel !== null && sel !== e.cle) return null;
          if (seulActif && i !== Math.min(actif, etapes.length - 1)) return null;
          const siennes = lignes.filter((l) => l.etape === e.cle);
          const etat = etatDe(i);
          return (
            <div key={e.cle} className="rz-groupe">
              <div className="rz-titre"><span>{i + 1}. {e.titre}</span><span>{etat === "fait" ? "Terminé" : etat === "cours" ? "En cours" : "À venir"}</span></div>
              {siennes.map((l, k) => (
                <div key={k} className={`rz-ligne ${l.niveau}`}>
                  <span className="rz-i">{l.niveau === "mal" || l.niveau === "attention" ? "!" : l.niveau === "ok" ? "✓" : "·"}</span>
                  <span>{l.texte}</span>
                  {l.valeur && <em>{l.valeur}</em>}
                </div>
              ))}
              {siennes.length === 0 && <div className="rz-ligne info"><span className="rz-i">·</span><span>{etat === "cours" ? `${e.sous}…` : e.sous}</span></div>}
            </div>
          );
        })}
      </div>
      {(pied || actions) && (
        <footer className="rz-pied">
          <span>{pied}</span>
          <span className="rz-actions">{actions}</span>
        </footer>
      )}
    </section>
  );
}
