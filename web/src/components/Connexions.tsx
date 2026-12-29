// Fenêtre « Connexions » de Mes modèles : les moteurs d'inférence joints par leur adresse (Ollama, llama.cpp, vLLM,
// LM Studio), sur le réseau local ou ailleurs. À gauche la liste, à droite le détail d'une connexion : ce qui tourne,
// son comportement mesuré (vitesse d'écriture, anatomie d'une requête, TTFT), l'activité récente et les modèles servis.
import { ArrowRight, Link2, Loader2, Plus, Radar, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, toast } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer, octets } from "../outils";
import { LogoAppareil, LogoMoteur, LogoPC } from "./Logos";
import { LogoDepot } from "./LogoDepot";
import { MarqueAppareil } from "./commun";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
// palette de l'application : gris neutres (zinc), comme le reste de l'interface
const PALETTES = {
  clair: { fonce: "#27272a", moyen: "#71717a", clair: "#a1a1aa", pale: "#d4d4d8", trait: "#3f3f46", aire: "#a1a1aa" },
  sombre: { fonce: "#f4f4f5", moyen: "#a1a1aa", clair: "#71717a", pale: "#52525b", trait: "#e4e4e7", aire: "#71717a" },
};
// lue à chaque rendu : suit le thème clair ou sombre de l'application
const C = new Proxy({} as typeof PALETTES.clair, { get: (_, k: string) => PALETTES[document.documentElement.classList.contains("dark") ? "sombre" : "clair"][k as keyof typeof PALETTES.clair] });

type Modele = { id: string; nom: string; famille?: string | null; quant?: string | null; taille?: number | null; contexte?: number | null; params?: string | null; editeur?: string | null };
type Infos = { url: string; type: string; moteur: string; version?: string | null; modeles: Modele[]; latence_ms?: number; cle_requise?: boolean; acceleration?: string | null; hote?: string; nom_machine?: string | null; deja?: boolean; ce_pc?: boolean };
export type Connexion = { id: string; nom: string; url: string; genre: string; actif: number; masques: string[]; infos: Infos; cree: number; a_cle: boolean; ecriture: number | null; serie: number[]; en_cours: number };
type Requete = { id: number; modele: string; origine: string; n_prompt: number; n_gen: number; ttft: number | null; ecriture: number | null; reseau: number | null; attente: number | null; prefill: number | null; generation: number | null; erreur: string | null; cree: number };
type Stats = { n: number; serie: { debut: number; ecriture: number | null; ttft: number | null; n: number }[]; ecriture_mediane: number | null; ttft_mediane: number | null; ttft_tranches: number[]; anatomie: Record<"reseau" | "attente" | "prefill" | "generation", number | null>; total_moyen: number | null; recentes: Requete[] };
type Direct = { modele: Modele | null; contexte?: number | null; vram?: number | null; memoire?: number | null; slots_total?: number; slots_occupes?: number; derniere: Requete | null };

