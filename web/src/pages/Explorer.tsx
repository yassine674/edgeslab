import { Brain, Code2, LayoutGrid, Layers, List, SlidersHorizontal, Download, Drama, Eye, Heart, Languages, Lock, LockOpen, RefreshCw, ScrollText, Search, ShieldOff, Sigma, Wrench, X, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useEtat } from "../api";
import { ApercuModele } from "../components/ApercuModele";
import { Squelette, Verdict } from "../components/commun";
import { LogoModele } from "../components/LogoModele";
import { langueActuelle } from "../i18n";
import { CLE_PREFERENCES } from "./Choisir";
import { compact, depuis, lien, naviguer, octets, parametres, useRoute } from "../outils";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

// Les filtres reprennent ceux de Hugging Face : tâche, taille, licence, langue, mélange d'experts, tri
const TACHES: [string, string, string][] = [
  ["", "Toutes", "All"],
  ["text-generation", "Génération de texte", "Text generation"],
  ["image-text-to-text", "Texte et images (vision)", "Vision (image + text)"],
  ["feature-extraction", "Embeddings", "Embeddings"],
  ["automatic-speech-recognition", "Reconnaissance vocale", "Speech recognition"],
  ["text-to-speech", "Synthèse vocale", "Text to speech"],
  ["translation", "Traduction", "Translation"],
  ["summarization", "Résumé", "Summarization"],
  ["text-ranking", "Classement de passages", "Ranking"],
  ["text-to-image", "Texte vers image", "Text to image"],
  ["any-to-any", "Multimodal", "Any-to-any"],
];
const TAILLES: [string, string][] = [["xs", "< 1 B"], ["s", "1 – 3 B"], ["m", "3 – 8 B"], ["l", "8 – 32 B"], ["xl", "> 32 B"]];
const LICENCES: [string, string][] = [
  ["apache-2.0", "Apache 2.0"], ["mit", "MIT"], ["llama3.2", "Llama 3.2"], ["llama3.1", "Llama 3.1"], ["llama3", "Llama 3"], ["gemma", "Gemma"],
  ["cc-by-4.0", "CC BY 4.0"], ["cc-by-nc-4.0", "CC BY-NC 4.0"], ["openrail", "OpenRAIL"], ["other", "Autre"],
];
const LANGUES: [string, string, string][] = [
  ["en", "Anglais", "English"], ["fr", "Français", "French"], ["ar", "Arabe", "Arabic"], ["es", "Espagnol", "Spanish"], ["de", "Allemand", "German"],
  ["zh", "Chinois", "Chinese"], ["ja", "Japonais", "Japanese"], ["ru", "Russe", "Russian"], ["pt", "Portugais", "Portuguese"], ["it", "Italien", "Italian"],
];
const TRIS: [string, string, string][] = [
  ["trendingScore", "Tendances", "Trending"], ["downloads", "Plus téléchargés", "Most downloads"], ["likes", "Plus aimés", "Most likes"],
  ["createdAt", "Plus récents", "Newest"], ["lastModified", "Mis à jour récemment", "Recently updated"],
];
// Ce qu'un modèle sait faire (déduit côté serveur du modèle de conversation, des étiquettes et du nom)
const CAPACITES: Record<string, [string, string, typeof Eye]> = {
  vision: ["Vision", "Vision", Eye],
  outils: ["Outils", "Tools", Wrench],
  raisonnement: ["Raisonnement", "Reasoning", Brain],
  code: ["Code", "Code", Code2],
  multilingue: ["Multilingue", "Multilingual", Languages],
  maths: ["Maths", "Math", Sigma],
  contexte_long: ["Contexte long", "Long context", ScrollText],
  sans_censure: ["Sans censure", "Uncensored", ShieldOff],
  jeu_de_role: ["Jeu de rôle", "Roleplay", Drama],
};
const AIDE_CAPACITES: Record<string, [string, string]> = {
  vision: ["Comprend les images", "Understands images"],
  outils: ["Peut appeler des fonctions et des outils (agents)", "Can call functions and tools (agents)"],
  raisonnement: ["Réfléchit avant de répondre", "Thinks before answering"],
  code: ["Entraîné pour programmer", "Trained for coding"],
  multilingue: ["Plusieurs langues", "Several languages"],
  maths: ["Entraîné pour les mathématiques", "Trained for math"],
  contexte_long: ["Lit de longs documents", "Reads long documents"],
  sans_censure: ["Refuse moins de demandes", "Refuses fewer requests"],
  jeu_de_role: ["Incarne des personnages", "Plays characters"],
};
const tailleContexte = (n: number) => (n >= 1048576 ? `${Math.round(n / 1048576)} M` : `${Math.round(n / 1024)} K`);

