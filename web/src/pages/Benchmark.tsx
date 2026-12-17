// page Benchmark, dans le moule de Cherry Studio : la liste des benchmarks à gauche (comme des discussions),
// l'espace de travail à droite (nouveau benchmark, détail d'un résultat, ou comparaison de plusieurs résultats)
import { Check, FileDown, ListFilter, Flame, Gauge, GitCompareArrows, MessageSquareText, Plus, Send, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, estLLM, toast, useEtat, type Tache } from "../api";
import { DetailApi, ms, nb } from "../components/BenchApi";
import { MarqueConnexion, useConnexions, type Connexion } from "../components/Connexions";
import { Statut } from "../components/Statut";
import { DebitEnvoi } from "../components/DebitEnvoi";
import { LogoDepot } from "../components/LogoDepot";
import { IconeEdge, IconeGroupe } from "../components/IconeEdge";
import { LogoTest } from "../components/Logos";
import { langueActuelle, nomTest, useLangue } from "../i18n";
import { lien, naviguer, nomModele, octets, surAppareil, useRoute } from "../outils";
import { MenuAppareils, MenuModeles } from "./Discussion";
import { DetailTest } from "./Tests";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
type Groupe = { id: string; nom: string; ids: string[]; [k: string]: any };

// quatre questions ; chacune lance un test existant du serveur (sa variante choisit lequel)
type Variante = { type: string; nom: () => string; duree: string; detail: () => string; gpu?: boolean };
type Question = { id: string; icone: typeof Gauge; nom: () => string; question: () => string; variantes: Variante[] };
const QUESTIONS: Question[] = [
  { id: "vitesse", icone: Gauge, nom: () => fr("Vitesse", "Speed"), question: () => fr("À quelle vitesse ce modèle lit et écrit ici ?", "How fast does this model read and write here?"),
    variantes: [{ type: "rapide", nom: () => fr("Mesure", "Measure"), duree: "≈ 1 min", detail: () => fr("Écriture, lecture du prompt, premier token, mémoire.", "Decode, prefill, first token, memory.") }] },
  { id: "conversation", icone: MessageSquareText, nom: () => fr("Conversation longue", "Long conversation"), question: () => fr("Que se passe-t-il quand la conversation s'allonge ?", "What happens as the conversation grows?"),
    variantes: [
      { type: "contexte_long", nom: () => fr("Ralentissement", "Slowdown"), duree: "≈ 3 min", detail: () => fr("La vitesse à 1 K, 4 K, 8 K… tokens de contexte.", "Speed at 1K, 4K, 8K… tokens of context.") },
      { type: "limite_memoire", nom: () => fr("Contexte maximal", "Max context"), duree: "≈ 5 min", detail: () => fr("Le plus long contexte avant que la mémoire déborde.", "The longest context before memory overflows.") },
    ] },
  { id: "endurance", icone: Flame, nom: () => fr("Endurance", "Endurance"), question: () => fr("L'appareil tient-il dans la durée ?", "Does the device hold up over time?"),
    variantes: [
      { type: "chauffe", nom: () => fr("Chauffe", "Heat"), duree: "5 min", detail: () => fr("Génère sans arrêt 5 minutes : la vitesse baisse-t-elle quand ça chauffe ?", "Generates for 5 minutes: does speed drop as it heats up?") },
      { type: "demarrage", nom: () => fr("Démarrage", "Startup"), duree: "≈ 2 min", detail: () => fr("Temps de chargement du modèle, à froid puis à chaud.", "Model load time, cold then warm.") },
    ] },
  { id: "reglages", icone: SlidersHorizontal, nom: () => fr("Meilleurs réglages", "Best settings"), question: () => fr("Quels réglages font répondre ce modèle le plus vite ici ?", "Which settings make this model answer fastest here?"),
    variantes: [
      { type: "optimisation", nom: () => fr("Moteur", "Engine"), duree: "≈ 5 à 10 min", detail: () => fr("Threads, micro-batch, KV cache : essaie et garde le plus rapide, avec un bouton Appliquer.", "Threads, micro-batch, KV cache: tries and keeps the fastest, with an Apply button.") },
      { type: "quantification", nom: () => fr("Quantification", "Quantization"), duree: "≈ 2 min / version", detail: () => fr("Q4 contre Q8 du même modèle : vitesse, mémoire, qualité.", "Q4 vs Q8 of the same model: speed, memory, quality.") },
      { type: "gpu", nom: () => "GPU", duree: "≈ 3 min", gpu: true, detail: () => fr("0, la moitié ou toutes les couches sur le GPU.", "0, half or all layers on the GPU.") },
    ] },
];
const QUESTION_DE: Record<string, Question> = Object.fromEntries(QUESTIONS.flatMap((q) => q.variantes.map((v) => [v.type, q])));
const nomBench = (x: Tache) => {
  if (x.type === "benchmark_cnx") return fr("Vitesse", "Speed");
  const q = QUESTION_DE[x.sous_type ?? ""];
  const v = q?.variantes.find((v) => v.type === x.sous_type);
  return q ? (q.variantes.length > 1 ? `${q.nom()} · ${v!.nom()}` : q.nom()) : nomTest(x.sous_type ?? "");
};
// chiffres comparables d'un résultat, quelle que soit sa source
const chiffres = (x: Tache) => {
  const r: any = x.resultat ?? {};
  if (x.type === "benchmark_cnx") return { ecriture: r.resume?.court?.ecriture, lecture: r.resume?.long?.lecture, ttft: r.resume?.court?.ttft, memoire: null, temp: null };
  return { ecriture: r.ecriture_tokens_s, lecture: r.prefill_tokens_s, ttft: r.ttft_s, memoire: r.memoire_octets, temp: r.temp_max_c };
};

