// Ajouter un modèle : recherche Hugging Face en grand, usages en pastilles, recommandations pour l'appareil choisi,
// cartes au format de « Mes modèles » avec capacités, techniques et jauge mémoire, classées « adapté à l'edge ».
import { Boxes, Brain, Check, ChevronDown, Code2, Combine, Download, Eye, Layers, MessageSquare, Minimize2, PanelLeftDashed, ScrollText, SlidersHorizontal, Waves, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LogoDepot } from "../components/LogoDepot";
import { api, toast, useEtat } from "../api";
import { langueActuelle, useLangue } from "../i18n";
import { compact, lien, octets, vitesse } from "../outils";
import { MarqueAppareil } from "../components/commun";
import { IconeGroupe } from "../components/IconeEdge";
import { MarqueConnexion, useConnexions, type Connexion } from "../components/Connexions";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

const USAGES = [
  { id: "tous", nom: ["Tous", "All"], icone: Layers, cap: "" },
  { id: "discussion", nom: ["Discuter", "Chat"], icone: MessageSquare, cap: "" },
  { id: "code", nom: ["Code", "Code"], icone: Code2, cap: "code" },
  { id: "raisonnement", nom: ["Raisonner", "Reasoning"], icone: Brain, cap: "raisonnement" },
  { id: "images", nom: ["Vision", "Vision"], icone: Eye, cap: "vision" },
] as const;

type Cible = { id: string; nom: string; groupe: boolean; budget: { utilisable: number } };
type Mode = { mode: "memoire" | "equilibrage" | "decoupage" | "streaming"; vitesse: number | null; appareils: number; quant?: string; memoire?: number };
type Resultat = {
  depot: string; auteur: string; nom: string; telechargements: number; copies?: { depot: string; auteur: string; telechargements: number }[]; nb_param: number | null; moe: boolean; contexte?: number | null;
  capacites?: string[]; techniques?: string[]; mode?: Mode | null; modes?: Mode[]; estime?: { memoire: number } | null;
};

// techniques qui rendent un modèle léger sur un edge (l'ordre est celui du serveur : GQA d'abord)
const TECHNIQUES: Record<string, { court: string; nom: [string, string]; I: typeof Brain }> = {
  gqa: { court: "GQA", nom: ["Grouped-Query Attention : KV cache plus petit", "Grouped-Query Attention: smaller KV cache"], I: Combine },
  moe: { court: "MoE", nom: ["Mixture of Experts : seuls les experts actifs sont lus par token", "Mixture of Experts: only active experts read per token"], I: Boxes },
  hybride: { court: "Hybrid", nom: ["Hybrid (linear attention / SSM) : état de taille fixe", "Hybrid (linear attention / SSM): fixed-size state"], I: Waves },
  mla: { court: "MLA", nom: ["Multi-head Latent Attention : KV cache compressé", "Multi-head Latent Attention: compressed KV cache"], I: Minimize2 },
  swa: { court: "SWA", nom: ["Sliding Window Attention : KV cache borné", "Sliding Window Attention: bounded KV cache"], I: PanelLeftDashed },
};
const CAPACITES: Record<string, { court: [string, string]; I: typeof Brain }> = {
  vision: { court: ["Vision", "Vision"], I: Eye },
  raisonnement: { court: ["Raisonnement", "Reasoning"], I: Brain },
  outils: { court: ["Outils", "Tools"], I: Wrench },
  code: { court: ["Code", "Code"], I: Code2 },
  contexte_long: { court: ["Contexte long", "Long context"], I: ScrollText },
};
const MODES: Record<string, [string, string]> = {
  memoire: ["En mémoire", "In memory"], equilibrage: ["Équilibré", "Balanced"], decoupage: ["Découpé", "Split"], streaming: ["Streaming disque", "Disk streaming"],
};

