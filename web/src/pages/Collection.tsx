// Modèles : deux écrans. « Mes modèles » montre le stock du PC en cartes (comme Open WebUI) :
// caractéristiques, capacités, et sur quels edges chaque modèle se trouve (pile d'icônes, tient avec beaucoup d'edges).
// « Ajouter un modèle » ouvre la recherche Hugging Face en grand.
import { ArrowLeft, Check, ChevronDown, Layers, ListFilter, Brain, Code2, Eye, Image as ImageIcon, Mic, Wrench, FlaskConical, MessageSquare, Plus, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, estLLM, rechargerStock, toast, useEtat, type ModeleStock } from "../api";
import { MarqueAppareil } from "../components/commun";
import { BoutonApi, MarqueConnexion, ouvrirConnexion, useConnexions } from "../components/Connexions";
import { LogoDepot } from "../components/LogoDepot";
import { LogoAppareil } from "../components/Logos";
import { langueActuelle, t, useLangue } from "../i18n";
import { lien, naviguer, octets, parametres, useRoute } from "../outils";
import { Trouver } from "./Trouver";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

const nomSeul = (id: string) => id.split(":")[0].split("/").pop()!.replace(/-GGUF$/i, "");
const quant = (id: string) => id.split(":")[1] ?? "";
function famille(id: string) {
  const n = nomSeul(id);
  const f = n.match(/^[A-Za-z]+/)?.[0] ?? n;
  return f.length <= 4 ? f.toUpperCase() === f ? f : f[0].toUpperCase() + f.slice(1) : f[0].toUpperCase() + f.slice(1);
}
// capacités, déduites du nom et de la fiche (comme les petites icônes de Cherry Studio)
function capacites(m: ModeleStock) {
  const n = m.id.toLowerCase();
  const c: { cle: string; nom: string; court: string; I: typeof Brain }[] = [];
  if (m.categorie === "parole") c.push({ cle: "parole", nom: "Parole (transcription)", court: "Parole", I: Mic });
  if (m.categorie === "generation") c.push({ cle: "images", nom: "Création d'images", court: "Images", I: ImageIcon });
  if (m.categorie === "image" || m.projecteur) c.push({ cle: "vision", nom: "Vision (lit les images)", court: "Vision", I: Eye });
  if (/qwen3|qwen3\.5|qwen4|qwq|r1|think|reason|magistral|phi-4-reason|granite-4/.test(n)) c.push({ cle: "raison", nom: "Raisonnement", court: "Raisonnement", I: Brain });
  if (/coder|code|sql|starcoder|devstral/.test(n)) c.push({ cle: "code", nom: "Code", court: "Code", I: Code2 });
  if (m.categorie === "texte" && /qwen|llama-3|granite|lfm2|mistral|hermes|functionary/.test(n)) c.push({ cle: "outils", nom: "Appel d'outils", court: "Outils", I: Wrench });
  return c;
}

type Affichage = { regrouper: "famille" | "editeur" | "aucun"; tri: string; capacites: string[]; moe: boolean; tailleMax: number };
const CLE_AFF = "edgeslab.modeles.affichage";
const AFF_DEFAUT: Affichage = { regrouper: "famille", tri: "nom", capacites: [], moe: false, tailleMax: 0 };
const TRIS: { cle: string; nom: string; f: (a: ModeleStock, b: ModeleStock) => number }[] = [
  { cle: "nom", nom: "Nom", f: (a, b) => nomSeul(a.id).localeCompare(nomSeul(b.id)) },
  { cle: "recent", nom: "Plus récent", f: (a, b) => b.cree - a.cree },
  { cle: "taille", nom: "Plus léger", f: (a, b) => a.taille_octets - b.taille_octets },
  { cle: "parametres", nom: "Plus de paramètres", f: (a, b) => (b.architecture?.nb_param ?? 0) - (a.architecture?.nb_param ?? 0) },
  { cle: "contexte", nom: "Plus long contexte", f: (a, b) => (b.architecture?.context_max ?? 0) - (a.architecture?.context_max ?? 0) },
];
const CAPACITES = [
  { cle: "raison", nom: "Raisonnement" }, { cle: "outils", nom: "Outils" }, { cle: "code", nom: "Code" }, { cle: "vision", nom: "Vision" },
];
const TAILLES = [{ v: 0, nom: "Toutes" }, { v: 1e9, nom: "≤ 1 Go" }, { v: 4e9, nom: "≤ 4 Go" }, { v: 8e9, nom: "≤ 8 Go" }];

