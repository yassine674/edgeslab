// Guide d'utilisation : présentation en pages (ce que l'application permet, puis comment faire),
// captures réelles inclinées en 3D avec repères. S'ouvre seul au premier lancement, puis depuis Paramètres.
import { ArrowLeft, ArrowRight, Cable, Globe, Wifi, X } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { langueActuelle } from "../i18n";
import { naviguer } from "../outils";
import { LogoIroh, LogoMarque, LogoTailscale } from "./Reglages";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const VERSION = "2";
const CLE = "edgeslab.guide.vu";
export const ouvrirGuide = () => window.dispatchEvent(new Event("edgeslab:guide"));

type Repere = { x: number; y: number; t: [string, string] };
type Capture = { img: string; reperes?: Repere[] };
type Page = {
  tags: [string, string][];
  gris: [string, string];
  blanc: [string, string];
  texte: [string, string];
  faire: [string, string][];
  lien?: string;
  captures: Capture[];
  logos?: ReactNode[];
};

const PAGES: Page[] = [
  {
    tags: [["IA locale", "Local AI"], ["Edge", "Edge"], ["Sans cloud", "No cloud"]],
    gris: ["Vos petits appareils,", "Your small devices,"],
    blanc: ["de vrais serveurs d'IA.", "real AI servers."],
    texte: ["EdgesLab fait tourner des modèles de langage sur Jetson, Raspberry Pi ou mini PC, et pilote tout depuis ce PC.",
      "EdgesLab runs language models on Jetson, Raspberry Pi or mini PCs, and drives everything from this PC."],
    faire: [["L'accueil montre vos appareils et leur état", "Home shows your devices and their state"], ["Écrivez directement pour discuter avec un edge", "Type to chat with an edge right away"]],
    lien: "/",
    captures: [{ img: "accueil" }, { img: "fiche" }, { img: "groupe" }],
  },
  {
    tags: [["Câble", "Cable"], ["Wi-Fi", "Wi-Fi"], ["Internet", "Internet"]],
    gris: ["Connecté partout,", "Connected anywhere,"],
    blanc: ["par le meilleur chemin.", "by the best route."],
    texte: ["Câble, réseau local, Tailscale ou iroh : EdgesLab teste chaque chemin et garde automatiquement le plus rapide.",
      "Cable, local network, Tailscale or iroh: EdgesLab tests every route and keeps the fastest one automatically."],
    faire: [["« Ajouter un appareil » : le radar détecte l'edge", "“Add a device”: the radar finds the edge"], ["Onglet Connexion de la fiche pour voir les chemins", "Connection tab shows the routes"]],
    lien: "/appareils?ajouter=1",
    captures: [{ img: "routes", reperes: [{ x: 16, y: 53, t: ["Chemin choisi automatiquement", "Route picked automatically"] }] }],
    logos: [<Cable key="c" size={22} />, <Wifi key="w" size={22} />, <LogoTailscale key="t" taille={44} />, <LogoIroh key="i" taille={44} />, <Globe key="g" size={22} />],
  },
  {
    tags: [["Hugging Face", "Hugging Face"], ["Ollama", "Ollama"], ["LM Studio", "LM Studio"]],
    gris: ["Tous les modèles,", "Every model,"],
    blanc: ["vérifiés avant le téléchargement.", "checked before download."],
    texte: ["Cherchez n'importe quel modèle : EdgesLab estime aussitôt s'il tient dans la mémoire de chacun de vos appareils.",
      "Search any model: EdgesLab instantly estimates whether it fits in each of your devices' memory."],
    faire: [["Page Modèles, puis « Ajouter un modèle »", "Models page, then “Add a model”"], ["Filtrez par appareil pour ne voir que ce qui tient", "Filter by device to see only what fits"]],
    lien: "/modeles",
    captures: [{ img: "modeles", reperes: [{ x: 72, y: 19, t: ["Ce qui tient sur chaque appareil", "What fits on each device"] }] }],
    logos: [<LogoMarque key="h" cle="huggingface" taille={44} />, <LogoMarque key="o" cle="ollama" taille={44} />, <LogoMarque key="l" cle="lmstudio" taille={44} />],
  },
  {
    tags: [["KV cache", "KV cache"], ["Quantification", "Quantization"], ["Réglages", "Tuning"]],
    gris: ["Il calcule, mesure,", "It computes, measures,"],
    blanc: ["et règle à votre place.", "and tunes for you."],
    texte: ["Poids, KV cache, tampons : la mémoire est estimée puis comparée à la mesure. « Meilleurs réglages » cherche seul la configuration la plus rapide.",
      "Weights, KV cache, buffers: memory is estimated then compared with the measurement. “Best settings” finds the fastest configuration on its own."],
    faire: [["Benchmark, puis « Meilleurs réglages »", "Benchmark, then “Best settings”"], ["La Santé de l'appareil explique quoi corriger", "Device health explains what to fix"]],
    lien: "/benchmark",
    captures: [
      { img: "benchmark", reperes: [{ x: 72, y: 80, t: ["Réglage automatique", "Automatic tuning"] }] },
      { img: "sante" },
    ],
  },
  {
    tags: [["Groupes", "Groups"], ["Répartition", "Balancing"]],
    gris: ["Plusieurs edges,", "Several edges,"],
    blanc: ["une seule grosse machine.", "one big machine."],
    texte: ["Réunissez la mémoire de plusieurs appareils pour un modèle trop gros pour un seul ; les demandes sont réparties entre eux.",
      "Pool the memory of several devices for a model too big for one; requests are balanced between them."],
    faire: [["Appareils, section Groupes, puis « + »", "Devices, Groups section, then “+”"], ["Cochez les edges à réunir", "Tick the edges to pool"]],
    lien: "/appareils",
    captures: [{ img: "groupe", reperes: [{ x: 50, y: 88, t: ["Mémoire réunie", "Pooled memory"] }] }],
  },
  {
    tags: [["Discussion", "Chat"], ["Tokens/s", "Tokens/s"]],
    gris: ["Discutez avec l'appareil", "Chat with the device"],
    blanc: ["de votre choix.", "of your choice."],
    texte: ["Choisissez l'edge et le modèle sous la zone de saisie. La vitesse réelle s'affiche à chaque réponse.",
      "Pick the edge and model under the input. Real speed is shown on every answer."],
    faire: [["Page Discuter, ou l'accueil", "Chat page, or Home"], ["Changez d'edge à tout moment", "Switch edges any time"]],
    lien: "/discuter",
    captures: [{ img: "discuter", reperes: [{ x: 22, y: 70, t: ["Choisir l'edge", "Pick the edge"] }] }],
  },
  {
    tags: [["Suivi", "Monitoring"], ["Écran", "Screen"], ["Diagnostic", "Diagnostics"]],
    gris: ["Chaque edge,", "Every edge,"],
    blanc: ["suivi en direct.", "watched live."],
    texte: ["Mémoire, processeur, température, écran partagé, bureau à distance et diagnostic : tout est dans la fiche de l'appareil.",
      "Memory, CPU, temperature, shared screen, remote desktop and diagnostics: it's all on the device page."],
    faire: [["Cliquez un appareil pour ouvrir sa fiche", "Click a device to open its page"], ["« Diagnostic et réglages » en cas de souci", "“Diagnostics and settings” when something's off"]],
    lien: "/appareils",
    captures: [{ img: "fiche", reperes: [{ x: 58, y: 48, t: ["Diagnostic et réglages", "Diagnostics and settings"] }] }],
  },
  {
    tags: [["Prêt", "Ready"]],
    gris: ["Branchez un edge,", "Plug in an edge,"],
    blanc: ["EdgesLab fait le reste.", "EdgesLab does the rest."],
    texte: ["Ce guide se rouvre à tout moment depuis Paramètres, « Guide d'utilisation ».",
      "Reopen this guide any time from Settings, “User guide”."],
    faire: [],
    lien: "/appareils?ajouter=1",
    captures: [{ img: "accueil" }, { img: "routes" }, { img: "modeles" }],
  },
];