type Filtres = { techno: string[]; params: string; ctx_min: number; vitesse_min: number; mode: string; tri: string; theme: string };
const FILTRES_DEFAUT: Filtres = { techno: [], params: "", ctx_min: 0, vitesse_min: 2, mode: "", tri: "adapte", theme: "" };
// spécialités : le mot ajouté à la recherche est reconnu par le serveur (thèmes de guide.py)
const THEMES: [string, string, string][] = [["uncensored", "Sans censure", "Uncensored"], ["roleplay", "Jeu de rôle", "Roleplay"], ["math", "Maths", "Maths"],
  ["medical", "Médecine", "Medicine"], ["cybersecurity", "Cybersécurité", "Cybersecurity"], ["translation", "Traduction", "Translation"],
  ["function-calling", "Appel d'outils", "Tool use"], ["sql", "SQL", "SQL"], ["legal", "Droit", "Law"], ["finance", "Finance", "Finance"]];

const milliards = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0).replace(".", fr(",", "."))} B`;
const actifs = (r: Resultat) => r.moe ? r.depot.match(/A(\d+(?:\.\d+)?)B\b/i)?.[1] : undefined;
const kilo = (n: number) => n >= 1e6 ? `${Math.round(n / 1048576)}M` : `${Math.round(n / 1024)}K`;



// Jauge grise : la part de la mémoire utilisable que prend le modèle ; ce qui dépasse est hachuré.
function Jauge({ memoire, budget }: { memoire: number; budget: number }) {
  const part = memoire / budget;
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-foreground/10" aria-hidden>
      <div className="h-full bg-foreground/45" style={{ width: `${Math.min(100, part * 100) / Math.max(1, part)}%` }} />
      {part > 1 && <div className="jauge-depasse h-full" style={{ width: `${(1 - 1 / part) * 100}%` }} />}
    </div>
  );
}

export function Trouver() {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const [cibles, setCibles] = useState<Cible[]>([]);
  useEffect(() => { api<Cible[]>("/api/guide/appareils").then(setCibles, () => {}); }, [Object.keys(appareils).length]);
  const [pour, setPour] = useState("");
  // par défaut : l'appareil en ligne qui a le plus de mémoire utilisable
  const parDefaut = [...cibles].filter((c) => !c.groupe && appareils[c.id]?.en_ligne).sort((a, b) => b.budget.utilisable - a.budget.utilisable)[0];
  const cible = cibles.find((c) => c.id === pour) ?? parDefaut ?? cibles[0];
  // appareil API (Ollama, LM Studio) : il télécharge lui-même depuis Hugging Face ; sa mémoire n'est pas connue,
  // donc la recherche n'est pas filtrée par ce qui tient
  const versApi = useConnexions().filter((c) => c.actif && ["Ollama", "LM Studio"].includes(c.infos.moteur));
  const [api_, setApi] = useState<Connexion | null>(null);
  const telechargerApi = async (depot: string) => {
    if (!api_) return;
    try {
      await api(`/api/connexions/${api_.id}/telecharger`, { corps: { depot } });
      toast(fr(`Téléchargement sur ${api_.nom}`, `Downloading to ${api_.nom}`));
    } catch (e: any) { toast(e.message, "erreur"); }
  };

  const [usage, setUsage] = useState<string>("tous");
  const [saisie, setSaisie] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const m = setTimeout(() => setQ(saisie.trim()), 300); return () => clearTimeout(m); }, [saisie]);
  const [f, setF] = useState<Filtres>(FILTRES_DEFAUT);
  const changer = (x: Partial<Filtres>) => setF((v) => ({ ...v, ...x }));
  const nbFiltres = f.techno.length + (f.params ? 1 : 0) + (f.ctx_min ? 1 : 0) + (f.vitesse_min !== 2 ? 1 : 0) + (f.mode ? 1 : 0) + (f.tri !== "adapte" ? 1 : 0) + (f.theme ? 1 : 0);

  // recherche : Hugging Face, jugée et classée par le serveur pour l'appareil choisi
  const [liste, setListe] = useState<Resultat[] | null>(null);
  const [disque, setDisque] = useState<number | null>(null);
  const [echec, setEchec] = useState(false);
  const jeton = useRef(0);
  useEffect(() => {
    if (!cible) return;
    const n = ++jeton.current;
    setListe(null);
    setEchec(false);
    const cap = USAGES.find((u) => u.id === usage)?.cap ?? "";
    const p = Object.entries({
      q: [q, f.theme].filter(Boolean).join(" "), cap, pour: api_ ? "" : cible.id, tient: api_ ? "" : "1", usage: usage === "tous" ? "" : usage, techno: f.techno.join(","), params: f.params,
      ctx_min: f.ctx_min ? String(f.ctx_min) : "", vitesse_min: f.vitesse_min ? String(f.vitesse_min) : "", mode: f.mode, tri: f.tri,
    }).filter(([, v]) => v);
    api<{ resultats: Resultat[]; debit_disque_go_s?: number }>(`/api/explorer?${new URLSearchParams(p)}`)
      .then((r) => { if (n === jeton.current) { setListe(r.resultats); setDisque(r.debit_disque_go_s ?? null); } }, () => n === jeton.current && setEchec(true));
  }, [cible?.id, api_?.id, usage, q, f]);

  const [voir, setVoir] = useState<Resultat | null>(null);
  // la version exacte (format) n'est connue qu'en lisant la fiche : demandée à l'ouverture du détail
  const [version, setVersion] = useState<{ format?: string; total?: number; vitesse?: number } | null>(null);
  useEffect(() => {
    setVersion(null);
    if (!voir || !cible) return;
    api<{ compat: Record<string, Record<string, { format?: string; total?: number; vitesse?: number }>> }>("/api/explorer/compat", { corps: { depots: [voir.depot], appareil: cible.id } })
      .then((r) => setVersion(r.compat[voir.depot]?.[cible.id] ?? {}), () => setVersion({}));
  }, [voir?.depot, cible?.id]);



  const memoire = (r: Resultat) => r.mode?.memoire ?? r.estime?.memoire ?? (r.nb_param ? r.nb_param * 0.6 + 3e8 : 0);
  const ligneMode = (m?: Mode | null) => !m ? fr("Taille inconnue", "Unknown size")
    : `${fr(MODES[m.mode][0], MODES[m.mode][1])}${m.mode === "equilibrage" || m.mode === "decoupage" ? fr(` sur ${m.appareils}`, ` on ${m.appareils}`) : ""}${m.quant ? ` · ${m.quant}` : ""}${m.vitesse ? ` · ≈ ${vitesse(m.vitesse)}` : ""}`;
  const pastilles = (r: Resultat, max = 3) => {
    const t = (r.techniques ?? []).filter((k) => TECHNIQUES[k]).map((k) => ({ k, court: TECHNIQUES[k].court, titre: fr(...TECHNIQUES[k].nom), I: TECHNIQUES[k].I }));
    const c = (r.capacites ?? []).filter((k) => CAPACITES[k]).map((k) => ({ k, court: fr(...CAPACITES[k].court), titre: fr(...CAPACITES[k].court), I: CAPACITES[k].I }));
    const tout = [...t, ...c];
    return { vues: tout.slice(0, max), reste: tout.length - max };
  };

  // carte : même forme que « Mes modèles » ; capacités puis techniques, jauge mémoire et façon de le faire tourner
  const carte = (r: Resultat) => {
    const { vues, reste } = pastilles(r);
    const a = actifs(r);
    const mem = memoire(r);
    return (
      <div key={r.depot} className="group relative flex cursor-pointer flex-col rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4 text-left hover:bg-foreground/[0.04]"
        role="button" tabIndex={0} onClick={() => setVoir(r)} onKeyDown={(e) => e.key === "Enter" && setVoir(r)}>
        <div className="flex min-w-0 items-center gap-3">
          <span className="size-[34px] shrink-0"><LogoDepot depot={r.depot} taille={34} /></span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-[14px] font-medium">{r.nom}</span>
            <span className="mt-0.5 block truncate text-[12px] text-muted-foreground" title={r.copies?.length ? fr(`Aussi publié par ${r.copies.map((c) => c.auteur).join(", ")}`, `Also published by ${r.copies.map((c) => c.auteur).join(", ")}`) : undefined}>
              {[r.auteur, r.telechargements ? fr(`${compact(r.telechargements)} téléch.`, `${compact(r.telechargements)} dl`) : "",
                r.copies?.length ? fr(`+${r.copies.length} copie${r.copies.length > 1 ? "s" : ""}`, `+${r.copies.length} cop${r.copies.length > 1 ? "ies" : "y"}`) : ""].filter(Boolean).join(" · ")}
            </span>
          </span>
        </div>
        <div className="mt-3 text-[12.5px] text-foreground-secondary tabular-nums">
          {[r.nb_param ? milliards(r.nb_param) : "", r.moe ? (a ? `MoE · ${a} B ${fr("actifs", "active")}` : "MoE") : "", r.contexte ? `${kilo(r.contexte)} ${fr("de contexte", "context")}` : ""].filter(Boolean).join(" · ") || " "}
        </div>
        <div className="mt-2.5 flex min-h-[22px] flex-nowrap gap-1 overflow-hidden">
          {vues.map(({ k, court, titre, I }) => (
            <span key={k} title={titre} className="flex h-[22px] items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 text-[11.5px] text-foreground-secondary"><I size={12} strokeWidth={1.8} />{court}</span>
          ))}
          {reste > 0 && <span className="flex h-[22px] items-center px-1 text-[11.5px] text-muted-foreground">+{reste}</span>}
        </div>
        <div className="mt-auto pt-3.5">
          <div className="border-t-[0.5px] border-border pt-3">
            {cible && mem ? <Jauge memoire={mem} budget={cible.budget.utilisable} /> : null}
            <div className="mt-2 flex items-center gap-2 text-[12px] tabular-nums">
              <span className="text-foreground-secondary">{mem && cible ? `${octets(mem)} / ${octets(cible.budget.utilisable)}` : "—"}</span>
              <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">{ligneMode(r.mode)}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const [menuApp, setMenuApp] = useState(false);
  const [menuFiltres, setMenuFiltres] = useState(false);
  const libre = (c: Cible) => fr(`${octets(c.budget.utilisable)} utilisables`, `${octets(c.budget.utilisable)} usable`);
  const grille = "grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3";
  const vide = (t: string) => <div className="py-10 text-center text-[13px] text-muted-foreground">{t}</div>;
  const choix = (actif: boolean) => `h-7 rounded-lg px-2.5 text-[12.5px] ${actif ? "bg-foreground/15 font-medium text-foreground" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`;
  const groupeFiltre = (titre: string, contenu: React.ReactNode) => (
    <div className="px-3 py-2.5"><div className="mb-2 text-[11.5px] font-medium text-muted-foreground">{titre}</div><div className="flex flex-wrap gap-1.5">{contenu}</div></div>
  );
  const recommandes = !q && liste ? liste.slice(0, 6) : [];
  const suite = !q && liste ? liste.slice(6) : liste ?? [];

  return (
    <div className="h-full overflow-auto" data-testid="trouver-page">
      <div className="mx-auto w-full max-w-[1240px] px-8 pb-12">
        <div className="mx-auto w-full max-w-[720px] pt-4 text-center">
          <h1 style={{ margin: 0 }} className="text-[26px] font-semibold">{fr("Ajouter un modèle", "Add a model")}</h1>
          <p style={{ margin: "6px 0 18px" }} className="text-[14px] text-muted-foreground">{fr("Cherchez sur Hugging Face. EdgesLab classe ce qui tourne le mieux sur l'appareil choisi, puis le télécharge sur le PC.", "Search Hugging Face. EdgesLab ranks what runs best on the chosen device, then downloads it to the PC.")}</p>
          <input value={saisie} onChange={(e) => setSaisie(e.target.value)} autoFocus placeholder={fr("Nom d'un modèle : Qwen, Llama, Gemma…", "Model name: Qwen, Llama, Gemma…")}
            aria-label={fr("Rechercher un modèle", "Search a model")}
            style={{ outline: "none", boxShadow: "none" }}
            className="h-12 w-full rounded-2xl border-0 bg-foreground/[0.05] px-5 text-[15px] !outline-none transition-colors placeholder:text-muted-foreground focus:bg-foreground/[0.07] focus-visible:!outline-none focus-visible:!ring-0" />
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {USAGES.map(({ id, nom, icone: Icone }) => (
              <button key={id} type="button" aria-pressed={id === usage} onClick={() => setUsage(id)}
                className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] ${id === usage ? "bg-foreground/15 font-medium text-foreground" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`}>
                <Icone className="size-3.5" strokeWidth={1.7} />{fr(nom[0], nom[1])}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-8 flex items-center gap-3 border-b-[0.5px] border-border pb-3">
          <h2 style={{ margin: 0 }} className="text-[15px] font-semibold">{q ? fr(`Résultats pour « ${q} »`, `Results for "${q}"`) : fr("Recommandés pour", "Recommended for")}</h2>
          <div className="relative">
            <button type="button" onClick={() => setMenuApp(!menuApp)} className="flex h-8 items-center gap-2 rounded-[10px] border-[0.5px] border-border bg-foreground/[0.03] px-2 text-[13px] hover:bg-foreground/[0.06]">
              {api_ ? <><MarqueConnexion genre={api_.genre} />{api_.nom} <span className="text-muted-foreground">· API · {api_.infos.moteur}</span></> : <>
              {cible?.groupe ? <IconeGroupe taille={16} className="text-foreground-secondary" /> : cible && appareils[cible.id] ? <span className="grid size-5 place-items-center"><MarqueAppareil a={appareils[cible.id]} petite /></span> : <Layers size={14} />}
              {cible?.nom ?? "—"} <span className="text-muted-foreground">· {cible ? libre(cible) : ""}</span></>}
              <ChevronDown size={14} className="text-muted-foreground" />
            </button>
            {menuApp && <>
              <div className="fixed inset-0 z-20" onClick={() => setMenuApp(false)} onWheel={() => setMenuApp(false)} />
              <div className="absolute left-0 top-10 z-30 w-[280px] rounded-xl border-[0.5px] border-border bg-popover p-1 text-[13px] shadow-xl">
                {cibles.map((c) => {
                  const a = appareils[c.id];
                  return (
                    <button key={c.id} type="button" onClick={() => { setPour(c.id); setApi(null); setMenuApp(false); }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left ${!api_ && cible?.id === c.id ? "bg-accent" : "hover:bg-foreground/5"}`}>
                      <span className="relative grid size-7 shrink-0 place-items-center rounded-lg bg-foreground/5">
                        {c.groupe ? <IconeGroupe taille={18} className="text-foreground-secondary" /> : a ? <><MarqueAppareil a={a} petite /><span className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-[var(--popover)] ${a.en_ligne ? "bg-green-500" : "bg-zinc-400"}`} /></> : <Layers size={15} className="text-muted-foreground" />}
                      </span>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block truncate">{c.nom}</span>
                        <span className="block text-[11.5px] text-muted-foreground">{c.groupe ? fr("Groupe · ", "Group · ") : ""}{libre(c)}</span>
                      </span>
                      {!api_ && cible?.id === c.id && <Check size={14} />}
                    </button>
                  );
                })}
                {versApi.length > 0 && <div className="px-2 pt-2 pb-1 text-[11.5px] text-muted-foreground">API</div>}
                {versApi.map((c) => (
                  <button key={c.id} type="button" onClick={() => { setApi(c); setMenuApp(false); }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left ${api_?.id === c.id ? "bg-accent" : "hover:bg-foreground/5"}`}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground/5"><MarqueConnexion genre={c.genre} /></span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate">{c.nom}</span>
                      <span className="block text-[11.5px] text-muted-foreground">{c.infos.moteur} · {fr("télécharge depuis Hugging Face", "downloads from Hugging Face")}</span>
                    </span>
                    {api_?.id === c.id && <Check size={14} />}
                  </button>
                ))}
              </div>
            </>}
          </div>
          <span className="flex-1" />
          {/* filtres : architecture, taille et contexte, vitesse minimum, façon de faire tourner sur un groupe, ordre */}
          <div className="relative">
            <button type="button" onClick={() => setMenuFiltres(!menuFiltres)} aria-expanded={menuFiltres}
              className="flex h-8 items-center gap-1.5 rounded-[10px] border-[0.5px] border-border bg-foreground/[0.03] px-2.5 text-[13px] hover:bg-foreground/[0.06]">
              <SlidersHorizontal size={14} /> {fr("Filtres", "Filters")}
              {nbFiltres > 0 && <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-foreground px-1 text-[11px] font-medium text-white dark:text-zinc-900">{nbFiltres}</span>}
            </button>
            {menuFiltres && <>
              <div className="fixed inset-0 z-20" onClick={() => setMenuFiltres(false)} onWheel={() => setMenuFiltres(false)} />
              <div className="absolute right-0 top-10 z-30 max-h-[min(640px,calc(100vh-180px))] w-[380px] overflow-auto overscroll-contain divide-y-[0.5px] divide-border rounded-xl border-[0.5px] border-border bg-popover py-1 text-[13px] shadow-xl">
                {groupeFiltre(fr("Classer par", "Sort by"), [["adapte", fr("Adapté à l'edge", "Edge fit")], ["downloads", fr("Populaires", "Popular")], ["lastModified", fr("Récents", "Recent")]].map(([k, t]) => (
                  <button key={k} type="button" className={choix(f.tri === k)} onClick={() => changer({ tri: k })}>{t}</button>)))}
                {groupeFiltre(fr("Spécialité", "Specialty"), THEMES.map(([k, f1, e1]) => (
                  <button key={k} type="button" className={choix(f.theme === k)} onClick={() => changer({ theme: f.theme === k ? "" : k })}>{fr(f1, e1)}</button>)))}
                {groupeFiltre(fr("Architecture", "Architecture"), Object.entries(TECHNIQUES).map(([k, t]) => {
                  const on = f.techno.includes(k);
                  return <button key={k} type="button" title={fr(...t.nom)} className={`${choix(on)} flex items-center gap-1`} onClick={() => changer({ techno: on ? f.techno.filter((x) => x !== k) : [...f.techno, k] })}><t.I size={12} />{t.court}</button>;
                }))}
                {groupeFiltre(fr("Taille", "Size"), [["", fr("Toutes", "Any")], ["lt1", "< 1 B"], ["1-4", "1 – 4 B"], ["4-10", "4 – 10 B"], ["gt10", "> 10 B"]].map(([k, t]) => (
                  <button key={k} type="button" className={choix(f.params === k)} onClick={() => changer({ params: k })}>{t}</button>)))}
                {groupeFiltre(fr("Contexte minimum", "Minimum context"), [[0, fr("Tous", "Any")], [8192, "8K"], [32768, "32K"], [131072, "128K +"]].map(([k, t]) => (
                  <button key={k} type="button" className={choix(f.ctx_min === k)} onClick={() => changer({ ctx_min: k as number })}>{t}</button>)))}
                {groupeFiltre(fr("Vitesse minimum", "Minimum speed"), [[0, fr("Toutes", "Any")], [1, "1 tok/s"], [2, "2 tok/s"], [5, "5 tok/s"], [10, "10 tok/s"]].map(([k, t]) => (
                  <button key={k} type="button" className={choix(f.vitesse_min === k)} onClick={() => changer({ vitesse_min: k as number })}>{t}</button>)))}
                {cible && groupeFiltre(fr("Façon de le faire tourner", "How to run it"), [["", fr("Le plus rapide", "Fastest")], ...(cible.groupe ? [["equilibrage", fr("Équilibrage", "Load balancing")], ["decoupage", fr("Découpage par couches", "Layer split")]] : [["memoire", fr("En mémoire", "In memory")]]), ["streaming", fr("Poids sur le disque", "Weights on disk")]].map(([k, t]) => (
                  <button key={k} type="button" className={choix(f.mode === k)} onClick={() => changer({ mode: k })}>{t}</button>)))}
                {nbFiltres > 0 && <div className="px-3 py-2"><button type="button" className="text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setF(FILTRES_DEFAUT)}>{fr("Réinitialiser", "Reset")}</button></div>}
              </div>
            </>}
          </div>
        </div>

        {echec ? vide(fr("Hugging Face ne répond pas.", "Hugging Face is not responding."))
          : liste === null ? vide(fr("Chargement…", "Loading…"))
          : !liste.length ? vide(f.mode === "streaming" && disque
            ? fr(`Aucun modèle plus grand que la mémoire n'atteint ${f.vitesse_min} tok/s sur ${cible?.nom}. Son disque lit ${octets(disque * 1e9)}/s : chaque Go qui ne tient pas en mémoire coûte environ ${Math.round(1 / disque)} s par token (un peu moins pour un MoE). Un SSD en USB ou NVMe le rendrait utilisable.`,
                 `No model larger than memory reaches ${f.vitesse_min} tok/s on ${cible?.nom}. Its disk reads ${octets(disque * 1e9)}/s: each GB that does not fit costs about ${Math.round(1 / disque)} s per token. A USB or NVMe SSD would make it usable.`)
            : fr("Aucun modèle ne correspond. Essayez une vitesse minimum plus basse.", "No model matches. Try a lower minimum speed."))
          : <>
            {recommandes.length > 0 && <section className="mt-5"><div className={grille}>{recommandes.map(carte)}</div></section>}
            {suite.length > 0 && <section className={q ? "mt-5" : "mt-8"}>
              {!q && <h3 style={{ margin: "0 0 12px" }} className="text-[13px] font-medium text-muted-foreground">{fr(`Autres modèles pour ${cible?.nom ?? ""}`, `More models for ${cible?.nom ?? ""}`)}</h3>}
              <div className={grille}>{suite.map(carte)}</div>
            </section>}
          </>}
      </div>

      {/* détail d'un modèle avant l'installation */}
      {voir && cible && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6" onClick={() => setVoir(null)}>
          <div className="w-full max-w-[540px] rounded-2xl border-[0.5px] border-border bg-popover shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={voir.nom}>
            <div className="flex items-center gap-3 p-5 pb-4">
              <span className="size-12 shrink-0"><LogoDepot depot={voir.depot} taille={48} /></span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[17px] font-semibold">{voir.nom}</span>
                <span className="mt-1 block truncate text-[12.5px] text-muted-foreground">{voir.depot}</span>
              </span>
              <button type="button" onClick={() => setVoir(null)} aria-label={fr("Fermer", "Close")} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><X size={16} /></button>
            </div>
            <div className="flex flex-wrap gap-1 px-5">
              {pastilles(voir, 10).vues.map(({ k, titre, I }) => (
                <span key={k} title={titre} className="flex h-6 items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-[12px] text-foreground-secondary"><I size={12} strokeWidth={1.8} />{titre}</span>
              ))}
            </div>
            <div className="mx-5 mt-4 rounded-xl bg-foreground/[0.04] p-3.5">
              <div className="flex items-baseline gap-2 text-[13px]">
                <span className="font-medium">{fr("Mémoire sur", "Memory on")} {cible.nom}</span>
                <span className="flex-1" />
                <span className="text-muted-foreground tabular-nums">{octets(version?.total ?? memoire(voir))} / {octets(cible.budget.utilisable)}</span>
              </div>
              <div className="mt-2.5"><Jauge memoire={version?.total ?? memoire(voir)} budget={cible.budget.utilisable} /></div>
              {/* chaque façon possible de le faire tourner, la retenue en premier */}
              <div className="mt-3 space-y-1">
                {(voir.modes ?? []).slice().sort((a, b) => (b.vitesse ?? 0) - (a.vitesse ?? 0)).map((m) => (
                  <div key={m.mode} className={`flex items-center gap-2 text-[12.5px] ${m.mode === voir.mode?.mode ? "text-foreground" : "text-muted-foreground"}`}>
                    <span className="w-4">{m.mode === voir.mode?.mode ? <Check size={13} /> : null}</span>
                    <span className="flex-1">{fr(MODES[m.mode][0], MODES[m.mode][1])}{m.appareils > 1 ? fr(` sur ${m.appareils} appareils`, ` on ${m.appareils} devices`) : ""}</span>
                    <span className="tabular-nums text-muted-foreground">{m.quant} · {octets(m.memoire)}</span>
                    <span className="w-20 text-right tabular-nums">≈ {vitesse(m.vitesse)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-px px-5 pt-4">
              {[
                [fr("Version", "Version"), version === null ? "…" : version.format ?? "—"],
                [fr("Taille", "Size"), voir.nb_param ? `${milliards(voir.nb_param)}${actifs(voir) ? ` · ${actifs(voir)} B ${fr("actifs", "active")}` : ""}` : "—"],
                [fr("Contexte", "Context"), voir.contexte ? kilo(voir.contexte) : "—"],
              ].map(([t, v]) => (
                <div key={t} className="px-1 py-1.5">
                  <div className="text-[11.5px] text-muted-foreground">{t}</div>
                  <div className="mt-0.5 text-[14px] font-medium tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <div className="mt-5 flex items-center gap-2 border-t-[0.5px] border-border px-5 py-3.5">
              <a href={`/modeles/fiche?depot=${encodeURIComponent(voir.depot)}`} onClick={(e) => lien(e, `/modeles/fiche?depot=${encodeURIComponent(voir.depot)}`)}
                className="rounded-lg px-2.5 py-1.5 text-[13px] !text-foreground-secondary !no-underline hover:bg-accent">{fr("Voir la fiche complète", "Full page")}</a>
              <span className="flex-1" />
              {api_ ? (
                <button type="button" onClick={() => telechargerApi(voir.depot)}
                  className="flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-3.5 text-[13.5px] font-medium text-white hover:opacity-90 dark:text-zinc-900">
                  <Download size={15} /> {fr(`Télécharger sur ${api_.nom}`, `Download to ${api_.nom}`)}
                </button>
              ) : <a href={`/modeles/optimiser?depot=${encodeURIComponent(voir.depot)}&appareil=${encodeURIComponent(cible.id)}`}
                onClick={(e) => lien(e, `/modeles/optimiser?depot=${encodeURIComponent(voir.depot)}&appareil=${encodeURIComponent(cible.id)}`)}
                className="flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-3.5 text-[13.5px] font-medium !text-white !no-underline hover:opacity-90 dark:!text-zinc-900">
                <SlidersHorizontal size={15} /> {fr("Choisir la version et télécharger", "Choose version and download")}
              </a>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
