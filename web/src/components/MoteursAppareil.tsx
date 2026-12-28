// Tous les moteurs d'inférence connus pour un appareil (base de connaissances, F18 et suivantes) : possible ou non
// et pourquoi, ce qui a été mesuré, et le moteur retenu dans chaque situation (carte seule, découpage, équilibrage...).
import { useEffect, useState } from "react";
import { api, toast } from "../api";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { Titre } from "./FicheEdge";
import { LogoMoteur } from "./Logos";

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
type Calibration = { modele: string; reste: number | null; calibre: boolean; en_cours: boolean; derniere: number | null;
  mesures: { variante: string; titre: string; moteur: string; tokens_s: number; n: number }[] };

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
  const [cal, setCal] = useState<Calibration | null>(null);
  const [tout, setTout] = useState(false);
  const [tour, setTour] = useState(0);
  useEffect(() => {
    api<{ tableau: TableauMoteurs; calibration: Calibration }>(`/api/appareils/${appareil}/moteurs`)
      .then((r) => { setT(r.tableau); setCal(r.calibration); }).catch(() => setT(null));
  }, [appareil, version, tour]);
  // pendant une calibration, le tableau se remplit au fil des mesures
  useEffect(() => {
    if (!cal?.en_cours) return;
    const i = setInterval(() => setTour((x) => x + 1), 5000);
    return () => clearInterval(i);
  }, [cal?.en_cours]);
  const calibrer = async () => {
    try {
      await api(`/api/appareils/${appareil}/calibration`, { corps: { force: !!cal?.calibre } });
      setCal((c) => (c ? { ...c, en_cours: true } : c));
      setTimeout(() => setTour((x) => x + 1), 1500);
    } catch (e: any) { toast(e?.message ?? String(e), "erreur"); }
  };
  if (!t) return null;
  const visibles = tout ? t.moteurs : t.moteurs.filter((l) => l.etat !== "impossible");
  const caches = t.moteurs.length - visibles.length;
  const max = Math.max(1, ...t.moteurs.flatMap((l) => l.mesures.map((x) => x.tokens_s)));
  return (
    <>
      <Titre droite={fr("choisie par la mesure, sur cet appareil", "chosen by measurement, on this device")}>
        {fr("Combinaison de moteurs", "Engine combination")}
      </Titre>
      {cal && (
        <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border-[0.5px] border-border px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
          <span className={`size-1.5 shrink-0 rounded-full ${cal.en_cours ? "animate-pulse bg-[var(--el-accent)]" : cal.calibre ? "bg-[var(--ok-fonce)]" : "bg-foreground/30"}`} />
          <span className="text-[13px] font-medium">
            {cal.en_cours ? fr("Calibration en cours", "Calibrating") : cal.calibre ? fr("Moteurs calibrés", "Engines calibrated") : fr("Calibration à faire", "Calibration pending")}
          </span>
          <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">
            {cal.en_cours
              ? fr(`chaque moteur possible répond 3 fois sur ${cal.modele.split("/").pop()?.replace("-GGUF", "")}, le plus rapide est gardé`, `each possible engine answers 3 times on the reference model; the fastest is kept`)
              : cal.calibre
                ? `${cal.mesures.length} ${fr("moteurs mesurés sur", "engines measured on")} ${cal.modele.split("/").pop()?.replace("-GGUF", "")}${cal.mesures[0] ? ` · ${fr("le plus rapide", "fastest")} : ${cal.mesures[0].titre}, ${cal.mesures[0].tokens_s} tok/s` : ""}${cal.derniere ? ` · ${new Date(cal.derniere * 1000).toLocaleString(document.documentElement.lang || "fr", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}`
                : fr("se lance toute seule à la connexion de l'appareil, quand il ne sert pas", "runs by itself when the device connects and is idle")}
          </span>
          <button type="button" disabled={cal.en_cours} onClick={calibrer}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3.5 text-[12.5px] transition-transform hover:bg-foreground/[0.1] active:scale-[0.97] disabled:opacity-50">
            {cal.en_cours ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {cal.calibre ? fr("Recalibrer", "Recalibrate") : fr("Calibrer maintenant", "Calibrate now")}
          </button>
        </div>
      )}
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-5">
        {t.combinaison.map((c) => (
          <div key={c.mode} title={c.raison} className="flex flex-col gap-2.5 rounded-2xl border-[0.5px] border-border p-3.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
            <div className="text-[11.5px] font-medium uppercase tracking-[0.05em] text-muted-foreground">{fr(...MODES[c.mode])}</div>
            <div className="flex items-center gap-2.5">
              <LogoMoteur moteur={c.moteur} taille={34} />
              <div className="min-w-0 text-[13.5px] font-semibold leading-tight">{c.nom}</div>
            </div>
            <div className="line-clamp-3 text-[11.5px] leading-snug text-muted-foreground">
              {c.repli && <span className="text-foreground/80">{fr("lancé avec", "runs as")} {c.repli} · </span>}{c.raison}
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
            <div key={l.titre} className={`grid grid-cols-[auto_minmax(0,1fr)_minmax(150px,220px)] items-center gap-3.5 px-4 py-3${l.etat === "impossible" ? " opacity-55" : ""}`}>
              <LogoMoteur moteur={l.cle} taille={36} className={l.etat === "impossible" ? "grayscale" : ""} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span className="text-[13.5px] font-medium">{l.titre}</span>
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className={`size-1.5 rounded-full ${point}`} />{fr(ef, ee)}</span>
                </div>
                <div className="line-clamp-2 text-[12px] leading-snug text-muted-foreground" title={l.raison}>{l.raison}</div>
                {l.mesures.length > 1 && (
                  <div className="mt-1 text-[11.5px] text-muted-foreground">
                    {l.mesures.slice(1, 4).map((x) => `${x.nom} ${x.tokens_s} tok/s${x.retenu ? " ✓" : ""}`).join(" · ")}
                  </div>
                )}
              </div>
              <div className="min-w-0 text-right">
                {m ? (
                  <>
                    <div className="font-mono text-[13px] tabular-nums">{m.tokens_s} tok/s{m.retenu && <span className="ml-1 text-[var(--ok-fonce)]">✓</span>}</div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-foreground/[0.07]">
                      <div className={`ml-auto h-full rounded-full ${m.retenu ? "bg-[var(--ok-fonce)]" : "bg-foreground/35"}`} style={{ width: `${Math.max(4, (m.tokens_s / max) * 100)}%` }} />
                    </div>
                    <div className="mt-1 truncate text-[11px] text-muted-foreground" title={m.nom}>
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
          <button type="button" className="w-full px-4 py-2.5 text-left text-[12.5px] text-muted-foreground hover:bg-foreground/[0.03]" onClick={() => setTout(true)}>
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
