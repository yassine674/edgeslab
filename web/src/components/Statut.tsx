// état d'une tâche, sobre : un point et un mot, comme Cherry Studio / Open WebUI
import type { Tache } from "../api";
import { langueActuelle } from "../i18n";

export function Statut({ x, court = false }: { x: Pick<Tache, "etat" | "progression">; court?: boolean }) {
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const [point, texte] =
    x.etat === "en_cours" ? ["bg-foreground/60 animate-pulse", `${fr("En cours", "Running")}${x.progression ? ` · ${Math.round(x.progression * 100)} %` : ""}`]
    : x.etat === "erreur" ? ["bg-red-500", fr("Échec", "Failed")]
    : x.etat === "annule" ? ["bg-foreground/25", fr("Annulé", "Cancelled")]
    : ["bg-emerald-500", fr("Terminé", "Done")];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
      <span className={`size-1.5 rounded-full ${point}`} />{!court || x.etat !== "termine" ? texte : null}
    </span>
  );
}
