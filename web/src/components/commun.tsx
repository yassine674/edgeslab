import { IconeEdge } from "./IconeEdge";
import { Laptop, Monitor, Smartphone, Server } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { Appareil } from "../api";
import { useToasts } from "../api";
import { langueActuelle, t } from "../i18n";
import { attente, lien, nombre, vitesse } from "../outils";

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

export function ChoixStreaming({ st, cible, actif, basculer, lignes }: { st: Streaming; cible: string; actif: boolean; basculer: (v: boolean) => void; lignes?: ReactNode }) {
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  return (
    <div className="st-choix" data-actif={actif || undefined}>
      <div className="st-tete">
        <b>{fr(`Trop gros pour la mémoire de ${cible}`, `Too big for ${cible}'s memory`)}</b>
        <button type="button" className="st-bascule" aria-pressed={actif} onClick={() => basculer(!actif)}>
          <span className="st-piste" aria-hidden="true"><span /></span>
          {fr("Lancer en streaming", "Run streamed")}
        </button>
      </div>
      <p>
        {fr("En streaming, les poids sont lus sur le disque au fil de la réponse.", "Streamed, the weights are read from disk while answering.")}
      </p>
      <dl className="st-chiffres">
        <div><dt>{fr("Vitesse", "Speed")}</dt><dd className="num">≈ {vitesse(st.tokens_s)}</dd></div>
        {st.premier_mot_s != null && <div><dt>{fr("Premier mot", "First word")}</dt><dd className="num">≈ {attente(st.premier_mot_s)}</dd></div>}
        {st.debit_disque_go_s != null && (
          <div><dt>{fr("Disque", "Disk")}</dt><dd className="num">{nombre(st.debit_disque_go_s, 2)} {fr("Go/s", "GB/s")} <small>{st.debit_mesure ? fr("mesuré", "measured") : fr("supposé", "assumed")}</small></dd></div>
        )}
      </dl>
      {st.calibre ? (
        <p className="tres-faible petit">
          {fr(`Recalé sur ${st.calibre} réponse${st.calibre > 1 ? "s" : ""} en streaming de cet appareil : sur carte SD, les lectures dispersées sont bien plus lentes que le débit continu.`,
            `Calibrated on ${st.calibre} streamed answer${st.calibre > 1 ? "s" : ""} from this device: on an SD card, scattered reads are much slower than sequential throughput.`)}
        </p>
      ) : null}
      {lignes}
      {st.lent && <p className="gd-alerte">{fr("Lent : pour une question où l'on peut attendre la réponse.", "Slow: for a question that can wait for its answer.")}</p>}
    </div>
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