function Capacite({ id, petit }: { id: string; petit?: boolean }) {
  const c = CAPACITES[id];
  if (!c) return null;
  const Icone = c[2];
  return (
    <span className={`capacite${petit ? " petit" : ""}`} title={fr(...AIDE_CAPACITES[id])}>
      <Icone size={12} strokeWidth={2} />{fr(c[0], c[1])}
    </span>
  );
}

type Resultat = {
  depot: string; auteur: string; nom: string; tache: string | null; telechargements: number; likes: number; protege: boolean;
  modifie: string | null; nb_param: number | null; moe: boolean; licence: string | null; correspond?: string[];
  capacites?: string[]; contexte?: number | null; architecture?: string | null;
};
type Reponse = { resultats: Resultat[]; suivant: string | null; termes: string[]; compris?: string[] };
type Compat = { verdict: string; format: string | null; total: number | null; vitesse: number | null; streaming?: { tokens_s: number; moe: boolean; format: string; debit_disque_go_s: number; debit_mesure: boolean } | null };
type ReponseCompat = { compat: Record<string, Record<string, Compat>>; indisponibles: string[]; a_lire: string[]; appareils: { id: string; nom: string }[] };

// image de profil de l'auteur (comme sur Hugging Face) ; à défaut, le monogramme du modèle
export function Avatar({ auteur, nom }: { auteur: string; nom: string }) {
  const [echec, setEchec] = useState(false);
  if (echec) return <LogoModele nom={nom} />;
  return <img className="avatar-hf" src={`/api/catalogue/avatar?auteur=${encodeURIComponent(auteur)}`} alt="" loading="lazy" onError={() => setEchec(true)} />;
}