const FILTRES = [
  { cle: "", nom: "Tous" },
  { cle: "texte", nom: "Texte" },
  { cle: "image", nom: "Vision" },
  { cle: "parole", nom: "Parole" },
  { cle: "generation", nom: "Images" },
];

export function Collection() {
  useLangue();
  const [reseau, setReseau] = useState<any[]>([]);
  useEffect(() => {
    const lire = () => api<any[]>("/api/connexions/modeles").then(setReseau, () => {});
    lire(); addEventListener("edgeslab:connexions", lire);
    return () => removeEventListener("edgeslab:connexions", lire);
  }, []);
  const stockTout = useEtat((e) => e.stock);
  const appareils = useEtat((e) => e.appareils);
  const [installations, setInstallations] = useState<{ appareil: string; modele: string }[]>([]);
  const { parties, params } = useRoute();
  const source = params.get("source") ?? "";
  const [filtre, setFiltre] = useState("");
  const [cherche, setCherche] = useState("");
  // affichage : regroupement, tri et critères, gardés d'une visite à l'autre
  const [aff, setAffBrut] = useState<Affichage>(() => { try { return { ...AFF_DEFAUT, ...JSON.parse(localStorage.getItem(CLE_AFF) || "{}") }; } catch { return AFF_DEFAUT; } });
  const setAff = (a: Partial<Affichage>) => { const n = { ...aff, ...a }; setAffBrut(n); try { localStorage.setItem(CLE_AFF, JSON.stringify(n)); } catch { /* stockage indisponible */ } };
  const [menuAff, setMenuAff] = useState(false);
  const [menuApp, setMenuApp] = useState(false);

  useEffect(() => {
    api<any>("/api/stock").then((r) => setInstallations(r.installations ?? [])).catch(() => {});
  }, [stockTout.length]);

  const taches = useEtat((e) => e.taches);
  // téléchargements : en cours, et ceux coupés (on peut les reprendre tant que le modèle n'est pas arrivé)
  const telech = Object.values(taches).filter((x) => ["telechargement", "quantification"].includes(x.type));
  const enCours = telech.filter((x) => x.etat === "en_cours");
  const dernieres = new Map(telech.sort((a, b) => a.cree - b.cree).map((x) => [x.modele, x]));
  // cartes retirées par l'utilisateur (gardé dans le navigateur : la tâche reste dans l'historique)
  const [retires, setRetires] = useState<string[]>(() => JSON.parse(localStorage.getItem("edgeslab.coupes.retires") ?? "[]"));
  const retirer = (id: string) => { const r = [...retires, id]; setRetires(r); localStorage.setItem("edgeslab.coupes.retires", JSON.stringify(r.slice(-200))); };
  const coupes = [...dernieres.values()].filter((x) => (x.etat === "erreur" || x.etat === "annule") && x.parametres?.depot
    && !stockTout.some((m) => m.id === x.modele) && !retires.includes(x.id));
  const [reprise, setReprise] = useState<string | null>(null);
  async function reprendre(x: any) {
    setReprise(x.id);
    try { await api("/api/stock/preparer", { methode: "POST", corps: { depot: x.parametres.depot, format: x.parametres.format } }); }
    catch (e: any) { toast(e.message, "erreur"); }
    finally { setReprise(null); }
  }
  const sansPlace = (x: any) => x.resultat?.code === "disque" || /place sur le disque/.test(String(x.message ?? ""));
  const stock = stockTout.filter((m) => estLLM(m) || m.categorie === "parole" || m.categorie === "generation");
  const connexions = useConnexions();
  // modèles servis par une connexion (API) : un groupe par connexion, filtrés comme les autres
  const reseauVu = connexions.filter((c) => c.actif && (!source || source === `cnx:${c.id}`))
    .map((c) => [c, reseau.filter((m) => m.connexion === c.id && (!cherche || m.nom.toLowerCase().includes(cherche.toLowerCase())))] as const)
    .filter(([, ms]) => ms.length > 0 && (filtre === "" || filtre === "texte"));
  const edges = Object.values(appareils).filter((a) => a.statut === "approuve").sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const sur = (m: ModeleStock) => installations.filter((i) => i.modele === m.id).map((i) => appareils[i.appareil]).filter(Boolean);

  const visibles = stock.filter((m) =>
    (!source || installations.some((i) => i.modele === m.id && i.appareil === source)) &&
    (!filtre || (m.categorie ?? "texte") === filtre) &&
    (!cherche || m.id.toLowerCase().includes(cherche.toLowerCase())) &&
    aff.capacites.every((c) => capacites(m).some((x) => x.cle === c)) &&
    (!aff.moe || !!m.architecture?.experts) &&
    (!aff.tailleMax || m.taille_octets <= aff.tailleMax));
  const groupes = useMemo(() => {
    const tri = TRIS.find((x) => x.cle === aff.tri) ?? TRIS[0];
    const ordre = [...visibles].sort(tri.f);
    if (aff.regrouper === "aucun") return ordre.length ? [["", ordre] as [string, ModeleStock[]]] : [];
    const cle = (m: ModeleStock) => (aff.regrouper === "editeur" ? m.depot.split("/")[0] : famille(m.id));
    const g = new Map<string, ModeleStock[]>();
    for (const m of ordre) g.set(cle(m), [...(g.get(cle(m)) ?? []), m]);
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: "base" }));
  }, [visibles, aff]);
  const nbCriteres = aff.capacites.length + (aff.moe ? 1 : 0) + (aff.tailleMax ? 1 : 0) + (aff.regrouper !== "famille" ? 1 : 0) + (aff.tri !== "nom" ? 1 : 0);

  async function supprimer(m: ModeleStock) {
    if (!confirm(fr(`Supprimer ${nomSeul(m.id)} ${quant(m.id)} du PC ? Il reste sur les appareils où il a été envoyé.`, `Delete ${nomSeul(m.id)} from the PC?`))) return;
    try {
      await api(`/api/stock?modele=${encodeURIComponent(m.id)}`, { methode: "DELETE" });
      await rechargerStock();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }



  const vueRecherche = ["rechercher", "catalogue", "choisir"].includes(parties[1] ?? "");
  const aller = (u: string) => naviguer(u);

  const contexte = (n?: number) => (!n ? "" : n >= 1e6 ? `${Math.round(n / 1048576)}M` : `${Math.round(n / 1024)}K`);

  // où est le modèle : une pile de petites icônes d'appareils (4 au plus, puis « +N »), qui tient avec beaucoup d'edges
  // fonctions et non composants : un composant redéfini à chaque rendu serait recréé à chaque mise à jour
  // de l'état (toutes les secondes), ce qui faisait clignoter les boutons au survol
  const pile = (m: ModeleStock) => {
    const ou = sur(m) as NonNullable<ReturnType<typeof sur>[number]>[];
    if (!ou.length) return <span className="text-[12px] text-muted-foreground">{fr("Seulement sur le PC", "Only on the PC")}</span>;
    const tourne = ou.find((a) => a.moteur?.modele === m.id && a.moteur?.etat === "pret");
    return (
      <span className="group/pile relative">
        <button type="button" className="flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-foreground/5" aria-label={ou.map((a) => a.nom).join(", ")}>
          <span className="flex -space-x-1.5">
            {ou.slice(0, 4).map((a) => (
              <span key={a.id} className="grid size-6 place-items-center rounded-full bg-[var(--popover)] ring-2 ring-background"><MarqueAppareil a={a} petite /></span>
            ))}
            {ou.length > 4 && <span className="grid size-6 place-items-center rounded-full bg-foreground/10 text-[10.5px] ring-2 ring-background">+{ou.length - 4}</span>}
          </span>
          <span className="text-[12px] text-foreground-secondary">{ou.length === 1 ? ou[0].nom : fr(`${ou.length} edges`, `${ou.length} edges`)}</span>
          {tourne && <span className="size-1.5 rounded-full bg-green-500" />}
        </button>
        {/* au survol ou au clic : la liste des edges qui ont ce modèle */}
        <span className="invisible absolute right-0 bottom-full z-30 pb-1.5 opacity-0 transition-opacity delay-75 group-hover/pile:visible group-hover/pile:opacity-100 group-focus-within/pile:visible group-focus-within/pile:opacity-100">
          <span className="block w-[230px] rounded-xl border-[0.5px] border-border bg-popover p-1 shadow-xl">
            <span className="block px-2 pt-1 pb-1.5 text-[11.5px] text-muted-foreground">{fr("Présent sur", "On")}</span>
            {ou.map((a) => {
              const charge = a.moteur?.modele === m.id && a.moteur?.etat === "pret";
              return (
                <a key={a.id} href={`/appareils/${a.id}`} onClick={(e) => lien(e, `/appareils/${a.id}`)} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] !text-foreground !no-underline hover:bg-accent">
                  <span className="relative grid size-6 place-items-center"><MarqueAppareil a={a} petite /><span className={`absolute -right-0.5 -bottom-0.5 size-[7px] rounded-full ring-2 ring-[var(--popover)] ${a.en_ligne ? "bg-green-500" : "bg-zinc-400"}`} /></span>
                  <span className="min-w-0 flex-1 truncate">{a.nom}</span>
                  <span className="text-[11.5px] text-muted-foreground">{charge ? fr("chargé", "loaded") : a.en_ligne ? fr("en ligne", "online") : fr("hors ligne", "offline")}</span>
                </a>
              );
            })}
          </span>
        </span>
      </span>
    );
  };

  const carte = (m: ModeleStock) => {
    const ou = sur(m);
    const fiche = `/modeles/fiche?depot=${encodeURIComponent(m.depot)}`;
    const discuter = `/discuter?modele=${encodeURIComponent(m.id)}${ou[0] ? `&appareil=${ou[0]!.id}` : ""}`;
    const regler = `/modeles/optimiser?depot=${encodeURIComponent(m.depot)}${ou[0] ? `&appareil=${ou[0]!.id}` : ""}`;
    const tester = `/tests?modele=${encodeURIComponent(m.id)}`;
    const ar = m.architecture ?? {};
    const caract = [ar.nb_param ? parametres(ar.nb_param) : "", ar.experts ? `MoE ${ar.experts_actifs ? `${ar.experts_actifs}/` : ""}${ar.experts}` : "", ar.context_max ? fr(`contexte ${contexte(ar.context_max)}`, `${contexte(ar.context_max)} context`) : ""].filter(Boolean);
    const action = (href: string, I: typeof Search, nom: string) => (
      <a href={href} onClick={(e) => { e.stopPropagation(); lien(e, href); }} title={nom} aria-label={nom} className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><I size={14} strokeWidth={1.7} /></a>
    );
    const actions = (
      <span className="flex rounded-[10px] border-[0.5px] border-border bg-popover p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        {m.categorie !== "embeddings" && action(discuter, MessageSquare, t("Discuter"))}
        {action(regler, SlidersHorizontal, t("Régler"))}
        {action(tester, FlaskConical, t("Tester"))}
        <button type="button" onClick={() => supprimer(m)} title={t("Supprimer")} aria-label={t("Supprimer")} className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-red-500/10 hover:text-red-500"><Trash2 size={14} strokeWidth={1.7} /></button>
      </span>
    );
    const caps = capacites(m).map((c) => (
      <span key={c.cle} title={c.nom} className="flex h-[22px] items-center gap-1 rounded-md bg-foreground/[0.06] px-1.5 text-[11.5px] text-foreground-secondary"><c.I size={12} strokeWidth={1.8} />{c.court}</span>
    ));
    const titre = (
      <a href={fiche} onClick={(e) => lien(e, fiche)} className="flex min-w-0 items-center gap-3 !no-underline">
        <LogoDepot depot={m.depot} taille={34} />
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[14px] font-medium text-foreground">{nomSeul(m.id)}</span>
          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{m.depot.split("/")[0]}</span>
        </span>
      </a>
    );
    return (
      <div className="group relative flex flex-col rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4 hover:bg-foreground/[0.04]">
        {titre}
        <span className="absolute top-3 right-3">{actions}</span>
        <div className="mt-3 text-[12.5px] text-foreground-secondary tabular-nums">{caract.join(" · ") || "\u00a0"}</div>
        <div className="mt-2 flex min-h-[22px] flex-wrap gap-1">{caps}</div>
        <div className="mt-3.5 flex items-center gap-2 border-t-[0.5px] border-border pt-3">
          <span className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[11.5px] text-foreground-secondary">{quant(m.id) || "–"}</span>
          <span className="text-[12px] text-muted-foreground tabular-nums">{octets(m.taille_octets)}</span>
          <span className="flex-1" />
          {pile(m)}
        </div>
      </div>
    );
  };

  // « Ajouter un modèle » : un écran à part, la recherche en grand (catalogue Hugging Face)
  if (vueRecherche)
    return (
      <div className="flex h-full flex-col">
        <div className="px-6 pt-4">
          <button type="button" onClick={() => aller("/modeles")} className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] text-foreground-secondary hover:bg-accent hover:text-foreground">
            <ArrowLeft size={15} /> {fr("Mes modèles", "My models")}
          </button>
        </div>
        <div className="min-h-0 flex-1"><Trouver /></div>
      </div>
    );


  return (
    <div className="h-full overflow-auto">
      <div className="mx-auto w-full max-w-[1240px] px-8 pt-7 pb-12">
        {/* en-tête : titre, résumé, et l'action principale bien visible */}
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 style={{ margin: 0 }} className="text-[24px] font-semibold tracking-[-0.01em]">{fr("Mes modèles", "My models")}</h1>
            <p style={{ margin: "4px 0 0" }} className="text-[13.5px] text-muted-foreground tabular-nums">
              {fr(`${stock.length} modèles téléchargés sur le PC · ${octets(stock.reduce((s, m) => s + m.taille_octets, 0))}`, `${stock.length} models on the PC`)}
            </p>
          </div>
          <BoutonApi />
          <button type="button" onClick={() => aller("/modeles/rechercher")}
            className="flex h-9 items-center gap-1.5 rounded-[10px] bg-foreground px-3.5 text-[13.5px] font-medium text-white hover:opacity-90 dark:text-zinc-900">
            <Plus size={16} /> {fr("Ajouter un modèle", "Add a model")}
          </button>
        </div>

        {/* type de modèle : onglets ; à droite, le filtre par nom */}
        <div className="mt-7 flex items-end gap-4 border-b-[0.5px] border-border">
          {FILTRES.map((f) => {
            const n = f.cle ? stock.filter((m) => (m.categorie ?? "texte") === f.cle).length : stock.length;
            if (f.cle && !n) return null;
            const actif = filtre === f.cle;
            return (
              <button key={f.cle} type="button" onClick={() => setFiltre(f.cle)}
                className={`-mb-px flex h-9 items-center gap-1.5 border-b-2 px-0.5 text-[13.5px] ${actif ? "border-foreground font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
                {f.nom} <span className="text-[12px] opacity-60 tabular-nums">{n}</span>
              </button>
            );
          })}
          <span className="flex-1" />
          <div className="relative mb-1.5">
            <button type="button" onClick={() => setMenuAff(!menuAff)} aria-expanded={menuAff}
              className={`flex h-8 items-center gap-1.5 rounded-[10px] border-[0.5px] border-border px-2.5 text-[13px] ${nbCriteres ? "bg-foreground/10 text-foreground" : "bg-foreground/[0.03] text-foreground-secondary hover:text-foreground"}`}>
              <ListFilter size={14} /> {fr("Affichage", "View")}{nbCriteres ? <span className="grid size-[18px] place-items-center rounded-full bg-foreground/15 text-[11px] tabular-nums">{nbCriteres}</span> : null}
            </button>
            {menuAff && <>
              <div className="fixed inset-0 z-20" onClick={() => setMenuAff(false)} />
              <div className="absolute right-0 top-10 z-30 w-[300px] rounded-xl border-[0.5px] border-border bg-popover p-3 text-[13px] shadow-xl">
                {[
                  [fr("Regrouper par", "Group by"), (
                    <div className="flex gap-1">{([["famille", "Famille"], ["editeur", "Éditeur"], ["aucun", "Aucun"]] as const).map(([v, n]) => (
                      <button key={v} type="button" onClick={() => setAff({ regrouper: v })} className={`h-7 flex-1 rounded-lg text-[12.5px] ${aff.regrouper === v ? "bg-foreground/15 font-medium" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`}>{n}</button>
                    ))}</div>
                  )],
                  [fr("Trier par", "Sort by"), (
                    <select value={aff.tri} onChange={(e) => setAff({ tri: e.target.value })} className="h-8 w-full rounded-lg border-[0.5px] border-border bg-foreground/[0.03] px-2 text-[12.5px] outline-none">
                      {TRIS.map((x) => <option key={x.cle} value={x.cle}>{x.nom}</option>)}
                    </select>
                  )],
                  [fr("Capacités", "Capabilities"), (
                    <div className="flex flex-wrap gap-1">{CAPACITES.map((c) => {
                      const on = aff.capacites.includes(c.cle);
                      return <button key={c.cle} type="button" onClick={() => setAff({ capacites: on ? aff.capacites.filter((x) => x !== c.cle) : [...aff.capacites, c.cle] })}
                        className={`h-7 rounded-lg px-2.5 text-[12.5px] ${on ? "bg-foreground/15 font-medium" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`}>{c.nom}</button>;
                    })}</div>
                  )],
                  [fr("Taille", "Size"), (
                    <div className="flex gap-1">{TAILLES.map((x) => (
                      <button key={x.v} type="button" onClick={() => setAff({ tailleMax: x.v })} className={`h-7 flex-1 rounded-lg text-[12.5px] ${aff.tailleMax === x.v ? "bg-foreground/15 font-medium" : "bg-foreground/5 text-foreground-secondary hover:bg-foreground/10"}`}>{x.nom}</button>
                    ))}</div>
                  )],
                ].map(([titre, corps], i) => (
                  <div key={i} className="mb-3">
                    <div className="mb-1.5 text-[11.5px] font-medium text-muted-foreground">{titre}</div>
                    {corps}
                  </div>
                ))}
                <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-foreground-secondary">
                  <input type="checkbox" checked={aff.moe} onChange={(e) => setAff({ moe: e.target.checked })} />
                  {fr("Seulement les mélanges d'experts (MoE)", "Mixture of experts only")}
                </label>
                {nbCriteres > 0 && <button type="button" onClick={() => setAff(AFF_DEFAUT)} className="mt-3 w-full rounded-lg py-1.5 text-[12.5px] text-muted-foreground hover:bg-foreground/5 hover:text-foreground">{fr("Rétablir l'affichage par défaut", "Reset")}</button>}
              </div>
            </>}
          </div>
          <div className="relative mb-1.5">
            <button type="button" onClick={() => setMenuApp(!menuApp)} aria-expanded={menuApp}
              className={`flex h-8 items-center gap-2 rounded-[10px] border-[0.5px] border-border pr-2 pl-2 text-[13px] ${source ? "bg-foreground/10 text-foreground" : "bg-foreground/[0.03] text-foreground-secondary hover:text-foreground"}`}>
              {source.startsWith("cnx:") ? <><LogoAppareil famille={connexions.find((c) => `cnx:${c.id}` === source)?.genre} taille={18} />{connexions.find((c) => `cnx:${c.id}` === source)?.nom}</> : source && appareils[source] ? <><span className="grid size-5 place-items-center"><MarqueAppareil a={appareils[source]} petite /></span>{appareils[source].nom}</> : <><Layers size={14} />{fr("Tous les appareils", "All devices")}</>}
              <ChevronDown size={14} className="text-muted-foreground" />
            </button>
            {menuApp && <>
              <div className="fixed inset-0 z-20" onClick={() => setMenuApp(false)} />
              <div className="absolute right-0 top-10 z-30 w-[260px] rounded-xl border-[0.5px] border-border bg-popover p-1 text-[13px] shadow-xl">
                {[{ id: "", nom: fr("Tous les appareils", "All devices"), n: stock.length, a: null as any }, ...edges.map((a) => ({ id: a.id, nom: a.nom, n: installations.filter((i) => i.appareil === a.id && stock.some((m) => m.id === i.modele)).length, a }))].map((x) => (
                  <button key={x.id} type="button" onClick={() => { setMenuApp(false); naviguer(`/modeles${x.id ? `?source=${x.id}` : ""}`); }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left ${source === x.id ? "bg-accent" : "hover:bg-foreground/5"}`}>
                    <span className="relative grid size-7 shrink-0 place-items-center rounded-lg bg-foreground/5">
                      {x.a ? <><MarqueAppareil a={x.a} petite /><span className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-[var(--popover)] ${x.a.en_ligne ? "bg-green-500" : "bg-zinc-400"}`} /></> : <Layers size={15} className="text-muted-foreground" />}
                    </span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate">{x.nom}</span>
                      <span className="block text-[11.5px] text-muted-foreground">{x.a ? (x.a.en_ligne ? fr("En ligne", "Online") : fr("Hors ligne", "Offline")) : fr("Le PC et tous les edges", "PC and every edge")}</span>
                    </span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{x.n}</span>
                    {source === x.id && <Check size={14} />}
                  </button>
                ))}
                {connexions.filter((c) => c.actif).map((c) => (
                  <button key={c.id} type="button" onClick={() => { setMenuApp(false); naviguer(`/modeles?source=cnx:${c.id}`); }}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left ${source === `cnx:${c.id}` ? "bg-accent" : "hover:bg-foreground/5"}`}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground/5"><MarqueConnexion genre={c.genre} /></span>
                    <span className="min-w-0 flex-1 leading-tight"><span className="block truncate">{c.nom}</span><span className="block text-[11.5px] text-muted-foreground">API · {c.infos.moteur}</span></span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{c.infos.modeles.length - c.masques.length}</span>
                    {source === `cnx:${c.id}` && <Check size={14} />}
                  </button>
                ))}
              </div>
            </>}
          </div>
          <label className="mb-1.5 flex h-8 w-[220px] items-center gap-2 rounded-[10px] border-[0.5px] border-border focus-within:border-foreground/25 bg-foreground/[0.03] px-3 text-[13px]">
            <Search size={14} className="text-muted-foreground" />
            <input value={cherche} onChange={(e) => setCherche(e.target.value)} placeholder={fr("Filtrer par nom", "Filter by name")} className="min-w-0 flex-1 bg-transparent !outline-none placeholder:text-muted-foreground" />
          </label>
        </div>

        {/* modèles par famille : en cartes, comme Open WebUI */}
        <div className="mt-2">
          {/* téléchargements en cours ou interrompus, puis une grille de cartes par famille */}
          {(enCours.length > 0 || coupes.length > 0) && (
            <div className="mt-5 grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
              {[...enCours, ...coupes].map((x) => (
                <div key={x.id} className="flex flex-col rounded-2xl border-[0.5px] border-dashed border-border p-4">
                  <div className="flex items-center gap-3">
                    <LogoDepot depot={(x.modele ?? "").split(":")[0]} taille={34} />
                    <span className="min-w-0 leading-tight">
                      <span className="block truncate text-[14px] font-medium">{nomSeul(x.modele ?? "")}</span>
                      <span className="mt-0.5 block truncate text-[12px] text-muted-foreground" title={typeof x.message === "string" ? x.message : undefined}>{x.etat === "en_cours" ? fr("Téléchargement en cours", "Downloading") : x.etat === "annule" ? fr("Arrêté", "Stopped") : (typeof x.message === "string" && x.message) || fr("Téléchargement interrompu", "Download interrupted")}</span>
                    </span>
                  </div>
                  <div className="mt-auto flex items-center gap-3 pt-5">
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/10"><span className="block h-full rounded-full bg-foreground/60" style={{ width: `${Math.max(3, x.progression * 100)}%` }} /></span>
                    <span className="text-[12px] text-muted-foreground tabular-nums">{Math.round(x.progression * 100)} %</span>
                    {x.etat !== "en_cours" && (sansPlace(x)
                      ? <a href={`/modeles/fiche?depot=${encodeURIComponent(x.parametres.depot)}`} onClick={(e) => lien(e, `/modeles/fiche?depot=${encodeURIComponent(x.parametres.depot)}`)} className="flex h-7 items-center rounded-lg bg-foreground/10 px-2.5 text-[12.5px] hover:bg-foreground/15">{fr("Version plus légère", "Smaller version")}</a>
                      : <button type="button" disabled={reprise === x.id} onClick={() => reprendre(x)} className="h-7 rounded-lg bg-foreground/10 px-2.5 text-[12.5px] hover:bg-foreground/15 disabled:opacity-50">{t("Reprendre")}</button>)}
                    {x.etat !== "en_cours" && <button type="button" onClick={() => retirer(x.id)} aria-label={fr("Retirer", "Dismiss")} title={fr("Retirer", "Dismiss")} className="h-7 rounded-lg px-2 text-[12.5px] text-muted-foreground hover:bg-foreground/10">{fr("Retirer", "Dismiss")}</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {groupes.map(([f, ms]) => (
            <div key={f}>
              {f ? (
                <div className="mt-6 mb-2.5 flex items-center gap-2 text-[12.5px] font-medium text-muted-foreground">
                  {f} <span className="font-normal opacity-70">{ms.length}</span>
                </div>
              ) : <div className="mt-5" />}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
                {ms.map((m) => <Fragment key={m.id}>{carte(m)}</Fragment>)}
              </div>
            </div>
          ))}
          {reseauVu.map(([c, ms]) => (
            <div key={c.id}>
              <div className="mt-6 mb-2.5 flex items-center gap-2 text-[12.5px] font-medium text-muted-foreground">
                <MarqueConnexion genre={c.genre} />{fr("Via API", "Via API")} · {c.nom} <span className="font-normal opacity-70">{ms.length}</span>
                <button type="button" onClick={() => ouvrirConnexion(c.id)} className="ml-1 font-normal hover:text-foreground hover:underline">{fr("Gérer", "Manage")}</button>
              </div>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(290px,1fr))] gap-3">
                {ms.map((m) => {
                  const discuter = `/discuter?modele=${encodeURIComponent(`cnx:${m.connexion}|${m.id}`)}`;
                  return (
                    <div key={m.id} className={`group relative flex flex-col rounded-2xl border-[0.5px] border-border bg-foreground/[0.02] p-4 hover:bg-foreground/[0.04] ${m.hors_ligne ? "opacity-60" : ""}`}>
                      <a href={discuter} onClick={(e) => lien(e, discuter)} className="flex min-w-0 items-center gap-3 !no-underline">
                        <LogoDepot depot={m.id} editeur={m.editeur ?? undefined} taille={34} />
                        <span className="min-w-0 leading-tight">
                          <span className="block truncate text-[14px] font-medium text-foreground">{m.nom}</span>
                          <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">{m.editeur ?? m.famille ?? "–"}</span>
                        </span>
                      </a>
                      <span className="absolute top-3 right-3 flex rounded-[10px] border-[0.5px] border-border bg-popover p-0.5 opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
                        <a href={discuter} onClick={(e) => lien(e, discuter)} title={t("Discuter")} className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"><MessageSquare size={14} strokeWidth={1.7} /></a>
                      </span>
                      <div className="mt-3 text-[12.5px] text-foreground-secondary tabular-nums">{[m.params, m.contexte ? fr(`contexte ${contexte(m.contexte)}`, `${contexte(m.contexte)} context`) : ""].filter(Boolean).join(" · ") || "\u00a0"}</div>
                      <div className="mt-3.5 flex items-center gap-2 border-t-[0.5px] border-border pt-3">
                        <span className="rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-[11.5px] text-foreground-secondary">{m.quant || "–"}</span>
                        <span className="text-[12px] text-muted-foreground tabular-nums">{m.taille ? octets(m.taille) : ""}</span>
                        <span className="flex-1" />
                        <span className="flex items-center gap-1.5 text-[12px] text-foreground-secondary"><MarqueConnexion genre={c.genre} />{c.nom}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {groupes.length === 0 && !reseauVu.length && (
            <div className="py-16 text-center text-[13.5px] text-muted-foreground">
              {stock.length === 0 ? fr("Aucun modèle pour l'instant.", "No model yet.") : fr("Aucun modèle ici.", "No model here.")}
              <div className="mt-3"><button type="button" onClick={() => aller("/modeles/rechercher")} className="rounded-[10px] bg-foreground px-3.5 py-2 text-[13px] font-medium text-white dark:text-zinc-900">{fr("Ajouter un modèle", "Add a model")}</button></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
