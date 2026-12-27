// Page Régler d'un modèle, en trois étapes : Télécharger (appareil, façon de le faire tourner, version), Déployer
// (où le lancer, objectif, réglages du lancement), Tester (essai réel qui mesure la vitesse).
import { ArrowLeft, Check, FlaskConical, Play, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { LogoDepot } from "../components/LogoDepot";
import { api, toast, useEtat } from "../api";
import { langueActuelle, useLangue } from "../i18n";
import { lien, naviguer, octets, useRoute, vitesse } from "../outils";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

type Cible = { id: string; nom: string; groupe: boolean; budget: { utilisable: number } };
type Mode = { mode: "memoire" | "equilibrage" | "decoupage" | "streaming"; vitesse: number | null; appareils: number; quant?: string; memoire?: number };
type Option = { format: string; taille_octets: number; total: number; vitesse: number | null; perte_ppl: number | null; verdict: string; source: string };
type Resultat = { proposition: any; options: Option[]; budget: { utilisable: number }; streaming: any; raisons: { code: string }[] };

const MODES: Record<string, [string, string, string, string]> = {
  memoire: ["En mémoire", "In memory", "tout le modèle en RAM", "whole model in RAM"],
  equilibrage: ["Équilibrage", "Load balancing", "une copie par appareil", "one copy per device"],
  decoupage: ["Découpage par couches", "Layer split", "les couches réparties", "layers spread out"],
  streaming: ["Streaming disque", "Disk streaming", "poids relus sur le disque", "weights read from disk"],
};
const OBJECTIFS = [["equilibre", "Équilibré", "Balanced"], ["rapide", "Le plus rapide", "Fastest"], ["memoire", "Moins de mémoire", "Less memory"], ["energie", "Moins d'énergie", "Less energy"]];
const CONTEXTES = [2048, 4096, 8192, 16384, 32768];
const KV = [["f16", "F16"], ["q8_0", "Q8"], ["q4_0", "Q4"]];


// barre de qualité : la perte de précision mesurée (perplexité) ramenée sur 0 à 100 %
const qualite = (perte: number | null) => (perte == null ? null : Math.max(0.08, Math.min(1, 1 - Math.log10(1 + perte * 10) / 1.3)));

function Carte({ titre, aide, children }: { titre: string; aide?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4">
      <h3 style={{ margin: 0 }} className="text-[14px] font-semibold">{titre}</h3>
      {aide && <p style={{ margin: "3px 0 12px" }} className="text-[12.5px] text-muted-foreground">{aide}</p>}
      {children}
    </section>
  );
}

function Choix<T extends string | number>({ valeur, options, changer }: { valeur: T; options: [T, ReactNode, string?][]; changer: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([v, t, titre]) => (
        <button key={String(v)} type="button" title={titre} aria-pressed={v === valeur} onClick={() => changer(v)}
          className={`h-8 rounded-[9px] px-3 text-[13px] ${v === valeur ? "bg-foreground font-medium text-white dark:text-zinc-900" : "bg-foreground/[0.06] text-foreground-secondary hover:bg-foreground/10"}`}>{t}</button>
      ))}
    </div>
  );
}

function Jauge({ part }: { part: number }) {
  return (
    <div className="flex h-1.5 overflow-hidden rounded-full bg-foreground/10">
      <div className="h-full bg-foreground/45" style={{ width: `${Math.min(100, part * 100) / Math.max(1, part)}%` }} />
      {part > 1 && <div className="jauge-depasse h-full" style={{ width: `${(1 - 1 / part) * 100}%` }} />}
    </div>
  );
}

function Ligne({ k, v }: { k: string; v: ReactNode }) {
  return <div className="flex justify-between py-1.5 text-[13px] text-foreground-secondary"><span>{k}</span><span className="font-medium text-foreground tabular-nums">{v}</span></div>;
}

