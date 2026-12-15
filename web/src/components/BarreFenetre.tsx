// Barre de titre intégrée de l'application de bureau (fenêtre sans cadre système) :
// zone de glissement + réduire / agrandir / fermer, à la manière de Cherry Studio.
// Dans un navigateur ordinaire, rien n'est affiché.
import { Minus, Square, X } from "lucide-react";

type Tauri = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
const tauri = (window as unknown as { __TAURI_INTERNALS__?: Tauri }).__TAURI_INTERNALS__;
export const bureau = !!tauri;

const fenetre = (action: string) => tauri?.invoke(`plugin:window|${action}`, { label: "principale" }).catch(() => {});

function Bouton({ titre, action, children, danger }: { titre: string; action: string; children: React.ReactNode; danger?: boolean }) {
  return (
    <button
      type="button"
      aria-label={titre}
      title={titre}
      onClick={() => fenetre(action)}
      className={`grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground ${danger ? "hover:bg-red-500/15 hover:text-red-500" : "hover:bg-foreground/8"}`}
    >
      {children}
    </button>
  );
}

export function BarreFenetre() {
  if (!bureau) return null;
  return (
    <div
      data-tauri-drag-region
      onDoubleClick={(e) => e.target === e.currentTarget && fenetre("toggle_maximize")}
      className="flex h-9 shrink-0 items-center justify-end gap-1 pr-2"
    >
      <Bouton titre="Réduire" action="minimize"><Minus size={14} strokeWidth={1.8} /></Bouton>
      <Bouton titre="Agrandir" action="toggle_maximize"><Square size={11} strokeWidth={1.8} /></Bouton>
      <Bouton titre="Fermer" action="close" danger><X size={14} strokeWidth={1.8} /></Bouton>
    </div>
  );
}
