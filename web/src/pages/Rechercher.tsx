import { Brain, Code2, Download, Eye, Heart, MessageSquare, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, rechargerStock, toast, useEtat } from "../api";
import { ApercuModele } from "../components/ApercuModele";
import { Avatar } from "../components/Avatar";
import { Squelette } from "../components/commun";
import { langueActuelle, useLangue } from "../i18n";
import { attente, compact, lien, naviguer, nombre, octets, parametres, useRoute, vitesse } from "../outils";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

// Rechercher : une seule page pour trouver un modèle. Comme LM Studio, tout est jugé pour UN appareil (ou groupe) choisi
// en haut : tient, streaming ou trop gros, avec la version, la mémoire et la vitesse. Comme Ollama, quelques usages
// suffisent à filtrer. Comme Hugging Face, la recherche couvre tout le catalogue, trié par tendance ou téléchargements.
const USAGES: { cle: string; nom: [string, string]; icone: typeof Eye; cap: string }[] = [
  { cle: "discussion", nom: ["Discussion", "Chat"], icone: MessageSquare, cap: "" },
  { cle: "code", nom: ["Code", "Code"], icone: Code2, cap: "code" },
  { cle: "raisonnement", nom: ["Raisonnement", "Reasoning"], icone: Brain, cap: "raisonnement" },
  { cle: "images", nom: ["Vision", "Vision"], icone: Eye, cap: "vision" },
];
const AFFICHER: [string, string, string][] = [["1", "Tient en mémoire", "Fits in memory"], ["2", "+ Streaming", "+ Streaming"], ["0", "Tout", "All"]];
const TRIS: [string, string, string][] = [["trendingScore", "Tendances", "Trending"], ["downloads", "Plus téléchargés", "Most downloaded"],
  ["likes", "Plus aimés", "Most liked"], ["lastModified", "Récents", "Recent"], ["createdAt", "Nouveaux", "New"]];
// filtres explicites : ce qu'on choisit ici n'est jamais relâché ; ce qu'on écrit dans la phrase l'est s'il ne laisse rien
const TAILLES: [string, string, string][] = [["", "Toutes tailles", "Any size"], ["xs", "Moins de 1 Md", "Under 1B"], ["s", "1 à 3 Md", "1 to 3B"],
  ["m", "3 à 8 Md", "3 to 8B"], ["l", "8 à 32 Md", "8 to 32B"], ["xl", "Plus de 32 Md", "Over 32B"]];
const LANGUES: [string, string, string][] = [["", "Toutes langues", "Any language"], ["fr", "Français", "French"], ["en", "Anglais", "English"],
  ["ar", "Arabe", "Arabic"], ["ary", "Darija", "Darija"], ["es", "Espagnol", "Spanish"], ["de", "Allemand", "German"], ["zh", "Chinois", "Chinese"],
  ["multilingual", "Multilingue", "Multilingual"]];
const LICENCES: [string, string, string][] = [["", "Toutes licences", "Any license"], ["apache-2.0", "Apache 2.0", "Apache 2.0"], ["mit", "MIT", "MIT"],
  ["gemma", "Gemma", "Gemma"], ["llama3.2", "Llama 3.2", "Llama 3.2"], ["llama3.1", "Llama 3.1", "Llama 3.1"], ["qwen", "Qwen", "Qwen"]];
const SPECIALITES: [string, string, string][] = [["", "Toutes spécialités", "Any specialty"], ["outils", "Appelle des outils", "Calls tools"],
  ["maths", "Maths", "Math"], ["multilingue", "Multilingue", "Multilingual"], ["contexte_long", "Contexte long", "Long context"],
  ["sans_censure", "Sans censure", "Uncensored"], ["jeu_de_role", "Jeu de rôle", "Roleplay"]];
const FILTRES = ["taille", "langue", "licence", "moe", "spec"];
// exemples cliquables : montrent tout ce que la phrase sait dire
const EXEMPLES: [string, string][] = [
  ["petit modèle de code en français", "small code model in French"],
  ["qwen 4b qui lit les images", "qwen 4b that reads images"],
  ["raisonnement dans 4 Go", "reasoning in 4 GB"],
  ["moe sans censure plus de 20 Md", "uncensored moe over 20B"],
  ["les plus récents en arabe", "newest in Arabic"],
];
const CLE_POUR = "edgeslab.rechercher.pour";
const RELACHES: Record<string, [string, string]> = { langue: ["langue", "language"], licence: ["licence", "license"], moe: ["MoE", "MoE"],
  capacites: ["capacités", "capabilities"], parametres: ["taille", "size"] };

