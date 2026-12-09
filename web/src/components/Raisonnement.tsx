// Raisonnement visible : les étapes en haut sur un plan à noeuds (un clic filtre), les observations
// et remarques de chaque étape en bas. Les données viennent toujours du code (mesures réelles), jamais d'un texte écrit
// en dur. Un clic sur une étape ne montre que ses lignes. Maquette : carriere/plans/maquettes_workflow/workflow.html
import { type ReactNode, useState } from "react";
import WorkflowBlueprint, { type EtatNoeud } from "./ui/interactive-workflow-blueprint";

export type EtapeRz = { cle: string; titre: string; sous: string };
export type LigneRz = { etape: string; niveau: "ok" | "mal" | "info" | "attention"; texte: string; valeur?: string };

export function Raisonnement({ titre, sous, etapes, lignes, actif, pied, actions }: {
  titre: string;
  sous?: string;
  etapes: EtapeRz[];
  lignes: LigneRz[];
  actif: number;               // index de l'étape en cours ; >= etapes.length : tout est fini
  pied?: ReactNode;            // phrase de résultat
  actions?: ReactNode;         // boutons (Appliquer, Interrompre...)
}) {
  const [sel, setSel] = useState<string | null>(null);
  const fini = actif >= etapes.length;
  const visibles = lignes.filter((l) => sel === null || l.etape === sel);
  const etatDe = (i: number): EtatNoeud => (i < actif ? "fait" : i === actif ? "cours" : "attente");
  return (
    <section className="rz" aria-label={titre}>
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
            id: e.cle, type: "blueprint" as const, position: { x: i * 222, y: i % 2 ? 56 : 0 },
            data: { role: e.titre, label: e.sous, etat: etatDe(i), choisi: sel === e.cle, detail: dernier?.texte, puce: dernier?.valeur, niveau: pire as "ok" | "attention" | "mal" },
          };
        })}
        edges={etapes.slice(1).map((e, i) => ({ id: e.cle, source: etapes[i].cle, target: e.cle, type: "blueprint", data: { etat: etatDe(i + 1) } }))}
      />
      <div className="rz-lignes">
        <div className="rz-titre"><span>{sel ? etapes.find((e) => e.cle === sel)?.titre : "Réflexion"}</span><span className="mono">{visibles.length}</span></div>
        {visibles.map((l, i) => (
          <div key={i} className={`rz-ligne ${l.niveau}`}>
            <span className="rz-i">{l.niveau === "mal" || l.niveau === "attention" ? "!" : l.niveau === "info" ? "i" : "✓"}</span>
            <span>{l.texte}</span>
            {l.valeur && <em>{l.valeur}</em>}
          </div>
        ))}
        {visibles.length === 0 && <div className="rz-ligne info"><span className="rz-i">…</span><span>En attente des premières mesures</span></div>}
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
