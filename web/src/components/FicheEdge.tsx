// Fiche d'un edge, au moule de la maquette 1 : suivi en courbes, modèles en cartes, trajet réseau illustré,
// informations collectées en cartes. Les actions (interface graphique, mémoire, partage) restent dans Appareils.tsx.
import { ChevronDown, Gauge, HardDrive, Microchip, Server, Trash2 } from "lucide-react";
import { useState } from "react";
import { Explication } from "./Constats";
import { api, toast, useEtat, useSeries, type Appareil } from "../api";
import { langueActuelle } from "../i18n";
import { nombre, octets } from "../outils";
import { LogoDepot } from "./LogoDepot";
import { LogoAppareil, LogoPC } from "./Logos";
import type { Route } from "./Routes";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function Titre({ children, droite }: { children: React.ReactNode; droite?: React.ReactNode }) {
  return <div className="mb-2.5 mt-7 flex items-baseline gap-2"><h2 className="m-0 text-[14px] font-semibold">{children}</h2>{droite && <span className="text-[12px] text-muted-foreground">{droite}</span>}</div>;
}

// courbe fine et neutre, sans remplissage ni couleur (style Open WebUI / Cherry Studio)
function Trace({ valeurs, max }: { valeurs: number[]; max: number }) {
  const v = valeurs.slice(-150);
  if (v.length < 2) return <div className="h-[34px]" />;
  const pts = v.map((y, i) => `${(i / (v.length - 1)) * 300},${32 - (Math.min(y, max) / max) * 28}`).join(" ");
  return (
    <svg viewBox="0 0 300 34" preserveAspectRatio="none" className="block h-[34px] w-full text-foreground/40">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function SuiviEdge({ a }: { a: Appareil }) {
  const serie = useSeries(a.id);
  const m = a.mesure;
  if (!a.en_ligne || !m) return <p className="text-[13px] text-muted-foreground">{fr("Pas de mesure : l'appareil est hors connexion.", "No reading: the device is offline.")}</p>;
  const cartes: [string, string, string, number[], number][] = [
    [fr("Mémoire", "Memory"), octets(m.ram_utilisee), `/ ${octets(m.ram_totale)}`, serie.map((x) => x.ram_utilisee), m.ram_totale],
    [fr("Processeur", "CPU"), `${Math.round(m.cpu_pct)} %`, "", serie.map((x) => x.cpu_pct), 100],
    ...(m.gpu_pct != null ? [["GPU", `${Math.round(m.gpu_pct)} %`, "", serie.map((x) => x.gpu_pct ?? 0), 100] as any] : []),
    ...(m.temp_c != null ? [[fr("Température", "Temperature"), `${nombre(m.temp_c, 1)} °C`, "", serie.map((x) => x.temp_c ?? 0), 90] as any] : []),
    ...(m.puissance_w != null ? [[fr("Puissance", "Power"), `${nombre(m.puissance_w, 1)} W`, "", serie.map((x) => x.puissance_w ?? 0), Math.max(10, ...serie.map((x) => x.puissance_w ?? 0))] as any] : []),
    ["Swap", octets(m.swap_utilise), "", serie.map((x) => x.swap_utilise ?? 0), Math.max(1, ...serie.map((x) => x.swap_utilise ?? 0))],
    ...(m.disque_libre != null ? [[fr("Disque libre", "Free disk"), octets(m.disque_libre), "", serie.map((x) => x.disque_libre ?? m.disque_libre), Math.max(1, ...serie.map((x) => x.disque_libre ?? 0))] as any] : []),
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cartes.map(([nom, v, u, s, max]) => (
        <div key={nom} className="rounded-2xl border-[0.5px] border-border px-4 pb-3 pt-3.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
          <div className="text-[12.5px] text-muted-foreground">{nom}</div>
          <div className="mb-2 text-[15px] font-semibold tabular-nums">{v} {u && <span className="text-[12px] font-normal text-muted-foreground">{u}</span>}</div>
          <Trace valeurs={s} max={max} />
        </div>
      ))}
    </div>
  );
}

// santé : une carte, une ligne par constat (point, titre, détail court), comme la maquette
export function SanteEdge({ a }: { a: Appareil }) {
  const liste = a.sante ?? [];
  if (!a.en_ligne) return null;
  return (
    <div className="overflow-hidden rounded-2xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
      {liste.length === 0 && (
        <div className="flex items-center gap-3 px-4 py-3.5 text-[13px]"><span className="size-2 rounded-full bg-[var(--ok-fonce)]" />{fr("Rien à signaler : ni swap, ni bridage, tous les cœurs actifs.", "All clear: no swap, no throttling, all cores online.")}</div>
      )}
      {liste.map((c, i) => (
        <div key={c.code + i} className="flex gap-3 border-t-[0.5px] border-border px-4 py-3 first:border-t-0 dark:border-white/[0.06]">
          <span className={`mt-[7px] size-2 shrink-0 rounded-full ${c.niveau === "probleme" ? "bg-red-500" : "bg-amber-500"}`} />
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px]">{c.titre}</div>
            <div className="text-[12.5px] text-muted-foreground">{c.detail}</div>
            {liste[i + 1]?.conseil !== c.conseil && c.conseil && <div className="mt-0.5 text-[12px] text-muted-foreground/80">{c.conseil}</div>}
          </div>
        </div>
      ))}
      {liste.length > 0 && <div className="border-t-[0.5px] border-border px-4 py-2 dark:border-white/[0.06]"><Explication appareil={a.id} liste={liste} /></div>}
    </div>
  );
}