function Image3D({ c, l, style }: { c: Capture; l: number; style?: CSSProperties }) {
  return (
    <div className="guide-capture absolute" style={style}>
      <img src={`/guide/${c.img}.webp`} alt="" draggable={false} className="block w-full rounded-[14px]" />
      {c.reperes?.map((r, k) => (
        <div key={k} className="absolute" style={{ left: `${r.x}%`, top: `${r.y}%` }}>
          <span className="guide-anneau" />
          <span className="guide-etiquette">{r.t[l]}</span>
        </div>
      ))}
    </div>
  );
}

function Scene({ p, l }: { p: Page; l: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const bouger = (e: MouseEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${-12 + x * 8}deg`);
    el.style.setProperty("--rx", `${18 - y * 6}deg`);
  };
  const n = p.captures.length;
  const poses: CSSProperties[] =
    n === 1 ? [{ left: "6%", width: "88%", top: "2%" }]
      : n === 2 ? [{ left: "0%", width: "70%", top: "0%" }, { left: "30%", width: "70%", top: "56%", zIndex: 2 }]
        : [{ left: "-4%", width: "54%", top: "20%" }, { left: "50%", width: "54%", top: "24%" }, { left: "14%", width: "72%", top: "0%", zIndex: 2 }];
  return (
    <div ref={ref} onMouseMove={bouger} className="guide-scene relative mx-auto h-full w-full max-w-[860px]">
      <div className="guide-plan absolute inset-0">
        {p.captures.map((c, k) => <Image3D key={c.img + k} c={c} l={l} style={poses[k]} />)}
      </div>
      {p.logos && (
        <div className="absolute -top-3 left-1/2 z-10 flex -translate-x-1/2 gap-3">
          {p.logos.map((x, k) => <span key={k} className="guide-logo" style={{ animationDelay: `${k * 0.35}s` }}>{x}</span>)}
        </div>
      )}
    </div>
  );
}

export function Guide() {
  const [ouvert, setOuvert] = useState(false);
  const [i, setI] = useState(0);
  useEffect(() => {
    try { if (localStorage.getItem(CLE) !== VERSION) setOuvert(true); } catch { /* rien */ }
    const f = () => { setI(0); setOuvert(true); };
    addEventListener("edgeslab:guide", f);
    return () => removeEventListener("edgeslab:guide", f);
  }, []);
  useEffect(() => {
    if (!ouvert) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") fermer();
      if (e.key === "ArrowRight") setI((x) => Math.min(PAGES.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [ouvert]);
  function fermer() {
    try { localStorage.setItem(CLE, VERSION); } catch { /* rien */ }
    setOuvert(false);
  }
  if (!ouvert) return null;
  const p = PAGES[i], l = langueActuelle() === "fr" ? 0 : 1, dernier = i === PAGES.length - 1;
  return (
    <div role="dialog" aria-modal="true" aria-label={fr("Guide d'utilisation", "User guide")} className="guide fixed inset-0 z-[60] flex flex-col overflow-hidden text-white">
      <div className="relative z-10 flex items-center justify-center pt-5">
        <nav className="flex items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.04] p-1.5 backdrop-blur">
          {PAGES.map((_, k) => (
            <button key={k} type="button" onClick={() => setI(k)} aria-label={`${k + 1}`}
              className={`grid size-9 place-items-center rounded-full text-[12px] tabular-nums transition-colors ${k === i ? "bg-white/[0.12] text-white" : "text-white/45 hover:text-white/80"}`}>{k + 1}</button>
          ))}
        </nav>
        <button type="button" onClick={fermer} aria-label={fr("Fermer", "Close")} className="absolute right-5 top-5 grid size-9 place-items-center rounded-full text-white/50 hover:bg-white/[0.08] hover:text-white"><X size={18} /></button>
      </div>

      <div key={i} className="guide-entree relative z-10 flex min-h-0 flex-1 flex-col items-center px-8 pt-7">
        <div className="flex flex-wrap justify-center gap-2">
          {p.tags.map((t) => <span key={t[0]} className="rounded-full border border-white/[0.08] bg-white/[0.05] px-3.5 py-1 text-[12.5px] text-white/85">{t[l]}</span>)}
        </div>
        <h1 className="guide-titre m-0 mt-5 text-center">
          <span className="block text-white/45">{p.gris[l]}</span>
          <span className="block">{p.blanc[l]}</span>
        </h1>
        <p className="m-0 mt-4 max-w-[620px] text-center text-[15px] leading-relaxed text-white/55">{p.texte[l]}</p>
        {p.faire.length > 0 && (
          <div className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-1.5 text-[13px] text-white/70">
            {p.faire.map((f, k) => <span key={k} className="flex items-center gap-2"><span className="grid size-5 place-items-center rounded-full bg-white/[0.08] text-[11px]">{k + 1}</span>{f[l]}</span>)}
          </div>
        )}
        <div className="relative mt-10 min-h-0 w-full flex-1"><Scene p={p} l={l} /></div>
      </div>

      <div className="relative z-10 flex items-center justify-center gap-3 pb-6 pt-3">
        {i > 0 && (
          <button type="button" onClick={() => setI(i - 1)} className="flex h-12 items-center gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.05] px-5 text-[14px] text-white hover:bg-white/[0.09]">
            <ArrowLeft size={16} />{fr("Précédent", "Back")}
          </button>
        )}
        {p.lien && (
          <button type="button" onClick={() => { fermer(); naviguer(p.lien!); }} className="flex h-12 items-center rounded-2xl border border-white/[0.08] bg-[#141414] px-5 text-[14px] text-white hover:bg-[#1c1c1c]">
            {dernier ? fr("Ajouter un appareil", "Add a device") : fr("Essayer", "Try it")}
          </button>
        )}
        <button type="button" onClick={() => (dernier ? fermer() : setI(i + 1))} className="guide-principal flex h-12 items-center gap-2 rounded-2xl px-6 text-[14px] font-medium">
          {dernier ? fr("Commencer", "Get started") : fr("Suivant", "Next")}{!dernier && <ArrowRight size={16} />}
        </button>
      </div>
    </div>
  );
}
