// Fiche d'un modèle : présentation complète depuis Hugging Face (description dans la langue de l'interface, images,
// tableaux), schéma des couches lu dans config.json, ce qu'il donne sur chaque appareil, fiche technique et versions.
import { ArrowLeft, Boxes, Brain, Code2, Combine, ExternalLink, Eye, Languages, Loader2, Minimize2, PanelLeftDashed, ScrollText, SlidersHorizontal, Waves, Wrench } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, useEtat } from "../api";
import { IconeEdge, IconeGroupe } from "../components/IconeEdge";
import { LogoDepot } from "../components/LogoDepot";
import { langueActuelle, useLangue } from "../i18n";
import { compact, entier, lien, octets, vitesse } from "../outils";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
const pgcd = (a: number, b: number): number => (b ? pgcd(b, a % b) : a);
const ratio = (a: number, b: number) => { const d = pgcd(a, b) || 1; return `${a / d}:${b / d}`; };
// alertes GitHub (« > [!Note] ») : le titre en gras plutôt que la balise brute
const nettoyer = (t: string) => t.replace(/^(>\s*)\[!([\p{L}]+)\][ \t]*$/gmu, "$1**$2**");

type Cible = { id: string; nom: string; groupe: boolean; budget: { utilisable: number } };
type Mode = { mode: string; vitesse: number | null; appareils: number; quant?: string; memoire?: number };

const TECH: Record<string, { I: typeof Brain; nom: [string, string] }> = {
  gqa: { I: Combine, nom: ["Grouped-Query Attention", "Grouped-Query Attention"] },
  moe: { I: Boxes, nom: ["Mixture of Experts", "Mixture of Experts"] },
  hybride: { I: Waves, nom: ["Hybrid (linear attention / SSM)", "Hybrid (linear attention / SSM)"] },
  mla: { I: Minimize2, nom: ["Multi-head Latent Attention", "Multi-head Latent Attention"] },
  swa: { I: PanelLeftDashed, nom: ["Sliding Window Attention", "Sliding Window Attention"] },
};
const CAPA: Record<string, { I: typeof Brain; nom: [string, string] }> = {
  vision: { I: Eye, nom: ["Vision", "Vision"] }, raisonnement: { I: Brain, nom: ["Raisonnement", "Reasoning"] },
  outils: { I: Wrench, nom: ["Outils", "Tools"] }, code: { I: Code2, nom: ["Code", "Code"] }, contexte_long: { I: ScrollText, nom: ["Contexte long", "Long context"] },
};
const MODES: Record<string, [string, string]> = { memoire: ["en mémoire", "in memory"], equilibrage: ["équilibré", "balanced"], decoupage: ["découpé", "split"], streaming: ["streaming disque", "disk streaming"] };
const LICENCES: Record<string, string> = { "apache-2.0": "Apache 2.0", mit: "MIT", "llama3.1": "Llama 3.1", "llama3.2": "Llama 3.2", "llama3.3": "Llama 3.3", gemma: "Gemma", other: fr("Autre", "Other") };

// noms et teintes des types de couche (gris seulement : plus foncé = plus de mémoire par token)
const TYPES_COUCHE: Record<string, { nom: string; teinte: string; aide: string }> = {
  full_attention: { nom: "Full attention", teinte: "bg-foreground/75", aide: "KV cache sur tout le contexte" },
  sliding_attention: { nom: "Sliding window attention", teinte: "bg-foreground/40", aide: "KV cache limité à la fenêtre" },
  linear_attention: { nom: "Linear attention", teinte: "bg-foreground/15", aide: "état de taille fixe, pas de KV cache" },
  ssm: { nom: "SSM (Mamba)", teinte: "bg-foreground/15", aide: "état de taille fixe, pas de KV cache" },
  conv: { nom: "Short convolution", teinte: "bg-foreground/10", aide: "convolution courte, pas de KV cache" },
};

