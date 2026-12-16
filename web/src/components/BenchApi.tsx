// Benchmark d'une machine API (Ollama, LM Studio, llama.cpp, vLLM) : prompt court et prompt long, plusieurs essais
import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import { api, suivreTache, toast } from "../api";
import { langueActuelle } from "../i18n";
import type { Connexion } from "./Connexions";
import { LogoDepot } from "./LogoDepot";

type Essai = { type: "court" | "long"; ttft: number | null; lecture: number | null; ecriture: number | null; n_prompt: number | null; n_gen: number | null };
type Resultat = { modele: string; repetitions: number; essais: Essai[]; resume: Record<"court" | "long", { ttft: number | null; lecture: number | null; ecriture: number | null; n_prompt: number | null }> };

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const nb = (v: number | null | undefined, d = 1) => (v == null ? "–" : v.toLocaleString(langueActuelle(), { maximumFractionDigits: d }));
const ms = (v: number | null | undefined) => (v == null ? "–" : v < 1 ? `${Math.round(v * 1000)} ms` : `${nb(v, 2)} s`);
const nomCourt = (id: string) => id.replace(/^(hf\.co|huggingface\.co)\/[^/]+\//, "").replace(/-GGUF/i, "");

export function BenchApi({ c }: { c: Connexion }) {
  const modeles = (c.infos?.modeles ?? []).filter((m) => !(c.masques ?? []).includes(m.id));
  const [modele, setModele] = useState(modeles[0]?.id ?? "");
  const [rep, setRep] = useState(3);
  const [encours, setEncours] = useState<{ etape?: string; essai?: number; essais: Essai[]; p: number } | null>(null);
  const [res, setRes] = useState<Resultat | null>(null);
  const [histo, setHisto] = useState<{ id: string; cree: number; resultat: Resultat }[]>([]);
  const lireHisto = () => api<any[]>(`/api/connexions/${c.id}/benchmarks`).then(setHisto, () => {});
  useEffect(() => { lireHisto(); setRes(null); setModele(modeles[0]?.id ?? ""); }, [c.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const lancer = async () => {
    try {
      const { tache } = await api<{ tache: string }>(`/api/connexions/${c.id}/benchmark`, { corps: { modele, repetitions: rep } });
      setRes(null); setEncours({ essais: [], p: 0 });
      suivreTache(tache, (ev) => {
        if (ev.type === "progression") setEncours({ etape: ev.message?.etape, essai: ev.message?.essai, essais: ev.message?.essais ?? [], p: ev.valeur ?? 0 });
        else if (ev.type === "termine") { setEncours(null); setRes(ev.resultat); lireHisto(); }
        else if (ev.type === "erreur" || ev.type === "annule") { setEncours(null); toast(ev.message ?? fr("Le benchmark a échoué.", "Benchmark failed."), "erreur"); }
      });
    } catch (e: any) { toast(e?.message ?? String(e), "erreur"); }
  };

  const carte = "rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]";
  return (
    <div className="grid max-w-[980px] gap-4">
      <div className={`${carte} flex flex-wrap items-center gap-3 p-4`}>
        <LogoDepot depot={modele} taille={30} />
        <select className="champ" style={{ width: 320 }} value={modele} onChange={(e) => setModele(e.target.value)} aria-label={fr("Modèle", "Model")}>
          {modeles.map((m) => <option key={m.id} value={m.id}>{nomCourt(m.id)}</option>)}
        </select>
        <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">{fr("Essais", "Runs")}
          <select className="champ" style={{ width: 70 }} value={rep} onChange={(e) => setRep(Number(e.target.value))}>{[1, 3, 5].map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <button type="button" className="btn primaire ml-auto inline-flex items-center gap-1.5" disabled={!modele || !!encours} onClick={lancer}><Play size={13} /> {fr("Lancer", "Run")}</button>
        <div className="w-full text-[12px] text-muted-foreground">
          {fr(`Un prompt court mesure l'écriture, un prompt long (~1 000 tokens) la lecture. ${rep} essais chacun, 128 tokens générés, température 0, sans cache de prompt.`,
            `A short prompt measures decode, a long one (~1,000 tokens) prefill. ${rep} runs each, 128 tokens, temperature 0, no prompt cache.`)}
        </div>
      </div>

      {encours && (
        <div className={`${carte} p-4`}>
          <div className="flex items-center text-[13px]"><span className="point travail mr-2" />
            {encours.etape ? fr(`Prompt ${encours.etape}, essai ${encours.essai} sur ${rep}`, `${encours.etape} prompt, run ${encours.essai} of ${rep}`) : fr("Démarrage…", "Starting…")}
            <span className="ml-auto tabular-nums text-muted-foreground">{Math.round(encours.p * 100)} %</span></div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-foreground/[0.06]"><div className="h-full bg-foreground/60 transition-all" style={{ width: `${encours.p * 100}%` }} /></div>
          {encours.essais.length > 0 && <Essais essais={encours.essais} />}
        </div>
      )}

      {res && (
        <div className={`${carte} p-4`}>
          <div className="mb-3 flex items-center gap-2 text-[13px] font-medium"><LogoDepot depot={res.modele} taille={20} />{nomCourt(res.modele)} <span className="font-normal text-muted-foreground">· {c.nom}</span></div>
          <div className="grid grid-cols-4">
            {[[fr("Écriture", "Decode"), nb(res.resume.court.ecriture), "tok/s"], [fr("Lecture", "Prefill"), nb(res.resume.long.lecture, 0), "tok/s"],
              [fr("TTFT court", "Short TTFT"), ms(res.resume.court.ttft), fr("médian", "median")], [fr("TTFT long", "Long TTFT"), ms(res.resume.long.ttft), `${nb(res.resume.long.n_prompt, 0)} tokens`]].map(([n, v, s], k) => (
              <div key={n} className={k ? "pl-4" : ""}><div className="text-[11px] text-muted-foreground">{n}</div><div className="text-[22px] font-semibold tabular-nums">{v}</div><div className="text-[10.5px] text-muted-foreground">{s}</div></div>
            ))}
          </div>
          <Essais essais={res.essais} />
        </div>
      )}

      {histo.length > 0 && (
        <div className={`${carte} p-4`}>
          <div className="mb-2 text-[13px] font-medium">{fr("Benchmarks précédents", "Previous benchmarks")}</div>
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] text-muted-foreground">
            <th className="py-1.5 font-normal">{fr("Date", "Date")}</th><th className="font-normal">{fr("Modèle", "Model")}</th><th className="font-normal">{fr("Écriture", "Decode")}</th><th className="font-normal">{fr("Lecture", "Prefill")}</th><th className="font-normal">TTFT</th></tr></thead>
            <tbody>{histo.map((h) => (
              <tr key={h.id} className="cursor-pointer border-t-[0.5px] border-border hover:bg-foreground/[0.03]" onClick={() => setRes(h.resultat)}>
                <td className="py-2 tabular-nums text-muted-foreground">{new Date(h.cree * 1000).toLocaleString(langueActuelle(), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                <td><span className="inline-flex items-center gap-2"><LogoDepot depot={h.resultat.modele} taille={18} />{nomCourt(h.resultat.modele)}</span></td>
                <td className="tabular-nums">{nb(h.resultat.resume.court.ecriture)} tok/s</td><td className="tabular-nums">{nb(h.resultat.resume.long.lecture, 0)} tok/s</td><td className="tabular-nums">{ms(h.resultat.resume.court.ttft)}</td>
              </tr>))}</tbody></table>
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