// modèles sur l'edge : liste avec logo, nom et quelques infos ; 3 visibles, le reste au clic
export function ModelesEdge({ a }: { a: Appareil }) {
  const [tout, setTout] = useState(false);
  const charge = a.moteur?.etat === "pret" ? (a.moteur.modele ?? "") : "";
  const liste = [...(a.modeles_locaux ?? [])].sort((x, y) => y.taille - x.taille);
  if (!liste.length) return <p className="text-[13px] text-muted-foreground">{fr("Aucun modèle sur l'appareil.", "No model on the device.")}</p>;
  const infos = (c: string) => {
    const n = c.split("/").pop()!.replace(/\.gguf$/i, "").replace(/-\d{5}-of-\d{5}$/i, "");
    const quant = n.match(/[-_.](I?Q\d[\w]*|F16|BF16|fp16)$/i)?.[1];
    const base = (quant ? n.slice(0, -quant.length - 1) : n).replace(/-gguf$/i, "");
    const params = base.match(/(\d+(?:\.\d+)?)\s*([BM])\b/i);
    return { base, quant, params: params ? `${params[1]} ${params[2].toUpperCase() === "B" ? fr("Md", "B") : "M"} ${fr("paramètres", "parameters")}` : null };
  };
  const vus = tout ? liste : liste.slice(0, 4);
  return (
    <>
      <div className="mb-2.5 mt-7 flex items-center gap-2">
        <h2 className="m-0 text-[14px] font-semibold">{fr("Modèles sur l'appareil", "Models on the device")}</h2>
        <span className="text-[12px] text-muted-foreground">{liste.length}</span>
        {liste.length > 4 && (
          <button type="button" onClick={() => setTout(!tout)} className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12.5px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">
            {tout ? fr("Réduire", "Show less") : fr(`Tout voir (${liste.length})`, `See all (${liste.length})`)}
            <ChevronDown size={14} className={`transition-transform ${tout ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {vus.map((x) => {
          const { base, quant, params } = infos(x.chemin);
          const actif = !!charge && charge.toLowerCase().includes(base.toLowerCase().slice(0, 12));
          return (
            <div key={x.chemin} className={`group relative flex flex-col gap-3 rounded-2xl border-[0.5px] p-4 dark:bg-white/[0.025] ${actif ? "border-foreground/30" : "border-border dark:border-white/[0.08]"}`}>
              <div className="flex items-start justify-between">
                <LogoDepot depot={base} taille={34} />
                {actif && <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground"><span className="size-1.5 rounded-full bg-[var(--ok-fonce)]" />{fr("chargé", "loaded")}</span>}
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium" title={base}>{base}</div>
                <div className="mt-0.5 text-[12px] text-muted-foreground">{params ?? "–"}</div>
              </div>
              <div className="mt-auto flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                {quant && <span className="rounded-md bg-foreground/[0.06] px-1.5 py-px font-medium text-foreground/80">{quant.toUpperCase()}</span>}
                <span className="tabular-nums">{octets(x.taille)}</span>
              </div>
              <button type="button" title={fr("Effacer de l'appareil", "Delete from device")}
                onClick={() => api(`/api/appareils/${a.id}/supprimer_modele`, { corps: { dossier: x.chemin.split("/")[0] } }).catch((e: any) => toast(e.message, "erreur"))}
                className="absolute bottom-3 right-3 grid size-7 place-items-center rounded-full text-muted-foreground opacity-0 hover:bg-foreground/[0.06] hover:text-foreground group-hover:opacity-100"><Trash2 size={14} /></button>
            </div>
          );
        })}
      </div>
    </>
  );
}

// trajet PC -> (relais) -> edge, dessiné avec les logos ; au-dessus des routes détaillées
export function TrajetEdge({ a, active }: { a: Appareil; active?: Route }) {
  const appareils = useEtat((e) => e.appareils);
  const relais = active?.type === "via" && active.via ? appareils[active.via] : undefined;
  const lien = !active ? fr("aucune route", "no route") : active.cable ? fr("câble", "cable") : active.type === "direct" || active.type === "via" ? fr("réseau local", "local network") : active.type === "tailscale" ? "Tailscale" : active.type === "pont" ? "Funnel" : "iroh";
  const Noeud = ({ logo, nom, sous }: { logo: React.ReactNode; nom: string; sous: string }) => (
    <div className="flex w-[120px] flex-col items-center gap-1 text-center">{logo}<span className="text-[13px] font-medium">{nom}</span><span className="text-[11.5px] text-muted-foreground">{sous}</span></div>
  );
  const Fil = ({ texte }: { texte: string }) => (
    <div className="relative mb-9 flex flex-1 items-center">
      <span className="size-[7px] shrink-0 rounded-full border-[1.5px] border-foreground/40 bg-background" />
      <div className="relative h-[2px] flex-1 overflow-hidden rounded-full bg-foreground/[0.1]">{active && <span className="fil-flux absolute inset-y-0 w-1/4 rounded-full bg-gradient-to-r from-transparent via-foreground/50 to-transparent" />}</div>
      <span className="size-[7px] shrink-0 rounded-full border-[1.5px] border-foreground/40 bg-background" />
      <span className="absolute left-1/2 top-[-24px] -translate-x-1/2 whitespace-nowrap rounded-full border-[0.5px] border-border bg-background px-2.5 py-0.5 text-[11.5px] text-muted-foreground">{texte}</span>
    </div>
  );
  return (
    <div className="flex items-center gap-2 rounded-2xl border-[0.5px] border-border px-8 py-5 dark:border-white/[0.08] dark:bg-white/[0.025]">
      <Noeud logo={<LogoPC taille={44} />} nom={fr("Ce PC", "This PC")} sous="EdgesLab" />
      <Fil texte={lien} />
      {relais && <><Noeud logo={<LogoAppareil famille={relais.fiche?.famille} taille={44} />} nom={relais.nom} sous={fr("relais", "relay")} /><Fil texte={fr("câble", "cable")} /></>}
      <Noeud logo={<LogoAppareil famille={a.fiche?.famille} taille={44} />} nom={a.nom} sous={active?.mesure?.latence_ms != null ? `${nombre(active.mesure.latence_ms, 1)} ms${active.mesure.debit_mbps ? ` · ${active.mesure.debit_mbps} Mbit/s` : ""}` : a.en_ligne ? fr("en ligne", "online") : fr("hors ligne", "offline")} />
    </div>
  );
}

// informations collectées sur l'edge : moteur, modèle chargé, matériel, système
export function InfosEdge({ a, accel }: { a: Appareil; accel: string }) {
  const mat = a.materiel ?? {}, m = a.mesure, mo = a.moteur;
  const Carte = ({ icone: I, teinte, titre, lignes, tete }: { icone: React.ElementType; teinte: string; titre: string; tete?: React.ReactNode; lignes: [string, React.ReactNode][] }) => (
    <div className="rounded-2xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
      <div className="mb-3 flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${teinte} 14%, transparent)`, color: teinte }}><I size={16} /></span>
        <span className="text-[13.5px] font-semibold">{titre}</span>
      </div>
      {tete}
      <dl className="m-0 grid gap-2">
        {lignes.filter(([, v]) => v != null && v !== "" && v !== "–").map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-3 text-[12.5px]"><dt className="text-muted-foreground">{k}</dt><dd className="m-0 truncate text-right tabular-nums">{v}</dd></div>
        ))}
      </dl>
    </div>
  );
  const choisi = a.moteur_choisi;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-3">
      <Carte icone={Server} teinte="#0ea5e9" titre={fr("Moteur d'inférence", "Inference engine")}
        lignes={[
          [fr("Moteur", "Engine"), choisi?.titre ?? "llama.cpp"],
          [fr("Variante", "Variant"), choisi?.variante],
          [fr("Accélération", "Acceleration"), accel],
          [fr("État", "State"), choisi ? (choisi.ok ? fr("essayé sur l'appareil", "tested on device") : fr("à vérifier", "to check")) : mo?.etat],
          ["Agent EdgesLab", a.agent?.version ? `${a.agent.version}${a.agent.a_jour ? "" : fr(" · mise à jour dispo", " · update available")}` : null],
        ]} />
      <Carte icone={Microchip} teinte="#10b981" titre={fr("Matériel", "Hardware")}
        lignes={[
          [fr("Carte", "Board"), a.fiche?.nom_carte],
          [fr("Processeur", "CPU"), mat.processeur],
          [fr("Cœurs", "Cores"), mat.coeurs_physiques ? `${mat.coeurs_physiques}${mat.coeurs ? ` / ${mat.coeurs} log.` : ""}` : null],
          ["GPU", mat.gpu?.nom ? `${mat.gpu.nom}${mat.gpu.cuda ? ` · CUDA ${mat.gpu.cuda}` : ""}` : fr("aucun", "none")],
          ["RAM", `${octets(mat.ram_totale)}${a.fiche?.type_memoire ? ` ${a.fiche.type_memoire}` : ""}`],
          [fr("Bande passante", "Bandwidth"), a.fiche?.bande_passante_go_s ? `${nombre(a.fiche.bande_passante_go_s, 1)} Go/s` : null],
        ]} />
      <Carte icone={HardDrive} teinte="#f59e0b" titre={fr("Système et stockage", "System and storage")}
        lignes={[
          [fr("Système", "System"), mat.systeme],
          ["glibc", mat.glibc],
          [fr("Disque libre", "Free disk"), octets(m?.disque_libre ?? mat.disque?.libre)],
          [fr("Modèles stockés", "Stored models"), a.modeles_locaux?.length ? `${a.modeles_locaux.length} · ${octets(a.modeles_locaux.reduce((s, x) => s + (x.taille || 0), 0))}` : null],
          [fr("Agent en mémoire", "Agent memory"), m?.agent_rss ? octets(m.agent_rss) : null],
        ]} />
      {a.rendement != null && (
        <Carte icone={Gauge} teinte="#ef4444" titre={fr("Rendement mesuré", "Measured efficiency")}
          lignes={[[fr("Part du plafond mémoire", "Share of memory ceiling"), `${Math.round(a.rendement * 100)} %`], [fr("Surcoût du moteur", "Engine overhead"), a.surcout_moteur != null ? octets(a.surcout_moteur) : null]]} />
      )}
    </div>
  );
}


