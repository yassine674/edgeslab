// Entraîner : les notes données aux réponses (pouce haut, pouce bas, correction) deviennent des exemples pour
// spécialiser un modèle. Export au format de MiniMind : SFT (conversations) et DPO (bonne / mauvaise réponse).
import { Download, MessageSquareText, Pencil, ThumbsDown, ThumbsUp, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast } from "../api";
import { LogoDepot } from "../components/LogoDepot";
import { GestionConnaissances } from "../components/Connaissances";
import { Atelier } from "../components/Atelier";
import { langueActuelle, useLangue } from "../i18n";
import { depuis, lien, nomModele } from "../outils";

type Message = { role: string; content: string };
type Retour = { id: number; message: number; discussion: string; modele: string; appareil: string; note: number; correction: string | null; conversation: Message[]; modifie: number };
type Resume = { modele: string; bons: number; mauvais: number; corriges: number; sft: number; dpo: number };

export function Entrainer() {
  useLangue();
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const [modele, setModele] = useState<string>("");
  const [donnees, setDonnees] = useState<{ retours: Retour[]; resume: Resume[] } | null>(null);
  const lire = () => api<{ retours: Retour[]; resume: Resume[] }>(`/api/retours${modele ? `?modele=${encodeURIComponent(modele)}` : ""}`).then(setDonnees, () => {});
  useEffect(() => { lire(); }, [modele]);
  const resume = donnees?.resume ?? [];
  const total = resume.reduce((s, r) => ({ sft: s.sft + r.sft, dpo: s.dpo + r.dpo }), { sft: 0, dpo: 0 });
  const choisi = resume.find((r) => r.modele === modele);
  const nb = choisi ?? total;
  const exporter = (format: "sft" | "dpo") => `/api/retours/export?format=${format}${modele ? `&modele=${encodeURIComponent(modele)}` : ""}`;
  const supprimer = (r: Retour) => api(`/api/retours/${r.id}`, { methode: "DELETE" }).then(lire, (e) => toast(String(e.message ?? e)));
  const bouton = "inline-flex h-8 items-center gap-1.5 rounded-lg border-[0.5px] border-border px-3 text-[13px] no-underline hover:bg-accent";

  return (
    <div className="page">
      <div className="mx-auto grid max-w-[920px] gap-7 px-2 pb-12 pt-6">
        <header className="grid gap-1.5">
          <h1 className="m-0 text-[26px] font-semibold tracking-[-0.01em]">{fr("Entraîner", "Train")}</h1>
          <p className="m-0 max-w-[640px] text-[14px] text-muted-foreground">
            {fr("Sous chaque réponse, le pouce haut garde une bonne réponse, le pouce bas et le crayon permettent d'écrire la bonne. Ces exemples servent à spécialiser un modèle sur ce que vous lui demandez.",
              "Under each answer, thumbs up keeps a good answer; thumbs down and the pencil let you write the right one. These examples are used to specialise a model on what you ask it.")}
          </p>
        </header>

        <GestionConnaissances />

        <Atelier exemples={total} />

        <section className="grid gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="m-0 text-[15px] font-semibold">{fr("Données récoltées", "Collected data")}</h2>
              <div className="text-[13px] tabular-nums text-muted-foreground">
                {fr(`${nb.sft} exemple${nb.sft > 1 ? "s" : ""} à apprendre · ${nb.dpo} paire${nb.dpo > 1 ? "s" : ""} bonne / mauvaise réponse`, `${nb.sft} example${nb.sft === 1 ? "" : "s"} to learn · ${nb.dpo} good / bad pair${nb.dpo === 1 ? "" : "s"}`)}
              </div>
            </div>
            <div className="flex gap-2">
              <a className={`${bouton} ${nb.sft ? "" : "pointer-events-none opacity-40"}`} href={exporter("sft")} download
                title={fr("Format MiniMind SFT et LoRA : une conversation par ligne", "MiniMind SFT and LoRA format: one conversation per line")}>
                <Download size={14} /> {fr("Exemples (SFT)", "Examples (SFT)")}
              </a>
              <a className={`${bouton} ${nb.dpo ? "" : "pointer-events-none opacity-40"}`} href={exporter("dpo")} download
                title={fr("Format MiniMind DPO : la bonne et la mauvaise réponse à la même question", "MiniMind DPO format: the good and the bad answer to the same question")}>
                <Download size={14} /> {fr("Paires (DPO)", "Pairs (DPO)")}
              </a>
            </div>
          </div>

          {resume.length > 0 && (
            <div className="overflow-hidden rounded-xl border-[0.5px] border-border">
              <table className="w-full border-collapse text-[13px] tabular-nums">
                <thead>
                  <tr className="text-left text-[12px] text-muted-foreground">
                    <th className="px-3 py-2 font-normal">{fr("Modèle", "Model")}</th>
                    <th className="px-3 py-2 text-right font-normal">{fr("Bonnes", "Good")}</th>
                    <th className="px-3 py-2 text-right font-normal">{fr("Mauvaises", "Bad")}</th>
                    <th className="px-3 py-2 text-right font-normal">{fr("Corrigées", "Corrected")}</th>
                    <th className="px-3 py-2 text-right font-normal">SFT</th>
                    <th className="px-3 py-2 text-right font-normal">DPO</th>
                  </tr>
                </thead>
                <tbody>
                  {[{ modele: "", ...resume.reduce((s, r) => ({ bons: s.bons + r.bons, mauvais: s.mauvais + r.mauvais, corriges: s.corriges + r.corriges, sft: s.sft + r.sft, dpo: s.dpo + r.dpo }), { bons: 0, mauvais: 0, corriges: 0, sft: 0, dpo: 0 }) }, ...resume].map((r) => (
                    <tr key={r.modele || "tous"} onClick={() => setModele(r.modele)}
                      className={`cursor-pointer border-t-[0.5px] border-border ${modele === r.modele ? "bg-foreground/[0.05]" : "hover:bg-foreground/[0.03]"}`}>
                      <td className="px-3 py-2">
                        {r.modele ? <span className="flex items-center gap-2"><LogoDepot depot={r.modele} taille={20} /><span className="truncate">{nomModele(r.modele)}</span></span>
                          : <span className="font-medium">{fr("Tous les modèles", "All models")}</span>}
                      </td>
                      <td className="px-3 py-2 text-right">{r.bons}</td>
                      <td className="px-3 py-2 text-right">{r.mauvais}</td>
                      <td className="px-3 py-2 text-right">{r.corriges}</td>
                      <td className="px-3 py-2 text-right font-medium">{r.sft}</td>
                      <td className="px-3 py-2 text-right font-medium">{r.dpo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {donnees && donnees.retours.length === 0 && (
            <div className="grid justify-items-center gap-2 rounded-xl border-[0.5px] border-dashed border-border px-6 py-10 text-center">
              <MessageSquareText size={22} className="text-muted-foreground" />
              <div className="text-[14px] font-medium">{fr("Aucune réponse notée pour l'instant", "No rated answer yet")}</div>
              <div className="max-w-[440px] text-[13px] text-muted-foreground">
                {fr("Dans Discuter, notez les réponses avec les pouces sous chaque message, ou corrigez-les avec le crayon.",
                  "In Chat, rate answers with the thumbs under each message, or correct them with the pencil.")}
              </div>
              <a className={`${bouton} mt-2`} href="/discuter" onClick={(e) => lien(e, "/discuter")}>{fr("Ouvrir Discuter", "Open Chat")}</a>
            </div>
          )}

          <ul className="m-0 grid list-none gap-2 p-0">
            {donnees?.retours.map((r) => {
              const question = [...r.conversation].reverse().find((m) => m.role === "user")?.content ?? "";
              const reponse = r.conversation[r.conversation.length - 1]?.content ?? "";
              return (
                <li key={r.id} className="group grid gap-2 rounded-xl border-[0.5px] border-border px-4 py-3">
                  <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                    {r.note > 0 ? <ThumbsUp size={13} /> : r.note < 0 ? <ThumbsDown size={13} /> : <Pencil size={13} />}
                    <span className="truncate">{nomModele(r.modele)}</span>
                    <span>·</span>
                    <span>{depuis(r.modifie)}</span>
                    <span className="flex-1" />
                    <a className="no-underline hover:underline" href={`/discuter/${r.discussion}`} onClick={(e) => lien(e, `/discuter/${r.discussion}`)}>{fr("discussion", "chat")}</a>
                    <button type="button" aria-label={fr("Retirer cet exemple", "Remove this example")} onClick={() => supprimer(r)}
                      className="grid size-6 place-items-center rounded-md opacity-0 hover:bg-accent hover:text-destructive group-hover:opacity-100 focus:opacity-100">
                      <Trash2 size={13} />
                    </button>
                  </div>
                  <div className="text-[14px] font-medium">{question.length > 220 ? `${question.slice(0, 220)}…` : question}</div>
                  <div className={`whitespace-pre-wrap text-[13.5px] ${r.correction ? "text-muted-foreground line-through decoration-foreground/30" : "text-foreground-secondary"}`}>
                    {reponse.length > 320 ? `${reponse.slice(0, 320)}…` : reponse}
                  </div>
                  {r.correction && (
                    <div className="whitespace-pre-wrap border-l-2 border-foreground/20 pl-3 text-[13.5px]">
                      {r.correction.length > 320 ? `${r.correction.slice(0, 320)}…` : r.correction}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