type Streaming = { tokens_s: number; format?: string; lent?: boolean; premier_mot_s?: number | null };
type Compat = { verdict: string; format: string | null; total: number | null; vitesse: number | null; streaming?: Streaming | null; refus_streaming?: { requis: number; libre: number } | null };
type Resultat = { depot: string; auteur: string; nom: string; telechargements: number; likes: number; nb_param: number | null; moe: boolean; estime?: { verdict: string; memoire: number } | null };
type Puce = { cle: string; libelle: [string, string]; mots: string; relache: boolean };
type Reponse = { resultats: Resultat[]; suivant: string | null; termes?: string[]; puces?: Puce[]; reste?: string; appareil?: string | null;
  depot?: string | null; memoire_max?: number | null; tri?: string; relache?: string[] };
type Compris = Omit<Reponse, "resultats" | "suivant">;

// retire un passage de la phrase (sans tenir compte de la casse) et nettoie les espaces
function sans(phrase: string, mots: string) {
  const i = phrase.toLowerCase().indexOf(mots.toLowerCase());
  return (i < 0 ? phrase : phrase.slice(0, i) + " " + phrase.slice(i + mots.length)).replace(/\s+/g, " ").trim();
}
type Reco = { depot: string; nom: string; format: string; vitesse: number | null; memoire: number; verdict: string; nb_param: number; alertes: string[]; raisons?: string[]; moe?: boolean; vitesse_mesuree?: boolean; streaming?: Streaming };
type Guide = { appareils: { appareil: string; recommandes: Reco[] }[]; etapes: { a_lire?: number }[] };
type Cible = { id: string; nom: string; groupe: boolean; budget: { utilisable: number }; disque: { debit_go_s: number; mesure: boolean } };

// ce qui est montré d'un modèle sur l'appareil choisi
type Fit = { verdict: string; format: string | null; memoire?: number | null; vitesse?: number | null; streaming?: Streaming | null; refus?: boolean; mesuree?: boolean };
type Ligne = { depot: string; auteur: string; nom: string; nb_param: number | null; moe?: boolean; telechargements?: number; likes?: number; fit: Fit | "calcul" | "inconnu"; alerte?: string; raisons?: string[] };

function Ajustement({ f }: { f: Ligne["fit"] }) {
  if (f === "calcul") return <span className="rs-fit"><Squelette h={14} l={150} /></span>;
  if (f === "inconnu") return <span className="rs-fit tres-faible">{fr("Fiche illisible", "Unreadable card")}</span>;
  if (f.verdict === "trop_gros")
    return (
      <span className="rs-fit v-trop_gros">
        <span className="rs-pastille">{fr("Trop gros", "Too big")}</span>
        {f.refus && <span className="rs-detail">{fr("plus grand que son disque", "bigger than its disk")}</span>}
      </span>
    );
  if (f.verdict === "streaming" && f.streaming)
    return (
      <span className="rs-fit v-streaming" title={fr("Trop gros pour la mémoire : les poids sont lus sur le disque au fil de la réponse", "Too big for memory: weights are read from disk while answering")}>
        <span className="rs-pastille">Streaming</span>
        <span className="rs-detail rs-deux num">
          <span>{f.format} · ≈ {vitesse(f.streaming.tokens_s)}</span>
          {f.streaming.premier_mot_s != null && <small>{fr("1er mot", "1st word")} {attente(f.streaming.premier_mot_s)}</small>}
        </span>
      </span>
    );
  return (
    <span className={`rs-fit v-${f.verdict}`}>
      <span className="rs-pastille">{f.verdict === "juste" ? fr("Juste", "Tight") : fr("Tient", "Fits")}</span>
      <span className="rs-detail num">
        {f.format}
        {f.memoire ? ` · ${octets(f.memoire)}` : ""}
        {f.vitesse ? (f.mesuree ? ` · ${vitesse(f.vitesse)} ${fr("mesurés", "measured")}` : ` · ≈ ${vitesse(f.vitesse)}`) : ""}
      </span>
    </span>
  );
}