// « hf.co/bartowski/SmolLM2-135M-Instruct-GGUF:Q4_0 » -> « SmolLM2-135M-Instruct »
const nomCourt = (id: string) => id.replace(/^(hf\.co|huggingface\.co)\/[^/]+\//, "").replace(/-GGUF/i, "").replace(/:[^:]+$/, (q) => (id.startsWith("hf.co") ? "" : q));
const adresse = (url: string) => url.replace(/^https?:\/\//, "");
const local = (url: string) => /^(https?:\/\/)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|localhost)/.test(url);
const nombre = (x: number | null | undefined, d = 1) => (x == null ? "–" : x.toLocaleString(langueActuelle(), { maximumFractionDigits: d }));
const sec = (x: number | null | undefined) => (x == null ? "–" : x < 1 ? `${nombre(x * 1000, 0)} ms` : `${nombre(x, 2)} s`);
const kilo = (n: number) => (n >= 1000 ? `${nombre(n / 1000, 1)}K` : String(n));
const heure = (t: number) => new Date(t * 1000).toLocaleTimeString(langueActuelle(), { hour: "2-digit", minute: "2-digit" });
const jour = (t: number) => new Date(t * 1000).toLocaleDateString(langueActuelle(), { day: "numeric", month: "long" });
const MOTEURS: Record<string, string> = { Ollama: "Ollama", "llama.cpp": "llama.cpp", vLLM: "vLLM", "LM Studio": "LM Studio" };
const GENRES = ["pc", "portable", "jetson", "raspberry", "pro"];

function Bascule({ actif, changer, label }: { actif: boolean; changer: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={actif} aria-label={label} onClick={() => changer(!actif)}
      className="relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors" style={{ background: actif ? "var(--foreground)" : "color-mix(in srgb, var(--foreground) 18%, transparent)" }}>
      <span className="absolute top-[2px] size-[14px] rounded-full bg-popover shadow-sm transition-[left] duration-200" style={{ left: actif ? 14 : 2 }} />
    </button>
  );
}

function Puce({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-[18px] items-center rounded-[5px] border-[0.5px] border-border px-1.5 text-[10.5px] font-medium text-foreground-secondary">{children}</span>;
}

function Etincelle({ valeurs, l = 56, h = 18 }: { valeurs: number[]; l?: number; h?: number }) {
  if (valeurs.length < 2) return <svg width={l} height={h}><line x1={0} x2={l} y1={h / 2} y2={h / 2} stroke={C.clair} strokeDasharray="2 3" /></svg>;
  const max = Math.max(...valeurs), min = Math.min(...valeurs);
  const pts = valeurs.map((v, i) => `${(i / (valeurs.length - 1)) * l},${h - 2 - ((v - min) / (max - min || 1)) * (h - 4)}`).join(" ");
  return <svg width={l} height={h}><polyline points={pts} fill="none" stroke={C.moyen} strokeWidth={1.4} strokeLinejoin="round" /></svg>;
}

// ---------- graphiques du comportement ----------

function Vitesse({ s }: { s: Stats }) {
  const L = 440, H = 128, pts = s.serie;
  const max = Math.max(1, ...pts.map((p) => p.ecriture ?? 0)) * 1.15;
  const maxT = Math.max(0.5, ...pts.map((p) => p.ttft ?? 0)) * 1.15;
  const x = (i: number) => (i / Math.max(1, pts.length - 1)) * L;
  const y = (v: number) => H - (v / max) * (H - 8);
  const avec = pts.map((p, i) => ({ ...p, i })).filter((p) => p.ecriture != null);
  const ligne = avec.map((p) => `${x(p.i)},${y(p.ecriture!)}`).join(" ");
  const aire = avec.length ? `M${x(avec[0].i)},${H} L${ligne.replace(/ /g, " L")} L${x(avec[avec.length - 1].i)},${H} Z` : "";
  const ttft = pts.map((p, i) => (p.ttft != null ? `${x(i)},${H - (p.ttft / maxT) * (H - 8)}` : null)).filter(Boolean).join(" ");
  const [survol, setSurvol] = useState<number | null>(null);
  const p = survol != null ? pts[survol] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${L} ${H}`} className="block w-full" onMouseLeave={() => setSurvol(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setSurvol(Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1))); }}>
        <defs><linearGradient id="cnx-aire" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={C.aire} stopOpacity={0.45} /><stop offset="1" stopColor={C.aire} stopOpacity={0.03} /></linearGradient></defs>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={0} x2={L} y1={H * f} y2={H * f} stroke="currentColor" strokeOpacity={0.06} />)}
        {aire && <path d={aire} fill="url(#cnx-aire)" />}
        {avec.length > 1 && <polyline points={ligne} fill="none" stroke={C.trait} strokeWidth={1.6} strokeLinejoin="round" />}
        {avec.length === 1 && <circle cx={x(avec[0].i)} cy={y(avec[0].ecriture!)} r={3} fill={C.trait} />}
        {/* tendance : la médiane sur toute la période, puis le dernier point prolongé jusqu'à maintenant (prévision) */}
        {s.ecriture_mediane != null && <line x1={0} x2={L} y1={y(s.ecriture_mediane)} y2={y(s.ecriture_mediane)} stroke={C.clair} strokeDasharray="1 4" strokeLinecap="round" />}
        {avec.length > 0 && avec[avec.length - 1].i < pts.length - 1 && (
          <line x1={x(avec[avec.length - 1].i)} x2={L} y1={y(avec[avec.length - 1].ecriture!)} y2={y(s.ecriture_mediane ?? avec[avec.length - 1].ecriture!)} stroke={C.trait} strokeOpacity={0.45} strokeWidth={1.4} strokeDasharray="4 4" />
        )}
        {ttft && <polyline points={ttft} fill="none" stroke={C.moyen} strokeWidth={1.2} strokeDasharray="3 3" />}
        {survol != null && <line x1={x(survol)} x2={x(survol)} y1={0} y2={H} stroke="currentColor" strokeOpacity={0.18} />}
      </svg>
      <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
        <span>{pts[0] ? new Date(pts[0].debut * 1000).toLocaleString(langueActuelle(), { weekday: "short", hour: "2-digit", minute: "2-digit" }) : ""}</span>
        <span>{fr("pointillés : tendance prévue", "dashed: expected trend")}</span>
        <span>{fr("maintenant", "now")}</span>
      </div>
      {p && p.n > 0 && (
        <div className="pointer-events-none absolute top-1 rounded-md border-[0.5px] border-border bg-popover px-2 py-1 text-[11px] shadow-sm" style={{ left: `min(calc(${(survol! / Math.max(1, pts.length - 1)) * 100}% + 8px), calc(100% - 190px))` }}>
          {new Date(p.debut * 1000).toLocaleString(langueActuelle(), { weekday: "short", hour: "2-digit", minute: "2-digit" })} · <b>{nombre(p.ecriture)} tok/s</b> · TTFT {sec(p.ttft)} · {p.n} {fr("requêtes", "requests")}
        </div>
      )}
    </div>
  );
}

function Anatomie({ s }: { s: Stats }) {
  const parts = [
    { k: "reseau", nom: fr("Réseau", "Network"), c: C.pale },
    { k: "attente", nom: fr("Attente", "Queue"), c: C.clair },
    { k: "prefill", nom: "Prefill", c: C.moyen },
    { k: "generation", nom: fr("Génération", "Generation"), c: C.fonce },
  ] as const;
  const tot = parts.reduce((a, p) => a + (s.anatomie[p.k] ?? 0), 0) || 1;
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full">
        {parts.map((p) => <div key={p.k} style={{ width: `${((s.anatomie[p.k] ?? 0) / tot) * 100}%`, background: p.c }} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
        {parts.map((p) => (
          <div key={p.k}>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><span className="size-2 rounded-[2px]" style={{ background: p.c }} />{p.nom}</div>
            <div className="text-[15px] font-semibold tabular-nums">{sec(s.anatomie[p.k])}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Ttft({ s }: { s: Stats }) {
  const tr = s.ttft_tranches, cs = [C.fonce, C.moyen, C.clair, C.pale];
  const noms = ["< 0,5 s", "0,5 – 1 s", "1 – 2 s", "> 2 s"];
  const R = 34, P = 2 * Math.PI * R;
  let dec = 0;
  return (
    <div className="flex items-center gap-4">
      <svg width={92} height={92} viewBox="0 0 92 92" className="shrink-0">
        <circle cx={46} cy={46} r={R} fill="none" stroke="currentColor" strokeOpacity={0.07} strokeWidth={10} />
        {tr.map((v, i) => { const a = (v / 100) * P; const el = v > 0 && <circle key={i} cx={46} cy={46} r={R} fill="none" stroke={cs[i]} strokeWidth={10} strokeDasharray={`${a} ${P - a}`} strokeDashoffset={-dec} transform="rotate(-90 46 46)" />; dec += a; return el; })}
        <text x={46} y={44} textAnchor="middle" className="fill-current text-[13px] font-semibold">{sec(s.ttft_mediane)}</text>
        <text x={46} y={58} textAnchor="middle" className="fill-current text-[8.5px] opacity-50">{fr("médiane", "median")}</text>
      </svg>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-col p-0">
        {noms.map((n, i) => (
          <li key={n} className="flex items-center gap-2 border-b-[0.5px] border-border py-[5px] text-[12px] last:border-b-0">
            <span className="size-2.5 rounded-[3px]" style={{ background: cs[i] }} /><span className="flex-1 text-foreground-secondary">{n}</span><span className="tabular-nums font-medium">{tr[i]} %</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- détail d'une connexion ----------

type MoteurMachine = { moteur: string; version: string | null; url: string; connexion: string | null; gere: boolean; actif: boolean; acceleration: string | null; modeles: number; tokens_s: number | null; n: number; par_modele: { modele: string; tokens_s: number; n: number }[]; meilleur: boolean };
type Machine = { hote: string; ce_pc: boolean; moteurs: MoteurMachine[]; duels: { modele: string; gagnant: string; mesures: { url: string; tokens_s: number; n: number }[] }[]; absents: { moteur: string; port: number | null; raison: string }[]; conseil: string; gpu: GpuPC | null };
type GpuPC = { gpus: { nom: string; marque: string; noeud: string | null; recu: boolean }[]; detecte_par_bureau: boolean; manque: string | null; vulkan: boolean };

// nom d'un moteur de la machine, avec son accélération quand deux moteurs du même nom y tournent (llama.cpp processeur et Vulkan)
const nomMoteur = (x: MoteurMachine, tous: MoteurMachine[]) =>
  x.acceleration && tous.filter((y) => y.moteur === x.moteur).length > 1 ? `${x.moteur} ${x.acceleration}` : x.moteur;

// GPU du PC détectés par l'application de bureau, et s'ils sont bien donnés au conteneur (llama.cpp Vulkan)
function GpuDuPC({ g }: { g: GpuPC }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-2 text-[11.5px] text-muted-foreground">
      <span className="text-foreground/70">{fr("Matériel détecté", "Detected hardware")}</span>
      {g.gpus.length === 0 && <span className="inline-flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-foreground/25" />{fr("aucun GPU : processeur seulement", "no GPU: CPU only")}</span>}
      {g.gpus.map((x) => (
        <span key={x.nom + (x.noeud ?? "")} className="inline-flex items-center gap-1.5">
          <span className={`size-1.5 rounded-full ${x.recu ? "bg-[var(--ok-fonce)]" : "bg-foreground/25"}`} />
          <span className="text-foreground/85">{x.nom}</span>
          <span>{x.recu ? fr("utilisé par llama.cpp Vulkan", "used by llama.cpp Vulkan") : fr("pas donné au conteneur", "not passed to the container")}</span>
        </span>
      ))}
      {g.manque && <span>{g.manque}</span>}
      {!g.detecte_par_bureau && <span>{fr("ouvrez EdgesLab par l'application de bureau pour que les GPU soient détectés et donnés automatiquement", "open EdgesLab from the desktop app so GPUs are detected and passed automatically")}</span>}
    </div>
  );
}

// tous les moteurs de la machine : ceux qui y tournent, mesurés et comparés sur les mêmes modèles, puis ceux de la base
function MoteursMachine({ c }: { c: Connexion }) {
  const [m, setM] = useState<Machine | null>(null);
  const [ajout, setAjout] = useState<string | null>(null);
  const [calib, setCalib] = useState(false);
  const lire = () => api<Machine>(`/api/connexions/${c.id}/moteurs`).then(setM, () => setM(null));
  useEffect(() => { setM(null); lire(); }, [c.id]);
  if (!m) return <div className="mt-5 h-[120px] animate-pulse rounded-xl bg-foreground/[0.03]" />;
  const ajouter = async (url: string) => {
    setAjout(url);
    try { await api("/api/connexions", { corps: { adresse: url, genre: c.genre } }); await lire(); toast(fr("Moteur ajouté aux connexions", "Engine added to connections")); }
    catch (e: any) { toast(e?.message ?? String(e)); }
    setAjout(null);
  };
  return (
    <div className="mt-5 overflow-hidden rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
      <div className="flex items-center gap-2 px-4 pb-1 pt-3.5">
        <span className="shrink-0 text-[12.5px] font-medium">{m.ce_pc ? fr("Moteurs sur ce PC", "Engines on this PC") : fr("Moteurs sur cette machine", "Engines on this machine")}</span>
        <span className="min-w-0 flex-1 text-[11px] text-muted-foreground">{m.conseil}{m.moteurs.length > 1 ? fr(" ; en discussion, le plus rapide mesuré répond", " ; in chats, the fastest measured engine answers") : ""}</span>
        {m.ce_pc && m.moteurs.length > 1 && (
          <button type="button" disabled={calib} onClick={async () => {
            setCalib(true);
            try { await api("/api/connexions/calibration", { corps: {} }); toast(fr("Calibration des moteurs du PC lancée", "PC engine calibration started")); setTimeout(lire, 20000); }
            catch (e: any) { toast(e?.message ?? String(e), "erreur"); }
            setTimeout(() => setCalib(false), 20000);
          }} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3 text-[12px] hover:bg-foreground/[0.1] active:scale-[0.97] disabled:opacity-50">
            {calib ? <Loader2 size={12} className="animate-spin" /> : null}{fr("Calibrer", "Calibrate")}
          </button>
        )}
      </div>
      {m.gpu && <GpuDuPC g={m.gpu} />}
      <div className="divide-y-[0.5px] divide-border dark:divide-white/[0.06]">
        {m.moteurs.map((x) => (
          <div key={x.url} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 px-4 py-2.5">
            <LogoMoteur moteur={x.moteur} taille={34} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5">
                <span className="text-[13.5px] font-medium">{x.moteur}{x.version ? ` ${x.version}` : ""}{nomMoteur(x, m.moteurs) !== x.moteur ? <span className="font-normal text-muted-foreground"> · {x.acceleration}</span> : null}</span>
                <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <span className={`size-1.5 rounded-full ${x.meilleur ? "bg-[var(--ok-fonce)]" : "bg-foreground/40"}`} />
                  {x.meilleur ? fr("le plus rapide ici", "fastest here") : x.gere ? fr("lancé par EdgesLab à la demande", "started by EdgesLab on demand") : fr("tourne", "running")}
                </span>
                <span className="font-mono text-[11.5px] text-muted-foreground">{adresse(x.url)}</span>
              </div>
              <div className="text-[11.5px] text-muted-foreground">
                {x.par_modele.length ? x.par_modele.map((p) => `${p.modele} ${nombre(p.tokens_s)} tok/s`).join(" · ") : `${x.modeles} ${fr("modèles", "models")} · ${fr("pas encore mesuré", "not measured yet")}`}
              </div>
            </div>
            <div className="text-right">
              {x.connexion ? (
                <><div className="font-mono text-[13px] tabular-nums">{x.tokens_s != null ? `${nombre(x.tokens_s)} tok/s` : "–"}</div>
                  <div className="text-[11.5px] text-muted-foreground">{x.n} {fr("requêtes, 30 jours", "requests, 30 days")}</div></>
              ) : (
                <button type="button" disabled={ajout === x.url} onClick={() => ajouter(x.url)} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3.5 text-[12.5px] hover:bg-foreground/[0.1] disabled:opacity-50">
                  {ajout === x.url ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}{fr("Ajouter", "Add")}
                </button>
              )}
            </div>
          </div>
        ))}
        {m.duels.map((d) => (
          <div key={d.modele} className="px-4 py-2 text-[11.5px] text-muted-foreground">
            {d.modele} : {d.mesures.map((x) => `${(() => { const y = m.moteurs.find((z) => z.url === x.url); return y ? nomMoteur(y, m.moteurs) : adresse(x.url); })()} ${nombre(x.tokens_s)} tok/s`).join(fr(" contre ", " vs "))}
          </div>
        ))}
        {m.absents.map((a) => (
          <div key={a.moteur} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 px-4 py-2 opacity-60">
            <LogoMoteur moteur={a.moteur} taille={28} className="grayscale" />
            <div className="min-w-0">
              <div className="flex items-center gap-2.5"><span className="text-[13px]">{a.moteur}</span><span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><span className="size-1.5 rounded-full bg-foreground/15" />{fr("ne tourne pas ici", "not running here")}</span></div>
              <div className="text-[11.5px] leading-snug text-muted-foreground">{a.raison}</div>
            </div>
            <div className="font-mono text-[11.5px] text-muted-foreground">{a.port ? `:${a.port}` : ""}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Detail({ c, modifier, supprimer, fermer }: { c: Connexion; modifier: (ch: Partial<Connexion>) => void; supprimer: () => void; fermer: () => void }) {
  const [periode, setPeriode] = useState<"24h" | "7j" | "30j">("24h");
  const [stats, setStats] = useState<Stats | null>(null);
  const [direct, setDirect] = useState<Direct | null>(null);
  useEffect(() => { setStats(null); api<Stats>(`/api/connexions/${c.id}/stats?periode=${periode}`).then(setStats, () => {}); }, [c.id, periode]);
  useEffect(() => {
    let fini = false;
    const lire = () => api<Direct>(`/api/connexions/${c.id}/direct`).then((d) => !fini && setDirect(d), () => !fini && setDirect(null));
    lire(); const t = setInterval(lire, 5000);
    return () => { fini = true; clearInterval(t); };
  }, [c.id]);
  const i = c.infos;
  const discuter = async (m: Modele) => {
    try { const d = await api<any>("/api/discussions", { corps: { appareil: `cnx:${c.id}`, modele: m.id } }); naviguer(`/discuter/${d.id}`); }
    catch (e: any) { toast(e?.message ?? String(e)); }
  };
  const cases = [
    [fr("Moteur d'inférence", "Inference engine"), `${i.moteur}${i.version ? ` ${i.version}` : ""}`],
    [fr("Adresse", "Address"), adresse(c.url)],
    [fr("Accélération", "Acceleration"), i.acceleration ?? "–"],
    [fr("Réponse", "Latency"), i.latence_ms != null ? `${nombre(i.latence_ms, 0)} ms` : "–"],
  ];
  const vram = direct?.vram && direct?.memoire ? direct.vram / direct.memoire : null;
  return (
    <div className="api-contenu flex min-w-0 flex-1 flex-col overflow-auto px-7 pb-7 pt-6 [&>*]:shrink-0">
      <div className="flex items-start gap-4">
        <span className="grid size-14 shrink-0 place-items-center"><LogoAppareil famille={c.genre} taille={40} className="logo-sans-fond" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[19px] font-semibold tracking-[-0.01em]">{c.nom}</div>
          <div className="mt-0.5 text-[12.5px] text-muted-foreground">
            {local(c.url) ? fr("Réseau local", "Local network") : "Internet"} · {fr("ajouté le", "added")} {jour(c.cree)}
            {" · "}<button type="button" onClick={supprimer} className="underline-offset-2 hover:text-foreground hover:underline">{fr("Retirer", "Remove")}</button>
          </div>
        </div>
        <Bascule actif={!!c.actif} changer={(v) => modifier({ actif: v ? 1 : 0 })} label={fr("Activer", "Enable")} />
        <button type="button" onClick={fermer} aria-label={fr("Fermer", "Close")} className="api-presse grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"><X size={16} /></button>
      </div>

      <div className="mt-5 grid grid-cols-4 overflow-hidden rounded-xl border-[0.5px] border-border dark:bg-white/[0.025] dark:border-white/[0.08]">
        {cases.map(([n, v], k) => (
          <div key={n} className={`px-3.5 py-2.5 ${k ? "border-l-[0.5px] border-border" : ""}`}>
            <div className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{n}</div>
            <div className="mt-0.5 truncate font-mono text-[12.5px]">{v}</div>
          </div>
        ))}
      </div>

      <MoteursMachine c={c} />

      <div className="mt-5 rounded-xl border-[0.5px] border-border bg-foreground/[0.02] p-4 dark:bg-white/[0.035]">
        <div className="mb-3 text-[11px] font-medium uppercase tracking-[0.06em] text-muted-foreground">{fr("En cours d'exécution", "Running")}</div>
        {direct?.modele ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex min-w-0 items-center gap-3">
              <LogoDepot depot={direct.modele.id} editeur={direct.modele.editeur ?? undefined} taille={34} />
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold">{direct.modele.nom}{direct.modele.quant && <span className="ml-1.5 font-normal text-muted-foreground">{direct.modele.quant}</span>}</div>
                <div className="text-[11.5px] text-muted-foreground">
                  {direct.contexte ? `${fr("contexte", "context")} ${kilo(direct.contexte)}` : ""}
                  {direct.slots_total ? ` · ${direct.slots_occupes ?? 0}/${direct.slots_total} slots` : ""}
                </div>
              </div>
            </div>
            {vram != null && (
              <div className="w-[130px]">
                <div className="flex justify-between text-[11px] text-muted-foreground"><span>VRAM</span><span className="tabular-nums">{octets(direct.vram!)}</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]"><div className="h-full rounded-full" style={{ width: `${vram * 100}%`, background: C.moyen }} /></div>
              </div>
            )}
            <div className="ml-auto flex gap-6">
              {[[fr("Écriture", "Decode"), direct.derniere?.ecriture != null ? `${nombre(direct.derniere.ecriture)} tok/s` : "–"],
                ["Prefill", direct.derniere?.prefill && direct.derniere.n_prompt ? `${nombre(direct.derniere.n_prompt / direct.derniere.prefill, 0)} tok/s` : "–"],
                ["TTFT", sec(direct.derniere?.ttft)]].map(([n, v]) => (
                <div key={n}><div className="text-[11px] text-muted-foreground">{n}</div><div className="text-[15px] font-semibold tabular-nums">{v}</div></div>
              ))}
            </div>
          </div>
        ) : <div className="text-[13px] text-muted-foreground">{direct ? fr("Aucun modèle chargé pour l'instant.", "No model loaded right now.") : fr("Lecture…", "Reading…")}</div>}
      </div>

      <div className="mt-6 flex items-center">
        <div className="text-[14px] font-semibold">{fr("Comportement", "Behaviour")}</div>
        <div className="ml-auto flex rounded-lg bg-foreground/[0.05] p-0.5">
          {(["24h", "7j", "30j"] as const).map((p) => (
            <button key={p} type="button" onClick={() => setPeriode(p)} className={`h-6 rounded-md px-2.5 text-[11.5px] ${periode === p ? "bg-popover font-medium shadow-sm" : "text-muted-foreground"}`}>
              {p === "24h" ? "24 h" : p === "7j" ? fr("7 jours", "7 days") : fr("30 jours", "30 days")}
            </button>
          ))}
        </div>
      </div>
      {!stats ? <div className="mt-4 h-[300px] animate-pulse rounded-xl bg-foreground/[0.03]" /> : stats.n === 0 ? (
        <div className="mt-3 rounded-xl border-[0.5px] border-dashed border-border px-5 py-8 text-center text-[13px] text-muted-foreground">
          {fr("Pas encore de requête sur cette période. Lancez une discussion avec un des modèles ci-dessous.", "No request in this period yet. Start a chat with one of the models below.")}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_300px] gap-3">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="rounded-xl border-[0.5px] border-border p-4 dark:bg-white/[0.025] dark:border-white/[0.08]">
              <div className="flex items-baseline gap-2">
                <span className="text-[12.5px] text-foreground-secondary">{fr("Vitesse d'écriture médiane", "Median decode speed")}</span>
                <span className="text-[20px] font-semibold tabular-nums">{nombre(stats.ecriture_mediane)}</span><span className="text-[12px] text-muted-foreground">tok/s</span>
                <span className="ml-auto flex items-center gap-1.5 text-[11px] text-muted-foreground"><svg width={16} height={4}><line x1={0} x2={16} y1={2} y2={2} stroke={C.moyen} strokeDasharray="3 3" /></svg>TTFT</span>
              </div>
              <div className="mt-2"><Vitesse s={stats} /></div>
            </div>
            <div className="grid grid-cols-[.85fr_1.15fr] gap-3">
              <div className="rounded-xl border-[0.5px] border-border p-4 dark:bg-white/[0.025] dark:border-white/[0.08]">
                <div className="text-[12.5px] font-medium">{fr("Anatomie d'une requête", "Anatomy of a request")}</div>
                <div className="mb-3 text-[11px] text-muted-foreground">{fr("moyenne", "average")} · {sec(stats.total_moyen)}</div>
                <Anatomie s={stats} />
              </div>
              <div className="rounded-xl border-[0.5px] border-border p-4 dark:bg-white/[0.025] dark:border-white/[0.08]">
                <div className="mb-3 text-[12.5px] font-medium">Time to first token (TTFT)</div>
                <Ttft s={stats} />
              </div>
            </div>
          </div>
          <div className="flex min-h-0 flex-col rounded-xl border-[0.5px] border-border dark:bg-white/[0.025] dark:border-white/[0.08]">
            <div className="flex items-center px-4 pb-1 pt-3.5"><span className="text-[12.5px] font-medium">{fr("Activité récente", "Recent activity")}</span><span className="ml-auto text-[11px] text-muted-foreground">{stats.n}</span></div>
            <ul className="m-0 min-h-0 flex-1 list-none overflow-auto p-0 px-2 pb-2" style={{ maxHeight: 340 }}>
              {stats.recentes.map((r) => (
                <li key={r.id} className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-foreground/[0.03]">
                  <LogoDepot depot={r.modele} taille={24} editeur={i.modeles.find((m) => m.id === r.modele)?.editeur ?? undefined} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5"><span className="truncate text-[12.5px] font-medium">{nomCourt(r.modele)}</span><Puce>{r.origine === "benchmark" ? "Benchmark" : fr("Discussion", "Chat")}</Puce></div>
                    <div className="truncate text-[10.5px] text-muted-foreground tabular-nums">{r.erreur ? r.erreur : `${heure(r.cree)} · ${kilo(r.n_prompt)} → ${kilo(r.n_gen)} tok · TTFT ${sec(r.ttft)}`}</div>
                  </div>
                  <div className="text-right"><div className="text-[14px] font-semibold tabular-nums">{nombre(r.ecriture)}</div><div className="text-[9.5px] text-muted-foreground">tok/s</div></div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="mt-6 text-[14px] font-semibold">{fr("Modèles disponibles", "Available models")}<span className="ml-2 text-[12px] font-normal text-muted-foreground">{fr("désactivé = masqué de Mes modèles, des discussions et du Benchmark", "off = hidden from My models, chats and Benchmark")}</span></div>
      <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-2.5">
        {i.modeles.map((m) => {
          const visible = !c.masques.includes(m.id);
          return (
            <div key={m.id} className={`flex items-center gap-3 rounded-xl border-[0.5px] border-border px-3 py-2.5 transition-opacity ${visible ? "" : "opacity-55"}`}>
              <LogoDepot depot={m.id} editeur={m.editeur ?? undefined} taille={30} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{m.nom}</div>
                <div className="truncate text-[11px] text-muted-foreground">{[m.quant, m.params, m.taille ? octets(m.taille) : null].filter(Boolean).join(" · ")}</div>
              </div>
              {visible && <button type="button" onClick={() => discuter(m)} className="api-presse rounded-md px-1.5 py-1 text-[11.5px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">{fr("Discuter", "Chat")}</button>}
              <Bascule actif={visible} label={m.nom} changer={(v) => modifier({ masques: v ? c.masques.filter((x) => x !== m.id) : [...c.masques, m.id] })} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------- ajout d'une connexion ----------

function Ajout({ ajoute, fermer }: { ajoute: (c: Connexion) => void; fermer: () => void }) {
  const [saisie, setSaisie] = useState("");
  const [cle, setCle] = useState("");
  const [trouve, setTrouve] = useState<Infos | null>(null);
  const [nom, setNom] = useState("");
  const [genre, setGenre] = useState("pc");
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [scan, setScan] = useState<Infos[] | null>(null);
  useEffect(() => { api<Infos[]>("/api/connexions/scanner").then(setScan, () => setScan([])); }, []);
  const sonder = async (a = saisie) => {
    if (!a.trim()) return;
    setEnCours(true); setErreur(null); setTrouve(null);
    try {
      const r = await api<Infos>("/api/connexions/sonder", { corps: { adresse: a.trim(), cle: cle || null } });
      setTrouve(r); setNom(r.nom_machine && r.nom_machine !== "localhost" ? r.nom_machine : `${r.moteur} ${r.hote ?? ""}`.trim());
    } catch (e: any) { setErreur(e?.message ?? String(e)); }
    setEnCours(false);
  };
  const ajouter = async () => {
    if (!trouve) return;
    setEnCours(true);
    try { ajoute(await api<Connexion>("/api/connexions", { corps: { adresse: trouve.url, nom, cle: cle || null, genre } })); }
    catch (e: any) { setErreur(e?.message ?? String(e)); setEnCours(false); }
  };
  return (
    <div className="api-contenu flex min-w-0 flex-1 flex-col overflow-auto px-7 pb-7 pt-6 [&>*]:shrink-0">
      <div className="flex items-center">
        <div className="text-[19px] font-semibold tracking-[-0.01em]">{fr("Ajouter une connexion", "Add a connection")}</div>
        <button type="button" onClick={fermer} aria-label={fr("Fermer", "Close")} className="api-presse ml-auto grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"><X size={16} /></button>
      </div>
      <p className="mt-1 text-[13px] text-muted-foreground">{fr("L'adresse d'un moteur d'inférence : Ollama, llama.cpp, vLLM ou LM Studio. Le port est détecté.", "The address of an inference engine: Ollama, llama.cpp, vLLM or LM Studio. The port is detected.")}</p>
      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void sonder(); }}>
        <input value={saisie} onChange={(e) => setSaisie(e.target.value)} placeholder="192.168.1.42" autoFocus
          className="h-11 min-w-0 flex-1 rounded-xl border-[0.5px] border-border bg-transparent px-4 font-mono text-[14px] !outline-none focus:border-foreground/30" />
        <input value={cle} onChange={(e) => setCle(e.target.value)} placeholder={fr("Clé API (facultatif)", "API key (optional)")} type="password"
          className="h-11 w-[190px] rounded-xl border-[0.5px] border-border bg-transparent px-3 text-[13px] !outline-none focus:border-foreground/30" />
        <button type="submit" disabled={enCours || !saisie.trim()} className="api-presse flex h-11 items-center gap-1.5 rounded-xl bg-foreground px-4 text-[13.5px] font-medium text-background disabled:opacity-40">
          {enCours && !trouve ? <Loader2 size={15} className="animate-spin" /> : null}{fr("Connecter", "Connect")}
        </button>
      </form>
      {erreur && <div className="mt-2 text-[12.5px] text-foreground-secondary">{erreur}</div>}

      {trouve && (
        <div className="api-contenu mt-4 rounded-xl border-[0.5px] border-border p-4 dark:bg-white/[0.025] dark:border-white/[0.08]">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center"><LogoAppareil famille={genre} taille={30} className="logo-sans-fond" /></span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] text-muted-foreground">{trouve.moteur} {fr("trouvé", "found")} · <span className="font-mono">{adresse(trouve.url)}</span></div>
              <input value={nom} onChange={(e) => setNom(e.target.value)} className="mt-0.5 w-full bg-transparent text-[16px] font-semibold !outline-none" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {GENRES.map((g) => (
              <button key={g} type="button" onClick={() => setGenre(g)} aria-label={g}
                className={`grid size-9 place-items-center rounded-lg border-[0.5px] ${genre === g ? "border-foreground/40 bg-foreground/[0.05]" : "border-border opacity-60 hover:opacity-100"}`}><LogoAppareil famille={g} taille={22} className="logo-sans-fond" /></button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-4 overflow-hidden rounded-lg border-[0.5px] border-border">
            {[[fr("Moteur", "Engine"), `${trouve.moteur}${trouve.version ? ` ${trouve.version}` : ""}`], [fr("Accélération", "Acceleration"), trouve.acceleration ?? "–"],
              [fr("Modèles", "Models"), String(trouve.modeles.length)], [fr("Clé API", "API key"), trouve.cle_requise ? fr("requise", "required") : fr("aucune", "none")]].map(([n, v], k) => (
              <div key={n} className={`px-3 py-2 ${k ? "border-l-[0.5px] border-border" : ""}`}><div className="text-[10.5px] text-muted-foreground">{n}</div><div className="truncate text-[12.5px] font-medium">{v}</div></div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {trouve.modeles.slice(0, 12).map((m) => (
              <span key={m.id} className="inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-border py-0.5 pl-0.5 pr-2.5 text-[12px]"><LogoDepot depot={m.id} editeur={m.editeur ?? undefined} taille={18} />{m.nom}</span>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setTrouve(null)} className="api-presse h-9 rounded-lg px-3 text-[13px] text-foreground-secondary hover:bg-foreground/[0.05]">{fr("Annuler", "Cancel")}</button>
            <button type="button" disabled={enCours || !nom.trim()} onClick={ajouter} className="api-presse h-9 rounded-lg bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40">{fr("Ajouter", "Add")} {nom}</button>
          </div>
        </div>
      )}

      <div className="mt-6 flex items-center gap-2 text-[13px] font-semibold">
        {fr("Trouvées sur votre réseau", "Found on your network")}{!scan && <Loader2 size={13} className="animate-spin text-muted-foreground" />}
        <button type="button" onClick={() => { setScan(null); api<Infos[]>("/api/connexions/scanner").then(setScan, () => setScan([])); }} className="ml-auto flex items-center gap-1 text-[12px] font-normal text-muted-foreground hover:text-foreground"><Radar size={13} />{fr("Relancer", "Rescan")}</button>
      </div>
      <ul className="m-0 mt-2 list-none p-0">
        {scan?.length === 0 && <li className="py-3 text-[12.5px] text-muted-foreground">{fr("Aucun moteur trouvé sur le réseau local.", "No engine found on the local network.")}</li>}
        {scan?.map((s) => {
          const choisi = trouve?.url === s.url;
          return (
            <li key={s.url} className="flex items-center gap-3 border-b-[0.5px] border-border py-2.5 last:border-b-0">
              <span className="grid size-9 place-items-center"><LogoAppareil famille="pc" taille={22} className="logo-sans-fond" /></span>
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[12.5px]">{adresse(s.url)}{s.nom_machine && <span className="ml-2 font-sans text-muted-foreground">{s.nom_machine}</span>}</div>
                <div className="text-[11px] text-muted-foreground">{s.moteur} · {s.modeles.length} {fr("modèles", "models")}{s.latence_ms != null ? ` · ${nombre(s.latence_ms, 0)} ms` : ""}</div>
              </div>
              {s.deja ? <span className="text-[12px] text-muted-foreground">{fr("Déjà ajoutée", "Already added")}</span> : (
                <button type="button" onClick={() => { setSaisie(adresse(s.url)); void sonder(s.url); }}
                  className={`api-presse h-8 rounded-lg px-3 text-[12.5px] ${choisi ? "bg-foreground/[0.07] font-medium" : "border-[0.5px] border-border hover:bg-foreground/[0.05]"}`}>{choisi ? fr("Sélectionné", "Selected") : fr("Choisir", "Choose")}</button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// liste partagée (barre latérale, choix de l'appareil, Mes modèles), relue quand une connexion change
export function useConnexions() {
  const [l, setL] = useState<Connexion[]>([]);
  useEffect(() => {
    const lire = () => api<Connexion[]>("/api/connexions").then(setL, () => {});
    lire(); addEventListener("edgeslab:connexions", lire);
    return () => removeEventListener("edgeslab:connexions", lire);
  }, []);
  return l;
}
export const nomConnexion = (cs: Connexion[], appareil: string) => cs.find((c) => `cnx:${c.id}` === appareil);
// Plusieurs connexions peuvent viser la même machine (le PC avec Ollama, llama.cpp et llama.cpp Vulkan) : on les
// regroupe par hôte pour n'afficher la machine qu'une fois, le moteur se choisissant ensuite.
const LOCAUX = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"]);
export function machineConnexion(c: Connexion): { cle: string; nom: string; cePc: boolean } {
  let hote = c.infos?.hote ?? "";
  try { hote = new URL(c.url).hostname || hote; } catch { /* adresse illisible : on garde l'hôte connu */ }
  const cePc = LOCAUX.has(hote) || !!(c.infos as any)?.gere;
  return { cle: cePc ? "pc" : hote || c.id, nom: cePc ? (langueActuelle() === "en" ? "This PC" : "Ce PC") : (c.infos?.nom_machine?.split(".")[0] || hote || c.nom), cePc };
}
// « llama.cpp Vulkan », « Ollama »… : le moteur et, s'il n'est pas sur processeur, son accélération (sans la parenthèse)
export function libelleMoteur(c: Connexion): string {
  const acc = String(c.infos?.acceleration ?? "").replace(/\s*\(.*\)$/, "");
  return [c.infos?.moteur ?? c.nom, acc && !/processeur|cpu/i.test(acc) ? acc : ""].filter(Boolean).join(" ");
}
export function grouperParMachine(cs: Connexion[]) {
  const m = new Map<string, { cle: string; nom: string; cePc: boolean; connexions: Connexion[] }>();
  for (const c of cs) {
    const k = machineConnexion(c);
    if (!m.has(k.cle)) m.set(k.cle, { ...k, connexions: [] });
    m.get(k.cle)!.connexions.push(c);
  }
  return [...m.values()];
}

// ---------- Servir EdgesLab : le PC comme point d'accès /v1, et l'analyse des requêtes reçues ----------

type EtatServir = { actif: boolean; mode: "pc" | "reseau"; cle: string | null; inactivite_min: number; adresse_pc: string; adresse_reseau: string | null; reseau_ouvert: boolean; erreur: string | null };
type Servie = { id: number; client: string; origine: string; chemin: string; modele: string | null; statut: number; n_prompt: number | null; n_gen: number | null; ttft: number | null; duree: number | null; ecriture: number | null; cree: number };
type StatsServir = { n: number; erreurs: number; tokens: number; clients: number; ecriture_mediane: number | null; ttft_mediane: number | null;
  serie: { debut: number; n: number; erreurs: number }[]; par_client: { cle: string; n: number; tokens: number; ecriture: number | null }[];
  par_modele: { cle: string; n: number; tokens: number; ecriture: number | null }[]; recentes: Servie[] };

function Copiable({ texte, masque = false }: { texte: string; masque?: boolean }) {
  const [vu, setVu] = useState(!masque);
  const [fait, setFait] = useState(false);
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate font-mono text-[12.5px]">{vu ? texte : "el-" + "•".repeat(18)}</span>
      {masque && <button type="button" onClick={() => setVu(!vu)} className="shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:text-foreground">{vu ? fr("masquer", "hide") : fr("voir", "show")}</button>}
      <button type="button" onClick={() => { void navigator.clipboard.writeText(texte); setFait(true); setTimeout(() => setFait(false), 1200); }}
        className="shrink-0 rounded px-1 text-[11px] text-muted-foreground hover:text-foreground">{fait ? fr("copié", "copied") : fr("copier", "copy")}</button>
    </span>
  );
}

function Barres({ s }: { s: StatsServir }) {
  const L = 440, H = 110, n = s.serie.length, max = Math.max(1, ...s.serie.map((x) => x.n));
  const l = L / n;
  const [survol, setSurvol] = useState<number | null>(null);
  const p = survol != null ? s.serie[survol] : null;
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${L} ${H}`} preserveAspectRatio="none" className="block h-[96px] w-full" onMouseLeave={() => setSurvol(null)}>
        {[0.33, 0.66].map((f) => <line key={f} x1={0} x2={L} y1={H * f} y2={H * f} stroke="currentColor" strokeOpacity={0.06} />)}
        {s.serie.map((x, i) => {
          const h = (x.n / max) * (H - 6), he = (x.erreurs / max) * (H - 6);
          return (
            <g key={i} onMouseEnter={() => setSurvol(i)}>
              <rect x={i * l} y={0} width={l} height={H} fill="transparent" />
              <rect x={i * l + l * 0.18} y={H - Math.max(h, x.n ? 2 : 1)} width={l * 0.64} height={Math.max(h, x.n ? 2 : 1)} rx={2} fill={x.n ? C.moyen : C.pale} opacity={survol === i ? 1 : 0.85} />
              {x.erreurs > 0 && <rect x={i * l + l * 0.18} y={H - he} width={l * 0.64} height={he} rx={2} fill={C.fonce} />}
            </g>
          );
        })}
      </svg>
      {p && (
        <div className="pointer-events-none absolute top-0 rounded-md border-[0.5px] border-border bg-popover px-2 py-1 text-[11px] shadow-sm" style={{ left: `min(calc(${(survol! / n) * 100}% + 10px), calc(100% - 170px))` }}>
          {new Date(p.debut * 1000).toLocaleString(langueActuelle(), { weekday: "short", hour: "2-digit", minute: "2-digit" })} · <b>{p.n}</b> {fr("requêtes", "requests")}{p.erreurs ? ` · ${p.erreurs} ${fr("erreurs", "errors")}` : ""}
        </div>
      )}
    </div>
  );
}

