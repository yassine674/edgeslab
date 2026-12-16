// Benchmark d'une machine API (Ollama, LM Studio, llama.cpp, vLLM) : prompt court et prompt long, plusieurs essais
import { useEffect, useState } from "react";
import { api, suivreTache } from "../api";
import { langueActuelle } from "../i18n";

type Essai = { type: "court" | "long"; ttft: number | null; lecture: number | null; ecriture: number | null; n_prompt: number | null; n_gen: number | null };
type Resultat = { modele: string; repetitions: number; essais: Essai[]; resume: Record<"court" | "long", { ttft: number | null; lecture: number | null; ecriture: number | null; n_prompt: number | null }> };

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
export const nb = (v: number | null | undefined, d = 1) => (v == null ? "–" : v.toLocaleString(langueActuelle(), { maximumFractionDigits: d }));
export const ms = (v: number | null | undefined) => (v == null ? "–" : v < 1 ? `${Math.round(v * 1000)} ms` : `${nb(v, 2)} s`);

// détail d'un benchmark de machine API : progression en direct, puis médianes et essais
export function DetailApi({ id }: { id: string }) {
  const [x, setX] = useState<any>(null);
  const [encours, setEncours] = useState<{ etape?: string; essai?: number; essais: Essai[]; p: number } | null>(null);
  useEffect(() => {
    setX(null); setEncours(null);
    api<any>(`/api/taches/${id}`).then(setX, () => {});
    return suivreTache(id, (ev) => {
      if (ev.type === "progression") setEncours({ etape: ev.message?.etape, essai: ev.message?.essai, essais: ev.message?.essais ?? [], p: ev.valeur ?? 0 });
      else if (ev.type === "termine" || ev.type === "erreur" || ev.type === "annule") { setEncours(null); api<any>(`/api/taches/${id}`).then(setX, () => {}); }
    });
  }, [id]);
  if (!x) return null;
  const res: Resultat | undefined = x.etat === "termine" ? x.resultat : undefined;
  const rep = x.parametres?.repetitions ?? 3;
  const carte = "rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]";
  return (
    <div className="grid gap-4">
      {x.etat === "en_cours" && (
        <div className={`${carte} p-4`}>
          <div className="flex items-center text-[13px]"><span className="point travail mr-2" />
            {encours?.etape ? fr(`Prompt ${encours.etape}, essai ${encours.essai} sur ${rep}`, `${encours.etape} prompt, run ${encours.essai} of ${rep}`) : fr("Démarrage…", "Starting…")}
            <span className="ml-auto tabular-nums text-muted-foreground">{Math.round((encours?.p ?? 0) * 100)} %</span></div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-foreground/[0.06]"><div className="h-full bg-foreground/60 transition-all" style={{ width: `${(encours?.p ?? 0) * 100}%` }} /></div>
          {!!encours?.essais.length && <Essais essais={encours.essais} />}
        </div>
      )}
      {x.etat === "erreur" && <div className="erreur-bloc">{x.message}</div>}
      {res && (
        <div className={`${carte} p-4`}>
          <div className="grid grid-cols-4">
            {[[fr("Écriture", "Decode"), nb(res.resume.court.ecriture), "tok/s"], [fr("Lecture", "Prefill"), nb(res.resume.long.lecture, 0), "tok/s"],
              [fr("TTFT court", "Short TTFT"), ms(res.resume.court.ttft), fr("médian", "median")], [fr("TTFT long", "Long TTFT"), ms(res.resume.long.ttft), `${nb(res.resume.long.n_prompt, 0)} tokens`]].map(([n, v, s], k) => (
              <div key={n} className={k ? "pl-4" : ""}><div className="text-[11px] text-muted-foreground">{n}</div><div className="text-[22px] font-semibold tabular-nums">{v}</div><div className="text-[10.5px] text-muted-foreground">{s}</div></div>
            ))}
          </div>
          <Essais essais={res.essais} />
          <p className="mt-3 text-[11.5px] text-muted-foreground">{fr(`Prompt court pour l'écriture, prompt long (~1 000 tokens) pour la lecture. ${res.repetitions} essais chacun, 128 tokens générés, température 0, sans cache de prompt.`, `Short prompt for decode, long prompt (~1,000 tokens) for prefill. ${res.repetitions} runs each, 128 tokens, temperature 0, no prompt cache.`)}</p>
        </div>
      )}
    </div>
  );
}

function Essais({ essais }: { essais: Essai[] }) {
  return (
    <table className="mt-3 w-full text-[12px]"><thead><tr className="text-left text-[11px] text-muted-foreground">
      <th className="py-1 font-normal">{fr("Prompt", "Prompt")}</th><th className="font-normal">Tokens</th><th className="font-normal">TTFT</th><th className="font-normal">{fr("Lecture", "Prefill")}</th><th className="font-normal">{fr("Écriture", "Decode")}</th></tr></thead>
      <tbody>{essais.map((e, i) => (
        <tr key={i} className="border-t-[0.5px] border-border tabular-nums">
          <td className="py-1.5">{e.type === "court" ? fr("court", "short") : fr("long", "long")}</td><td>{nb(e.n_prompt, 0)} → {nb(e.n_gen, 0)}</td><td>{ms(e.ttft)}</td><td>{nb(e.lecture, 0)} tok/s</td><td>{nb(e.ecriture)} tok/s</td>
        </tr>))}</tbody></table>
  );
}
