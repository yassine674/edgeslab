// Trouver un modèle : la page « Marketplace » de Cherry Studio (AGPL-3.0) remplie avec les données d'EdgesLab.
// Mise en page reprise de src/renderer/pages/marketplace/MarketplacePage.tsx : types à gauche, recherche, filtres en
// pastilles, sections avec « Tout voir », grille de cartes, fiche en fenêtre.
import { Brain, Code2, Download, Eye, Layers, MessageSquare } from "lucide-react";
import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@cherrystudio/ui/components/primitives/button";
import { Dialog } from "@cherrystudio/ui/components/primitives/dialog";
import { ScrollArea } from "@cherrystudio/ui/components/primitives/scroll-area";
import { resolveIconRef } from "@cherrystudio/ui/components/icons/registry";
import { useIcon } from "@cherrystudio/ui/components/icons/use-icon";
import {
  MarketplaceCard,
  MarketplaceCardAction,
  MarketplaceCategoryFilter,
  MarketplaceDetailBody,
  MarketplaceDetailContent,
  MarketplaceDetailFooter,
  MarketplaceDetailHeader,
  MarketplaceDetailProperties,
  MarketplaceGrid,
  MarketplaceLoadState,
} from "../cherry/MarketplaceComponents";
import { api, toast, useEtat } from "../api";
import { langueActuelle, useLangue } from "../i18n";
import { octets, vitesse } from "../outils";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

const USAGES = [
  { id: "tous", nom: ["Tous", "All"], icone: Layers, cap: "" },
  { id: "discussion", nom: ["Discuter", "Chat"], icone: MessageSquare, cap: "" },
  { id: "code", nom: ["Code", "Code"], icone: Code2, cap: "code" },
  { id: "raisonnement", nom: ["Raisonner", "Reasoning"], icone: Brain, cap: "raisonnement" },
  { id: "images", nom: ["Vision", "Vision"], icone: Eye, cap: "vision" },
] as const;

type Cible = { id: string; nom: string; groupe: boolean; budget: { utilisable: number } };
type Reco = { depot: string; nom: string; format: string; vitesse: number | null; memoire: number; verdict: string; nb_param: number; raisons?: string[]; moe?: boolean; vitesse_mesuree?: boolean };
type Guide = { appareils: { appareil: string; recommandes: Reco[] }[] };
type Resultat = { depot: string; auteur: string; nom: string; telechargements: number; nb_param: number | null; moe: boolean; estime?: { verdict: string; memoire: number } | null };
type Carte = { id: string; depot: string; nom: string; auteur: string; texte: string; verdict: string; format?: string; memoire?: number; vitesse?: number | null; mesuree?: boolean; nb_param?: number | null; moe?: boolean };

const VERDICT: Record<string, [string, string]> = {
  ok: ["Tient", "Fits"], tient: ["Tient", "Fits"], juste: ["Juste", "Tight"], streaming: ["Streaming", "Streaming"], trop_gros: ["Trop gros", "Too big"],
};
const POINT: Record<string, string> = { ok: "bg-green-500", tient: "bg-green-500", juste: "bg-yellow-500", streaming: "bg-yellow-500", trop_gros: "bg-red-500" };

function Logo({ depot, taille }: { depot: string; taille: number }) {
  const [auteur, nom] = depot.split("/");
  const Icone = useIcon(resolveIconRef(nom ?? depot, (auteur ?? "").toLowerCase()));
  if (Icone) return <Icone.Avatar size={taille} />;
  return (
    <div className="flex items-center justify-center rounded-xl bg-accent text-sm font-medium" style={{ width: taille, height: taille }}>
      {(nom ?? depot).slice(0, 1).toUpperCase()}
    </div>
  );
}

