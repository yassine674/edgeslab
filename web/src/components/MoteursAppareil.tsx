// Tous les moteurs d'inférence connus pour un appareil (base de connaissances, F18 et suivantes) : possible ou non
// et pourquoi, ce qui a été mesuré, et le moteur retenu dans chaque situation (carte seule, découpage, équilibrage...).
import { useEffect, useState } from "react";
import { api } from "../api";
import { Titre } from "./FicheEdge";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

type Mesure = { modele: string | null; nom: string; tokens_s: number; n: number; degrade: boolean; retenu: boolean };
type Ligne = {
  cle: string;
  nom: string;
  titre: string;
  variante: string | null;
  etat: "en_service" | "possible" | "non_integre" | "ancien" | "impossible";
  raison: string;
  mesures: Mesure[];
};
type Combinaison = { mode: string; titre: string; moteur: string; nom: string; integre: boolean; repli: string | null; raison: string };
export type TableauMoteurs = { moteurs: Ligne[]; combinaison: Combinaison[] };

const ETATS: Record<Ligne["etat"], [string, string, string]> = {
  en_service: ["moteur de l'appareil", "device engine", "bg-[var(--ok-fonce)]"],
  possible: ["possible", "possible", "bg-foreground/40"],
  non_integre: ["possible, pas encore intégré", "possible, not integrated yet", "bg-[var(--warn)]"],
  ancien: ["version précédente", "previous version", "bg-foreground/20"],
  impossible: ["impossible ici", "not possible here", "bg-foreground/15"],
};

const MODES: Record<string, [string, string]> = {
  normal: ["Carte seule", "Single board"],
  streaming: ["Modèle trop gros", "Model too large"],
  decoupage: ["Découpage entre cartes", "Split across boards"],
  equilibrage: ["Équilibrage des requêtes", "Request balancing"],
  plusieurs: ["Plusieurs utilisateurs", "Several users"],
};

export function MoteursAppareil({ appareil, version }: { appareil: string; version?: unknown }) {
  const [t, setT] = useState<TableauMoteurs | null>(null);
  const [tout, setTout] = useState(false);
  useEffect(() => {
    api<{ tableau: TableauMoteurs }>(`/api/appareils/${appareil}/moteurs`).then((r) => setT(r.tableau)).catch(() => setT(null));
  }, [appareil, version]);
  if (!t) return null;
  const visibles = tout ? t.moteurs : t.moteurs.filter((l) => l.etat !== "impossible");
  const caches = t.moteurs.length - visibles.length;
  return (
    <>
      <Titre droite={fr("choisie par la mesure, sur cet appareil", "chosen by measurement, on this device")}>
        {fr("Combinaison de moteurs", "Engine combination")}
      </Titre>
      <div className="divide-y-[0.5px] divide-border overflow-hidden rounded-2xl border-[0.5px] border-border dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-white/[0.025]">
        {t.combinaison.map((c) => (
          <div key={c.mode} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] gap-4 px-4 py-2.5">
            <div className="text-[13px] text-muted-foreground">{fr(...MODES[c.mode])}</div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium">{c.nom}{c.repli && <span className="font-normal text-muted-foreground"> · {fr("lancé avec", "runs as")} {c.repli}</span>}</div>
              <div className="text-[12px] leading-snug text-muted-foreground">{c.raison}</div>
            </div>
          </div>
        ))}
      </div>

      <Titre droite={`${t.moteurs.length} ${fr("moteurs connus", "known engines")}`}>{fr("Tous les moteurs", "All engines")}</Titre>
      <div className="divide-y-[0.5px] divide-border overflow-hidden rounded-2xl border-[0.5px] border-border dark:divide-white/[0.06] dark:border-white/[0.08] dark:bg-white/[0.025]">
        {visibles.map((l) => {
          const [ef, ee, point] = ETATS[l.etat];
          const m = l.mesures[0];
          return (
            <div key={l.titre} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-4 px-4 py-2.5${l.etat === "impossible" ? " opacity-60" : ""}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span className="text-[13.5px] font-medium">{l.titre}</span>
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className={`size-1.5 rounded-full ${point}`} />{fr(ef, ee)}</span>
                </div>
                <div className="text-[12px] leading-snug text-muted-foreground">{l.raison}</div>
                {l.mesures.length > 1 && (
                  <div className="mt-1 text-[11.5px] text-muted-foreground">
                    {l.mesures.slice(1, 4).map((x) => `${x.nom} ${x.tokens_s} tok/s${x.retenu ? " ✓" : ""}`).join(" · ")}
                  </div>
                )}
              </div>
              <div className="text-right">
                {m ? (
                  <>
                    <div className="font-mono text-[13px] tabular-nums">{m.tokens_s} tok/s{m.retenu && <span className="ml-1 text-[var(--ok-fonce)]">✓</span>}</div>
                    <div className="max-w-[320px] truncate text-[11.5px] text-muted-foreground" title={m.nom}>
                      {m.nom} · {m.n} {fr("mesure", "run")}{m.n > 1 ? "s" : ""}{m.degrade ? fr(" · carte chaude", " · hot board") : ""}
                    </div>
                  </>
                ) : (
                  <div className="text-[12px] text-muted-foreground">{l.etat === "possible" || l.etat === "en_service" ? fr("pas encore mesuré", "not measured yet") : "—"}</div>
                )}
              </div>
            </div>
          );
        })}
        {caches > 0 && (
          <button type="button" className="w-full px-4 py-2 text-left text-[12.5px] text-muted-foreground hover:bg-foreground/[0.03]" onClick={() => setTout(true)}>
            {fr(`Voir les ${caches} moteurs impossibles sur cet appareil, et pourquoi`, `Show the ${caches} engines not possible on this device, and why`)}
          </button>
        )}
      </div>
      <p className="mt-2 text-[11.5px] text-muted-foreground">
        {fr("✓ : moteur gardé pour ce modèle. Chaque moteur possible est essayé 3 fois sur un modèle ; il remplace celui de l'appareil s'il écrit au moins 10 % plus vite.",
          "✓: engine kept for this model. Each possible engine is tried 3 times on a model; it replaces the device engine if it writes at least 10% faster.")}
      </p>
    </>
  );
}
