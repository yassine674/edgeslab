// Dépannage : « pourquoi c'est lent ? ». Le serveur (diagnostic.depannage) dit ce qui a été vérifié, la cause principale
// et ce qu'on peut faire ; chaque correction est un bouton (lancer un test, ouvrir une page) ou une commande à copier.
import { ArrowUp, Check, ChevronRight, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, expliquer, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer } from "../outils";
import { Copier } from "./commun";
import { Raisonnement, type LigneRz } from "./Raisonnement";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type Correction = { code: string; titre: string; pourquoi: string; action: { type: "test" | "lien" | "commande" | "conseil"; url?: string; test?: string; modele?: string; commande?: string } };
type Rep = {
  verdict: "ok" | "attention" | "probleme"; resume: string;
  verifie: { titre: string; etat: "ok" | "attention" | "probleme"; detail: string; lectures?: { nom: string; valeur: string }[] }[];
  corrections: Correction[];
};
export type EntreeDepannage = { appareil: string; nom: string; constats?: unknown[] | null; modele?: string | null; vitesse?: number | null; attendue?: number | null; speculatif?: any };

const MOT: Record<string, [string, string]> = { ok: ["Rien d'anormal", "Nothing wrong"], attention: ["À surveiller", "Worth watching"], probleme: ["Problème trouvé", "Problem found"] };