export function Benchmark() {
  useLangue();
  const { parties, params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const tachesVivantes = useEtat((e) => e.taches);
  const connexions = useConnexions();
  const [groupes, setGroupes] = useState<Groupe[]>([]);
  const [liste, setListe] = useState<Tache[]>([]);
  const [choix, setChoix] = useState<string[] | null>(null);
  useEffect(() => {
    api<any[]>("/api/groupes").then((g) => setGroupes(g.map((x) => ({ ...x, ids: x.membres.map((m: any) => m.id ?? m) }))), () => {});
  }, []);
  // la liste suit les tâches en direct : un benchmark lancé ou fini la met à jour
  const signature = Object.values(tachesVivantes).filter((x) => x.type === "test" || x.type === "benchmark_cnx").map((x) => x.id + x.etat).join();
  useEffect(() => {
    Promise.all([api<Tache[]>("/api/taches?type=test"), api<Tache[]>("/api/taches?type=benchmark_cnx")])
      .then(([a, b]) => setListe([...a, ...b].sort((x, y) => y.cree - x.cree)), () => {});
  }, [signature]);

  const ouvert = parties[1] && !["tester", "optimiser", "depanner", "resultats", "comparer"].includes(parties[1]) ? parties[1] : null;
  const comparer = parties[1] === "comparer" ? (params.get("ids") ?? "").split(",").filter(Boolean) : null;
  const courant = ouvert ? liste.find((x) => x.id === ouvert) ?? tachesVivantes[ouvert] : null;

  const cible = (x: Tache) => {
    if (x.appareil?.startsWith("cnx:")) return { nom: connexions.find((c) => `cnx:${c.id}` === x.appareil)?.nom ?? "API", logo: () => <MarqueConnexion genre={connexions.find((c) => `cnx:${c.id}` === x.appareil)?.genre} /> };
    const aides: string[] = (x.parametres as any)?.reglages?.aides ?? [];
    const g = aides.length ? groupes.find((g) => [x.appareil, ...aides].every((m) => g.ids.includes(m!))) : undefined;
    const a = x.appareil ? appareils[x.appareil] : undefined;
    return { nom: g ? g.nom : a?.nom || x.appareil || "?", logo: (t: number) => (g ? <IconeGroupe taille={t + 2} /> : <IconeEdge taille={t + 2} />) };
  };
  const [filtre, setFiltre] = useState<{ cible?: string; question?: string; sansEchec?: boolean }>({});
  const [menuFiltre, setMenuFiltre] = useState(false);
  const qDe = (x: Tache) => (x.type === "benchmark_cnx" ? "vitesse" : QUESTION_DE[x.sous_type ?? ""]?.id ?? "vitesse");
  const cibles = useMemo(() => { const m = new Map<string, ReturnType<typeof cible>>(); for (const x of liste) { const c = cible(x); if (!m.has(c.nom)) m.set(c.nom, c); } return [...m.values()]; }, [liste, groupes, connexions, appareils]);
  const nbFiltres = (filtre.cible ? 1 : 0) + (filtre.question ? 1 : 0) + (filtre.sansEchec ? 1 : 0);
  const visibles = liste.filter((x) => (!filtre.cible || cible(x).nom === filtre.cible) && (!filtre.question || qDe(x) === filtre.question) && (!filtre.sansEchec || (x.etat !== "erreur" && x.etat !== "annule")));
  const jours = useMemo(() => {
    const debut = new Date(); debut.setHours(0, 0, 0, 0);
    const d = debut.getTime() / 1000;
    const g: [string, Tache[]][] = [[fr("Aujourd'hui", "Today"), []], [fr("Hier", "Yesterday"), []], [fr("Cette semaine", "This week"), []], [fr("Plus ancien", "Older"), []]];
    for (const x of visibles) g[x.cree >= d ? 0 : x.cree >= d - 86400 ? 1 : x.cree >= d - 7 * 86400 ? 2 : 3][1].push(x);
    return g.filter(([, l]) => l.length);
  }, [visibles]);

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-[290px] shrink-0 flex-col border-r-[0.5px] border-border bg-foreground/[0.015]">
        <div className="flex items-center gap-2 px-4 pb-2 pt-5">
          <div className="flex-1 text-[17px] font-semibold tracking-[-0.01em]">Benchmark</div>
          <div className="relative">
            <button type="button" onClick={() => setMenuFiltre(!menuFiltre)} title={fr("Filtrer la liste", "Filter the list")}
              className={`relative grid size-8 place-items-center rounded-full ${menuFiltre || nbFiltres ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"}`}>
              <ListFilter size={15} strokeWidth={1.75} />
              {nbFiltres > 0 && <span className="absolute -right-0.5 -top-0.5 grid size-4 place-items-center rounded-full bg-foreground text-[9.5px] font-semibold text-background">{nbFiltres}</span>}
            </button>
            {menuFiltre && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuFiltre(false)} />
                <div className="absolute left-1/2 top-10 z-50 w-[268px] -translate-x-1/2 rounded-2xl border-[0.5px] border-border bg-background p-2 shadow-[0_12px_40px_-8px_rgba(0,0,0,0.25)] dark:border-white/[0.1] dark:bg-[#1c1c1f]">
                  <div className="px-2 pb-1 pt-1.5 text-[11px] text-muted-foreground">{fr("Appareil", "Device")}</div>
                  {cibles.map((c) => {
                    const on = filtre.cible === c.nom;
                    return (
                      <button key={c.nom} type="button" onClick={() => setFiltre({ ...filtre, cible: on ? undefined : c.nom })}
                        className={`flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left text-[13px] ${on ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]"}`}>
                        <span className="grid size-6 place-items-center text-muted-foreground">{c.logo(14)}</span>
                        <span className="flex-1 truncate">{c.nom}</span>
                        <span className="text-[11.5px] tabular-nums text-muted-foreground">{liste.filter((x) => cible(x).nom === c.nom).length}</span>
                        {on && <Check size={14} />}
                      </button>
                    );
                  })}
                  <div className="mx-2 my-1.5 h-px bg-border" />
                  <div className="px-2 pb-1 text-[11px] text-muted-foreground">{fr("Test", "Test")}</div>
                  <div className="grid grid-cols-2 gap-1">
                    {QUESTIONS.map((q) => {
                      const on = filtre.question === q.id;
                      return (
                        <button key={q.id} type="button" onClick={() => setFiltre({ ...filtre, question: on ? undefined : q.id })}
                          className={`flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[12.5px] ${on ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]"}`}>
                          <LogoTest question={q.id} taille={20} /><span className="truncate">{({ conversation: fr("Conversation", "Conversation"), reglages: fr("Réglages", "Settings") } as Record<string, string>)[q.id] ?? q.nom()}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mx-2 my-1.5 h-px bg-border" />
                  <button type="button" onClick={() => setFiltre({ ...filtre, sansEchec: !filtre.sansEchec })} className="flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-[13px] hover:bg-foreground/[0.04]">
                    <span className="flex-1 text-left">{fr("Masquer les échecs", "Hide failures")}</span>
                    <span className={`relative h-[18px] w-[30px] rounded-full transition-colors ${filtre.sansEchec ? "bg-foreground" : "bg-foreground/15"}`}><span className={`absolute top-[2px] size-[14px] rounded-full bg-background transition-all ${filtre.sansEchec ? "left-[14px]" : "left-[2px]"}`} /></span>
                  </button>
                  {nbFiltres > 0 && <button type="button" onClick={() => setFiltre({})} className="mt-1 w-full rounded-[10px] px-2 py-1.5 text-[12.5px] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground">{fr("Tout afficher", "Show all")}</button>}
                </div>
              </>
            )}
          </div>
          {!choix && <button type="button" onClick={() => setChoix([])} title={fr("Comparer des tests entre eux", "Compare tests side by side")}
            className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"><GitCompareArrows size={15} strokeWidth={1.75} /> {fr("Comparer", "Compare")}</button>}
        </div>
        <div className="px-3 pb-2">
          {choix ? (
            <div className="rounded-[12px] bg-foreground/[0.04] p-2.5">
              <div className="mb-2 flex items-center gap-2 px-0.5 text-[12.5px] font-medium"><GitCompareArrows size={15} strokeWidth={1.75} /> {fr("Comparaison entre tests", "Compare tests")}
                <button type="button" onClick={() => setChoix(null)} aria-label={fr("Annuler", "Cancel")} className="ml-auto grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/[0.06]"><X size={13} /></button></div>
              <div className="mb-2 px-0.5 text-[11.5px] text-muted-foreground">{fr("Touchez les tests à mettre côte à côte.", "Tap the tests to put side by side.")}</div>
              <button type="button" disabled={choix.length < 2} onClick={() => { naviguer(`/benchmark/comparer?ids=${choix.join(",")}`); setChoix(null); }}
                className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[9px] bg-foreground text-[12.5px] font-medium text-background disabled:opacity-35">
                {fr("Comparer", "Compare")}{choix.length ? ` · ${choix.length}` : ""}
              </button>
            </div>
          ) : (
            <a href="/benchmark" onClick={(e) => lien(e, "/benchmark")}
              className={`flex h-9 items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium ${!ouvert && !comparer ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.05]"}`}><Plus size={15} /> {fr("Nouveau benchmark", "New benchmark")}</a>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-2 pb-4">
          {jours.map(([titre, l]) => (
            <div key={titre}>
              <div className="px-3 pb-1 pt-3 text-[11px] text-muted-foreground">{titre}</div>
              {l.map((x) => {
                const c = cible(x), n = chiffres(x), coche = choix?.includes(x.id);
                const actif = x.id === ouvert || comparer?.includes(x.id);
                return (
                  <a key={x.id} href={`/benchmark/${x.id}`}
                    onClick={(e) => { if (choix) { e.preventDefault(); if (x.etat === "termine") setChoix(coche ? choix.filter((i) => i !== x.id) : [...choix, x.id]); } else lien(e, `/benchmark/${x.id}`); }}
                    className={`group flex items-center gap-3 rounded-[12px] px-2.5 py-2 ${actif || coche ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]"} ${choix && x.etat !== "termine" ? "opacity-40" : ""}`}>
                    {coche ? <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-foreground text-background"><Check size={15} /></span>
                      : <LogoTest question={x.type === "benchmark_cnx" ? "vitesse" : QUESTION_DE[x.sous_type ?? ""]?.id ?? "vitesse"} taille={34} />}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{nomBench(x)}</span>
                        {x.etat === "termine" && n.ecriture != null ? <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{nb(n.ecriture)} tok/s</span> : <Statut x={x} />}
                      </span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
                        <LogoDepot depot={x.modele ?? ""} taille={13} />
                        <span className="min-w-0 flex-1 truncate">{nomModele(x.modele ?? "")}</span>
                        <span className="flex w-[86px] shrink-0 items-center justify-end gap-1">{c.logo(13)}<span className="truncate">{c.nom}</span></span>
                      </span>
                    </span>
                  </a>
                );
              })}
            </div>
          ))}
          {!liste.length && <p className="px-3 pt-4 text-[12.5px] text-muted-foreground">{fr("Aucun benchmark pour l'instant.", "No benchmark yet.")}</p>}
        </div>
      </aside>
      <main className="relative min-w-0 flex-1 overflow-auto">
        <a href="/api/rapport.pdf" download title={fr("Rapport PDF de tous les résultats", "PDF report of all results")}
          className="absolute right-3 top-2.5 z-20 grid size-[34px] place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"><FileDown size={18} strokeWidth={1.75} /></a>
        <div className="mx-auto max-w-[980px] px-8 py-7">
          {comparer ? <Comparaison ids={comparer} liste={liste} cible={cible} />
            : courant ? (courant.type === "benchmark_cnx" ? <EnteteApi x={courant} cible={cible(courant)} /> : <DetailTest key={courant.id} id={courant.id} integre />)
            : ouvert ? null
            : <Nouveau groupes={groupes} connexions={connexions} depart={params.get("appareil") ?? ""} />}
        </div>
      </main>
    </div>
  );
}

function EnteteApi({ x, cible }: { x: Tache; cible: { nom: string; logo: (t: number) => React.ReactNode } }) {
  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <LogoDepot depot={x.modele ?? ""} taille={40} />
        <div className="min-w-0 flex-1">
          <div className="text-[19px] font-semibold tracking-[-0.01em]">{fr("Vitesse", "Speed")} · {nomModele(x.modele ?? "")}</div>
          <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">{cible.logo(15)} {cible.nom}</div>
        </div>
        <Statut x={x} />
      </div>
      <DetailApi id={x.id} />
    </>
  );
}

// ---------- nouveau benchmark : où, quel modèle, quelle question ----------
function Nouveau({ groupes, connexions, depart }: { groupes: Groupe[]; connexions: Connexion[]; depart: string }) {
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock).filter(estLLM);
  const taches = useEtat((e) => e.taches);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const [cible, setCible] = useState(depart || approuves.find((a) => a.en_ligne)?.id || approuves[0]?.id || "");
  const [choisi, setChoisi] = useState("");
  const [question, setQuestion] = useState("");
  const [variantes, setVariantes] = useState<Record<string, string>>({});
  const [essais, setEssais] = useState(3);
  const [part, setPart] = useState(false);

  const groupe = groupes.find((g) => `groupe:${g.id}` === cible);
  const cnx = cible.startsWith("cnx:") ? connexions.find((c) => `cnx:${c.id}` === cible) : undefined;
  const a = !groupe && !cnx ? appareils[cible] : undefined;
  // compatibilité des modèles avec l'appareil (présent, tient en mémoire), comme dans Discussion
  const [compat, setCompat] = useState<Record<string, any> | null>(null);
  const [reseau, setReseau] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/api/connexions/modeles").then(setReseau, () => {}); }, []);
  const edge = groupe ? groupe.ids[0] ?? "" : a?.id ?? "";
  useEffect(() => { setCompat(null); if (edge) api<Record<string, any>>(`/api/stock/compat?appareil=${encodeURIComponent(edge)}`).then(setCompat, () => {}); }, [edge, stock.length]);
  const reseauIci = cnx ? reseau.filter((m) => m.connexion === cnx.id && !m.hors_ligne) : [];
  const premier = cnx ? (reseauIci[0] ? `cnx:${cnx.id}|${reseauIci[0].id}` : "") : stock[0]?.id ?? "";
  const valeur = choisi && (cnx ? choisi.startsWith(`cnx:${cnx.id}|`) : !choisi.startsWith("cnx:")) ? choisi : premier;
  const modele = valeur.startsWith("cnx:") ? valeur.split("|").slice(1).join("|") : valeur;
  const ficheStock = stock.find((m) => m.id === modele);
  const fiche = cnx ? { ici: true, taille: undefined as number | undefined } : ficheStock && { ici: groupe ? true : surAppareil(a, ficheStock) || !!(compat?.[modele]?.sur_edge || compat?.[modele]?.charge), taille: ficheStock.taille_octets };
  const enLigne = cnx ? !!cnx.actif : groupe ? groupe.ids.filter((m) => appareils[m]?.en_ligne).length > 1 : !!a?.en_ligne;
  const envoi = a && Object.values(taches).find((x) => x.type === "envoi" && x.etat === "en_cours" && x.appareil === a.id && x.modele === modele);
  const permises = (q: Question) => (cnx || groupe ? q.id === "vitesse" : true);
  const q = QUESTIONS.find((q) => q.id === question && permises(q));
  const variantesQ = (q?.variantes ?? []).filter((v) => !v.gpu || (a?.acceleration && a.acceleration !== "cpu"));
  const v = variantesQ.find((v) => v.type === variantes[q?.id ?? ""]) ?? variantesQ[0];

  const lancer = async () => {
    setPart(true);
    try {
      const r = cnx ? await api<{ tache: string }>(`/api/connexions/${cnx.id}/benchmark`, { corps: { modele, repetitions: essais } })
        : await api<{ tache: string }>("/api/tests", { corps: { type: v!.type, appareil: groupe ? `groupe:${groupe.id}` : cible, modele, reglages: { objectif: "equilibre" }, options: v!.type === "chauffe" ? { duree_s: 300 } : {} } });
      naviguer(`/benchmark/${r.tache}`);
    } catch (e: any) { toast(e.message, "erreur"); } finally { setPart(false); }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-170px)] max-w-[760px] flex-col justify-center gap-5 pb-10">
      <div className="mb-2 text-center">
        <div className="text-[26px] font-semibold tracking-[-0.02em]">{fr("Que voulez-vous mesurer ?", "What do you want to measure?")}</div>

      </div>

      <div className="rounded-[20px] border-[0.5px] border-border bg-popover p-2 shadow-[0_2px_12px_rgba(0,0,0,.04)] dark:border-white/10 dark:bg-white/[0.03]">
        <div className="flex flex-wrap items-center gap-2 px-2 pb-1 pt-1.5">
          {q && v ? <>
          <LogoTest question={q.id} taille={22} />
          <span className="text-[13.5px] font-medium">{q.nom()}</span>
          {variantesQ.length > 1 && (
            <div className="ml-1 flex rounded-lg bg-foreground/[0.05] p-0.5">
              {variantesQ.map((x) => <button key={x.type} type="button" onClick={() => setVariantes({ ...variantes, [q.id]: x.type })}
                className={`h-6 rounded-md px-2.5 text-[12px] ${x.type === v.type ? "bg-popover font-medium shadow-sm dark:bg-white/10" : "text-muted-foreground"}`}>{x.nom()}</button>)}
            </div>
          )}
          <span className="ml-auto text-[12px] tabular-nums text-muted-foreground">{cnx ? `≈ ${essais} min` : v.duree}</span>
          </> : <span className="text-[13.5px] text-muted-foreground">{fr("Choisissez un test ci-dessous", "Choose a test below")}</span>}
        </div>
        {q && v && <div className="px-2 pb-2 text-[12.5px] text-muted-foreground">{cnx ? fr("Prompt court pour l'écriture, prompt long (~1 000 tokens) pour la lecture.", "Short prompt for decode, long prompt (~1,000 tokens) for prefill.") : v.detail()}</div>}
        <div className="flex flex-wrap items-center gap-1 border-t-[0.5px] border-border pt-1.5 dark:border-white/10">
          <MenuAppareils appareils={approuves} groupes={groupes} valeur={cible} onChange={(v) => { setCible(v); setChoisi(""); }} modele={modele} compat={compat} />
          <MenuModeles petit modeles={cnx ? [] : stock} valeur={valeur} onChange={(v) => { setChoisi(v); if (v.startsWith("cnx:")) setCible(`cnx:${v.slice(4).split("|")[0]}`); }} compat={compat} reseau={cnx ? reseauIci : []} />
          {cnx && (
            <label className="ml-1 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">{fr("Essais", "Runs")}
              <select className="h-7 rounded-md bg-transparent px-1 text-[12.5px]" value={essais} onChange={(e) => setEssais(Number(e.target.value))}>{[1, 3, 5].map((n) => <option key={n}>{n}</option>)}</select>
            </label>
          )}
          <button type="button" disabled={!q || !modele || !enLigne || part || (!!a && !fiche?.ici)} onClick={lancer}
            className="ml-auto h-9 rounded-full bg-foreground px-5 text-[13px] font-medium text-background disabled:opacity-35">{fr("Lancer", "Run")}</button>
        </div>
      </div>
      {a && fiche && !fiche.ici && a.en_ligne && (
        <div className="flex items-center gap-3 rounded-xl border-[0.5px] border-border px-4 py-3 text-[13px] dark:border-white/10">
          <Send size={16} className="text-muted-foreground" />
          <div className="flex-1">{envoi ? <DebitEnvoi progression={envoi.progression} taille={fiche.taille} /> : fr(`Ce modèle n'est pas encore sur ${a.nom}.`, `This model is not on ${a.nom} yet.`)}</div>
          {!envoi && <button type="button" className="btn" onClick={() => api("/api/stock/envoyer", { corps: { appareil: a.id, modele } }).catch((e) => toast(e.message, "erreur"))}>{fr("Envoyer", "Send")} · {octets(fiche.taille)}</button>}
        </div>
      )}

      {!enLigne && cible && <p className="-mt-3 text-[12.5px] text-muted-foreground">{groupe ? fr("Il faut au moins deux edges du groupe en ligne.", "At least two edges of the group must be online.") : fr("Cette cible est hors ligne.", "This target is offline.")}</p>}
      <div>
        
        <div className="grid grid-cols-2 gap-2.5">
          {QUESTIONS.map((x) => {
            const ok = permises(x), sel = x.id === q?.id;
            return (
              <button key={x.id} type="button" disabled={!ok} onClick={() => setQuestion(x.id)}
                className={`flex items-center gap-3 rounded-2xl border-[0.5px] px-3.5 py-3 text-left transition-colors disabled:opacity-40 ${sel ? "border-foreground/40 bg-foreground/[0.04]" : "border-border hover:bg-foreground/[0.02] dark:border-white/10"}`}>
                <LogoTest question={x.id} taille={34} />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium">{x.nom()}</span>
                  <span className="block truncate text-[12px] leading-[1.45] text-muted-foreground">{ok ? x.question() : fr("Pas possible sur une machine API ou un groupe.", "Not available on an API machine or a group.")}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

    </div>
  );
}

// ---------- comparaison côte à côte ----------
function Comparaison({ ids, liste, cible }: { ids: string[]; liste: Tache[]; cible: (x: Tache) => { nom: string; logo: (t: number) => React.ReactNode } }) {
  const xs = ids.map((i) => liste.find((x) => x.id === i)).filter(Boolean) as Tache[];
  const lignes: [string, (x: Tache) => number | null | undefined, (v: number) => string, boolean][] = [
    [fr("Écriture", "Decode"), (x) => chiffres(x).ecriture, (v) => `${nb(v)} tok/s`, true],
    [fr("Lecture du prompt", "Prefill"), (x) => chiffres(x).lecture, (v) => `${nb(v, 0)} tok/s`, true],
    [fr("Premier token", "First token"), (x) => chiffres(x).ttft, (v) => ms(v), false],
    [fr("Mémoire du modèle", "Model memory"), (x) => chiffres(x).memoire, (v) => octets(v), false],
    [fr("Température max", "Max temperature"), (x) => chiffres(x).temp, (v) => `${nb(v, 0)} °C`, false],
  ];
  return (
    <div className="grid gap-5">
      <div><div className="text-[22px] font-semibold tracking-[-0.015em]">{fr("Comparaison", "Comparison")}</div><div className="mt-1 text-[13px] text-muted-foreground">{fr(`${xs.length} tests côte à côte`, `${xs.length} tests side by side`)}</div></div>
      <div className="overflow-hidden rounded-xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
        <table className="w-full text-[13px]">
          <thead><tr className="border-b-[0.5px] border-border">
            <th />
            {xs.map((x) => { const c = cible(x); return (
              <th key={x.id} className="px-4 py-4 text-left font-normal">
                <span className="flex items-center gap-2.5"><LogoTest question={x.type === "benchmark_cnx" ? "vitesse" : QUESTION_DE[x.sous_type ?? ""]?.id ?? "vitesse"} taille={32} />
                  <span className="min-w-0"><span className="flex items-center gap-1.5 truncate text-[13px] font-medium">{c.logo(14)}{c.nom}</span>
                  <span className="flex items-center gap-1.5 truncate text-[11.5px] text-muted-foreground"><LogoDepot depot={x.modele ?? ""} taille={12} />{nomModele(x.modele ?? "")}</span></span></span>
              </th>); })}
          </tr></thead>
          <tbody>{lignes.map(([nom, f, fmt, haut]) => {
            const vals = xs.map(f).filter((v): v is number => v != null);
            const meilleur = vals.length > 1 ? (haut ? Math.max(...vals) : Math.min(...vals)) : null;
            return (
              <tr key={nom} className="border-b-[0.5px] border-border last:border-0">
                <td className="whitespace-nowrap px-5 py-4 text-[12.5px] text-muted-foreground">{nom}</td>
                {xs.map((x) => { const v = f(x); return (
                  <td key={x.id} className={`px-4 py-4 tabular-nums ${v != null && v === meilleur ? "font-semibold" : ""}`}>
                    {v == null ? <span className="text-muted-foreground">–</span> : (() => {
                      const max = Math.max(...vals), f = haut ? v / max : Math.min(...vals) / v;
                      return (<div className="grid gap-1.5">
                        <span className="flex items-baseline gap-2">{fmt(v)}{haut && meilleur != null && v !== meilleur && <span className="text-[11px] font-normal text-muted-foreground">{Math.round(100 * f)} %</span>}</span>
                        {haut && <span className="h-1 w-full max-w-[160px] overflow-hidden rounded-full bg-foreground/[0.07]"><span className="block h-full rounded-full" style={{ width: `${Math.max(4, 100 * f)}%`, background: v === meilleur ? "var(--foreground)" : "color-mix(in srgb, var(--foreground) 35%, transparent)" }} /></span>}
                      </div>);
                    })()}
                  </td>); })}
              </tr>);
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