function Bloc({ titre, aide, children, droite }: { titre: string; aide?: ReactNode; children: ReactNode; droite?: ReactNode }) {
  return (
    <section className="rounded-2xl border-[0.5px] border-border bg-background p-[18px]">
      <div className="flex items-baseline gap-2"><h3 style={{ margin: 0 }} className="text-[14.5px] font-semibold">{titre}</h3><span className="flex-1" />{droite}</div>
      {aide && <p style={{ margin: "4px 0 14px" }} className="text-[12.5px] leading-5 text-muted-foreground">{aide}</p>}
      {children}
    </section>
  );
}

// un fait : libellé au-dessus, valeur dessous (plus lisible que deux colonnes alignées aux bords)
function Fait({ k, v }: { k: string; v: ReactNode }) {
  if (v == null || v === "" || v === "–") return null;
  return (
    <div className="min-w-0">
      <div className="text-[11.5px] text-muted-foreground">{k}</div>
      <div className="mt-0.5 break-words text-[13.5px] font-medium tabular-nums leading-5">{v}</div>
    </div>
  );
}

export function FicheModele({ depot }: { depot: string }) {
  useLangue();
  const langue = langueActuelle();
  const appareils = useEtat((e) => e.appareils);
  const [fiche, setFiche] = useState<any>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [desc, setDesc] = useState<{ texte?: string; source?: string; traduit?: boolean } | null>(null);
  const [hf, setHf] = useState<any>(null);
  const [cibles, setCibles] = useState<Cible[]>([]);
  const [modes, setModes] = useState<Record<string, Mode | null>>({});
  const [toutes, setToutes] = useState(false);

  const [trad, setTrad] = useState<any>(null);
  const [original, setOriginal] = useState(false);
  const vue = trad && !original ? trad : desc;
  useEffect(() => {
    setFiche(null); setErreur(null); setDesc(null);
    api<any>(`/api/catalogue/fiche?depot=${encodeURIComponent(depot)}`).then(setFiche, (e) => setErreur(e.message));
    setHf(null);
    api<any>(`/api/catalogue/hf?depot=${encodeURIComponent(depot)}`).then(setHf, () => setHf({}));
    api<Cible[]>("/api/guide/appareils").then(setCibles, () => {});
  }, [depot]);
  useEffect(() => {
    // L'original anglais s'affiche tout de suite ; la traduction arrive ensuite et remplace le texte en fondu.
    let vivant = true;
    setDesc(null); setTrad(null); setOriginal(false);
    api<any>(`/api/catalogue/description?${new URLSearchParams({ depot, langue: "en" })}`).then((d) => vivant && setDesc(d), () => vivant && setDesc({}));
    if (langue !== "en") api<any>(`/api/catalogue/description?${new URLSearchParams({ depot, langue })}`).then((d) => vivant && d?.traduit && setTrad(d), () => {});
    return () => { vivant = false; };
  }, [depot, langue]);
  useEffect(() => {
    for (const c of cibles)
      api<{ conseille: Mode | null }>(`/api/regler/modes?${new URLSearchParams({ depot, pour: c.id })}`).then((r) => setModes((m) => ({ ...m, [c.id]: r.conseille })), () => {});
  }, [cibles, depot]);

  const nom = (depot.split("/")[1] ?? depot).replace(/-GGUF$/i, "");
  const a = fiche?.architecture ?? {};
  const base = fiche?.base as string | undefined;
  const editeur = base?.split("/")[0];
  // types de couche lus dans config.json par le serveur ; sans config qui le dit, on ne devine pas (pas de schéma)
  const couches: string[] = fiche?.config?.couches ?? (a.num_layers && !a.sliding_window ? Array(a.num_layers - (a.couches_mtp ?? 0)).fill("full_attention") : []);
  const compte = (t: string) => couches.filter((c) => c === t).length;
  const nbFull = compte("full_attention"), nbGlissant = compte("sliding_attention");
  const nbAttention = nbFull + nbGlissant;
  const fenetre: number | undefined = fiche?.config?.fenetre ?? a.sliding_window;
  const kvCouche = a.num_kv_heads && a.head_dim ? 2 * a.num_kv_heads * (a.head_dim + (a.head_dim_v ?? a.head_dim)) : null;
  // octets de KV cache pour n tokens : couches full × n, couches sliding × min(n, fenêtre), les autres n'en ont pas
  const kvPour = (n: number) => kvCouche ? kvCouche * (nbFull * n + nbGlissant * Math.min(n, fenetre ?? n)) : null;
  const kvToken = kvCouche ? kvCouche * nbAttention : null;
  const hybride = couches.some((c) => c !== "full_attention" && c !== "sliding_attention");
  const regler = `/modeles/optimiser?depot=${encodeURIComponent(depot)}&etape=telecharger`;
  const techniques: string[] = fiche?.techniques ?? [];
  const capacites: string[] = fiche?.capacites ?? (fiche?.vision ? ["vision"] : []);
  const versions: any[] = [...(fiche?.versions ?? [])].sort((x, y) => x.taille_octets - y.taille_octets);
  const plusGrande = Math.max(1, ...versions.map((v) => v.taille_octets));
  const montrees = toutes ? versions : versions.filter((v) => /^(Q[2-8]_K_M|Q[48]_0|Q6_K|IQ4_XS|BF16|F16|UD-IQ2_M)$/.test(v.format)).slice(0, 8);

  return (
    <div className="h-full overflow-auto" data-testid="fiche-modele">
      {/* en-tête */}
      <header className="border-b-[0.5px] border-border px-10 pb-6 pt-5" style={{ background: "radial-gradient(900px 240px at 12% 0%, color-mix(in srgb, var(--foreground) 6%, transparent), transparent 70%)" }}>
        <a href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")} className="inline-flex items-center gap-1.5 text-[13px] !text-foreground-secondary !no-underline hover:!text-foreground">
          <ArrowLeft size={14} /> {fr("Ajouter un modèle", "Add a model")}
        </a>
        <div className="mt-4 flex items-center gap-[18px]">
          <span className="shrink-0 rounded-[20px] shadow-[0_8px_24px_rgba(0,0,0,.08)]"><LogoDepot depot={depot} editeur={editeur} taille={72} /></span>
          <div className="min-w-0 flex-1">
            <h1 style={{ margin: 0 }} className="truncate text-[28px] font-semibold tracking-[-0.01em]">{nom}</h1>
            <div className="mt-1 truncate text-[13px] text-muted-foreground">
              {[editeur ?? fiche?.auteur, depot, fiche?.licence && (LICENCES[fiche.licence] ?? fiche.licence), fiche?.telechargements != null && fr(`${compact(fiche.telechargements)} téléchargements`, `${compact(fiche.telechargements)} downloads`), fiche?.likes != null && fr(`${compact(fiche.likes)} j'aime`, `${compact(fiche.likes)} likes`)].filter(Boolean).join(" · ")}
            </div>
          </div>
          <a href={`https://huggingface.co/${depot}`} target="_blank" rel="noreferrer" className="flex h-[38px] items-center gap-1.5 rounded-[11px] border-[0.5px] border-border bg-background px-3.5 text-[13px] !text-foreground !no-underline hover:bg-foreground/[0.04]">
            Hugging Face <ExternalLink size={13} />
          </a>
          <a href={regler} onClick={(e) => lien(e, regler)} className="flex h-[38px] items-center gap-1.5 rounded-[11px] bg-foreground px-4 text-[13px] font-medium !text-white !no-underline hover:opacity-90 dark:!text-zinc-900">
            <SlidersHorizontal size={14} /> {fr("Choisir la version et télécharger", "Choose version and download")}
          </a>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {techniques.filter((t) => TECH[t]).map((t) => {
            const { I, nom: n } = TECH[t];
            const detail = t === "gqa" && a.num_heads && a.num_kv_heads ? `${a.num_heads} Q / ${a.num_kv_heads} KV` : t === "hybride" && hybride ? ratio(couches.length - nbAttention, nbAttention) : t === "swa" && a.sliding_window ? entier(a.sliding_window) : "";
            return <span key={t} className="flex h-7 items-center gap-1.5 rounded-lg border-[0.5px] border-border bg-background px-2.5 text-[12.5px]"><I size={13} /><b className="font-semibold">{fr(n[0], n[1])}</b>{detail && <span className="text-muted-foreground">{detail}</span>}</span>;
          })}
          {fiche?.config?.mtp && <span className="flex h-7 items-center gap-1.5 rounded-lg border-[0.5px] border-border bg-background px-2.5 text-[12.5px]"><b className="font-semibold">MTP</b><span className="text-muted-foreground">{fr("multi-token", "multi-token")}</span></span>}
          {capacites.filter((c) => CAPA[c] && !(c === "contexte_long" && a.context_max)).map((c) => { const { I, nom: n } = CAPA[c]; return <span key={c} className="flex h-7 items-center gap-1.5 rounded-lg bg-foreground/[0.05] px-2.5 text-[12.5px] text-foreground-secondary"><I size={13} />{fr(n[0], n[1])}</span>; })}
          {a.context_max ? <span className="flex h-7 items-center rounded-lg bg-foreground/[0.05] px-2.5 text-[12.5px] text-foreground-secondary">Context {Math.round(a.context_max / 1024)}K</span> : null}
        </div>
      </header>

      {erreur && <div className="px-10 py-6 text-[13px] text-muted-foreground">{erreur}</div>}

      <div className="grid grid-cols-[minmax(0,1fr)_380px] gap-6 px-10 py-6">
        <div className="flex min-w-0 flex-col gap-6">
          {/* sur vos appareils */}
          <div>
            <h3 style={{ margin: 0 }} className="text-[14.5px] font-semibold">{fr("Sur vos appareils", "On your devices")}</h3>
            <p style={{ margin: "4px 0 12px" }} className="text-[12.5px] text-muted-foreground">{fr("Meilleure version pour chacun, mémoire prise et vitesse attendue.", "Best version for each, memory used and expected speed.")}</p>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
              {cibles.map((c) => {
                const m = modes[c.id];
                const part = m?.memoire ? m.memoire / c.budget.utilisable : 0;
                const en = appareils[c.id]?.en_ligne;
                return (
                  <a key={c.id} href={`${regler}&appareil=${encodeURIComponent(c.id)}`} onClick={(e) => lien(e, `${regler}&appareil=${encodeURIComponent(c.id)}`)}
                    className="rounded-2xl border-[0.5px] border-border bg-background p-3.5 !text-foreground !no-underline hover:bg-foreground/[0.025]">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-10 place-items-center rounded-[11px] bg-foreground/[0.06] text-foreground-secondary">{c.groupe ? <IconeGroupe taille={24} /> : <IconeEdge taille={22} />}</span>
                      <span className="min-w-0 leading-tight">
                        <span className="flex items-center gap-1.5 font-semibold">{c.nom}{!c.groupe && <span className={`size-1.5 rounded-full bg-foreground ${en ? "opacity-70" : "opacity-20"}`} />}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">{m ? `${m.quant} · ${fr(MODES[m.mode]?.[0] ?? m.mode, MODES[m.mode]?.[1] ?? m.mode)}${m.appareils > 1 ? ` ${fr("sur", "on")} ${m.appareils}` : ""}` : m === null ? fr("ne tourne pas", "does not run") : "…"}</span>
                      </span>
                    </div>
                    <div className="mt-3 text-[24px] font-semibold tabular-nums">{m?.vitesse ? (() => { const [n, u] = vitesse(m.vitesse).split(/\s(?=\S+$)/); return <>≈ {n} <span className="text-[12px] font-medium text-muted-foreground">{u}</span></>; })() : "—"}</div>
                    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-foreground/10">
                      <div className="h-full bg-foreground/45" style={{ width: `${Math.min(100, part * 100) / Math.max(1, part)}%` }} />
                      {part > 1 && <div className="jauge-depasse h-full" style={{ width: `${(1 - 1 / part) * 100}%` }} />}
                    </div>
                    <div className="mt-1.5 text-[11.5px] tabular-nums text-muted-foreground">{m?.memoire ? `${octets(m.memoire)} / ${octets(c.budget.utilisable)}` : " "}</div>
                  </a>
                );
              })}
            </div>
          </div>

          {/* description complète */}
          <Bloc titre={fr("Présentation", "Overview")} droite={vue?.source && <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
            {langue !== "en" && (trad
              ? <button type="button" onClick={() => setOriginal(!original)} className="trad-prete flex h-6 items-center gap-1.5 rounded-full border-[0.5px] border-border px-2.5 text-[11.5px] hover:bg-foreground/[0.05] hover:text-foreground">
                  <Languages size={12} />{original ? fr("Traduction prête · Afficher en français", "Translation ready · Show") : fr("Traduit · Voir l'original", "Translated · Show original")}</button>
              : desc && <span className="flex items-center gap-1.5 text-[11.5px]"><Loader2 size={12} className="animate-spin" />{fr("Traduction en cours", "Translating")}</span>)}
            <span>{fr("Source ", "Source ")}<a href={`https://huggingface.co/${vue.source}`} target="_blank" rel="noreferrer">{vue.source}</a></span></span>}>
            {desc === null ? <div className="py-8 text-center text-[13px] text-muted-foreground">{fr("Chargement de la description…", "Loading…")}</div>
              : vue.texte ? <div key={vue === trad ? "fr" : "en"} className="fiche-md fondu"><Markdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{nettoyer(vue.texte)}</Markdown></div>
              : <div className="py-6 text-[13px] text-muted-foreground">{fr("Pas de description sur Hugging Face.", "No description on Hugging Face.")}</div>}
          </Bloc>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {couches.length > 0 && (
            <Bloc titre="Architecture" aide={fr(`${couches.length} couches, lues dans config.json.`, `${couches.length} layers, read from config.json.`)}>
              <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${Math.min(16, couches.length)}, 1fr)` }}>
                {couches.map((c, i) => <i key={i} title={`${i + 1} · ${TYPES_COUCHE[c]?.nom ?? c}`} className={`h-[22px] rounded-[4px] ${TYPES_COUCHE[c]?.teinte ?? "bg-foreground/10"}`} />)}
              </div>
              <div className="mt-2.5 flex flex-wrap gap-3.5 text-[11.5px] text-muted-foreground">
                {[...new Set(couches)].map((c) => (
                  <span key={c} className="flex items-center gap-1.5" title={TYPES_COUCHE[c]?.aide}>
                    <i className={`size-2.5 rounded-[3px] ${TYPES_COUCHE[c]?.teinte ?? "bg-foreground/10"}`} />
                    {TYPES_COUCHE[c]?.nom ?? c} ({compte(c)}){c === "sliding_attention" && fenetre ? ` · ${entier(fenetre)} tokens` : ""}
                  </span>
                ))}
              </div>
              {kvToken ? (
                <div className="mt-3.5 grid grid-cols-3 gap-3 border-t-[0.5px] border-border pt-3">
                  <Fait k="KV cache / token" v={octets(kvToken)} />
                  <Fait k="KV cache @ 32K" v={octets(kvPour(32768)!)} />
                  {(hybride || nbGlissant > 0) && <Fait k={fr("Si tout était full", "If all full")} v={octets(kvCouche! * couches.length * 32768)} />}
                </div>
              ) : null}
            </Bloc>
          )}

          <Bloc titre={fr("Fiche technique", "Specs")}>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
              <Fait k={fr("Paramètres", "Parameters")} v={a.nb_param ? `${(a.nb_param / 1e9).toFixed(1).replace(".", fr(",", "."))} B` : null} />
              <Fait k={fr("Couches", "Layers")} v={a.num_layers && a.couches_mtp ? `${a.num_layers - a.couches_mtp} + ${a.couches_mtp} MTP` : a.num_layers} />
              <Fait k="Attention heads" v={a.num_heads ? `${a.num_heads} Q · ${a.num_kv_heads} KV` : null} />
              <Fait k="Head dim" v={a.head_dim} />
              <Fait k="Hidden size" v={a.embedding ? entier(a.embedding) : null} />
              <Fait k="FFN" v={a.ffn ? entier(a.ffn) : null} />
              <Fait k="Experts (actifs / total)" v={a.experts ? `${a.experts_actifs} / ${a.experts}` : null} />
              <Fait k="Vocab size" v={a.vocab ? entier(a.vocab) : null} />
              <Fait k="Context length" v={a.context_max ? `${entier(a.context_max)} tokens` : null} />
              <Fait k="Sliding window" v={a.sliding_window ? entier(a.sliding_window) : null} />
              <Fait k="Architecture" v={fiche?.config?.type ?? a.architecture} />
            </div>
          </Bloc>

          <BlocHf fiche={fiche} hf={hf} base={base} depot={depot} langue={langue} />

          <Bloc titre={fr("Versions", "Versions")} aide={fr(`${versions.length} versions · taille du fichier`, `${versions.length} versions · file size`)}>
            {montrees.map((v) => (
              <div key={v.format} className="grid grid-cols-[92px_1fr_56px] items-center gap-2.5 py-[5px] text-[13px] tabular-nums">
                <span className={fiche?.stock?.[v.format] ? "font-semibold" : ""}>{v.format}</span>
                <span className="h-1.5 rounded-full bg-foreground/[0.07]"><span className={`block h-full rounded-full ${fiche?.stock?.[v.format] ? "bg-foreground/70" : "bg-foreground/30"}`} style={{ width: `${(v.taille_octets / plusGrande) * 100}%` }} /></span>
                <span className="text-right text-muted-foreground">{octets(v.taille_octets)}</span>
              </div>
            ))}
            {versions.length > montrees.length || toutes ? <button type="button" onClick={() => setToutes(!toutes)} className="mt-2 text-[12.5px] text-muted-foreground hover:text-foreground">{toutes ? fr("Moins de versions", "Fewer versions") : fr(`Voir les ${versions.length} versions`, `See all ${versions.length} versions`)}</button> : null}
            {fiche?.stock && Object.keys(fiche.stock).length > 0 && <p style={{ margin: "8px 0 0" }} className="text-[12px] text-muted-foreground">{fr("En gras : déjà sur le PC.", "Bold: already on the PC.")}</p>}
          </Bloc>
        </div>
      </div>
    </div>
  );
}

// Bloc « Hugging Face » : ce que montre la page du modèle, pour le dépôt GGUF et pour le modèle d'origine.
function BlocHf({ fiche, hf, base, depot, langue }: { fiche: any; hf: any; base?: string; depot: string; langue: string }) {
  const o = hf?.base ?? hf?.depot ?? {};
  const g = hf?.depot ?? {};
  const date = (d?: string) => (d ? new Date(d).toLocaleDateString(langue, { day: "numeric", month: "short", year: "numeric" }) : null);
  const racine = base ?? depot;
  const lienHf = (chemin: string, texte: string) => <a href={`https://huggingface.co/${chemin}`} target="_blank" rel="noreferrer" className="truncate">{texte}</a>;
  const precision = o.precision ? Object.entries(o.precision as Record<string, number>).sort((x, y) => y[1] - x[1]).map(([k]) => k).join(" · ") : null;
  const arbre = hf?.arbre ?? {};
  const branches = ([["finetunes", "Finetunes", "finetune"], ["quantifications", "Quantizations", "quantized"], ["adapters", "Adapters", "adapter"], ["merges", "Merges", "merge"]] as const).filter(([k]) => arbre[k]);
  const Liste = ({ titre, items, lien }: { titre: string; items: string[]; lien: (x: string) => string }) => items?.length ? (
    <div className="mt-4">
      <div className="mb-1.5 text-[11.5px] text-muted-foreground">{titre}</div>
      <div className="flex flex-wrap gap-1">{items.map((x) => <a key={x} href={lien(x)} target="_blank" rel="noreferrer" className="max-w-full truncate rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[11.5px] !text-foreground-secondary !no-underline hover:!text-foreground">{x}</a>)}</div>
    </div>) : null;
  return (
    <Bloc titre="Hugging Face" aide={hf === null ? fr("Lecture de la page…", "Reading the page…") : undefined}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
        <Fait k="Base model" v={base && lienHf(base, base)} />
        <Fait k={fr("Publié par", "Published by")} v={o.auteur ?? fiche?.auteur} />
        <Fait k="License" v={(o.licence ?? fiche?.licence) && (o.licence_lien ? <a href={o.licence_lien.startsWith("http") ? o.licence_lien : `https://huggingface.co/${racine}/blob/main/${o.licence_lien}`} target="_blank" rel="noreferrer">{o.licence_nom ?? LICENCES[o.licence] ?? o.licence}</a> : (LICENCES[o.licence ?? fiche.licence] ?? o.licence ?? fiche.licence))} />
        <Fait k="Pipeline" v={o.tache ?? fiche?.tache} />
        <Fait k="Library" v={o.bibliotheque} />
        <Fait k={fr("Poids d'origine", "Original weights")} v={o.parametres ? `${(o.parametres / 1e9).toFixed(2)} B${precision ? ` · ${precision}` : ""}` : null} />
        <Fait k={fr("Créé le", "Created")} v={date(o.cree)} />
        <Fait k={fr("Mis à jour", "Updated")} v={date(g.modifie ?? fiche?.modifie)} />
        <Fait k={fr("Téléchargements (30 j)", "Downloads (30 d)")} v={o.telechargements != null ? compact(o.telechargements) : null} />
        <Fait k={fr("Téléchargements (total)", "Downloads (all time)")} v={o.telechargements_total != null ? compact(o.telechargements_total) : null} />
        <Fait k="Likes" v={o.likes != null ? compact(o.likes) : null} />
        <Fait k="Trending score" v={o.tendance || null} />
        <Fait k={fr("Dépôt GGUF", "GGUF repo")} v={g.id && lienHf(g.id, fr(`${compact(g.telechargements ?? 0)} téléch. · ${compact(g.likes ?? 0)} likes`, `${compact(g.telechargements ?? 0)} dl · ${compact(g.likes ?? 0)} likes`))} />
        <Fait k={fr("Taille du dépôt", "Repo size")} v={g.stockage ? octets(g.stockage) : null} />
        <Fait k={fr("Langues", "Languages")} v={fiche?.langues?.length ? fiche.langues.join(", ") : null} />
        <Fait k="Commit" v={g.commit && lienHf(`${depot}/commits/main`, g.commit)} />
        <Fait k="Gated" v={o.protege || g.protege ? fr("Oui · licence à accepter", "Yes · accept license") : null} />
      </div>
      {branches.length > 0 && (
        <div className="mt-4">
          <div className="mb-1.5 text-[11.5px] text-muted-foreground">Model tree · {racine.split("/")[1]}</div>
          <div className="grid grid-cols-2 gap-1.5">{branches.map(([k, t, f]) => (
            <a key={k} href={`https://huggingface.co/models?other=base_model:${f}:${racine}`} target="_blank" rel="noreferrer" className="flex items-baseline justify-between rounded-lg bg-foreground/[0.04] px-2.5 py-1.5 text-[12.5px] !text-foreground !no-underline hover:bg-foreground/[0.07]">
              <span className="text-foreground-secondary">{t}</span><b className="font-semibold tabular-nums">{arbre[k] >= 1000 ? "1000+" : arbre[k]}</b></a>))}</div>
        </div>)}
      <Liste titre="Datasets" items={o.datasets ?? []} lien={(x) => `https://huggingface.co/datasets/${x}`} />
      <Liste titre="Papers" items={(o.arxiv ?? []).map((x: string) => `arXiv:${x}`)} lien={(x) => `https://arxiv.org/abs/${x.slice(6)}`} />
      <Liste titre={`Spaces${o.nb_spaces ? ` · ${o.nb_spaces}` : ""}`} items={o.spaces ?? []} lien={(x) => `https://huggingface.co/spaces/${x}`} />
      <Liste titre="Inference Providers" items={o.fournisseurs ?? []} lien={() => `https://huggingface.co/${racine}`} />
      <Liste titre="Tags" items={(fiche?.etiquettes ?? []).filter((t: string) => !/^(base_model|license|region|arxiv|dataset):/.test(t)).slice(0, 24)} lien={(x) => `https://huggingface.co/models?other=${encodeURIComponent(x)}`} />
    </Bloc>
  );
}