export function Depannage({ appareil, nom, constats, modele, vitesse, attendue, onFermer }: EntreeDepannage & { onFermer?: () => void }) {
  const [rep, setRep] = useState<Rep | null>(null);
  const [erreur, setErreur] = useState("");
  const [vu, setVu] = useState(0);                 // nombre de vérifications déjà montrées : une toutes les 0,5 s
  const [occupe, setOccupe] = useState("");

  useEffect(() => {
    let annule = false;
    api<Rep>(`/api/appareils/${appareil}/depannage`, { corps: { constats: constats ?? undefined, modele: modele ?? undefined, vitesse, attendue } })
      .then((r) => !annule && setRep(r))
      .catch((e) => !annule && setErreur(e.message));
    return () => {
      annule = true;
    };
  }, [appareil]);
  useEffect(() => {
    if (!rep || vu > rep.verifie.length) return;
    const m = setTimeout(() => setVu(vu + 1), vu === 0 ? 300 : 500);
    return () => clearTimeout(m);
  }, [rep, vu]);

  async function agir(c: Correction) {
    const a = c.action;
    if (a.type === "lien" && a.url) {
      onFermer?.();
      naviguer(a.url);
    } else if (a.type === "test") {
      setOccupe(c.code);
      try {
        const r = await api<{ tache: string }>("/api/tests", { corps: { type: a.test, appareil, modele: a.modele, reglages: { objectif: "equilibre" }, options: {} } });
        onFermer?.();
        naviguer(`/tests/${r.tache}`);
      } catch (e: any) {
        toast(e.message, "erreur");
        setOccupe("");
      }
    }
  }

  if (erreur) return <div className="erreur-bloc">{erreur}</div>;
  if (!rep) return <p className="faible petit">{fr("Vérification en cours…", "Checking…")}</p>;

  const total = rep.verifie.length;
  const fini = vu > total;
  const etapes = [
    ...rep.verifie.map((v, i) => ({ cle: String(i), titre: v.titre, sous: i < vu ? fr(...MOT[v.etat]) : fr("Pas encore vérifié", "Not checked yet") })),
    { cle: "fin", titre: fr("Conclusion", "Conclusion"), sous: !fini ? fr("Pas encore tirée", "Not drawn yet") : rep.verdict === "ok" ? fr("Tout va bien", "All good") : fr("Cause trouvée", "Cause found") },
  ];
  const lignes: LigneRz[] = [
    ...rep.verifie.slice(0, vu).flatMap((v, i) => [
      ...(v.lectures ?? []).map((l) => ({ etape: String(i), niveau: "lu" as const, texte: l.nom, valeur: l.valeur })),
      { etape: String(i), niveau: v.etat === "ok" ? ("ok" as const) : v.etat === "attention" ? ("attention" as const) : ("mal" as const), texte: v.detail },
    ]),
    ...(fini ? [{ etape: "fin", niveau: rep.verdict === "ok" ? ("ok" as const) : rep.verdict === "attention" ? ("attention" as const) : ("mal" as const),
                  texte: rep.verdict === "ok" ? fr("Aucune cause trouvée", "No cause found") : fr("Cause trouvée : voir ci-dessous", "Cause found: see below") }] : []),
  ];
  return (
    <div className="depannage">
      <Raisonnement titre={fr("Dépannage", "Troubleshooting")} sous={nom} etapes={etapes} lignes={lignes} actif={Math.min(vu, total + 1)} />
      {fini && (
        <>
          <p className={`depannage-resume ${rep.verdict}`}>{rep.resume}</p>
          {rep.corrections.length > 0 ? (
            <div className="depannage-corrections">
              <h3>{fr("Que faire", "What to do")}</h3>
              {rep.corrections.map((c, i) => (
                <div key={c.code + i} className="depannage-correction">
                  <div className="depannage-texte">
                    <b>{c.titre}</b>
                    <span className="faible petit">{c.pourquoi}</span>
                    {c.action.type === "commande" && c.action.commande && (
                      <span className="constat-commande">
                        <span className="code-bloc">{c.action.commande}</span>
                        <Copier texte={c.action.commande} />
                      </span>
                    )}
                  </div>
                  {(c.action.type === "lien" || c.action.type === "test") && (
                    <button className={`btn${i === 0 ? " principal" : ""}`} disabled={!!occupe} onClick={() => agir(c)}>
                      {c.action.type === "test" ? fr("Lancer", "Start") : fr("Ouvrir", "Open")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            rep.verdict === "ok" && <p className="faible petit">{fr("Rien à corriger.", "Nothing to fix.")}</p>
          )}
        </>
      )}
    </div>
  );
}

// ouvert depuis une réponse de la discussion : panneau à droite, vérifications en liste puis corrections proposées
export function DepannageDialogue({ onFermer, appareil, nom, constats, modele, vitesse, attendue, speculatif }: EntreeDepannage & { onFermer: () => void }) {
  const [rep, setRep] = useState<Rep | null>(null);
  const [erreur, setErreur] = useState("");
  const [vu, setVu] = useState(0);
  const [occupe, setOccupe] = useState("");
  useEffect(() => {
    let annule = false;
    api<Rep>(`/api/appareils/${appareil}/depannage`, { corps: { constats: constats ?? undefined, modele: modele ?? undefined, vitesse, attendue } })
      .then((r) => !annule && setRep(r))
      .catch((e) => !annule && setErreur(e.message));
    return () => { annule = true; };
  }, [appareil]);
  useEffect(() => {
    if (!rep || vu > rep.verifie.length) return;
    const m = setTimeout(() => setVu(vu + 1), vu === 0 ? 250 : 380);
    return () => clearTimeout(m);
  }, [rep, vu]);
  useEffect(() => {
    const echap = (e: KeyboardEvent) => e.key === "Escape" && onFermer();
    document.addEventListener("keydown", echap);
    document.documentElement.classList.add("panneau-ouvert");
    return () => { document.removeEventListener("keydown", echap); document.documentElement.classList.remove("panneau-ouvert"); };
  }, []);

  async function agir(c: Correction) {
    const a = c.action;
    if (a.type === "lien" && a.url) { onFermer(); naviguer(a.url); }
    else if (a.type === "test") {
      setOccupe(c.code);
      try {
        const r = await api<{ tache: string }>("/api/tests", { corps: { type: a.test, appareil, modele: a.modele, reglages: { objectif: "equilibre" }, options: {} } });
        onFermer();
        naviguer(`/tests/${r.tache}`);
      } catch (e: any) { toast(e.message, "erreur"); setOccupe(""); }
    }
  }
  const nombre1 = (v: number) => v.toLocaleString(langueActuelle(), { maximumFractionDigits: 1 });
  const total = rep?.verifie.length ?? 0;
  const fini = !!rep && vu > total;
  const icone = (etat: string | null) => etat === null
    ? <span className="size-[22px] shrink-0 animate-spin rounded-full border-2 border-border border-t-foreground" />
    : <span className={`flex size-[22px] shrink-0 items-center justify-center rounded-full ${etat === "ok" ? "bg-green-500/12 text-green-600 dark:text-green-400" : etat === "attention" ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : "bg-red-500/12 text-red-600 dark:text-red-400"}`}>
        {etat === "ok" ? <Check size={13} strokeWidth={2.4} /> : <span className="text-[12px] font-semibold">!</span>}
      </span>;
  const titreSec = "px-5 pt-3.5 pb-1 text-[11.5px] uppercase tracking-wide text-muted-foreground";
  // rendu dans <body> : posé dans la zone qui défile, WebKit dessinait sa barre de défilement par-dessus le panneau
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25" role="dialog" aria-modal="true" aria-label={fr("Optimiser", "Optimize")} onMouseDown={(e) => e.target === e.currentTarget && onFermer()}>
      <aside className="flex h-full w-[440px] max-w-[94vw] flex-col overflow-auto border-l-[0.5px] border-border bg-popover text-popover-foreground shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start gap-3 border-b-[0.5px] border-border bg-popover px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-semibold">{nom ? fr(`Optimiser sur ${nom}`, `Optimize on ${nom}`) : fr("Optimiser", "Optimize")}</div>
            <div className="truncate text-[12px] text-muted-foreground tabular-nums">
              {[modele, vitesse ? `${nombre1(vitesse)} t/s ${fr("mesuré", "measured")}` : null, attendue && vitesse && attendue > vitesse * 1.1 ? `${nombre1(attendue)} t/s ${fr("possible", "possible")}` : null].filter(Boolean).join(" · ")}
            </div>
          </div>
          <button className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent" onClick={onFermer} aria-label={fr("Fermer", "Close")}><X size={15} /></button>
        </div>
        {erreur ? <div className="px-5 py-4 text-[13px] text-destructive">{erreur}</div> : (<>
          {fini && rep && <ExplicationEdge appareil={appareil} corps={{ constats: constats ?? undefined, verifie: rep.verifie, speculatif }} />}
          <div className={titreSec}>{fr("Vérifications", "Checks")}</div>
          <div className="px-5">
            {(rep?.verifie ?? [{ titre: fr("Connexion", "Connection"), etat: "ok", detail: "" } as any]).map((v, i) => {
              const fait = !!rep && i < vu;
              const val = (v.lectures ?? []).slice(0, 2).map((l: any) => l.valeur).join(" · ");
              return (
                <div key={i} className="border-b-[0.5px] border-border/70 py-2.5 last:border-0">
                  <div className="flex items-center gap-2.5">
                    {icone(fait ? v.etat : null)}
                    <span className={`flex-1 text-[13px] ${fait && v.etat !== "ok" ? "font-medium" : ""}`}>{v.titre}</span>
                    <span className={`max-w-[55%] truncate text-right text-[12px] tabular-nums ${fait && v.etat !== "ok" ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                      {!fait ? fr("vérification…", "checking…") : v.etat !== "ok" ? fr(...MOT[v.etat]).toLowerCase() : val}
                    </span>
                  </div>
                  {fait && v.etat !== "ok" && v.detail && <div className="mt-1 ml-[32px] text-[12px] text-muted-foreground">{v.detail}</div>}
                </div>
              );
            })}
          </div>
          {fini && rep && (<>
            <div className={`${titreSec} mt-1 border-t-[0.5px] border-border`}>{fr("Corrections proposées", "Suggested fixes")}</div>
            <div className="grid gap-2 px-5 pt-1 pb-5">
              {rep.corrections.length === 0 && <div className="text-[12.5px] text-muted-foreground">{rep.verdict === "ok" ? fr("Rien d'anormal : rien à corriger.", "Nothing wrong: nothing to fix.") : rep.resume}</div>}
              {rep.corrections.map((c, i) => (
                <div key={c.code + i} className="flex items-center gap-3 rounded-xl border-[0.5px] border-border px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{c.titre}</div>
                    <div className="text-[12px] text-muted-foreground">{c.pourquoi}</div>
                    {c.action.type === "commande" && c.action.commande && (
                      <div className="mt-1.5 flex items-center gap-1.5"><code className="min-w-0 flex-1 truncate rounded-md bg-accent px-2 py-1 text-[11.5px]">{c.action.commande}</code><Copier texte={c.action.commande} /></div>
                    )}
                  </div>
                  {(c.action.type === "lien" || c.action.type === "test") && (
                    <button className={`shrink-0 rounded-full px-3 py-1.5 text-[12.5px] font-medium disabled:opacity-50 ${i === 0 ? "bg-foreground text-background" : "border-[0.5px] border-border hover:bg-accent"}`}
                      disabled={!!occupe} onClick={() => agir(c)}>
                      {c.action.type === "test" ? fr("Lancer", "Start") : fr("Ouvrir", "Open")}
                    </button>
                  )}
                </div>
              ))}
              {modele && (
                <button className="flex items-center gap-3 rounded-xl border-[0.5px] border-border px-3 py-2.5 text-left hover:bg-accent/50 disabled:opacity-50" disabled={!!occupe}
                  onClick={async () => {
                    setOccupe("auto");
                    try {
                      const r = await api<{ tache: string }>("/api/tests", { corps: { type: "optimisation", appareil, modele, reglages: { objectif: "equilibre" }, options: {} } });
                      onFermer();
                      naviguer(`/tests/${r.tache}`);
                    } catch (e: any) { toast(e.message, "erreur"); setOccupe(""); }
                  }}>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{fr("Trouver les meilleurs réglages", "Find the best settings")}</div>
                    <div className="text-[12px] text-muted-foreground">{fr("L'edge essaie jusqu'à 10 réglages (couches GPU, brouillon, version plus légère, cœurs…) et chronomètre chacun : quelques minutes", "The edge tries up to 10 settings and times each one: a few minutes")}</div>
                  </div>
                  <ChevronRight size={15} className="text-muted-foreground" />
                </button>
              )}
              {modele && (
                <button className="flex items-center gap-3 rounded-xl border-[0.5px] border-border px-3 py-2.5 text-left hover:bg-accent/50"
                  onClick={() => { onFermer(); naviguer(`/modeles/optimiser?appareil=${appareil}`); }}>
                  <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{fr("Réglages avancés", "Advanced settings")}</div><div className="text-[12px] text-muted-foreground">{fr("Contexte, cache KV, threads… dans Modèles › Optimiser", "Context, KV cache, threads… in Models › Optimize")}</div></div>
                  <ChevronRight size={15} className="text-muted-foreground" />
                </button>
              )}
            </div>
          </>)}
        </>)}
      </aside>
    </div>,
    document.body,
  );
}

// « Expliquer simplement » : le modèle chargé sur l'edge (jamais le PC) reformule le diagnostic, mot à mot, puis répond
// à des questions courtes, toujours à partir du seul diagnostic. Tout chiffre qu'il ajoute est signalé.
function ExplicationEdge({ appareil, corps }: { appareil: string; corps: any }) {
  const charge = useEtat((e) => e.appareils[appareil]?.moteur?.etat === "pret");
  const [fil, setFil] = useState<{ role: "user" | "assistant"; content: string; ecarts?: string[] }[]>([]);
  const [diagnostic, setDiagnostic] = useState("");
  const [occupe, setOccupe] = useState(false);
  const [question, setQuestion] = useState("");
  async function demander(q?: string) {
    if (occupe) return;
    setOccupe(true);
    const avant = fil;
    const suite = [...avant, ...(q ? [{ role: "user" as const, content: q }] : []), { role: "assistant" as const, content: "" }];
    setFil(suite);
    setQuestion("");
    const maj = (f: (t: string) => string, ecarts?: string[]) =>
      setFil((l) => l.map((m, i) => (i === l.length - 1 ? { ...m, content: f(m.content), ...(ecarts ? { ecarts } : {}) } : m)));
    try {
      const r = await expliquer(appareil, { ...corps, ...(q ? { question: q, historique: avant.map(({ role, content }) => ({ role, content })) } : {}) }, (m) => maj((t) => t + m));
      maj(() => r.texte, r.ecarts);
      setDiagnostic(r.diagnostic);
    } catch (e: any) {
      toast(e.message, "erreur");
      setFil(avant);
    } finally {
      setOccupe(false);
    }
  }
  return (
    <div className="mx-5 mt-3 rounded-xl border-[0.5px] border-border px-3.5 py-3">
      {fil.length === 0 ? (
        <div className="flex items-center gap-3">
          <Sparkles size={16} className="shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 text-[12px] text-muted-foreground">
            {charge ? fr("Le modèle de l'edge peut expliquer ce diagnostic en mots simples.", "The edge's model can explain this diagnosis in plain words.")
              : fr("Avec un modèle chargé sur l'edge, il peut expliquer ce diagnostic en mots simples.", "With a model loaded on the edge, it can explain this diagnosis.")}
          </div>
          <button className="shrink-0 rounded-full border-[0.5px] border-border px-3 py-1.5 text-[12.5px] font-medium hover:bg-accent disabled:opacity-50" disabled={!charge || occupe} onClick={() => demander()}>
            {fr("Expliquer simplement", "Explain simply")}
          </button>
        </div>
      ) : (
        <div className="grid gap-2.5">
          {fil.map((m, i) => m.role === "user" ? (
            <div key={i} className="justify-self-end rounded-2xl bg-accent px-3 py-1.5 text-[12.5px]">{m.content}</div>
          ) : (
            <div key={i} className="text-[13px] leading-relaxed">
              {m.content || <span className="text-muted-foreground">{fr("Le modèle de l'edge écrit…", "The edge's model is writing…")}</span>}
              {m.ecarts && m.ecarts.length > 0 && (
                <div className="mt-1 text-[12px] text-amber-600 dark:text-amber-400" role="alert">
                  {fr(`Attention : chiffre${m.ecarts.length > 1 ? "s" : ""} absent${m.ecarts.length > 1 ? "s" : ""} du diagnostic (${m.ecarts.join(", ")}). Fiez-vous aux vérifications.`, `Careful: number(s) not in the diagnosis (${m.ecarts.join(", ")}).`)}
                </div>
              )}
            </div>
          ))}
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (question.trim()) demander(question.trim()); }}>
            <input className="h-8 min-w-0 flex-1 rounded-full border-[0.5px] border-border bg-transparent px-3 text-[12.5px] outline-none placeholder:text-muted-foreground"
              placeholder={fr("Une question ? ex. pourquoi le GPU ne sert pas ?", "A question? e.g. why is the GPU unused?")} value={question} maxLength={300}
              onChange={(e) => setQuestion(e.target.value)} disabled={occupe} />
            <button type="submit" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-40" disabled={occupe || !question.trim()} aria-label={fr("Envoyer", "Send")}>
              <ArrowUp size={15} />
            </button>
          </form>
          <details>
            <summary className="cursor-pointer text-[11.5px] text-muted-foreground">{fr("Rédigé par le modèle de l'edge à partir du seul diagnostic : voir ce qu'il a reçu", "Written by the edge's model from the diagnosis only: see what it received")}</summary>
            <pre className="mt-1.5 whitespace-pre-wrap rounded-md bg-accent p-2 text-[11px]">{diagnostic}</pre>
          </details>
        </div>
      )}
    </div>
  );
}
