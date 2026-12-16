// Fenêtre « API » de Mes modèles, dans l'esprit des réglages de Cherry Studio et des connexions d'Open WebUI :
// le point d'accès compatible OpenAI du PC, les modèles qu'il sert, et comment le brancher dans chaque outil.
import { Check, Cherry, Code2, Copy, Link2, MessagesSquare, SquareTerminal, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import { langueActuelle } from "../i18n";
import { IconeEdge } from "./IconeEdge";
import { LogoDepot } from "./LogoDepot";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
type Modele = { id: string; owned_by: string };

function Copier({ texte, grand = false }: { texte: string; grand?: boolean }) {
  const [fait, setFait] = useState(false);
  return (
    <button type="button" aria-label={fr("Copier", "Copy")} onClick={() => { void navigator.clipboard.writeText(texte); setFait(true); setTimeout(() => setFait(false), 1400); }}
      className={`api-presse flex shrink-0 items-center justify-center gap-1.5 rounded-lg text-[12px] transition-colors ${grand ? "h-8 px-3 bg-foreground !text-background font-medium hover:opacity-90" : "size-7 text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"}`}>
      {fait ? <Check size={14} /> : <Copy size={14} />}{grand && (fait ? fr("Copié", "Copied") : fr("Copier", "Copy"))}
    </button>
  );
}

const OUTILS = [
  { id: "openwebui", nom: "Open WebUI", I: MessagesSquare },
  { id: "cherry", nom: "Cherry Studio", I: Cherry },
  { id: "python", nom: "Python", I: Code2 },
  { id: "curl", nom: "curl", I: SquareTerminal },
] as const;
type Outil = (typeof OUTILS)[number]["id"];

function Etapes({ items }: { items: ReactNode[] }) {
  return <ol className="m-0 flex list-none flex-col gap-2.5 p-0">{items.map((x, i) => (
    <li key={i} className="flex gap-3 text-[13px] leading-[1.5]"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground/[0.07] text-[11px] font-semibold tabular-nums">{i + 1}</span><span className="min-w-0 pt-px">{x}</span></li>))}</ol>;
}

export function PanneauApi() {
  const [ouvert, setOuvert] = useState(false);
  const [modeles, setModeles] = useState<Modele[] | null>(null);
  const [outil, setOutil] = useState<Outil>("openwebui");
  useEffect(() => {
    if (!ouvert) return;
    api<{ data: Modele[] }>("/v1/models").then((r) => setModeles(r.data), () => setModeles([]));
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [ouvert]);
  const base = `${location.origin}/v1`;
  const tous = [...(modeles ?? [])].sort((a, b) => Number(b.id.includes("@")) - Number(a.id.includes("@")));
  const actifs = tous.filter((m) => m.id.includes("@")).length;
  const exemple = tous[0]?.id ?? "modele";
  const b = (t: string) => <b className="font-semibold">{t}</b>;
  const code: Record<Outil, string | null> = {
    openwebui: null, cherry: null,
    python: `from openai import OpenAI\n\nclient = OpenAI(base_url="${base}", api_key="edgeslab")\n\nreponse = client.chat.completions.create(\n    model="${exemple}",\n    messages=[{"role": "user", "content": "Bonjour"}],\n    stream=True,\n)\nfor morceau in reponse:\n    print(morceau.choices[0].delta.content or "", end="")`,
    curl: `curl ${base}/chat/completions \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${exemple}",\n    "messages": [{"role": "user", "content": "Bonjour"}]\n  }'`,
  };
  const etapes: Record<Outil, ReactNode[]> = {
    openwebui: [<>{fr("Ouvrez ", "Open ")}{b(fr("Réglages admin → Connexions", "Admin Settings → Connections"))}</>, <>{fr("Ajoutez une connexion ", "Add an ")}{b("OpenAI API")}{fr(" avec l'adresse ci-dessus", " connection with the URL above")}</>, <>{fr("Clé : n'importe quel texte, par exemple ", "Key: any text, e.g. ")}<code>edgeslab</code></>, fr("Les modèles apparaissent dans le sélecteur de discussion.", "The models appear in the chat selector.")],
    cherry: [<>{fr("Ouvrez ", "Open ")}{b(fr("Paramètres → Fournisseurs de modèles", "Settings → Model Providers"))}{fr(" et ajoutez-en un", " and add one")}</>, <>{fr("Type ", "Type ")}{b("OpenAI")}{fr(", adresse API : celle ci-dessus", ", API host: the URL above")}</>, <>{fr("Clé API : ", "API key: ")}<code>edgeslab</code></>, <>{b(fr("Gérer", "Manage"))}{fr(" importe la liste des modèles.", " imports the model list.")}</>],
    python: [<><code>pip install openai</code></>, fr("Tout modèle de la liste fonctionne : EdgesLab le charge sur un edge s'il ne l'est pas.", "Any model in the list works: EdgesLab loads it on an edge if needed.")],
    curl: [fr("Le format est celui de l'API OpenAI : chat/completions, completions, embeddings, models.", "Same format as the OpenAI API: chat/completions, completions, embeddings, models.")],
  };

  return (
    <>
      <button type="button" onClick={() => setOuvert(true)} className="api-presse flex h-9 items-center gap-1.5 rounded-[10px] border-[0.5px] border-border px-3 text-[13px] text-foreground-secondary hover:bg-foreground/[0.05] hover:text-foreground">
        <Link2 size={15} /> API
      </button>
      {ouvert && (
        <div className="api-fond fixed inset-0 z-50 grid place-items-center bg-black/30 p-6 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && setOuvert(false)}>
          <div role="dialog" aria-modal="true" aria-label="API" className="api-fenetre flex max-h-[min(720px,100%)] w-[min(920px,100%)] overflow-hidden rounded-[20px] border-[0.5px] border-border bg-background shadow-[0_24px_80px_rgba(0,0,0,.22)]">
            {/* gauche : point d'accès et branchement */}
            <div className="flex min-w-0 flex-1 flex-col overflow-auto">
              <div className="px-7 pb-5 pt-6" style={{ background: "radial-gradient(520px 160px at 0% 0%, color-mix(in srgb, var(--foreground) 5%, transparent), transparent 75%)" }}>
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 place-items-center rounded-[11px] bg-foreground text-background"><Link2 size={17} /></span>
                  <div>
                    <div className="text-[16px] font-semibold tracking-[-0.01em]">{fr("API compatible OpenAI", "OpenAI-compatible API")}</div>
                    <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className="api-pouls size-1.5 rounded-full bg-foreground/60" />{fr("Servie par ce PC", "Served by this PC")} · {location.host}</div>
                  </div>
                </div>
                <div className="mt-5 flex items-center gap-2 rounded-[14px] border-[0.5px] border-border bg-foreground/[0.03] p-1.5 pl-4">
                  <span className="shrink-0 text-[11.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">Base URL</span>
                  <code className="min-w-0 flex-1 truncate font-mono text-[14px]">{base}</code>
                  <Copier texte={base} grand />
                </div>
                <div className="mt-2 flex items-center gap-2 px-4 text-[12.5px] text-muted-foreground">
                  <span className="text-[11.5px] font-medium uppercase tracking-[0.06em]">API key</span>
                  <span>{fr("aucune n'est demandée · mettez n'importe quel texte si l'outil en exige une", "none required · type any text if the tool asks for one")}</span>
                </div>
              </div>

              <div className="border-t-[0.5px] border-border px-7 pb-7 pt-5">
                <div className="mb-3 text-[13px] font-semibold">{fr("Brancher dans", "Connect to")}</div>
                <div className="grid grid-cols-4 gap-2">
                  {OUTILS.map(({ id, nom, I }) => (
                    <button key={id} type="button" onClick={() => setOutil(id)} aria-pressed={outil === id}
                      className={`api-presse flex flex-col items-start gap-2.5 rounded-[13px] border-[0.5px] p-3 text-left text-[12.5px] transition-colors ${outil === id ? "border-foreground/30 bg-foreground/[0.05] font-medium" : "border-border text-foreground-secondary hover:bg-foreground/[0.03]"}`}>
                      <span className={`grid size-8 place-items-center rounded-[9px] ${outil === id ? "bg-foreground text-background" : "bg-foreground/[0.06]"}`}><I size={16} /></span>{nom}
                    </button>))}
                </div>
                <div key={outil} className="api-contenu mt-4">
                  <Etapes items={etapes[outil]} />
                  {code[outil] && (
                    <div className="relative mt-4 overflow-hidden rounded-[13px] bg-zinc-950 text-zinc-100">
                      <div className="flex items-center justify-between border-b border-white/10 py-1 pl-3.5 pr-1 text-[11.5px] text-zinc-400"><span>{outil === "python" ? "Python" : "Shell"}</span><span className="[&_button]:!text-zinc-400 [&_button:hover]:!bg-white/10 [&_button:hover]:!text-white"><Copier texte={code[outil]!} /></span></div>
                      <pre className="m-0 max-h-[220px] overflow-auto p-3.5 font-mono text-[12px] leading-[1.65]">{code[outil]}</pre>
                    </div>)}
                </div>
              </div>
            </div>

            {/* droite : modèles servis */}
            <aside className="flex w-[330px] shrink-0 flex-col border-l-[0.5px] border-border bg-foreground/[0.02]">
              <div className="flex items-start justify-between px-5 pb-3 pt-6">
                <div>
                  <div className="text-[13px] font-semibold">{fr("Modèles servis", "Served models")}</div>
                  <div className="mt-0.5 text-[12px] tabular-nums text-muted-foreground">{modeles ? fr(`${actifs} chargé${actifs > 1 ? "s" : ""} · ${tous.length - actifs} à la demande`, `${actifs} loaded · ${tous.length - actifs} on demand`) : fr("Chargement…", "Loading…")}</div>
                </div>
                <button type="button" onClick={() => setOuvert(false)} aria-label={fr("Fermer", "Close")} className="-mr-1 -mt-1 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"><X size={16} /></button>
              </div>
              <div className="flex-1 overflow-auto px-2.5 pb-4">
                {tous.map((m) => {
                  const [ref, appareil] = m.id.split("@");
                  const [depot, format] = ref.split(":");
                  return (
                    <div key={m.id} className="group flex items-center gap-2.5 rounded-xl px-2.5 py-2 hover:bg-foreground/[0.05]">
                      <LogoDepot depot={depot} taille={30} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{(depot.split("/")[1] ?? depot).replace(/-GGUF$/i, "")}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                          {format && <span className="rounded bg-foreground/[0.06] px-1 font-mono text-[10.5px]">{format}</span>}
                          {appareil ? <span className="flex items-center gap-1 text-foreground-secondary"><IconeEdge taille={12} />{appareil}</span> : <span>{fr("à la demande", "on demand")}</span>}
                        </div>
                      </div>
                      <span className="opacity-0 transition-opacity group-hover:opacity-100" title={m.id}><Copier texte={m.id} /></span>
                    </div>);
                })}
              </div>
              <div className="border-t-[0.5px] border-border px-5 py-3 text-[11.5px] leading-[1.5] text-muted-foreground">{fr("Le nom copié est celui à mettre dans « model ». Un modèle à la demande est chargé sur un edge au premier appel.", "The copied name goes in “model”. An on-demand model is loaded on an edge at the first call.")}</div>
            </aside>
          </div>
        </div>)}
    </>
  );
}