function LigneModele({ x, pour, ouvert, ouvrir }: { x: Ligne; pour: string; ouvert: boolean; ouvrir: (e: React.MouseEvent, depot: string) => void }) {
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);
  // un edge en ligne choisi : le modèle va directement dessus (le PC et l'edge téléchargent en même temps)
  const edge = useEtat((e) => e.appareils[pour]);
  const installable = !!edge?.en_ligne;
  const f = typeof x.fit === "object" ? x.fit : null;
  const format = f && f.verdict !== "trop_gros" && !f.format?.startsWith("≈") ? f.format : null;
  const present = format ? stock.find((m) => m.depot === x.depot && m.format === format) : undefined;
  const tache = format ? Object.values(taches).find((t) => (t.type === "telechargement" || t.type === "envoi") && t.etat === "en_cours" && t.parametres?.depot === x.depot && t.parametres?.format === format) : undefined;
  const url = `/modeles/fiche?depot=${encodeURIComponent(x.depot)}`;
  const discuter = present ? `/discuter?${new URLSearchParams({ modele: present.id, appareil: pour })}` : "";
  async function telecharger() {
    try {
      if (installable && edge) {
        await api("/api/stock/installer", { corps: { depot: x.depot, format, appareil: edge.id } });
        toast(`${x.nom} ${format} : ${fr(`installation sur ${edge.nom}`, `installing on ${edge.nom}`)}`);
        return;
      }
      await api("/api/stock/preparer", { corps: { depot: x.depot, format } });
      toast(`${x.nom} ${format} : ${fr("téléchargement sur le PC", "downloading to the PC")}`);
      rechargerStock();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  return (
    <li className={`rs-ligne${ouvert ? " ouverte" : ""}`}>
      <a className="rs-principal" href={url} onClick={(e) => ouvrir(e, x.depot)}>
        <Avatar auteur={x.auteur} nom={x.nom} />
        <span className="rs-nom">
          <b title={[x.depot, ...(x.raisons ?? [])].join("\n")}>{x.nom}</b>
          <small>
            {x.auteur}
            {x.nb_param ? ` · ${parametres(x.nb_param)}` : ""}
            {x.moe ? " · MoE" : ""}
            {x.alerte && !(typeof x.fit === "object" && x.fit.verdict === "streaming") ? <em> · {x.alerte}</em>
              : x.raisons?.[0] ? <span className="rs-pourquoi"> · {x.raisons[0].replace(/\.$/, "")}</span> : null}
          </small>
        </span>
        {x.telechargements != null && (
          <span className="rs-stats num" aria-label={fr("Popularité", "Popularity")}>
            <span title={fr("Téléchargements", "Downloads")}><Download size={12} /> {compact(x.telechargements)}</span>
            <span title={fr("J'aime", "Likes")}><Heart size={12} /> {compact(x.likes)}</span>
          </span>
        )}
      </a>
      <Ajustement f={x.fit} />
      <span className="rs-action">
        {present ? (
          <a className="btn petit principal" href={discuter} onClick={(e) => lien(e, discuter)}>{fr("Discuter", "Chat")}</a>
        ) : tache ? (
          <span className="num tres-faible">{Math.round((tache.progression ?? 0) * 100)} %</span>
        ) : format ? (
          <button type="button" className="btn petit" onClick={telecharger}
                  title={installable && edge ? fr(`Téléchargé par ${edge.nom} lui-même s'il a Internet, en même temps que par le PC`, `Downloaded by ${edge.nom} itself if it has Internet, alongside the PC`) : undefined}>
            <Download size={13} /> {installable && edge ? fr(`Installer sur ${edge.nom}`, `Install on ${edge.nom}`) : fr("Télécharger", "Download")}
          </button>
        ) : null}
      </span>
    </li>
  );
}

export function Rechercher() {
  useLangue();
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const cleAppareils = approuves.map((a) => a.id).join(",");
  const [cibles, setCibles] = useState<Cible[]>([]);
  useEffect(() => {
    api<Cible[]>("/api/guide/appareils").then(setCibles, () => {});
  }, [cleAppareils]);

  const q = params.get("q") ?? "";
  const usage = params.get("usage") ?? "discussion";
  const afficher = params.get("tient") ?? "1";
  const tri = params.get("tri") ?? "";
  const taille = params.get("taille") ?? "";
  const langue = params.get("langue") ?? "";
  const licence = params.get("licence") ?? "";
  const moe = params.get("moe") === "1";
  const spec = params.get("spec") ?? "";
  const filtresActifs = FILTRES.filter((k) => params.get(k)).length + (tri ? 1 : 0);
  const voir = params.get("voir") ?? "";
  let memorise = "";
  try { memorise = localStorage.getItem(CLE_POUR) ?? ""; } catch { /* stockage indisponible */ }
  // l'appareil demandé (identifiant ou nom), sinon le dernier choisi, sinon le premier en ligne
  const demande = params.get("pour") ?? params.get("appareil") ?? "";
  const pour = cibles.find((c) => c.id === demande || c.nom === demande)?.id
    ?? (cibles.length === 0 ? demande : undefined)
    ?? (cibles.some((c) => c.id === memorise) ? memorise : cibles.find((c) => !c.groupe && appareils[c.id]?.en_ligne)?.id ?? cibles[0]?.id ?? "");
  const cible = cibles.find((c) => c.id === pour);

  const regler = (cle: string, valeur: string | null) => {
    const u = new URLSearchParams(params);
    u.delete("appareil");
    if (pour) u.set("pour", pour);
    if (valeur) u.set(cle, valeur);
    else u.delete(cle);
    if (cle === "pour" && valeur) try { localStorage.setItem(CLE_POUR, valeur); } catch { /* stockage indisponible */ }
    naviguer(`/modeles/rechercher?${u}`, true);
  };
  const ouvrir = (e: React.MouseEvent, depot: string) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    regler("voir", depot);
  };

  // la saisie met la page à jour 350 ms après la dernière frappe ; « / » place le curseur dans le champ
  // le champ n'est réécrit que si la recherche change d'ailleurs (exemple, puce retirée) : un espace en fin de frappe reste
  const [saisie, setSaisie] = useState(q);
  useEffect(() => setSaisie((s) => (s.trim() === q ? s : q)), [q]);
  const chercherTexte = (texte: string) => { setSaisie(texte); regler("q", texte.trim() || null); };
  const effacerFiltres = () => {
    const u = new URLSearchParams(params);
    [...FILTRES, "tri"].forEach((k) => u.delete(k));
    naviguer(`/modeles/rechercher?${u}`, true);
  };
  useEffect(() => {
    if (saisie === q) return;
    const m = setTimeout(() => regler("q", saisie.trim() || null), 350);
    return () => clearTimeout(m);
  }, [saisie]);
  const champ = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      if (e.key === "/" && !["INPUT", "SELECT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)) {
        e.preventDefault();
        champ.current?.focus();
      }
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, []);

  // 1. les meilleurs pour cet appareil (moteur de recommandation) : d'abord la sélection de l'application, immédiate,
  //    puis Hugging Face qui complète
  const [reco, setReco] = useState<{ etat: "cours" | "fini" | "echec"; liste: Reco[] }>({ etat: "cours", liste: [] });
  const jetonReco = useRef(0);
  useEffect(() => {
    if (!pour || q || filtresActifs) return;
    const n = ++jetonReco.current;
    setReco({ etat: "cours", liste: [] });
    const corps = { usage, curseur: "equilibre", streaming: afficher === "2", appareil: pour };
    const siens = (r: Guide) => (r.appareils.find((a) => a.appareil === pour) ?? r.appareils[0])?.recommandes ?? [];
    api<Guide>("/api/guide", { corps: { ...corps, rapide: true } })
      .then((r) => n === jetonReco.current && setReco((x) => (x.etat === "fini" ? x : { etat: "cours", liste: siens(r) })), () => {});
    const complet = (essai: number) =>
      api<Guide>("/api/guide", { corps })
        .then((r) => {
          if (n !== jetonReco.current) return;
          setReco({ etat: "fini", liste: siens(r) });
          if (essai < 10 && r.etapes.some((e) => e.a_lire)) setTimeout(() => n === jetonReco.current && complet(essai + 1), 3000);
        })
        .catch(() => n === jetonReco.current && setReco((x) => ({ ...x, etat: "echec" })));
    complet(0);
  }, [pour, usage, afficher, q, filtresActifs]);

  // 2. Hugging Face : la recherche, ou les tendances, filtrées par usage
  const [liste, setListe] = useState<Resultat[]>([]);
  const [suivant, setSuivant] = useState<string | null>(null);
  const [etatListe, setEtatListe] = useState<"cours" | "fini" | "echec">("cours");
  const [plus, setPlus] = useState(false);
  const jeton = useRef(0);
  const [compris, setCompris] = useState<Compris>({});
  const cap = [USAGES.find((u) => u.cle === usage)?.cap ?? "", spec].filter(Boolean).join(",");
  const adresse = (curseur?: string) => {
    const p = Object.entries({ q, tri, cap, taille, langue, licence, moe: moe ? "true" : "", pour, tient: afficher, usage, curseur: curseur ?? "" }).filter(([, v]) => v);
    return `/api/explorer?${new URLSearchParams(p)}`;
  };
  useEffect(() => {
    const n = ++jeton.current;
    setEtatListe("cours");
    setListe([]);
    setSuivant(null);
    const m = setTimeout(() => {
      api<Reponse>(adresse())
        .then(({ resultats, suivant, ...reste }) => {
          if (n !== jeton.current) return;
          setListe(resultats);
          setSuivant(suivant);
          setCompris(reste);
          setEtatListe("fini");
        })
        .catch(() => n === jeton.current && setEtatListe("echec"));
    }, 150);
    return () => clearTimeout(m);
  }, [q, tri, cap, taille, langue, licence, moe, pour, afficher, usage]);
  // « pour le pi » dans la phrase choisit l'appareil
  useEffect(() => {
    if (compris.appareil && compris.appareil !== pour && cibles.some((c) => c.id === compris.appareil)) regler("pour", compris.appareil);
  }, [compris.appareil, cibles.length]);
  async function chargerPlus() {
    if (!suivant) return;
    const n = jeton.current;
    setPlus(true);
    try {
      const r = await api<Reponse>(adresse(suivant));
      if (n !== jeton.current) return;
      setListe((l) => [...l, ...r.resultats.filter((x) => !l.some((y) => y.depot === x.depot))]);
      setSuivant(r.suivant);
    } finally {
      setPlus(false);
    }
  }

  // ce qui tient sur l'appareil choisi, calculé au fil de la lecture des fiches (le PC les lit en arrière-plan)
  const [compat, setCompat] = useState<Record<string, Compat>>({});
  const [illisibles, setIllisibles] = useState<Set<string>>(new Set());
  const [tour, setTour] = useState(0);
  const essais = useRef(0);
  const compatRef = useRef(compat);
  compatRef.current = compat;
  useEffect(() => {
    setCompat({});
    setIllisibles(new Set());
    essais.current = 0;
  }, [pour]);
  const cleListe = liste.map((x) => x.depot).join(",");
  useEffect(() => {
    if (!pour) return;
    const aFaire = liste.filter((x) => !compatRef.current[x.depot] && !illisibles.has(x.depot)).map((x) => x.depot).slice(0, 30);
    if (!aFaire.length || essais.current > 25) return;
    essais.current++;
    let annule = false;
    api<{ compat: Record<string, Record<string, Compat>>; indisponibles: string[]; a_lire: string[] }>("/api/explorer/compat", { corps: { depots: aFaire, appareil: pour } })
      .then((r) => {
        if (annule) return;
        setCompat((c) => ({ ...c, ...Object.fromEntries(Object.entries(r.compat).map(([d, parAppareil]) => [d, parAppareil[pour] ?? Object.values(parAppareil)[0]])) }));
        setIllisibles((s) => new Set([...s, ...r.indisponibles]));
        if (r.a_lire.length) setTimeout(() => !annule && setTour((x) => x + 1), 1500);
      })
      .catch(() => !annule && setTimeout(() => setTour((x) => x + 1), 3000));
    return () => { annule = true; };
  }, [cleListe, pour, tour]);

  const fitDe = (c: Compat | undefined, depot: string, estime?: Resultat["estime"]): Ligne["fit"] => {
    if (illisibles.has(depot)) return "inconnu";
    // en attendant la fiche : le verdict tiré du nombre de paramètres, tout de suite
    if (!c) return estime ? { verdict: estime.verdict, format: "≈ Q4", memoire: estime.verdict === "trop_gros" ? null : estime.memoire } : "calcul";
    return { verdict: c.verdict, format: c.format, memoire: c.total, vitesse: c.vitesse, streaming: c.streaming, refus: !!c.refus_streaming };
  };
  // une ligne encore en vérification reste visible ; elle disparaît seulement si elle ne convient pas
  const garde = (f: Ligne["fit"]) =>
    afficher === "0" || f === "calcul" || (typeof f === "object" && (f.verdict === "ok" || f.verdict === "juste" || (afficher === "2" && f.verdict === "streaming")));
  const lignesHF: Ligne[] = liste.map((x) => ({ depot: x.depot, auteur: x.auteur, nom: x.nom, nb_param: x.nb_param, moe: x.moe,
    telechargements: x.telechargements, likes: x.likes, fit: pour ? fitDe(compat[x.depot], x.depot, x.estime) : "inconnu" }));
  // « dans 4 Go » : la mémoire calculée pour l'appareil doit rester sous la limite
  const sousMemoire = (f: Ligne["fit"]) => !compris.memoire_max || typeof f !== "object" || !f.memoire || f.memoire <= compris.memoire_max;
  const visibles = (pour ? lignesHF.filter((l) => garde(l.fit)) : lignesHF).filter((l) => sousMemoire(l.fit));
  const enCalcul = pour && afficher !== "0" ? lignesHF.filter((l) => l.fit === "calcul").length : 0;
  const recos: Ligne[] = reco.liste.slice(0, 5).map((r) => ({
    depot: r.depot, auteur: r.depot.split("/")[0], nom: r.nom.replace(/-GGUF$/i, ""), nb_param: r.nb_param, moe: r.moe, alerte: r.alertes?.[0]?.replace(/\.$/, ""),
    raisons: r.raisons?.filter((t) => !/tokens\/s/.test(t)),
    fit: { verdict: r.verdict, format: r.format, memoire: r.verdict === "streaming" ? null : r.memoire, vitesse: r.verdict === "streaming" ? null : r.vitesse,
           mesuree: !!r.vitesse_mesuree,
           streaming: r.streaming ? { ...r.streaming, tokens_s: r.vitesse ?? 0 } : null },
  }));

  const ouvertes = [...recos, ...visibles];
  return (
    <>
      <div className="rs-tete">
        {cibles.length > 0 ? (
          <div className="rs-pour">
            <label className="filtre-select">
              <span>{fr("Pour", "For")}</span>
              <select value={pour} onChange={(e) => regler("pour", e.target.value)} aria-label={fr("Appareil pour lequel chercher", "Device to search for")}>
                {cibles.map((c) => <option key={c.id} value={c.id}>{c.nom}{c.groupe ? ` (${fr("groupe", "group")})` : ""}</option>)}
              </select>
            </label>
            {cible && (
              <span className="rs-contexte num">
                {octets(cible.budget.utilisable)} {fr("de mémoire pour un modèle", "of memory for a model")} · {fr("disque", "disk")} {nombre(cible.disque.debit_go_s, 2)} {fr("Go/s", "GB/s")}
                {cible.disque.mesure ? "" : ` (${fr("supposé", "assumed")})`}
              </span>
            )}
          </div>
        ) : approuves.length === 0 ? (
          <p className="rs-contexte">
            {fr("Ajoutez un appareil pour savoir ce qui tient dessus.", "Add a device to know what fits on it.")}{" "}
            <a href="/appareils/ajouter" onClick={(e) => lien(e, "/appareils/ajouter")}>{fr("Ajouter un appareil", "Add a device")}</a>
          </p>
        ) : null}

        <div className="recherche recherche-grande">
          <Search size={18} />
          <input ref={champ} className="champ" value={saisie} onChange={(e) => setSaisie(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && regler("q", saisie.trim() || null)}
            placeholder={fr("Décrivez ce que vous cherchez : nom, taille, langue, usage, appareil, ou un lien Hugging Face",
              "Describe what you want: name, size, language, use, device, or a Hugging Face link")}
            aria-label={fr("Rechercher un modèle", "Search a model")} />
          {saisie ? (
            <button type="button" className="recherche-vider" aria-label={fr("Effacer", "Clear")} onClick={() => chercherTexte("")}><X size={16} /></button>
          ) : (
            <kbd className="recherche-raccourci" aria-hidden="true">/</kbd>
          )}
        </div>

        {q ? (
          <div className="rs-compris" aria-live="polite">
            <span className="rs-compris-titre">{fr("Compris", "Understood")}</span>
            {(compris.puces ?? []).map((p) => (
              <span key={p.cle + p.mots} className={`rs-critere${p.relache ? " relache" : ""}`}
                title={p.relache ? fr("Aucun résultat avec ce critère : il a été ignoré", "No result with this criterion: it was ignored") : `« ${p.mots} »`}>
                {fr(...p.libelle)}
                <button type="button" aria-label={fr(`Retirer « ${p.mots} »`, `Remove "${p.mots}"`)} onClick={() => chercherTexte(sans(q, p.mots))}><X size={12} /></button>
              </span>
            ))}
            {compris.reste ? (
              <span className="rs-critere nom" title={fr("Cherché dans les noms des dépôts", "Searched in repository names")}>
                {fr("Nom", "Name")} : {compris.termes?.length ? compris.termes.join(", ") : compris.reste}
                <button type="button" aria-label={fr("Retirer ces mots", "Remove these words")}
                  onClick={() => chercherTexte(compris.depot ? "" : compris.reste!.split(" ").reduce(sans, q))}><X size={12} /></button>
              </span>
            ) : null}
            {etatListe === "fini" && !compris.puces?.length && !compris.reste && (
              <span className="tres-faible">{fr("rien de précis : tous les modèles", "nothing specific: all models")}</span>
            )}
          </div>
        ) : (
          <div className="rs-compris">
            <span className="rs-compris-titre">{fr("Essayez", "Try")}</span>
            {EXEMPLES.map(([f, e]) => (
              <button key={f} type="button" className="rs-exemple" onClick={() => chercherTexte(fr(f, e))}>{fr(f, e)}</button>
            ))}
          </div>
        )}

        <div className="rs-reglages">
          <div className="rs-usages" role="group" aria-label={fr("Usage", "Use")}>
            {USAGES.map((u) => (
              <button key={u.cle} type="button" className="puce" aria-pressed={usage === u.cle} onClick={() => regler("usage", u.cle === "discussion" ? null : u.cle)}>
                <u.icone size={13} strokeWidth={2} /> {fr(...u.nom)}
              </button>
            ))}
          </div>
          {pour && (
            <span className="segments" role="group" aria-label={fr("Afficher", "Show")}>
              {AFFICHER.map(([k, f, e]) => (
                <button key={k} type="button" aria-pressed={afficher === k} onClick={() => regler("tient", k === "1" ? null : k)}
                  title={k === "2" ? fr("Ajoute les modèles trop gros pour la mémoire, lus sur le disque : plus lents", "Adds models too big for memory, read from disk: slower") : undefined}>
                  {fr(f, e)}
                </button>
              ))}
            </span>
          )}
        </div>

        <div className="rs-filtres" role="group" aria-label={fr("Filtres", "Filters")}>
          {([["taille", TAILLES], ["langue", LANGUES], ["licence", LICENCES], ["spec", SPECIALITES]] as const).map(([cle, options]) => (
            <select key={cle} className={params.get(cle) ? "actif" : ""} value={params.get(cle) ?? ""} onChange={(e) => regler(cle, e.target.value || null)}
              aria-label={fr({ taille: "Taille", langue: "Langue", licence: "Licence", spec: "Spécialité" }[cle], { taille: "Size", langue: "Language", licence: "License", spec: "Specialty" }[cle])}>
              {options.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}
            </select>
          ))}
          <button type="button" className="puce" aria-pressed={moe} onClick={() => regler("moe", moe ? null : "1")}
            title={fr("Mélange d'experts : beaucoup de paramètres, peu lus par mot", "Mixture of experts: many parameters, few read per token")}>MoE</button>
          <select className={tri ? "actif" : ""} value={tri || compris.tri || "trendingScore"} onChange={(e) => regler("tri", e.target.value)} aria-label={fr("Trier par", "Sort by")}>
            {TRIS.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}
          </select>
          {filtresActifs > 0 && (
            <button type="button" className="lien-bouton" onClick={effacerFiltres}>{fr("Effacer les filtres", "Clear filters")}</button>
          )}
        </div>
      </div>

      {!q && !filtresActifs && pour && (
        <section className="rs-section" aria-label={fr("Recommandés", "Recommended")}>
          <h3>{fr(`Les meilleurs pour ${cible?.nom ?? ""}`, `Best for ${cible?.nom ?? ""}`)} <small>{fr("qualité, vitesse et mémoire de la carte", "quality, speed and memory of the board")}</small></h3>
          <ul className="rs-liste">
            {recos.map((x) => <LigneModele key={x.depot} x={x} pour={pour} ouvert={voir === x.depot} ouvrir={ouvrir} />)}
            {recos.length === 0 && reco.etat === "cours" && [0, 1, 2].map((i) => <li key={i} className="rs-ligne"><Squelette h={34} /></li>)}
          </ul>
          {recos.length === 0 && reco.etat !== "cours" && (
            <div className="rs-vide">
              <span>{fr(`Rien ne tient en mémoire sur ${cible?.nom ?? "cet appareil"} pour cet usage.`, `Nothing fits in ${cible?.nom ?? "this device"}'s memory for this use.`)}</span>
              {afficher === "1" && <button type="button" className="btn petit" onClick={() => regler("tient", "2")}>{fr("Inclure le streaming", "Include streaming")}</button>}
            </div>
          )}
        </section>
      )}

      <section className="rs-section" aria-label={fr("Hugging Face", "Hugging Face")}>
        <div className="rs-titre-ligne">
          <h3>
            {q ? fr("Résultats sur Hugging Face", "Results on Hugging Face") : fr("Tendances sur Hugging Face", "Trending on Hugging Face")}
            {enCalcul > 0 && <small className="num">{fr(`${enCalcul} en vérification…`, `${enCalcul} being checked…`)}</small>}
          </h3>
        </div>
        {compris.relache && compris.relache.length > 0 && etatListe === "fini" && (
          <p className="rs-note">
            {fr(`Rien avec tous les critères : ${compris.relache.map((k) => RELACHES[k]?.[0] ?? k).join(", ")} ignoré${compris.relache.length > 1 ? "s" : ""}.`,
              `Nothing with every criterion: ${compris.relache.map((k) => RELACHES[k]?.[1] ?? k).join(", ")} ignored.`)}
          </p>
        )}
        <ul className="rs-liste">
          {compris.depot && (
            <li className="rs-ligne rs-depot">
              <a className="rs-principal" href={`/modeles/fiche?depot=${encodeURIComponent(compris.depot)}`} onClick={(e) => ouvrir(e, compris.depot!)}>
                <Avatar auteur={compris.depot.split("/")[0]} nom={compris.depot.split("/")[1]} />
                <span className="rs-nom"><b>{compris.depot}</b><small>{fr("Le dépôt collé : ouvrir sa fiche", "The pasted repository: open its card")}</small></span>
              </a>
            </li>
          )}
          {etatListe === "cours" && [0, 1, 2, 3, 4].map((i) => <li key={i} className="rs-ligne"><Squelette h={34} /></li>)}
          {visibles.map((x) => <LigneModele key={x.depot} x={x} pour={pour} ouvert={voir === x.depot} ouvrir={ouvrir} />)}
        </ul>
        {etatListe === "echec" && <div className="erreur-bloc">{fr("Hugging Face ne répond pas. Vérifiez la connexion du PC.", "Hugging Face does not answer. Check the PC's connection.")}</div>}
        {etatListe === "fini" && visibles.length === 0 && enCalcul === 0 && (
          <div className="rs-vide">
            <span>
              {liste.length
                ? compris.memoire_max
                  ? fr(`Aucun de ces modèles ne tient dans ${octets(compris.memoire_max)} sur ${cible?.nom ?? "cet appareil"}.`, `None of these models fits in ${octets(compris.memoire_max)} on ${cible?.nom ?? "this device"}.`)
                  : fr(`Aucun de ces modèles ne tient sur ${cible?.nom ?? "cet appareil"}.`, `None of these models fits ${cible?.nom ?? "this device"}.`)
                : compris.reste
                  ? fr(`Aucun modèle GGUF ne s'appelle « ${compris.reste} » avec ces critères.`, `No GGUF model is named "${compris.reste}" with these criteria.`)
                  : fr("Aucun modèle avec ces critères.", "No model with these criteria.")}
            </span>
            {!liste.length && compris.reste && (
              <button type="button" className="btn petit" onClick={() => chercherTexte(compris.reste!.split(" ").reduce(sans, q))}>
                {fr(`Chercher sans « ${compris.reste} »`, `Search without "${compris.reste}"`)}
              </button>
            )}
            {!liste.length && filtresActifs > 0 && (
              <button type="button" className="btn petit" onClick={effacerFiltres}>{fr("Effacer les filtres", "Clear filters")}</button>
            )}
            {liste.length > 0 && afficher === "1" && <button type="button" className="btn petit" onClick={() => regler("tient", "2")}>{fr("Inclure le streaming", "Include streaming")}</button>}
            {liste.length > 0 && <button type="button" className="btn petit" onClick={() => regler("tient", "0")}>{fr("Tout afficher", "Show all")}</button>}
          </div>
        )}
        {suivant && etatListe === "fini" && (
          <p className="rs-suite">
            <button className="btn" onClick={chargerPlus} disabled={plus}>{plus ? fr("Chargement…", "Loading…") : fr("Charger la suite", "Load more")}</button>
          </p>
        )}
      </section>

      {voir && (
        <ApercuModele depot={voir} appareil={pour.startsWith("groupe:") ? "" : pour} fermer={() => regler("voir", null)}
          voisin={(pas) => {
            const i = ouvertes.findIndex((x) => x.depot === voir);
            const suivante = ouvertes[i + pas];
            if (i >= 0 && suivante) regler("voir", suivante.depot);
          }} />
      )}
    </>
  );
}