function Etat({ c }: { c: Carte }) {
  const v = VERDICT[c.verdict];
  return (
    <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-foreground-tertiary">
      <span className={`size-1.5 shrink-0 rounded-full ${POINT[c.verdict] ?? "bg-neutral-400"}`} />
      <span className="truncate">
        {v ? fr(v[0], v[1]) : fr("À vérifier", "To check")}
        {c.format ? ` · ${c.format}` : ""}
        {c.memoire ? ` · ${octets(c.memoire)}` : ""}
        {c.vitesse ? ` · ${c.mesuree ? "" : "≈ "}${vitesse(c.vitesse)}` : ""}
      </span>
    </div>
  );
}

export function Trouver({ plein = false }: { plein?: boolean } = {}) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const [cibles, setCibles] = useState<Cible[]>([]);
  useEffect(() => { api<Cible[]>("/api/guide/appareils").then(setCibles, () => {}); }, [Object.keys(appareils).length]);
  const [pour, setPour] = useState("");
  // par défaut : l'appareil en ligne qui a le plus de mémoire utilisable
  const parDefaut = [...cibles].filter((c) => !c.groupe && appareils[c.id]?.en_ligne).sort((a, b) => b.budget.utilisable - a.budget.utilisable)[0];
  const cible = cibles.find((c) => c.id === pour) ?? parDefaut ?? cibles[0];

  const [usage, setUsage] = useState<string>("tous");
  const [saisie, setSaisie] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const m = setTimeout(() => setQ(saisie.trim()), 300); return () => clearTimeout(m); }, [saisie]);

  // recommandés : le moteur de l'application, réponse immédiate (« rapide »)
  const [reco, setReco] = useState<Reco[] | null>(null);
  useEffect(() => {
    if (!cible) return;
    setReco(null);
    const u = usage === "tous" ? "discussion" : usage;
    api<Guide>("/api/guide", { corps: { usage: u, curseur: "equilibre", appareil: cible.id, rapide: true } })
      .then((r) => setReco((r.appareils.find((a) => a.appareil === cible.id) ?? r.appareils[0])?.recommandes ?? []), () => setReco([]));
  }, [cible?.id, usage]);

  // catalogue : recherche texte et filtres, jugés pour l'appareil choisi
  const [liste, setListe] = useState<Resultat[] | null>(null);
  const [echec, setEchec] = useState(false);
  const jeton = useRef(0);
  useEffect(() => {
    if (!cible) return;
    const n = ++jeton.current;
    setListe(null);
    setEchec(false);
    const cap = USAGES.find((u) => u.id === usage)?.cap ?? "";
    const p = Object.entries({ q, cap, pour: cible.id, tient: "1", usage: usage === "tous" ? "" : usage }).filter(([, v]) => v);
    api<{ resultats: Resultat[] }>(`/api/explorer?${new URLSearchParams(p)}`)
      .then((r) => n === jeton.current && setListe(r.resultats), () => n === jeton.current && setEchec(true));
  }, [cible?.id, usage, q]);

  const recommandes: Carte[] = useMemo(() => (reco ?? []).map((r) => ({
    id: `r:${r.depot}`, depot: r.depot, nom: r.nom, auteur: r.depot.split("/")[0], texte: r.raisons?.[0] ?? "",
    verdict: r.verdict, format: r.format, memoire: r.memoire, vitesse: r.vitesse, mesuree: r.vitesse_mesuree, nb_param: r.nb_param, moe: r.moe,
  })), [reco]);
  const tous: Carte[] = useMemo(() => (liste ?? []).map((r) => ({
    id: `c:${r.depot}`, depot: r.depot, nom: r.nom, auteur: r.auteur,
    texte: `${r.auteur}${r.nb_param ? ` · ${(r.nb_param / 1e9).toFixed(1)} Md` : ""}${r.moe ? " · MoE" : ""}`,
    verdict: r.estime?.verdict ?? "", memoire: r.estime?.memoire, nb_param: r.nb_param, moe: r.moe,
  })), [liste]);

  const [voir, setVoir] = useState<Carte | null>(null);
  const declencheur = useRef<HTMLElement | null>(null);
  const ouvrir = (c: Carte) => (e: MouseEvent<HTMLElement>) => { declencheur.current = e.currentTarget; setVoir(c); };

  async function installer(c: Carte) {
    if (!cible || !c.format) { setVoir(c); return; }
    try {
      await api("/api/stock/installer", { corps: { depot: c.depot, format: c.format, appareil: cible.id } });
      toast(fr(`Installation de ${c.nom} lancée`, `Installing ${c.nom}`));
    } catch (e) {
      toast(String(e));
    }
  }

  const carte = (c: Carte) => (
    <MarketplaceCard
      name={c.nom}
      description={c.texte}
      icon={<div className="size-10 shrink-0"><Logo depot={c.depot} taille={40} /></div>}
      onOpen={ouvrir(c)}
      action={
        <MarketplaceCardAction title={fr("Installer", "Install")} aria-label={`${fr("Installer", "Install")} : ${c.nom}`} onClick={() => void installer(c)}>
          <Download className="size-4" />
        </MarketplaceCardAction>
      }>
      <Etat c={c} />
    </MarketplaceCard>
  );

  const titreAppareil = cible ? `${cible.nom} · ${octets(cible.budget.utilisable)}` : "";
  return (
    <div className="cherry flex h-full min-h-0 flex-col bg-background text-foreground" data-testid="trouver-page">
      <div className="flex min-h-0 w-full flex-1 gap-6 px-4 pt-4">
        {!plein && <aside className="w-36 shrink-0 pt-1 lg:w-44" aria-label={fr("Usages", "Uses")}>
          <h2 className="mb-3 px-3 text-xs text-foreground-tertiary">{fr("Usages", "Uses")}</h2>
          <nav className="space-y-1">
            {USAGES.map(({ id, nom, icone: Icone }) => (
              <Button key={id} variant="ghost" aria-pressed={id === usage} onClick={() => setUsage(id)}
                className={"h-9 w-full justify-start rounded-xl px-3 text-sm " + (id === usage ? "bg-accent" : "text-muted-foreground")}>
                <Icone className="size-4" strokeWidth={1.5} />
                <span>{fr(nom[0], nom[1])}</span>
              </Button>
            ))}
          </nav>
        </aside>}
        <main className="@container flex min-h-0 min-w-0 flex-1 flex-col">
          {plein && (
            <div className="mx-auto mb-6 w-full max-w-[720px] pt-6 text-center">
              <h1 style={{ margin: 0 }} className="text-[26px] font-semibold">{fr("Ajouter un modèle", "Add a model")}</h1>
              <p style={{ margin: "6px 0 18px" }} className="text-[14px] text-muted-foreground">{fr("Cherchez sur Hugging Face. EdgesLab indique ce qui tient sur chaque appareil, puis le télécharge sur le PC.", "Search Hugging Face. EdgesLab shows what fits each device, then downloads it to the PC.")}</p>
              <input value={saisie} onChange={(e) => setSaisie(e.target.value)} autoFocus placeholder={fr("Nom d'un modèle : Qwen, Llama, Gemma…", "Model name: Qwen, Llama, Gemma…")}
                aria-label={fr("Rechercher un modèle", "Search a model")}
                className="h-12 w-full rounded-2xl border-[0.5px] border-border bg-foreground/[0.04] px-5 text-[15px] outline-none placeholder:text-muted-foreground focus-visible:border-ring" />
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {USAGES.map(({ id, nom, icone: Icone }) => (
                  <button key={id} type="button" aria-pressed={id === usage} onClick={() => setUsage(id)}
                    className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] ${id === usage ? "bg-foreground/15 font-medium text-foreground" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`}>
                    <Icone className="size-3.5" strokeWidth={1.7} />{fr(nom[0], nom[1])}
                  </button>
                ))}
              </div>
            </div>
          )}
          {plein && <div className="mb-1 text-[12px] text-muted-foreground">{fr("Pour quel appareil ?", "For which device?")}</div>}
          {!plein && <input value={saisie} onChange={(e) => setSaisie(e.target.value)} placeholder={fr("Rechercher un modèle…", "Search a model…")}
            aria-label={fr("Rechercher un modèle", "Search a model")}
            className="mb-3 h-10 w-full shrink-0 rounded-xl border border-border-subtle bg-background-subtle px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring" />}
          <MarketplaceCategoryFilter withAll={false} categories={cibles.map((c) => c.id)} category={cible?.id ?? ""} onCategoryChange={(id) => id && setPour(id)}
            categoryLabel={(id) => { const c = cibles.find((x) => x.id === id); return c ? `${c.nom} · ${octets(c.budget.utilisable)}` : id; }} />
          <ScrollArea className="-mt-[3px] -mr-4 -ml-[3px] min-h-0 flex-1" contentProps={{ className: "space-y-7 pt-[3px] pr-5 pb-4 pl-[3px]" }}>
            {!q && (
              <section>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="text-sm font-medium">{fr(`Recommandés pour ${titreAppareil}`, `Recommended for ${titreAppareil}`)}</h2>
                </div>
                <MarketplaceLoadState loading={reco === null} error={null} empty={reco !== null && !recommandes.length} retry={() => setUsage(usage)} />
                {recommandes.length > 0 && <MarketplaceGrid items={recommandes} renderItem={carte} />}
              </section>
            )}
            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-medium">{q ? fr(`Résultats pour « ${q} »`, `Results for "${q}"`) : fr("Tous les modèles qui tiennent", "All models that fit")}</h2>
              </div>
              <MarketplaceLoadState loading={liste === null && !echec} error={echec ? new Error("explorer") : null} empty={liste !== null && !tous.length}
                retry={() => setQ((x) => x + "")} />
              {tous.length > 0 && <MarketplaceGrid items={tous} renderItem={carte} />}
            </section>
          </ScrollArea>
        </main>
      </div>
      <Dialog open={!!voir} onOpenChange={(o) => { if (!o) setVoir(null); }}>
        <MarketplaceDetailContent onCloseAutoFocus={(e) => { e.preventDefault(); declencheur.current?.focus(); }}>
          {voir && (
            <>
              <MarketplaceDetailHeader name={voir.nom} description={voir.texte || voir.depot} type={voir.auteur}
                icon={<div className="size-14 shrink-0"><Logo depot={voir.depot} taille={56} /></div>} />
              <MarketplaceDetailBody>
                <MarketplaceDetailProperties items={[
                  { label: fr("Sur", "On"), value: cible?.nom ?? "—" },
                  { label: fr("Verdict", "Verdict"), value: VERDICT[voir.verdict] ? fr(VERDICT[voir.verdict][0], VERDICT[voir.verdict][1]) : "—" },
                  { label: fr("Version", "Version"), value: voir.format ?? "—" },
                  { label: fr("Mémoire", "Memory"), value: voir.memoire ? octets(voir.memoire) : "—" },
                  { label: fr("Vitesse", "Speed"), value: voir.vitesse ? `${voir.mesuree ? "" : "≈ "}${vitesse(voir.vitesse)}` : "—" },
                  { label: fr("Taille", "Size"), value: voir.nb_param ? `${(voir.nb_param / 1e9).toFixed(1)} Md${voir.moe ? " · MoE" : ""}` : "—" },
                ]} />
                {voir.texte && <p className="text-sm leading-6 break-words whitespace-pre-wrap text-muted-foreground">{voir.texte}</p>}
                <p className="text-xs text-foreground-tertiary">{voir.depot}</p>
              </MarketplaceDetailBody>
              <MarketplaceDetailFooter>
                <span />
                <Button size="sm" onClick={() => void installer(voir)} disabled={!voir.format}>
                  <Download className="size-4" />
                  {fr("Installer", "Install")}
                </Button>
              </MarketplaceDetailFooter>
            </>
          )}
        </MarketplaceDetailContent>
      </Dialog>
    </div>
  );
}