export function Regler() {
  useLangue();
  const { params } = useRoute();
  const depot = params.get("depot") ?? "";
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const nom = (depot.split("/")[1] ?? depot).replace(/-GGUF$/i, "");
  const telecharges = stock.filter((m) => m.depot === depot);
  const etape = params.get("etape") ?? (telecharges.length ? "deployer" : "telecharger");
  const aller = (cle: string, v: string) => { const u = new URLSearchParams(params); u.set(cle, v); naviguer(`/modeles/optimiser?${u}`, true); };

  const [cibles, setCibles] = useState<Cible[]>([]);
  useEffect(() => { api<Cible[]>("/api/guide/appareils").then(setCibles, () => {}); }, []);
  const pour = params.get("appareil") ?? "";
  const retour = params.get("discussion") ? `/discuter/${params.get("discussion")}` : "/modeles/rechercher";
  const cible = cibles.find((c) => c.id === pour) ?? cibles.find((c) => !c.groupe && appareils[c.id]?.en_ligne) ?? cibles[0];

  // fiche courte du modèle (taille, contexte, techniques) depuis la recherche
  const [infos, setInfos] = useState<any>(null);
  useEffect(() => {
    if (!depot) return;
    api<{ resultats: any[] }>(`/api/explorer?${new URLSearchParams({ q: depot.split("/")[1] ?? depot, vitesse_min: "0" })}`)
      .then((r) => setInfos(r.resultats.find((x) => x.depot === depot) ?? null), () => {});
  }, [depot]);

  return (
    <div className="h-full overflow-auto" data-testid="regler-page">
      <div className="mx-auto w-full max-w-[1240px] px-8 pb-12 pt-5">
        {/* retour là d'où l'on vient : la discussion ouverte, sinon la page précédente, sinon la recherche */}
        <a href={retour} onClick={(e) => { if (!params.get("discussion") && history.length > 1) { e.preventDefault(); history.back(); } else lien(e, retour); }}
          className="inline-flex items-center gap-1.5 text-[13px] !text-foreground-secondary !no-underline hover:!text-foreground">
          <ArrowLeft size={14} /> {params.get("discussion") ? fr("Retour à la discussion", "Back to the chat") : fr("Retour", "Back")}
        </a>
        <div className="mt-4 flex items-center gap-3.5">
          <LogoDepot depot={depot} taille={44} />
          <div className="min-w-0">
            <h1 style={{ margin: 0 }} className="truncate text-[21px] font-semibold">{nom || fr("Choisissez un modèle", "Pick a model")}</h1>
            <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
              {[depot, infos?.nb_param ? `${(infos.nb_param / 1e9).toFixed(1).replace(".", fr(",", "."))} B` : "", infos?.contexte ? `${Math.round(infos.contexte / 1024)}K ${fr("de contexte", "context")}` : "",
                ...(infos?.techniques ?? []).map((t: string) => ({ gqa: "GQA", moe: "MoE", hybride: "Hybrid", mla: "MLA", swa: "SWA" } as any)[t])].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>

        {/* étapes */}
        <div className="mt-5 flex gap-2">
          {[["telecharger", fr("Télécharger", "Download")], ["deployer", fr("Déployer", "Deploy")], ["tester", fr("Tester", "Test")]].map(([k, t], i) => {
            const fait = k === "telecharger" && telecharges.length > 0 && etape !== "telecharger";
            const actif = k === etape;
            return (
              <button key={k} type="button" onClick={() => aller("etape", k)} disabled={k !== "telecharger" && !telecharges.length}
                className={`flex h-8 items-center gap-2 rounded-[10px] px-3 text-[13px] disabled:opacity-40 ${actif ? "bg-foreground text-white dark:text-zinc-900" : "bg-foreground/[0.05] text-foreground-secondary hover:bg-foreground/10"}`}>
                <span className={`grid size-[18px] place-items-center rounded-full text-[11px] ${actif ? "bg-white/20 dark:bg-black/15" : "bg-foreground/10"}`}>{fait ? <Check size={11} /> : i + 1}</span>
                {fait ? fr("Téléchargé", "Downloaded") : t}
              </button>
            );
          })}
        </div>

        {etape === "telecharger" && cible && <Telecharger depot={depot} cible={cible} cibles={cibles} changer={(id) => aller("appareil", id)} fini={() => aller("etape", "deployer")} />}
        {etape === "deployer" && <Deployer depot={depot} telecharges={telecharges} appareilDemande={pour} versionDemandee={params.get("format") ?? ""} discussion={params.get("discussion") ?? ""} />}
        {etape === "tester" && <Tester depot={depot} />}
      </div>
    </div>
  );
}

// --- étape 1 : quoi télécharger -------------------------------------------------------------------------------------
function Telecharger({ depot, cible, cibles, changer, fini }: { depot: string; cible: Cible; cibles: Cible[]; changer: (id: string) => void; fini: () => void }) {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const [modes, setModes] = useState<{ modes: Mode[]; conseille: Mode | null } | null>(null);
  const [mode, setMode] = useState("");
  const [res, setRes] = useState<Resultat | null>(null);
  const [format, setFormat] = useState("");
  const [tache, setTache] = useState<string | null>(null);
  useEffect(() => {
    setModes(null); setMode(""); setRes(null); setFormat("");
    if (!depot) return;      // page ouverte sans modèle choisi : rien à demander au serveur
    api<{ modes: Mode[]; conseille: Mode | null }>(`/api/regler/modes?${new URLSearchParams({ depot, pour: cible.id })}`).then(setModes, () => setModes({ modes: [], conseille: null }));
    api<Resultat[]>("/api/optimiser", { corps: { depot, appareil: cible.id, objectif: "equilibre", contexte: 4096 } }).then((r) => setRes(r[0] ?? null), () => setRes(null));
  }, [depot, cible.id]);
  const choisi = modes?.modes.find((m) => m.mode === mode) ?? modes?.conseille ?? null;
  const streaming = choisi?.mode === "streaming";
  const conseille = streaming ? res?.streaming?.format : res?.proposition?.format;
  const fmt = format || conseille || "";
  const opt = res?.options.find((o) => o.format === fmt);
  const memoire = streaming ? res?.streaming?.taille_octets ?? opt?.total : opt?.total;
  const v = streaming ? res?.streaming?.tokens_s ?? choisi?.vitesse : opt?.vitesse ?? choisi?.vitesse;
  const t = tache ? taches[tache] : null;
  useEffect(() => {
    if (t?.etat === "termine") { setTache(null); toast(fr("Modèle téléchargé sur le PC", "Model downloaded to the PC")); fini(); }
    else if (t?.etat === "erreur") { setTache(null); toast(t.message ?? "Erreur", "erreur"); }
  }, [t?.etat]);

  async function telecharger() {
    try {
      const r = await api<{ tache?: string }>("/api/stock/preparer", { corps: { depot, format: fmt } });
      if (r.tache) setTache(r.tache); else fini();
    } catch (e: any) { toast(e.message, "erreur"); }
  }

  return (
    <div className="mt-5 grid grid-cols-[1fr_340px] gap-5">
      <div className="flex flex-col gap-4">
        <Carte titre={fr("Pour quel appareil", "For which device")} aide={fr("La version proposée dépend de sa mémoire et de son disque.", "The suggested version depends on its memory and disk.")}>
          <Choix valeur={cible.id} changer={changer} options={cibles.map((c) => [c.id,
            <span className="flex items-center gap-1.5">{!c.groupe && <span className={`size-1.5 rounded-full ${appareils[c.id]?.en_ligne ? "bg-current" : "bg-current opacity-30"}`} />}{c.nom} <span className="opacity-60">· {c.groupe ? fr("groupe", "group") : octets(c.budget.utilisable)}</span></span>])} />
          <h3 style={{ margin: "18px 0 0" }} className="text-[14px] font-semibold">{fr("Façon de le faire tourner", "How to run it")}</h3>
          <p style={{ margin: "3px 0 12px" }} className="text-[12.5px] text-muted-foreground">{fr(`Calculé pour ${cible.nom}. La plus rapide est choisie d'office.`, `Computed for ${cible.nom}. The fastest is picked by default.`)}</p>
          {modes === null ? <div className="text-[13px] text-muted-foreground">…</div> : (
            <div className="grid grid-cols-2 gap-2">
              {(cible.groupe ? ["equilibrage", "decoupage", "streaming"] : ["memoire", "streaming"]).map((k) => {
                const m = modes.modes.find((x) => x.mode === k);
                const on = choisi?.mode === k;
                return (
                  <button key={k} type="button" disabled={!m} onClick={() => { setMode(k); setFormat(""); }}
                    className={`rounded-xl border-[0.5px] px-3 py-2.5 text-left text-[13px] disabled:cursor-default ${on ? "border-foreground shadow-[0_0_0_0.5px_var(--foreground)]" : "border-border hover:bg-foreground/[0.03]"} ${m ? "" : "opacity-50"}`}>
                    <span className="block font-medium">{fr(MODES[k][0], MODES[k][1])}</span>
                    <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                      {m ? `${fr(MODES[k][2], MODES[k][3])}${m.appareils > 1 ? fr(` · ${m.appareils} appareils`, ` · ${m.appareils} devices`) : ""} · ≈ ${vitesse(on && v ? v : m.vitesse)}`
                        : k === "streaming" ? fr("inutile ici : il tient en mémoire", "not needed: it fits in memory") : fr("ne tient pas", "does not fit")}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Carte>

        <Carte titre={fr("Version (quantification)", "Version (quantization)")} aide={fr(`Plus la version est compacte, plus elle va vite et moins elle est précise. Grisé : ne tient pas sur ${cible.nom}${streaming ? " (le streaming les rend possibles)" : ""}.`, `More compact runs faster but is less precise. Greyed: does not fit ${cible.nom}.`)}>
          {res === null ? <div className="text-[13px] text-muted-foreground">…</div> : (
            <table className="w-full border-collapse text-[13px] tabular-nums">
              <thead><tr className="text-left text-[11.5px] text-muted-foreground">
                {[fr("Version", "Version"), fr("Fichier", "File"), fr(`Mémoire sur ${cible.nom}`, `Memory on ${cible.nom}`), fr("Vitesse", "Speed"), fr("Qualité", "Quality"), ""].map((h) => <th key={h} className="px-2 pb-2 font-medium">{h}</th>)}
              </tr></thead>
              <tbody>
                {res.options.map((o) => {
                  const on = o.format === fmt;
                  const tient = o.verdict !== "trop_gros" || streaming;
                  const q = qualite(o.perte_ppl);
                  return (
                    <tr key={o.format} onClick={() => tient && setFormat(o.format)}
                      className={`border-t-[0.5px] border-border ${tient ? "cursor-pointer hover:bg-foreground/[0.03]" : "opacity-40"} ${on ? "bg-foreground/[0.06]" : ""}`}>
                      <td className={`px-2 py-2 ${on ? "font-semibold" : ""}`}>{o.format}</td>
                      <td className="px-2 py-2">{octets(o.taille_octets)}</td>
                      <td className="px-2 py-2">{octets(o.total)}</td>
                      <td className="px-2 py-2">{o.vitesse ? `≈ ${vitesse(o.vitesse)}` : "—"}</td>
                      <td className="px-2 py-2">{q == null ? <span className="text-muted-foreground">—</span> : <span className="inline-block h-[5px] w-16 overflow-hidden rounded-full bg-foreground/10 align-middle"><span className="block h-full rounded-full bg-foreground/50" style={{ width: `${q * 100}%` }} /></span>}</td>
                      <td className="px-2 py-2 text-[12px] text-foreground-secondary">{o.format === conseille ? fr("Conseillé", "Suggested") : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Carte>
      </div>

      <aside className="self-start rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4">
        <h3 style={{ margin: "0 0 8px" }} className="text-[14px] font-semibold">{fr("Récapitulatif", "Summary")}</h3>
        <Ligne k={fr("Version", "Version")} v={fmt || "—"} />
        <Ligne k={fr("Appareil", "Device")} v={cible.nom} />
        <Ligne k={fr("Façon", "Mode")} v={choisi ? fr(MODES[choisi.mode][0], MODES[choisi.mode][1]) : "—"} />
        {memoire ? <div className="my-2"><Jauge part={memoire / cible.budget.utilisable} /></div> : null}
        <Ligne k={fr("Mémoire", "Memory")} v={memoire ? `${octets(memoire)} / ${octets(cible.budget.utilisable)}` : "—"} />
        <Ligne k={fr("Vitesse attendue", "Expected speed")} v={v ? `≈ ${vitesse(v)}` : "—"} />
        <Ligne k={fr("Téléchargement", "Download")} v={opt ? fr(`${octets(opt.taille_octets)} sur le PC`, `${octets(opt.taille_octets)} to the PC`) : "—"} />
        {t ? (
          <div className="mt-3.5">
            <div className="flex justify-between text-[12.5px] text-foreground-secondary"><span>{fr("Téléchargement…", "Downloading…")}</span><span className="tabular-nums">{Math.round(t.progression * 100)} %</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/10"><div className="h-full bg-foreground/60" style={{ width: `${Math.max(3, t.progression * 100)}%` }} /></div>
          </div>
        ) : (
          <button type="button" disabled={!fmt} onClick={telecharger}
            className="mt-3.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-foreground text-[13.5px] font-medium text-white hover:opacity-90 disabled:opacity-40 dark:text-zinc-900">
            {fr("Télécharger sur le PC", "Download to the PC")}
          </button>
        )}
        <p style={{ margin: "10px 0 0" }} className="text-[12px] leading-5 text-muted-foreground">{fr(`Ensuite : l'étape « Déployer » règle le contexte, le cache et le GPU, puis lance le modèle sur ${cible.nom}.`, `Next: "Deploy" sets context, cache and GPU, then runs the model on ${cible.nom}.`)}</p>
      </aside>
    </div>
  );
}

// --- étape 2 : où et comment le lancer --------------------------------------------------------------------------------
function Deployer({ depot, telecharges, appareilDemande, versionDemandee, discussion }: { depot: string; telecharges: { id: string; format: string; taille_octets: number }[]; appareilDemande: string; versionDemandee: string; discussion: string }) {
  const appareils = useEtat((e) => e.appareils);
  const edges = Object.values(appareils).filter((a) => a.statut === "approuve");
  const [ou, setOu] = useState(appareils[appareilDemande] ? appareilDemande : (edges.find((a) => a.en_ligne) ?? edges[0])?.id ?? "");
  const [version, setVersion] = useState(telecharges.some((m) => m.format === versionDemandee) ? versionDemandee : telecharges[0]?.format ?? "");
  const [objectif, setObjectif] = useState("equilibre");
  const [contexte, setContexte] = useState(4096);
  const [kv, setKv] = useState("");
  const [flash, setFlash] = useState<boolean | null>(null);
  const [res, setRes] = useState<Resultat | null>(null);
  const n = useRef(0);
  useEffect(() => {
    if (!ou || !version) return;
    const k = ++n.current;
    const imposer: any = { format: version, contexte };
    if (kv) imposer.type_kv = kv;
    api<Resultat[]>("/api/optimiser", { corps: { depot, appareil: ou, objectif, contexte, imposer } }).then((r) => k === n.current && setRes(r[0] ?? null), () => k === n.current && setRes(null));
  }, [ou, version, objectif, contexte, kv]);
  const p = res?.proposition;
  const a = appareils[ou];
  const e = p?.estimation;
  const utilisable = res?.budget.utilisable ?? 1;

  const reglages = () => p && ({ objectif, contexte: p.contexte, type_k: p.type_k, type_v: p.type_v, couches_gpu: p.couches_gpu, threads: p.threads, micro_lot: p.micro_lot, flash: flash ?? p.flash });

  // suite : tester ces réglages (étape 3), ou les appliquer à la discussion d'où l'on vient
  function tester() {
    if (!p) return;
    sessionStorage.setItem(`regler:${depot}`, JSON.stringify({ appareil: ou, format: version, reglages: reglages(), estimation: { total: e?.total, vitesse: p.vitesse_estimee } }));
    naviguer(`/modeles/optimiser?${new URLSearchParams({ depot, appareil: ou, format: version, etape: "tester" })}`, true);
  }
  async function appliquer() {
    if (!p) return;
    try {
      const d = await api<any>(`/api/discussions/${discussion}`);
      await api(`/api/discussions/${discussion}`, { methode: "PATCH", corps: { appareil: ou, reglages: { ...(d.reglages ?? {}), ...reglages() } } });
      toast(fr("Réglages appliqués : le modèle sera relancé au prochain message", "Settings applied: the model restarts on the next message"));
      naviguer(`/discuter/${discussion}`);
    } catch (x: any) { toast(x.message, "erreur"); }
  }


  const rangee = (k: string, controle: ReactNode, note?: ReactNode) => (
    <tr className="border-t-[0.5px] border-border first:border-t-0">
      <td className="w-[170px] py-2.5 pr-3 text-[13px]">{k}</td><td className="py-2.5">{controle}</td><td className="py-2.5 pl-3 text-[12.5px] text-muted-foreground">{note}</td>
    </tr>
  );

  return (
    <div className="mt-5 grid grid-cols-[1fr_340px] gap-5">
      <div className="flex flex-col gap-4">
        <Carte titre={fr("Où le lancer", "Where to run it")} aide={telecharges.length > 1 ? fr("Plusieurs versions sont sur le PC : choisissez-en une.", "Several versions are on the PC: pick one.") : fr(`${version} est sur le PC.`, `${version} is on the PC.`)}>
          <Choix valeur={ou} changer={setOu} options={edges.map((x) => [x.id, <span className="flex items-center gap-1.5"><span className={`size-1.5 rounded-full bg-current ${x.en_ligne ? "" : "opacity-30"}`} />{x.nom}</span>])} />
          {telecharges.length > 1 && <div className="mt-3"><Choix valeur={version} changer={setVersion} options={telecharges.map((m) => [m.format, m.format])} /></div>}
        </Carte>
        <Carte titre={fr("Objectif", "Goal")} aide={fr("Règle tout d'un coup ; chaque réglage reste modifiable en dessous.", "Sets everything at once; each setting stays editable below.")}>
          <Choix valeur={objectif} changer={(v) => { setObjectif(v); setKv(""); setFlash(null); }} options={OBJECTIFS.map(([k, f, en]) => [k, fr(f, en)])} />
        </Carte>
        <Carte titre={fr("Réglages du lancement", "Launch settings")}>
          {!p ? <div className="text-[13px] text-muted-foreground">{res ? fr("Cette version ne tient pas sur cet appareil avec ces réglages.", "This version does not fit with these settings.") : "…"}</div> : (
            <table className="w-full border-collapse"><tbody>
              {rangee(fr("Contexte", "Context"), <Choix valeur={contexte} changer={setContexte} options={CONTEXTES.map((c) => [c, `${c / 1024}K`])} />, e && fr(`cache ${octets(e.cache_kv)}`, `cache ${octets(e.cache_kv)}`))}
              {rangee(fr("Cache KV", "KV cache"), <Choix valeur={kv || p.type_k} changer={setKv} options={KV.map(([k, t]) => [k, t])} />, fr("Q8 : moitié moins de mémoire", "Q8: half the memory"))}
              {rangee(fr("Couches sur le GPU", "GPU layers"), <span className="text-[13px] tabular-nums">{p.couches_gpu ? `${p.couches_gpu} (${fr("toutes", "all")})` : fr("aucune (processeur)", "none (CPU)")}</span>)}
              {rangee(fr("Flash attention", "Flash attention"), <Choix valeur={String(flash ?? p.flash)} changer={(x) => setFlash(x === "true")} options={[["true", fr("Activé", "On")], ["false", fr("Désactivé", "Off")]]} />)}
              {rangee(fr("Threads · micro-lot", "Threads · micro-batch"), <span className="text-[13px] tabular-nums">{p.threads} · {p.micro_lot}</span>, fr("auto", "auto"))}
            </tbody></table>
          )}
        </Carte>
      </div>

      <aside className="self-start rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4">
        <h3 style={{ margin: "0 0 8px" }} className="text-[14px] font-semibold">{fr(`Sur ${a?.nom ?? "—"}`, `On ${a?.nom ?? "—"}`)}</h3>
        {e && <div className="mb-2"><Jauge part={e.total / utilisable} /></div>}
        <Ligne k={fr("Poids", "Weights")} v={e ? octets(e.poids) : "—"} />
        <Ligne k={fr(`Cache (${contexte / 1024}K)`, `Cache (${contexte / 1024}K)`)} v={e ? octets(e.cache_kv) : "—"} />
        <Ligne k={fr("Calcul et moteur", "Compute and engine")} v={e ? octets((e.calcul ?? 0) + (e.sortie ?? 0) + (e.moteur ?? 0)) : "—"} />
        <Ligne k="Total" v={e ? `${octets(e.total)} / ${octets(utilisable)}` : "—"} />
        <Ligne k={fr("Vitesse attendue", "Expected speed")} v={p?.vitesse_estimee ? `≈ ${vitesse(p.vitesse_estimee)}` : "—"} />
        <button type="button" disabled={!p || !a?.en_ligne} onClick={discussion ? appliquer : tester}
          className="mt-3.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-foreground text-[13.5px] font-medium text-white hover:opacity-90 disabled:opacity-40 dark:text-zinc-900">
          {discussion ? <><Check size={14} /> {fr("Appliquer à la discussion", "Apply to the chat")}</> : <><FlaskConical size={14} /> {fr("Tester ces réglages", "Test these settings")}</>}
        </button>
        <p style={{ margin: "10px 0 0" }} className="text-[12px] leading-5 text-muted-foreground">{discussion
          ? fr("La discussion garde ses messages ; le modèle est relancé avec ces réglages au prochain message.", "The chat keeps its messages; the model restarts with these settings.")
          : fr("Un essai d'une minute mesure la vraie vitesse et la mémoire. On peut aussi le passer.", "A one-minute run measures real speed and memory. It can be skipped.")}</p>
        <a href={`/modeles/optimiser?depot=${encodeURIComponent(depot)}&etape=telecharger`} onClick={(x) => lien(x, `/modeles/optimiser?depot=${encodeURIComponent(depot)}&etape=telecharger`)}
          className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] !text-foreground-secondary !no-underline hover:!text-foreground"><SlidersHorizontal size={13} /> {fr("Télécharger une autre version", "Download another version")}</a>
      </aside>
    </div>
  );
}

// --- étape 3 : un essai réel avant de discuter (on peut le passer) ---------------------------------------------------
function Tester({ depot }: { depot: string }) {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const { params } = useRoute();
  const choix = JSON.parse(sessionStorage.getItem(`regler:${depot}`) ?? "null") as { appareil: string; format: string; reglages: any; estimation: { total?: number; vitesse?: number } } | null;
  const ou = choix?.appareil ?? params.get("appareil") ?? "";
  const format = choix?.format ?? params.get("format") ?? "";
  const a = appareils[ou];
  const modele = `${depot}:${format}`;
  const [tache, setTache] = useState<string | null>(null);
  const t = tache ? taches[tache] : null;
  const r = t?.etat === "termine" ? t.resultat ?? {} : null;

  async function essayer() {
    try {
      const x = await api<{ tache: string }>("/api/tests", { corps: { type: "rapide", appareil: ou, modele, reglages: choix?.reglages ?? {} } });
      setTache(x.tache);
    } catch (e: any) { toast(e.message, "erreur"); }
  }
  async function discuter() {
    try {
      const d = await api<{ id: string }>("/api/discussions", { corps: { appareil: ou, modele, reglages: choix?.reglages ?? {} } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) { toast(e.message, "erreur"); }
  }

  const ecart = (mesure?: number, estime?: number) => mesure && estime ? `${mesure >= estime ? "+" : "−"}${Math.round(Math.abs(mesure / estime - 1) * 100)} %` : "";
  const ligne = (k: string, estime: string, mesure: string, note = "") => (
    <tr className="border-t-[0.5px] border-border"><td className="py-2.5 text-[13px]">{k}</td><td className="py-2.5 text-[13px] tabular-nums text-muted-foreground">{estime}</td>
      <td className="py-2.5 text-[13px] font-medium tabular-nums">{mesure}</td><td className="py-2.5 text-right text-[12.5px] tabular-nums text-muted-foreground">{note}</td></tr>
  );

  return (
    <div className="mt-5 grid grid-cols-[1fr_340px] gap-5">
      <Carte titre={fr("Essai réel", "Real run")} aide={fr(`Une minute sur ${a?.nom ?? "l'appareil"} avec ${format} : lecture du prompt, écriture, premier mot, mémoire. Le résultat recale les estimations de cet appareil.`, `One minute on ${a?.nom ?? "the device"} with ${format}: prompt, generation, first word, memory. The result recalibrates this device's estimates.`)}>
        {!t && <div className="py-6 text-center text-[13px] text-muted-foreground">{fr("Pas encore lancé.", "Not started yet.")}</div>}
        {t && t.etat === "en_cours" && (
          <div className="py-4">
            <div className="flex justify-between text-[12.5px] text-foreground-secondary"><span>{t.message ?? fr("Essai en cours…", "Running…")}</span><span className="tabular-nums">{Math.round(t.progression * 100)} %</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/10"><div className="h-full bg-foreground/60" style={{ width: `${Math.max(3, t.progression * 100)}%` }} /></div>
          </div>
        )}
        {t && t.etat === "erreur" && <div className="py-4 text-[13px] text-muted-foreground">{t.message ?? fr("L'essai a échoué.", "The run failed.")}</div>}
        {r && (
          <table className="w-full border-collapse">
            <thead><tr className="text-left text-[11.5px] text-muted-foreground"><th className="pb-2 font-medium" /><th className="pb-2 font-medium">{fr("Estimé", "Estimated")}</th><th className="pb-2 font-medium">{fr("Mesuré", "Measured")}</th><th /></tr></thead>
            <tbody>
              {ligne(fr("Écriture", "Generation"), choix?.estimation.vitesse ? `≈ ${vitesse(choix.estimation.vitesse)}` : "—", vitesse(r.ecriture_tokens_s), ecart(r.ecriture_tokens_s, choix?.estimation.vitesse))}
              {ligne(fr("Lecture du prompt", "Prompt reading"), "—", vitesse(r.prefill_tokens_s))}
              {ligne(fr("Premier mot", "First word"), "—", r.ttft_s != null ? `${r.ttft_s.toFixed(1).replace(".", fr(",", "."))} s` : "—")}
              {ligne(fr("Mémoire", "Memory"), choix?.estimation.total ? octets(choix.estimation.total) : "—", octets(r.ram_max_octets ?? r.memoire_octets), ecart(r.ram_max_octets ?? r.memoire_octets, choix?.estimation.total))}
              {r.temp_max_c != null && ligne(fr("Température max", "Max temperature"), "—", `${Math.round(r.temp_max_c)} °C`)}
            </tbody>
          </table>
        )}
      </Carte>

      <aside className="self-start rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4">
        <h3 style={{ margin: "0 0 8px" }} className="text-[14px] font-semibold">{fr("Réglages testés", "Tested settings")}</h3>
        <Ligne k={fr("Appareil", "Device")} v={a?.nom ?? "—"} />
        <Ligne k={fr("Version", "Version")} v={format || "—"} />
        <Ligne k={fr("Contexte", "Context")} v={choix?.reglages?.contexte ? `${choix.reglages.contexte / 1024}K` : "—"} />
        <Ligne k={fr("Cache KV", "KV cache")} v={choix?.reglages?.type_k?.toUpperCase?.() ?? "—"} />
        {r ? (
          <button type="button" onClick={discuter} className="mt-3.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-foreground text-[13.5px] font-medium text-white hover:opacity-90 dark:text-zinc-900">
            <Play size={14} /> {fr("Discuter avec ces réglages", "Chat with these settings")}
          </button>
        ) : (
          <button type="button" disabled={!a?.en_ligne || t?.etat === "en_cours"} onClick={essayer} className="mt-3.5 flex h-10 w-full items-center justify-center gap-1.5 rounded-[10px] bg-foreground text-[13.5px] font-medium text-white hover:opacity-90 disabled:opacity-40 dark:text-zinc-900">
            <FlaskConical size={14} /> {fr("Lancer l'essai (≈ 1 min)", "Run the test (≈ 1 min)")}
          </button>
        )}
        <button type="button" onClick={r ? () => naviguer(`/modeles/optimiser?${new URLSearchParams({ depot, appareil: ou, format, etape: "deployer" })}`, true) : discuter} disabled={!r && !a?.en_ligne} className="mt-2 flex h-9 w-full items-center justify-center rounded-[10px] text-[13px] text-foreground-secondary hover:bg-foreground/[0.05] disabled:opacity-40">
          {r ? fr("Revenir aux réglages", "Back to settings") : fr("Passer et discuter", "Skip and chat")}
        </button>
      </aside>
    </div>
  );
}