function VueServir({ fermer, changer }: { fermer: () => void; changer: (e: EtatServir) => void }) {
  const [e, setE] = useState<EtatServir | null>(null);
  const [periode, setPeriode] = useState<"24h" | "7j" | "30j">("24h");
  const [s, setS] = useState<StatsServir | null>(null);
  useEffect(() => { api<EtatServir>("/api/servir").then(setE, () => {}); }, []);
  useEffect(() => {
    let fini = false;
    const lire = () => api<StatsServir>(`/api/servir/stats?periode=${periode}`).then((r) => !fini && setS(r), () => {});
    lire(); const t = setInterval(lire, 5000);
    return () => { fini = true; clearInterval(t); };
  }, [periode]);
  const modifier = async (ch: Record<string, unknown>) => {
    try { const r = await api<EtatServir>("/api/servir", { methode: "PATCH", corps: ch }); setE(r); changer(r); }
    catch (x: any) { toast(x?.message ?? String(x)); }
  };
  if (!e) return <div className="flex-1" />;
  const adresse = e.mode === "reseau" && e.adresse_reseau ? e.adresse_reseau : e.adresse_pc;
  const cases: [string, React.ReactNode][] = [
    [fr("Adresse", "Address"), <Copiable texte={adresse} />],
    [fr("Clé API", "API key"), e.mode === "reseau" && e.cle ? <Copiable texte={e.cle} masque /> : <span className="text-[12.5px] text-muted-foreground">{fr("aucune sur ce PC", "none on this PC")}</span>],
    [fr("Points d'accès", "Endpoints"), <span className="font-mono text-[12.5px]">models · chat/completions</span>],
    [fr("Arrêt automatique", "Auto stop"), (
      <select value={e.inactivite_min} onChange={(x) => modifier({ inactivite_min: Number(x.target.value) })} className="w-full bg-transparent text-[12.5px] outline-none">
        {[[15, "15 min"], [30, "30 min"], [60, "1 h"], [240, "4 h"], [0, fr("jamais", "never")]].map(([v, t]) => <option key={v} value={v}>{fr("après", "after")} {t} {fr("sans requête", "idle")}</option>)}
      </select>
    )],
  ];
  return (
    <div className="api-contenu flex min-w-0 flex-1 flex-col overflow-auto px-7 pb-7 pt-6 [&>*]:shrink-0">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[19px] font-semibold tracking-[-0.01em]">{fr("Servir EdgesLab", "Serve EdgesLab")}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <span className={`size-1.5 rounded-full ${e.actif && (e.mode === "pc" || e.reseau_ouvert) ? "bg-emerald-500" : "bg-foreground/25"}`} />
            {e.actif ? (e.mode === "reseau" ? (e.reseau_ouvert ? fr("En service sur le réseau local", "Serving on the local network") : e.erreur ?? fr("Ouverture…", "Opening…")) : fr("En service sur ce PC", "Serving on this PC"))
              : fr("Arrêté · les outils compatibles OpenAI ne peuvent pas joindre EdgesLab", "Stopped · OpenAI-compatible tools cannot reach EdgesLab")}
          </div>
        </div>
        <div className="flex rounded-lg bg-foreground/[0.05] p-0.5">
          {([["pc", fr("Ce PC", "This PC")], ["reseau", fr("Réseau local", "Local network")]] as const).map(([m, t]) => (
            <button key={m} type="button" onClick={() => modifier({ mode: m })}
              className={`h-7 rounded-md px-3 text-[12px] ${e.mode === m ? "bg-popover font-medium shadow-sm dark:bg-white/10" : "text-muted-foreground hover:text-foreground"}`}>{t}</button>
          ))}
        </div>
        <Bascule actif={e.actif} changer={(v) => modifier({ actif: v })} label={fr("Activer", "Enable")} />
        <button type="button" onClick={fermer} aria-label={fr("Fermer", "Close")} className="api-presse grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"><X size={16} /></button>
      </div>

      <div className="mt-5 grid grid-cols-4 overflow-hidden rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
        {cases.map(([n, v], k) => (
          <div key={n} className={`min-w-0 px-3.5 py-2.5 ${k ? "border-l-[0.5px] border-border" : ""}`}>
            <div className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{n}</div>
            <div className="mt-0.5 min-w-0">{v}</div>
          </div>
        ))}
      </div>
      {(
        <div className="mt-2 flex items-center gap-3 text-[11.5px] text-muted-foreground">
          <span>{e.mode === "reseau" ? fr("Clé obligatoire, 30 requêtes par minute et par machine. Si une machine n'arrive pas à se connecter, le pare-feu de ce PC bloque le port 8486.", "Key required, 30 requests per minute per machine. If a machine cannot connect, this PC's firewall blocks port 8486.")
            : fr("Seules les applications de ce PC (Open WebUI, Cherry Studio, scripts) peuvent l'utiliser. Rien n'est ouvert au réseau.", "Only apps on this PC can use it. Nothing is opened to the network.")}</span>
          {e.cle && <button type="button" onClick={() => modifier({ nouvelle_cle: true })} className="ml-auto shrink-0 hover:text-foreground hover:underline">{fr("Nouvelle clé", "New key")}</button>}
        </div>
      )}

      <div className="mt-6 flex items-center">
        <div className="text-[14px] font-semibold">{fr("Activité", "Activity")}</div>
        <div className="ml-auto flex rounded-lg bg-foreground/[0.05] p-0.5">
          {(["24h", "7j", "30j"] as const).map((p) => (
            <button key={p} type="button" onClick={() => setPeriode(p)} className={`h-6 rounded-md px-2.5 text-[11.5px] ${periode === p ? "bg-popover font-medium shadow-sm" : "text-muted-foreground"}`}>
              {p === "24h" ? "24 h" : p === "7j" ? fr("7 jours", "7 days") : fr("30 jours", "30 days")}
            </button>
          ))}
        </div>
      </div>
      {!s ? <div className="mt-3 h-[300px] animate-pulse rounded-xl bg-foreground/[0.03]" /> : (<>
        <div className="mt-3 rounded-xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
        <div className="grid grid-cols-5">
          {[[fr("Requêtes", "Requests"), String(s.n), s.erreurs ? `${s.erreurs} ${s.erreurs > 1 ? fr("erreurs", "errors") : fr("erreur", "error")}` : fr("aucune erreur", "no error")],
            [fr("Machines", "Machines"), String(s.clients), ""],
            [fr("Tokens générés", "Generated tokens"), kilo(s.tokens), ""],
            [fr("Écriture médiane", "Median decode"), s.ecriture_mediane != null ? nombre(s.ecriture_mediane) : "–", "tok/s"],
            ["TTFT", sec(s.ttft_mediane), fr("médian", "median")]].map(([n, v, sous], k) => (
            <div key={n} className={`py-0.5 ${k ? "pl-4" : ""}`}>
              <div className="text-[11px] text-muted-foreground">{n}</div>
              <div className="mt-0.5 text-[20px] font-semibold tabular-nums">{v}</div>
              <div className="text-[10.5px] text-muted-foreground">{sous || "\u00a0"}</div>
            </div>
          ))}
        </div>
          {s.n > 0 && <div className="mt-3"><Barres s={s} /></div>}
        </div>
        {s.n === 0 ? (
          <div className="mt-3 rounded-xl border-[0.5px] border-dashed border-border px-5 py-8 text-center text-[13px] text-muted-foreground">
            {e.actif ? fr(`En attente de requêtes sur ${adresse}`, `Waiting for requests on ${adresse}`) : fr("Activez le service pour recevoir des requêtes.", "Enable the service to receive requests.")}
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-[minmax(0,1fr)_280px] gap-3">
            <div className="order-2 flex min-w-0 flex-col gap-3">
              <div className="flex flex-col gap-3">
                {([[fr("Par machine", "By machine"), s.par_client], [fr("Par modèle", "By model"), s.par_modele]] as const).map(([t, l]) => (
                  <div key={t} className="rounded-xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
                    <div className="mb-2 text-[12.5px] font-medium">{t}</div>
                    {l.slice(0, 6).map((x) => (
                      <div key={x.cle} className="border-b-[0.5px] border-border py-1.5 last:border-b-0">
                        <div className="flex items-center gap-2 text-[12px]">
                          {t === fr("Par modèle", "By model") ? <LogoDepot depot={x.cle.split("@")[0]} taille={18} /> : <MarqueConnexion genre={x.cle === "127.0.0.1" ? "pc" : "pro"} />}
                          <span className="min-w-0 flex-1 truncate">{t === fr("Par modèle", "By model") ? nomCourt(x.cle.split("@")[0].split("/").pop() ?? x.cle) : x.cle === "127.0.0.1" ? fr("Ce PC", "This PC") : x.cle}</span>
                          <span className="tabular-nums text-muted-foreground">{x.n}</span>
                        </div>
                        <div className="mt-1 h-1 overflow-hidden rounded-full bg-foreground/[0.06]"><div className="h-full rounded-full" style={{ width: `${(x.n / Math.max(1, l[0].n)) * 100}%`, background: C.moyen }} /></div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div className="order-1 flex min-h-0 flex-col rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
              <div className="px-4 pb-1 pt-3.5 text-[12.5px] font-medium">{fr("Requêtes récentes", "Recent requests")}</div>
              <ul className="m-0 min-h-0 flex-1 list-none overflow-auto p-0 px-2 pb-2" style={{ maxHeight: 420 }}>
                {s.recentes.map((r) => (
                  <li key={r.id} className="flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-foreground/[0.03]">
                    <LogoDepot depot={(r.modele ?? "").split("@")[0]} taille={24} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5"><span className="truncate text-[12.5px] font-medium">{nomCourt((r.modele ?? "?").split("@")[0].split("/").pop() ?? "")}</span><Puce>{r.origine === "reseau" ? fr("Réseau", "Network") : fr("Ce PC", "This PC")}</Puce></div>
                      <div className="truncate text-[10.5px] text-muted-foreground tabular-nums">
                        {heure(r.cree)} · {r.client === "127.0.0.1" ? fr("ce PC", "this PC") : r.client}{r.statut >= 300 ? ` · ${fr("erreur", "error")} ${r.statut}` : ` · ${r.n_prompt != null ? kilo(r.n_prompt) : "?"} → ${r.n_gen != null ? kilo(r.n_gen) : "?"} tok · TTFT ${sec(r.ttft)}`}
                      </div>
                    </div>
                    <div className="text-right"><div className="text-[14px] font-semibold tabular-nums">{r.ecriture ? nombre(r.ecriture) : "–"}</div><div className="text-[9.5px] text-muted-foreground">tok/s</div></div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </>)}
    </div>
  );
}

// ---------- fenêtre ----------

// la fenêtre s'ouvre par-dessus la page en cours, d'où qu'on la demande (barre latérale, accueil, discussion)
export const ouvrirConnexion = (id?: string) => window.dispatchEvent(new CustomEvent("edgeslab:ouvrir-connexion", { detail: id ?? "" }));

export function BoutonApi() {
  return (
    <button type="button" onClick={() => ouvrirConnexion()} className="api-presse flex h-9 items-center gap-1.5 rounded-[10px] border-[0.5px] border-border px-3 text-[13px] text-foreground-secondary hover:bg-foreground/[0.05] hover:text-foreground">
      <Link2 size={15} /> API
    </button>
  );
}

export function FenetreConnexions() {
  const [ouvert, setOuvert] = useState(false);
  const [liste, setListe] = useState<Connexion[] | null>(null);
  const [vue, setVue] = useState<string>("");
  const [compact, setCompact] = useState(false);   // « Ajouter » seul : petite fenêtre centrée
  useEffect(() => {
    const f = (e: Event) => { const d = (e as CustomEvent).detail ?? ""; setVue(d); setCompact(d === "ajouter"); setOuvert(true); };
    addEventListener("edgeslab:ouvrir-connexion", f);
    return () => removeEventListener("edgeslab:ouvrir-connexion", f);
  }, []);  // id de connexion, ou "ajouter"
  const charger = () => api<Connexion[]>("/api/connexions").then((l) => { setListe(l); setVue((v) => v || (l[0]?.id ?? "ajouter")); }, () => setListe([]));
  useEffect(() => {
    if (!ouvert) return;
    void charger();
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }, [ouvert]);
  const groupes = useMemo(() => {
    const l = liste ?? [];
    return [[fr("Réseau local", "Local network"), l.filter((c) => local(c.url))], ["Internet", l.filter((c) => !local(c.url))]] as const;
  }, [liste]);
  const courante = liste?.find((c) => c.id === vue);
  const [servir, setServir] = useState<EtatServir | null>(null);
  useEffect(() => { if (ouvert) api<EtatServir>("/api/servir").then(setServir, () => {}); }, [ouvert, vue]);
  const modifier = async (id: string, ch: Partial<Connexion>) => {
    setListe((l) => l?.map((c) => (c.id === id ? { ...c, ...ch } : c)) ?? l);
    try { await api(`/api/connexions/${id}`, { methode: "PATCH", corps: ch }); window.dispatchEvent(new Event("edgeslab:connexions")); } catch (e: any) { toast(e?.message ?? String(e)); void charger(); }
  };
  const supprimer = async (id: string) => {
    await api(`/api/connexions/${id}`, { methode: "DELETE" }).catch(() => {});
    setVue(""); void charger();
  };

  return (
    <>
      {ouvert && (
        <div className="api-fond fixed inset-0 z-50 grid place-items-center bg-black/30 p-6 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && setOuvert(false)}>
          {compact ? (
            <div role="dialog" aria-modal="true" aria-label={fr("Ajouter une machine API", "Add an API machine")} className="flex max-h-[85vh] w-[min(640px,100%)] overflow-hidden rounded-[20px] border-[0.5px] border-border bg-popover shadow-[0_24px_80px_rgba(0,0,0,.22)] dark:bg-[#1f1f23] dark:shadow-[0_24px_80px_rgba(0,0,0,.6)]">
              <Ajout fermer={() => setOuvert(false)} ajoute={(c) => { setListe((l) => [...(l ?? []), c]); setVue(c.id); setCompact(false); window.dispatchEvent(new Event("edgeslab:connexions")); }} />
            </div>
          ) : (
          <div role="dialog" aria-modal="true" aria-label={fr("Machines API", "API machines")} className="api-fenetre flex h-[min(860px,100%)] w-[min(1240px,100%)] overflow-hidden rounded-[20px] border-[0.5px] border-border bg-popover shadow-[0_24px_80px_rgba(0,0,0,.22)] dark:bg-[#1f1f23] dark:shadow-[0_24px_80px_rgba(0,0,0,.6)]">
            <aside className="flex w-[290px] shrink-0 flex-col border-r-[0.5px] border-border bg-foreground/[0.015] dark:bg-black/25">
              <div className="px-5 pb-3 pt-6 text-[17px] font-semibold tracking-[-0.01em]">{fr("Machines API", "API machines")}</div>
              <div className="min-h-0 flex-1 overflow-auto px-3">
                {groupes.map(([titre, cs]) => cs.length > 0 && (
                  <div key={titre} className="mb-3">
                    <div className="px-2 pb-1 text-[10.5px] font-medium uppercase tracking-[0.07em] text-muted-foreground">{titre}</div>
                    {cs.map((c) => (
                      <button key={c.id} type="button" onClick={() => setVue(c.id)}
                        className={`api-presse flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left ${vue === c.id ? "bg-foreground/[0.06]" : "hover:bg-foreground/[0.03]"} ${c.actif ? "" : "opacity-55"}`}>
                        <span className="grid size-9 shrink-0 place-items-center"><LogoAppareil famille={c.genre} taille={24} className="logo-sans-fond" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5"><span className="truncate text-[13px] font-medium">{c.nom}</span><Puce>{MOTEURS[c.infos.moteur] ?? c.infos.moteur}</Puce></span>
                          <span className="block truncate font-mono text-[10.5px] text-muted-foreground">{adresse(c.url)}</span>
                        </span>
                        <span className="flex flex-col items-end">
                          <span className="text-[11.5px] font-semibold tabular-nums">{c.ecriture != null ? nombre(c.ecriture) : "–"}<span className="ml-0.5 font-normal text-muted-foreground">tok/s</span></span>
                          <Etincelle valeurs={c.serie} l={44} h={14} />
                        </span>
                      </button>
                    ))}
                  </div>
                ))}
                <button type="button" onClick={() => setVue("ajouter")}
                  className={`api-presse mt-1 flex w-full items-center justify-center gap-1.5 rounded-xl border-[0.5px] border-dashed py-2.5 text-[12.5px] ${vue === "ajouter" ? "border-foreground/40 text-foreground" : "border-border text-muted-foreground hover:text-foreground"}`}>
                  <Plus size={14} /> {fr("Ajouter une connexion", "Add a connection")}
                </button>
              </div>
              <div className={`relative m-3 rounded-2xl border-[0.5px] p-3.5 transition-colors ${vue === "servir" ? "border-foreground/25 bg-foreground/[0.05]" : "border-border bg-foreground/[0.025] dark:border-white/[0.08]"}`}>
                <div className="relative flex items-center gap-1.5 text-[13.5px] font-semibold">{servir?.actif && <span className="size-1.5 rounded-full bg-emerald-500" />}{fr("Servir EdgesLab", "Serve EdgesLab")}</div>
                <div className="relative mb-3 mt-1 text-[12px] leading-[1.45] text-muted-foreground">
                  {servir?.actif ? <>{servir.mode === "reseau" ? fr("Actif sur le réseau local", "Active on the local network") : fr("Actif sur ce PC", "Active on this PC")}</> : fr("Faire de ce PC un point d'accès : vos edges deviennent une API.", "Make this PC an endpoint: your edges become an API.")}
                </div>
                <button type="button" onClick={() => setVue("servir")}
                  className="api-presse relative inline-flex h-[30px] items-center gap-1 rounded-[9px] bg-foreground px-3 text-[12px] font-semibold text-background">{servir?.actif ? fr("Voir l'activité", "See activity") : fr("Activer et voir l'activité", "Enable and see activity")} <ArrowRight size={13} /></button>
              </div>
            </aside>
            {vue === "servir" ? <VueServir fermer={() => setOuvert(false)} changer={setServir} />
              : vue === "ajouter" || !courante
              ? (liste ? <Ajout fermer={() => setOuvert(false)} ajoute={(c) => { setListe((l) => [...(l ?? []), c]); setVue(c.id); window.dispatchEvent(new Event("edgeslab:connexions")); }} /> : <div className="flex-1" />)
              : <Detail key={courante.id} c={courante} fermer={() => setOuvert(false)} modifier={(ch) => modifier(courante.id, ch)} supprimer={() => supprimer(courante.id)} />}
          </div>
          )}
        </div>
      )}
    </>
  );
}

// petite marque d'une connexion (barre latérale, menus, barre de saisie) : la même icône que les edges
export function MarqueConnexion({ genre, petite = true }: { genre?: string; petite?: boolean }) {
  const t = petite ? 24 : 30;
  // le PC garde son logo de l'accueil, en petite tuile ; les autres appareils prennent l'icône des edges
  if (!genre || genre === "pc" || genre === "portable")
    return <span className="inline-grid shrink-0 place-items-center" style={{ width: t, height: t }}><LogoPC taille={t} className="logo-sans-fond" /></span>;
  return <MarqueAppareil a={{ id: "", fiche: { famille: genre } } as any} petite={petite} />;
}
