import { CircuitBoard, Cpu, Laptop, Monitor, Smartphone, Server } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { Appareil } from "../api";
import { useToasts } from "../api";
import { langueActuelle, t } from "../i18n";
import { identite, lien } from "../outils";

export function MarqueAppareil({ a, petite = false }: { a: Pick<Appareil, "id" | "fiche"> & Partial<Appareil>; petite?: boolean }) {
  const f = a.fiche?.famille;
  const taille = petite ? 14 : 16;
  const Icone = f === "jetson" ? Cpu : f === "raspberry" ? CircuitBoard : f === "mac" ? Laptop : f === "telephone" ? Smartphone : f === "pc" ? Monitor : Server;
  return (
    <span className={`marque-appareil ${petite ? "petite" : ""}`} style={{ ["--ident" as any]: identite(a.id) }} aria-hidden="true">
      <Icone size={taille} strokeWidth={1.8} />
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
  const adresse = `/modeles/choisir?appareil=${encodeURIComponent(cible)}&etape=2`;
  return (
    <a className="btn petit" href={adresse} onClick={(e) => lien(e, adresse)}>
      {langueActuelle() === "fr" ? "Choisir un autre modèle" : "Pick another model"}
    </a>
  );
}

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

export function Verdict({ v }: { v: string | null | undefined }) {
  if (!v) return null;
  const cls = v === "ok" ? "ok" : v === "juste" ? "juste" : v === "streaming" ? "stream" : "trop";
  const txt = v === "ok" ? t("Tient") : v === "juste" ? t("Juste") : v === "streaming" ? t("Streaming") : t("Trop gros");
  return <span className={`etiquette ${cls}`}>{txt}</span>;
}

export function Fait({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div className="fait">
      <dt>{titre}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Squelette({ h = 16, l = "100%" }: { h?: number; l?: number | string }) {
  return <div className="squelette" style={{ height: h, width: l }} />;
}
