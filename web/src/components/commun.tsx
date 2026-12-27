import { IconeEdge } from "./IconeEdge";
import { Laptop, Monitor, Smartphone, Server } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { Appareil } from "../api";
import { useToasts } from "../api";
import { langueActuelle, t } from "../i18n";
import { lien } from "../outils";

export function MarqueAppareil({ a, petite = false }: { a: Pick<Appareil, "id" | "fiche"> & Partial<Appareil>; petite?: boolean }) {
  // icône Solar « ssd-square » (choix n° 39) pour les edges Jetson et Raspberry Pi
  const f = a.fiche?.famille;
  const taille = petite ? 20 : 28;
  if (f === "jetson" || f === "raspberry")
    return <span className="inline-flex shrink-0 items-center justify-center text-foreground-secondary" style={{ width: taille, height: taille }} aria-hidden="true"><IconeEdge taille={petite ? 18 : 22} /></span>;
  const Icone = f === "mac" ? Laptop : f === "telephone" ? Smartphone : f === "pc" ? Monitor : Server;
  return (
    <span className="inline-flex shrink-0 items-center justify-center text-foreground-secondary" style={{ width: taille, height: taille }} aria-hidden="true">
      <Icone size={petite ? 17 : 22} strokeWidth={1.6} />
    </span>
  );
}

export function Barre({ titre, fil, actions }: { titre: ReactNode; fil?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="topbar">
      {fil && <div className="fil">{fil}</div>}
      <h1>{titre}</h1>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

// à côté d'une erreur de mémoire : la recherche, limitée à ce qui tient sur cette cible
export function ModeleQuiTient({ cible }: { cible: string }) {
  const adresse = `/modeles/rechercher?pour=${encodeURIComponent(cible)}`;
  return (
    <a className="btn petit" href={adresse} onClick={(e) => lien(e, adresse)}>
      {langueActuelle() === "fr" ? "Choisir un autre modèle" : "Pick another model"}
    </a>
  );
}

// un modèle trop gros pour la mémoire qui peut tourner en lisant ses poids sur le disque : ce que ça coûte, et le choix
// calibre : nombre de réponses en streaming de cet appareil sur lesquelles l'estimation est recalée
export type Streaming = { tokens_s: number; premier_mot_s?: number | null; lent?: boolean; debit_disque_go_s?: number; debit_mesure?: boolean; calibre?: number | null };

export function Toasts() {
  const liste = useToasts();
  return (
    <div className="toast-zone" role="status" aria-live="polite">
      {liste.map((x) => (
        <div key={x.id} className="toast" style={x.type === "erreur" ? { borderColor: "var(--danger)" } : undefined}>
          {x.texte}
        </div>
      ))}
    </div>
  );
}

export function Copier({ texte }: { texte: string }) {
  const [fait, setFait] = useState(false);
  return (
    <button
      className="btn petit"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texte);
        } catch {
          const z = document.createElement("textarea");
          z.value = texte;
          document.body.appendChild(z);
          z.select();
          document.execCommand("copy");
          z.remove();
        }
        setFait(true);
        setTimeout(() => setFait(false), 1600);
      }}
    >
      {fait ? t("Copié") : t("Copier")}
    </button>
  );
}
