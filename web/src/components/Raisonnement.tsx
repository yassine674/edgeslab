// Raisonnement visible : un workflow d'étapes en haut (encadrées en vert une fois passées), les observations
// et remarques de chaque étape en bas. Les données viennent toujours du code (mesures réelles), jamais d'un texte écrit
// en dur. Un clic sur une étape ne montre que ses lignes. Maquette : carriere/plans/maquettes_workflow/workflow.html
import { Check } from "lucide-react";
import { type ReactNode, useState } from "react";

export type EtapeRz = { cle: string; titre: string; sous: string };
export type LigneRz = { etape: string; niveau: "ok" | "mal" | "info"; texte: string; valeur?: string };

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
  return (
    <section className="rz" aria-label={titre}>
      <header className="rz-tete">
        <span><i className={`rz-pt${fini ? " fini" : ""}`} />{titre}</span>
        {sous && <span className="mono">{sous}</span>}
      </header>
      <div className="rz-pipe" role="list">
        {etapes.map((e, i) => {
          const etat = i < actif ? "fait" : i === actif ? "cours" : "";
          return (
            <div key={e.cle} className="rz-bloc" role="listitem">
              {i > 0 && <span className={`rz-lien${i <= actif ? " fait" : ""}${i === actif ? " cours" : ""}`}><i /></span>}
              <button className={`rz-etape ${etat}${sel === e.cle ? " sel" : ""}`} onClick={() => setSel(sel === e.cle ? null : e.cle)} aria-pressed={sel === e.cle}>
                <span className="rz-ok"><Check size={11} strokeWidth={3} /></span>
                <small>{e.titre}</small>
                <b>{e.sous}</b>
                <span className="rz-pts"><i /><i /><i /></span>
              </button>
            </div>
          );
        })}
      </div>
      <div className="rz-lignes">
        <div className="rz-titre"><span>{sel ? etapes.find((e) => e.cle === sel)?.titre : "Réflexion"}</span><span className="mono">{visibles.length}</span></div>
        {visibles.map((l, i) => (
          <div key={i} className={`rz-ligne ${l.niveau}`}>
            <span className="rz-i">{l.niveau === "mal" ? "!" : l.niveau === "info" ? "i" : "✓"}</span>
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