// Explorer : la recherche de Hugging Face dans l'application, avec en plus « est-ce que ça tient sur mes appareils ? »
export function Explorer() {
  const { params } = useRoute();
  const q = params.get("q") ?? "";
  const tache = params.get("tache") ?? "";
  const taille = params.get("taille") ?? "";
  const licence = params.get("licence") ?? "";
  const langue = params.get("langue") ?? "";
  const moe = params.get("moe") === "1";
  const cap = params.get("cap") ?? "";
  const capsActives = cap ? cap.split(",").filter((c) => c in CAPACITES) : [];
  const tri = params.get("tri") ?? "trendingScore";
  const appareilCompat = params.get("appareil") ?? "";
  const modeTient = params.get("tient") ?? "";              // "" tout · "1" tient en RAM · "2" tient aussi en streaming (vitesse peu importe)
  const seulementTient = modeTient !== "";
  const actif = !!(q || tache || taille || licence || langue || moe || cap);

  // le modèle ouvert dans le panneau de droite ; Ctrl ou clic du milieu ouvre toujours la fiche complète
  const voir = params.get("voir") ?? "";
  const ouvrir = (e: React.MouseEvent, depot: string) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    regler("voir", depot);
  };
  const [selection, setSelection] = useState<{ depot: string; nom: string; nb_param: number; description: { fr: string; en: string } }[]>([]);
  useEffect(() => {
    api<typeof selection>("/api/catalogue/selection?categorie=texte").then(setSelection, () => {});
  }, []);

  const regler = (cle: string, valeur: string | null) => {
    const u = new URLSearchParams(params);
    if (valeur) u.set(cle, valeur);
    else u.delete(cle);
    naviguer(`/modeles/catalogue${u.toString() ? `?${u}` : ""}`, true);
  };

  // champ de recherche : la page se met à jour 350 ms après la dernière frappe
  const [saisie, setSaisie] = useState(q);
  useEffect(() => setSaisie(q), [q]);
  useEffect(() => {
    if (saisie === q) return;
    const m = setTimeout(() => regler("q", saisie.trim() || null), 350);
    return () => clearTimeout(m);
  }, [saisie]);

  const [liste, setListe] = useState<Resultat[]>([]);
  const [suivant, setSuivant] = useState<string | null>(null);
  const [termes, setTermes] = useState<string[]>([]);
  const [compris, setCompris] = useState<string[]>([]);
  // cadenas des modèles protégés : ouvert si le jeton Hugging Face du PC y donne accès
  const [acces, setAcces] = useState<Record<string, string>>({});
  const [jetonHf, setJetonHf] = useState(false);
  const [etatListe, setEtatListe] = useState<"cours" | "fini" | "echec">("cours");
  const [erreur, setErreur] = useState<string | null>(null);
  const [plus, setPlus] = useState(false);
  const jeton = useRef(0);
  const cleFiltres = [q, tache, taille, licence, langue, moe, cap, tri].join("|");

  const adresse = (curseur?: string) => {
    const u = new URLSearchParams({ q, tache, taille, licence, langue, tri, cap });
    if (moe) u.set("moe", "true");
    if (curseur) u.set("curseur", curseur);
    return `/api/explorer?${u}`;
  };
  useEffect(() => {
    const n = ++jeton.current;
    setEtatListe("cours");
    setErreur(null);
    setListe([]);
    setSuivant(null);
    setTermes([]);
    setCompris([]);
    const m = setTimeout(() => {
      api<Reponse>(adresse())
        .then((r) => {
          if (n !== jeton.current) return;
          setListe(r.resultats);
          setSuivant(r.suivant);
          setTermes(r.termes ?? []);
          setCompris(r.compris ?? []);
          setEtatListe("fini");
        })
        .catch((e) => {
          if (n !== jeton.current) return;
          setErreur(e.message);
          setEtatListe("echec");
        });
    }, 200);
    return () => clearTimeout(m);
  }, [cleFiltres]);

  useEffect(() => {
    const a_voir = liste.filter((x) => x.protege && !(x.depot in acces)).map((x) => x.depot).slice(0, 30);
    if (!a_voir.length) return;
    api<{ acces: Record<string, string>; jeton: boolean }>("/api/explorer/acces", { methode: "POST", corps: { depots: a_voir } })
      .then((r) => { setAcces((p) => ({ ...p, ...r.acces })); setJetonHf(r.jeton); }, () => {});
  }, [liste]);

  async function chargerPlus() {
    if (!suivant) return;
    const n = jeton.current;
    setPlus(true);
    try {
      const r = await api<Reponse>(adresse(suivant));
      if (n !== jeton.current) return;
      setListe((l) => [...l, ...r.resultats.filter((x) => !l.some((y) => y.depot === x.depot))]);
      setSuivant(r.suivant);
    } catch (e: any) {
      setErreur(e.message);
    } finally {
      setPlus(false);
    }
  }

  // « ça tient sur mes appareils ? » : calculé carte par carte à mesure que les fiches sont lues
  const [compat, setCompat] = useState<Record<string, Record<string, Compat>>>({});
  const [indispo, setIndispo] = useState<Set<string>>(new Set());
  const [noms, setNoms] = useState<{ id: string; nom: string }[]>([]);
  const [tour, setTour] = useState(0);
  const compatRef = useRef(compat);
  const indispoRef = useRef(indispo);
  compatRef.current = compat;
  indispoRef.current = indispo;
  const essais = useRef(0);
  useEffect(() => {
    setCompat({});
    setIndispo(new Set());
    essais.current = 0;
  }, [appareilCompat]);
  const approuves = Object.values(useEtat((e) => e.appareils)).filter((a) => a.statut === "approuve");
  const cleListe = liste.map((x) => x.depot).join(",");
  useEffect(() => {
    if (approuves.length === 0) return;
    const aFaire = liste.filter((x) => !compatRef.current[x.depot] && !indispoRef.current.has(x.depot)).map((x) => x.depot).slice(0, 30);
    if (aFaire.length === 0 || essais.current > 25) return;
    let annule = false;
    essais.current++;
    api<ReponseCompat>("/api/explorer/compat", { corps: { depots: aFaire, appareil: appareilCompat || undefined } })
      .then((r) => {
        if (annule) return;
        setNoms(r.appareils);
        setCompat((c) => ({ ...c, ...r.compat }));
        setIndispo((s) => new Set([...s, ...r.indisponibles]));
        if (r.a_lire.length) setTour((x) => x + 1);
        else if (liste.some((x) => !r.compat[x.depot] && !r.indisponibles.includes(x.depot) && !compatRef.current[x.depot])) setTour((x) => x + 1);
      })
      .catch(() => !annule && setTimeout(() => setTour((x) => x + 1), 3000));
    return () => {
      annule = true;
    };
  }, [cleListe, appareilCompat, tour, approuves.length]);

  const vitesseLisible = (t: number) => (t >= 1 ? `≈ ${t.toFixed(1)} tok/s` : t >= 1 / 60 ? `≈ ${(1 / t).toFixed(0)} s/token` : `≈ ${(1 / t / 60).toFixed(0)} min/token`);
  // vers « Choisir pour moi » : les préférences déjà données sont reprises, seul l'appareil change
  const versChoisir = (() => {
    if (!appareilCompat) return "/modeles/choisir";
    let sauvees: string | null = null;
    try { sauvees = localStorage.getItem(CLE_PREFERENCES); } catch { /* stockage indisponible */ }
    const u = new URLSearchParams(sauvees ?? "");
    u.set("appareil", appareilCompat);
    if (sauvees) return `/modeles/choisir/resultats?${u}`;
    u.set("modifier", "1"); u.set("etape", "2");
    return `/modeles/choisir?${u}`;
  })();
  const tient = (x: Resultat) => !compat[x.depot] || Object.values(compat[x.depot]).some((c) => c.verdict !== "trop_gros" && (modeTient === "2" || c.verdict !== "streaming"));
  const visibles = liste.filter((x) => !seulementTient || (!indispo.has(x.depot) && tient(x)));

  const [groupes, setGroupes] = useState<{ id: string; nom: string }[]>([]);
  useEffect(() => {
    api<{ id: string; nom: string }[]>("/api/groupes").then(setGroupes, () => {});
  }, []);
  // « / » met le curseur dans la recherche, comme sur Hugging Face
  const champRecherche = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement;
      if (e.key === "/" && !["INPUT", "SELECT", "TEXTAREA"].includes(cible.tagName)) {
        e.preventDefault();
        champRecherche.current?.focus();
      }
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, []);

  const nomTache = (t: string | null) => (t && TACHES.find((x) => x[0] === t)?.[langueActuelle() === "fr" ? 1 : 2]) || t || fr("Modèle", "Model");

  const [panneau, setPanneau] = useState(false);
  const popover = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panneau) return;
    const dehors = (e: MouseEvent) => { if (popover.current && !popover.current.contains(e.target as Node)) setPanneau(false); };
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setPanneau(false);
    document.addEventListener("mousedown", dehors);
    document.addEventListener("keydown", echap);
    return () => { document.removeEventListener("mousedown", dehors); document.removeEventListener("keydown", echap); };
  }, [panneau]);
  const liste_ = params.get("vue") === "liste";
  const nbFiltres = [tache, taille, licence, langue].filter(Boolean).length;
  const nomOption = (liste: [string, string][], v: string) => liste.find(([k]) => k === v)?.[1] ?? v;
  const filtresActifs: [string, string][] = [
    ...(tache ? [["tache", fr(...(TACHES.find(([k]) => k === tache)?.slice(1) as [string, string] ?? [tache, tache]))] as [string, string]] : []),
    ...(taille ? [["taille", nomOption(TAILLES, taille)] as [string, string]] : []),
    ...(licence ? [["licence", nomOption(LICENCES, licence)] as [string, string]] : []),
    ...(langue ? [["langue", fr(...(LANGUES.find(([k]) => k === langue)?.slice(1) as [string, string] ?? [langue, langue]))] as [string, string]] : []),
  ];
  const selectFiltre = (cle: string, valeur: string, titre: string, options: [string, string][]) => (
    <label className={`filtre-select${valeur ? " actif" : ""}`}>
      <span>{titre}</span>
      <select value={valeur} onChange={(e) => regler(cle, e.target.value || null)} aria-label={titre}>
        <option value="">{fr("Tous", "Any")}</option>
        {options.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
      </select>
    </label>
  );

  return (
    <>
      <div className="recherche recherche-grande">
        <Search size={18} />
        <input
          ref={champRecherche}
          className="champ"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          placeholder={fr("Cherchez un modèle, ou décrivez ce que vous voulez", "Search a model, or describe what you want")}
          aria-label={fr("Rechercher sur Hugging Face", "Search Hugging Face")}
        />
        {saisie ? (
          <button type="button" className="recherche-vider" aria-label={fr("Effacer", "Clear")} onClick={() => (setSaisie(""), regler("q", null))}>
            <X size={16} />
          </button>
        ) : (
          <kbd className="recherche-raccourci" aria-hidden="true">/</kbd>
        )}
      </div>
      {termes.length > 0 && (
        <p className="petit faible" style={{ margin: "10px 0 0" }}>
          {fr("Mots cherchés dans les noms et étiquettes : ", "Words searched in names and tags: ")}
          {termes.map((x) => (
            <span key={x} className="etiquette accent" style={{ marginRight: 6 }}>{x}</span>
          ))}
        </p>
      )}

      <div className="ex-commandes">
        <div className="ex-pastilles" role="group" aria-label={fr("Ce que le modèle sait faire", "What the model can do")}>
          {Object.entries(CAPACITES).map(([id, [f, e, Icone]]) => (
            <button key={id} type="button" className="puce" aria-pressed={capsActives.includes(id)} title={fr(...AIDE_CAPACITES[id])}
              onClick={() => regler("cap", (capsActives.includes(id) ? capsActives.filter((c) => c !== id) : [...capsActives, id]).join(",") || null)}>
              <Icone size={13} strokeWidth={2} />{fr(f, e)}
            </button>
          ))}
          <button type="button" className="puce" aria-pressed={moe} title={fr("Mélange d'experts : seule une partie du modèle travaille à chaque mot", "Mixture of experts: only part of the model works on each word")} onClick={() => regler("moe", moe ? null : "1")}>
            <Layers size={13} strokeWidth={2} />MoE
          </button>
        </div>
        <div className="ex-outils">
          <span className="ex-compte num" aria-live="polite">
            {etatListe === "fini" ? <><strong>{visibles.length}{suivant ? "+" : ""}</strong> {fr(visibles.length > 1 ? "modèles" : "modèle", "models")}</> : <span className="tres-faible">{fr("Recherche…", "Searching…")}</span>}
            <small>{actif ? fr("sur Hugging Face", "on Hugging Face") : fr("tendances sur Hugging Face", "trending on Hugging Face")}</small>
          </span>
          <div className="ex-droite">
            {approuves.length > 0 && (
              <>
                <label className="filtre-select" title={fr("Calculer ce qui tient sur", "Work out what fits on")}>
                  <span>{fr("Tient sur", "Fits on")}</span>
                  <select value={appareilCompat} onChange={(e) => regler("appareil", e.target.value || null)} aria-label={fr("Tient sur", "Fits on")}>
                    <option value="">{fr("Tous mes appareils", "All my devices")}</option>
                    {approuves.map((a) => <option key={a.id} value={a.id}>{a.nom}</option>)}
                    {groupes.map((g) => <option key={g.id} value={`groupe:${g.id}`}>{g.nom} ({fr("groupe", "group")})</option>)}
                  </select>
                </label>
                <span className="segments" role="group" aria-label={fr("Ce qui tient", "What fits")}>
                  {([["", fr("Tout", "All"), ""], ["1", fr("Tient en RAM", "Fits in RAM"), fr("Seulement les modèles qui tiennent en mémoire, à vitesse normale", "Only models that fit in memory, at normal speed")],
                     ["2", fr("+ Streaming", "+ Streaming"), fr("Inclut les modèles trop gros pour la RAM, lus depuis le disque : plus lents, mais ils tournent", "Includes models too big for RAM, read from disk: slower, but they run")]] as [string, string, string][]).map(([k, nom, aide]) => (
                    <button key={k} type="button" aria-pressed={modeTient === k} title={aide || undefined} onClick={() => regler("tient", k || null)}>{nom}</button>
                  ))}
                </span>
                <a className="ex-bouton" href={versChoisir} onClick={(e) => lien(e, versChoisir)} title={fr("Une recommandation selon votre appareil et votre besoin", "A recommendation for your device and need")}>
                  <Sparkles size={14} /> {fr("Choisir pour moi", "Pick for me")}
                </a>
              </>
            )}
            <div className="ex-popover" ref={popover}>
              <button type="button" className={`ex-bouton${nbFiltres ? " actif" : ""}`} aria-expanded={panneau} onClick={() => setPanneau(!panneau)}>
                <SlidersHorizontal size={14} /> {fr("Filtres", "Filters")}{nbFiltres ? <span className="ex-pastille-nb num">{nbFiltres}</span> : null}
              </button>
              {panneau && (
                <div className="ex-panneau" role="dialog" aria-label={fr("Filtres", "Filters")}>
                  {selectFiltre("tache", tache, fr("Tâche", "Task"), TACHES.filter(([k]) => k).map(([k, f, e]) => [k, fr(f, e)]))}
                  {selectFiltre("taille", taille, fr("Taille", "Size"), TAILLES)}
                  {selectFiltre("licence", licence, fr("Licence", "Licence"), LICENCES)}
                  {selectFiltre("langue", langue, fr("Langue", "Language"), LANGUES.map(([k, f, e]) => [k, fr(f, e)]))}
                </div>
              )}
            </div>
            <label className="filtre-select">
              <span>{fr("Trier", "Sort")}</span>
              <select value={tri} onChange={(e) => regler("tri", e.target.value === "trendingScore" ? null : e.target.value)} disabled={termes.length > 0} aria-label={fr("Trier par", "Sort by")}
                title={termes.length > 0 ? fr("Avec une phrase, les modèles qui répondent à plus de mots passent devant", "With a sentence, models matching more words come first") : undefined}>
                {TRIS.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}
              </select>
            </label>
            <span className="segments vue" role="group" aria-label={fr("Affichage", "View")}>
              <button type="button" aria-pressed={!liste_} title={fr("Grille", "Grid")} onClick={() => regler("vue", null)}><LayoutGrid size={15} /></button>
              <button type="button" aria-pressed={liste_} title={fr("Liste", "List")} onClick={() => regler("vue", "liste")}><List size={15} /></button>
            </span>
          </div>
        </div>
        {filtresActifs.length > 0 && (
          <div className="ex-actifs">
            {filtresActifs.map(([cle, nom]) => (
              <button key={cle} type="button" className="ex-actif" onClick={() => regler(cle, null)} aria-label={`${fr("Retirer", "Remove")} ${nom}`}>{nom}<X size={12} /></button>
            ))}
            <button type="button" className="lien-bouton petit" onClick={() => naviguer("/modeles/catalogue" + (q ? `?q=${encodeURIComponent(q)}` : ""), true)}>{fr("Tout effacer", "Clear all")}</button>
          </div>
        )}
      </div>

      {!actif && selection.length > 0 && (
        <section className="ex-selection" aria-label={fr("Sélection EdgesLab", "EdgesLab picks")}>
          <h3>{fr("Sélection EdgesLab", "EdgesLab picks")} <small>{fr("des modèles choisis pour les petites cartes", "models picked for small boards")}</small></h3>
          <div className="ex-rail">
            {selection.map((x) => (
              <a key={x.depot} className="ex-choix" href={`/modeles/fiche?depot=${encodeURIComponent(x.depot)}`} onClick={(e) => ouvrir(e, x.depot)}>
                <span className="ex-choix-tete">
                  <Avatar auteur={x.depot.split("/")[0]} nom={x.nom} />
                  <b>{x.nom}</b>
                  <span className="badge-taille num">{parametres(x.nb_param)}</span>
                </span>
                <span className="ex-choix-texte">{fr(x.description.fr, x.description.en)}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="explorer explorer-seul">
        <section className="explorer-liste" aria-label={fr("Résultats", "Results")}>
          {compris.length > 0 && (
            <p className="explorer-compris" role="status">
              <span>{fr("J'ai compris que vous cherchez un modèle qui sait faire :", "I understood you want a model that can do:")}</span>
              {compris.map((c) => <Capacite key={c} id={c} />)}
            </p>
          )}
          {erreur && <div className="erreur-bloc">{fr("Recherche impossible : ", "Search failed: ")}{erreur}</div>}
          <div className={`explorer-grille${liste_ ? " liste" : ""}`}>
            {etatListe === "cours" && [0, 1, 2, 3, 4, 5].map((i) => <Squelette key={i} h={132} />)}
            {visibles.map((x) => {
              const url = `/modeles/fiche?depot=${encodeURIComponent(x.depot)}`;
              const c = compat[x.depot];
              return (
                <a key={x.depot} className={`carte-hf${voir === x.depot ? " ouverte" : ""}`} href={url} onClick={(e) => ouvrir(e, x.depot)}>
                  <span className="carte-hf-tete">
                    <Avatar auteur={x.auteur} nom={x.nom} />
                    <span className="carte-hf-titre">
                      <span className="carte-hf-ligne-nom">
                        <span className="carte-hf-nom" title={x.depot}>{x.nom}</span>
                        {x.nb_param ? <span className="badge-taille num">{parametres(x.nb_param)}</span> : null}
                      </span>
                      <span className="carte-hf-sous">{x.auteur} · {nomTache(x.tache)}</span>
                    </span>
                    {x.capacites?.length ? (
                      <span className="carte-hf-icones">
                        {x.capacites.filter((c) => c !== "contexte_long").slice(0, 4).map((c) => {
                          const Icone = CAPACITES[c]?.[2];
                          return Icone ? <span key={c} title={`${fr(CAPACITES[c][0], CAPACITES[c][1])} : ${fr(...AIDE_CAPACITES[c])}`}><Icone size={15} strokeWidth={1.9} /></span> : null;
                        })}
                      </span>
                    ) : null}
                  </span>
                  <span className="carte-hf-meta">
                  {(x.moe || x.protege || x.correspond?.length || x.licence) && (
                    <span className="carte-hf-etiquettes">
                      {x.correspond?.map((m) => <span key={m} className="etiquette ok">{m}</span>)}
                      {x.moe && <span className="etiquette accent">MoE</span>}
                      {x.protege && (acces[x.depot] === "ouvert" ? (
                        <span className="etiquette cadenas ouvert" title={fr("Protégé, mais débloqué avec votre jeton Hugging Face", "Gated, unlocked with your Hugging Face token")}><LockOpen size={12} />{fr("Débloqué", "Unlocked")}</span>
                      ) : (
                        <span className="etiquette cadenas" title={jetonHf
                          ? fr("Protégé : acceptez la licence sur la page Hugging Face du modèle, puis rechargez", "Gated: accept the licence on the model's Hugging Face page, then reload")
                          : fr("Protégé : ajoutez votre jeton Hugging Face dans Paramètres > Comptes et clés, puis acceptez la licence sur la page du modèle", "Gated: add your Hugging Face token in Settings > Accounts and keys, then accept the licence on the model page")}>
                          <Lock size={12} />{fr("Verrouillé", "Locked")}
                        </span>
                      ))}
                      {x.licence && <span className="etiquette">{x.licence}</span>}
                    </span>
                  )}
                  <span className="carte-hf-stats num tres-faible petit">
                    <span title={fr("Téléchargements", "Downloads")}><Download size={12} /> {compact(x.telechargements)}</span>
                    <span><Heart size={12} /> {compact(x.likes)}</span>
                    <span><RefreshCw size={12} /> {x.modifie ? depuis(Date.parse(x.modifie) / 1000) : "–"}</span>
                    {x.contexte ? <span title={fr("Longueur de contexte maximale", "Maximum context length")}>{tailleContexte(x.contexte)} {fr("de contexte", "context")}</span> : null}
                  </span>
                  </span>
                  {approuves.length > 0 && (
                    <span className="fit-liste">
                      <span className="fit-titre">{fr("Sur vos appareils", "On your devices")}</span>
                      {c
                        ? noms.filter((n) => c[n.id]).slice(0, 3).map((n) => {
                            const r = c[n.id];
                            const st = r.streaming;
                            return (
                              <span key={n.id} className={`fit-ligne v-${r.verdict}`}
                                title={st ? `${n.nom} : ${r.format ?? "–"} ${fr("lu depuis le disque", "streamed from disk")} (${st.debit_mesure ? fr("débit mesuré", "measured") : fr("débit supposé", "assumed")} ${st.debit_disque_go_s} Go/s)${st.moe ? " · MoE" : ""}` : `${n.nom} : ${r.format ?? "–"}${r.total ? ` · ≈ ${octets(r.total)} ${fr("de mémoire", "of memory")}` : ""}`}>
                                <i className="fit-point" />
                                <span className="fit-nom">{n.nom}</span>
                                <span className="fit-detail num">
                                  {r.verdict === "trop_gros" || r.verdict === "streaming" || !r.total ? "" : octets(r.total)}
                                </span>
                                <span className="fit-vitesse num">
                                  {st ? vitesseLisible(st.tokens_s) : r.vitesse ? `≈ ${Math.round(r.vitesse)} tok/s` : ""}
                                </span>
                                <Verdict v={r.verdict} />
                              </span>
                            );
                          })
                        : indispo.has(x.depot)
                          ? <span className="petit tres-faible">{fr("Compatibilité inconnue (fiche illisible)", "Unknown (card unreadable)")}</span>
                          : <span className="petit tres-faible">{fr("Calcul de la compatibilité…", "Checking fit…")}</span>}
                      {c && noms.filter((n) => c[n.id]).length > 3 && <span className="petit tres-faible">+ {noms.filter((n) => c[n.id]).length - 3}</span>}
                    </span>
                  )}
                </a>
              );
            })}
          </div>
          {etatListe === "fini" && visibles.length === 0 && !erreur && (
            <p className="tres-faible">
              {seulementTient && liste.length > 0
                ? fr("Rien de ce qui est affiché ne tient sur vos appareils : décochez « Seulement ce qui tient » ou chargez d'autres résultats.", "Nothing shown fits your devices.")
                : fr("Aucun résultat. Essayez un mot en anglais ou retirez un filtre.", "No results. Try an English word or remove a filter.")}
            </p>
          )}
          {suivant && etatListe === "fini" && (
            <p style={{ textAlign: "center", marginTop: 18 }}>
              <button className="btn" onClick={chargerPlus} disabled={plus}>{plus ? fr("Chargement…", "Loading…") : fr("Charger la suite", "Load more")}</button>
            </p>
          )}
        </section>
      </div>
      {voir && (
        <ApercuModele depot={voir} appareil={appareilCompat} fermer={() => regler("voir", null)}
          voisin={(pas) => {
            const i = visibles.findIndex((x) => x.depot === voir);
            const suivante = visibles[i + pas];
            if (i >= 0 && suivante) regler("voir", suivante.depot);
          }} />
      )}
    </>
  );
}
