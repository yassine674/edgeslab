import { Brain, Code2, Download, Drama, Eye, Heart, Languages, Lock, LockOpen, RefreshCw, ScrollText, Search, ShieldOff, Sigma, SlidersHorizontal, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useEtat } from "../api";
import { MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { LogoModele } from "../components/LogoModele";
import { langueActuelle } from "../i18n";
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
const EXEMPLES: [string, string, string][] = [
  ["Un assistant pour la cybersécurité", "A cybersecurity assistant", "q=un+assistant+pour+la+cybersécurité"],
  ["Sans censure", "Uncensored", "q=sans+censure"],
  ["Mixture of experts", "Mixture of experts", "moe=1"],
  ["Pour apprendre les maths", "To learn maths", "q=un+tuteur+de+maths"],
  ["Embeddings multilingues", "Multilingual embeddings", "tache=feature-extraction&q=multilingual"],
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
type Compat = { verdict: string; format: string | null; total: number | null; vitesse: number | null };
type ReponseCompat = { compat: Record<string, Record<string, Compat>>; indisponibles: string[]; a_lire: string[]; appareils: { id: string; nom: string }[] };

// image de profil de l'auteur (comme sur Hugging Face) ; à défaut, le monogramme du modèle
function Avatar({ auteur, nom }: { auteur: string; nom: string }) {
  const [echec, setEchec] = useState(false);
  if (echec) return <LogoModele nom={nom} />;
  return <img className="avatar-hf" src={`/api/catalogue/avatar?auteur=${encodeURIComponent(auteur)}`} alt="" loading="lazy" onError={() => setEchec(true)} />;
}

// Explorer : la recherche de Hugging Face dans l'application, avec en plus « est-ce que ça tient sur mes appareils ? »
export function Explorer({ entete, guide }: { entete?: ReactNode; guide?: ReactNode }) {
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
  const seulementTient = params.get("tient") === "1";
  const actif = !!(q || tache || taille || licence || langue || moe || cap);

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

  const tient = (x: Resultat) => !compat[x.depot] || Object.values(compat[x.depot]).some((c) => c.verdict !== "trop_gros");
  const visibles = liste.filter((x) => !seulementTient || (!indispo.has(x.depot) && tient(x)));

  // recommandés pour les edges (sélection de l'application) : affichés tant qu'on ne cherche rien
  const [selection, setSelection] = useState<any[] | null>(null);
  const [toutVoir, setToutVoir] = useState(false);
  const [filtresOuverts, setFiltresOuverts] = useState(false);          // sur petit écran seulement : les filtres se replient
  const [groupes, setGroupes] = useState<{ id: string; nom: string }[]>([]);
  useEffect(() => {
    api<{ id: string; nom: string }[]>("/api/groupes").then(setGroupes, () => {});
  }, []);
  const [compatSel, setCompatSel] = useState<Record<string, Record<string, any>>>({});
  const cleAppareils = approuves.map((a) => `${a.id}:${a.en_ligne}`).join(",");
  useEffect(() => {
    api<any[]>("/api/catalogue/selection").then(setSelection).catch(() => setSelection([]));
  }, []);
  useEffect(() => {
    api("/api/catalogue/compatibilite").then(setCompatSel as any).catch(() => {});
  }, [cleAppareils]);

  const FiltreBoutons = ({ titre, valeur, options, cle }: { titre: string; valeur: string; options: [string, string][]; cle: string }) => (
    <div className="filtre-hf">
      <h3>{titre}</h3>
      <div className="filtre-hf-liste">
        {options.map(([k, nom]) => (
          <button key={k} type="button" className="puce" aria-pressed={valeur === k} onClick={() => regler(cle, valeur === k ? null : k)}>
            {nom}
          </button>
        ))}
      </div>
    </div>
  );
  const nomTache = (t: string | null) => (t && TACHES.find((x) => x[0] === t)?.[langueActuelle() === "fr" ? 1 : 2]) || t || fr("Modèle", "Model");

  return (
    <>
      {entete}
      <div className="recherche recherche-grande">
        <Search size={18} />
        <input
          className="champ"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          placeholder={fr("Cherchez un modèle, ou décrivez ce que vous voulez (ex. : assistant cybersécurité sans censure)", "Search a model, or describe what you want")}
          aria-label={fr("Rechercher sur Hugging Face", "Search Hugging Face")}
        />
        {saisie && (
          <button type="button" className="recherche-vider" aria-label={fr("Effacer", "Clear")} onClick={() => (setSaisie(""), regler("q", null))}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="besoin-puces">
        <span className="petit tres-faible">{fr("Essayer", "Try")}</span>
        {EXEMPLES.map(([f, e, adr]) => (
          <button key={adr} type="button" className="puce" onClick={() => naviguer(`/modeles/catalogue?${adr}`, true)}>
            {fr(f, e)}
          </button>
        ))}
      </div>
      {termes.length > 0 && (
        <p className="petit faible" style={{ margin: "10px 0 0" }}>
          {fr("Mots cherchés dans les noms et étiquettes : ", "Words searched in names and tags: ")}
          {termes.map((x) => (
            <span key={x} className="etiquette accent" style={{ marginRight: 6 }}>{x}</span>
          ))}
        </p>
      )}

      {guide}

      <div className="explorer">
        <aside className={`explorer-filtres${filtresOuverts ? " ouvert" : ""}`} aria-label={fr("Filtres", "Filters")}>
          <div className="filtre-hf-tete">
            <button type="button" className="filtre-hf-bascule" aria-expanded={filtresOuverts} onClick={() => setFiltresOuverts(!filtresOuverts)}>
              <SlidersHorizontal size={14} /> {fr("Filtres", "Filters")}{actif ? " •" : ""}
            </button>
            {actif && (
              <button type="button" className="lien-bouton petit" onClick={() => naviguer("/modeles/catalogue", true)}>{fr("Réinitialiser", "Reset")}</button>
            )}
          </div>
          <div className="filtre-hf">
            <h3>{fr("Tâche", "Task")}</h3>
            <div className="filtre-hf-liste">
              {TACHES.map(([k, f, e]) => (
                <button key={k} type="button" className="puce" aria-pressed={tache === k} onClick={() => regler("tache", k || null)}>{fr(f, e)}</button>
              ))}
            </div>
          </div>
          <div className="filtre-hf">
            <h3>{fr("Ce que le modèle sait faire", "What the model can do")}</h3>
            <div className="filtre-hf-liste">
              {Object.entries(CAPACITES).map(([id, [f, e, Icone]]) => (
                <button key={id} type="button" className="puce" aria-pressed={capsActives.includes(id)} title={fr(...AIDE_CAPACITES[id])}
                  onClick={() => regler("cap", (capsActives.includes(id) ? capsActives.filter((c) => c !== id) : [...capsActives, id]).join(",") || null)}>
                  <Icone size={12} strokeWidth={2} style={{ marginRight: 5, verticalAlign: -1 }} />{fr(f, e)}
                </button>
              ))}
            </div>
          </div>
          <FiltreBoutons titre={fr("Paramètres", "Parameters")} valeur={taille} options={TAILLES} cle="taille" />
          <div className="filtre-hf">
            <h3>{fr("Architecture", "Architecture")}</h3>
            <div className="filtre-hf-liste">
              <button type="button" className="puce" aria-pressed={moe} onClick={() => regler("moe", moe ? null : "1")}>Mixture of experts</button>
            </div>
          </div>
          <FiltreBoutons titre={fr("Licence", "Licence")} valeur={licence} options={LICENCES} cle="licence" />
          <FiltreBoutons titre={fr("Langue", "Language")} valeur={langue} options={LANGUES.map(([k, f, e]) => [k, fr(f, e)])} cle="langue" />
        </aside>

        <section className="explorer-liste" aria-label={fr("Résultats", "Results")}>
          {!actif && (
            <div className="section" style={{ marginTop: 0 }}>
              <div className="explorer-reco-tete">
                <h2>{fr("Recommandés pour les edges", "Recommended for edges")}</h2>
                <span className="aide">{fr("Choisis pour bien tourner sur de petits appareils.", "Picked to run well on small devices.")}</span>
              </div>
              <div className="cartes-modeles">
                {selection === null && [0, 1, 2].map((i) => <Squelette key={i} h={150} />)}
                {(selection ?? []).slice(0, toutVoir ? undefined : 4).map((s) => {
                  const tailles = s.versions.map((v: any) => v.taille_octets);
                  const url = `/modeles/fiche?depot=${encodeURIComponent(s.depot)}`;
                  return (
                    <a key={s.depot} className="carte-modele" href={url} onClick={(e) => lien(e, url)}>
                      <LogoModele nom={s.nom} />
                      <span className="carte-modele-texte">
                        <span className="carte-modele-nom">{s.nom}</span>
                        <span className="carte-modele-sous num">
                          {parametres(s.nb_param)} · {Math.min(...tailles) === Math.max(...tailles) ? octets(tailles[0]) : `${octets(Math.min(...tailles))} – ${octets(Math.max(...tailles))}`}
                        </span>
                        <span className="carte-modele-desc">{s.description?.[langueActuelle()]}</span>
                      </span>
                      {approuves.length > 0 && (
                        <span className="carte-modele-compat">
                          {approuves.map((a) => {
                            const c = compatSel[s.depot]?.[a.id];
                            return (
                              <span key={a.id} className="compat-puce" title={`${a.nom} : ${c?.format ?? "–"}${c?.total ? ` · ≈ ${octets(c.total)}` : ""}`}>
                                <MarqueAppareil a={a} petite />
                                <span className="compat-nom">{a.nom}</span>
                                {c ? <Verdict v={c.verdict} /> : <span className="tres-faible">–</span>}
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </a>
                  );
                })}
              </div>
              {selection && selection.length > 4 && (
                <p style={{ margin: "10px 0 0" }}>
                  <button type="button" className="lien-bouton" onClick={() => setToutVoir(!toutVoir)}>
                    {toutVoir ? fr("Réduire", "Show fewer") : fr(`Voir les ${selection.length} recommandés`, `Show all ${selection.length}`)}
                  </button>
                </p>
              )}
            </div>
          )}

          <div className="explorer-barre">
            <h2>
              {actif ? fr("Résultats Hugging Face", "Hugging Face results") : fr("Tendances sur Hugging Face", "Trending on Hugging Face")}
              {etatListe === "fini" && <span className="aide num"> · {visibles.length}{suivant ? "+" : ""}</span>}
            </h2>
            <div className="explorer-outils">
              {approuves.length > 0 && (
                <>
                  <span className="explorer-outil">
                  <label className="petit faible" htmlFor="ex-appareil">{fr("Tient sur", "Fits on")}</label>
                  <select id="ex-appareil" className="champ" value={appareilCompat} onChange={(e) => regler("appareil", e.target.value || null)}>
                    <option value="">{fr("Tous mes appareils", "All my devices")}</option>
                    {approuves.map((a) => <option key={a.id} value={a.id}>{a.nom}</option>)}
                    {groupes.map((g) => <option key={g.id} value={`groupe:${g.id}`}>{g.nom} ({fr("groupe", "group")})</option>)}
                  </select>
                  </span>
                  <label className="case petit faible">
                    <input type="checkbox" checked={seulementTient} onChange={(e) => regler("tient", e.target.checked ? "1" : null)} />
                    {fr("Seulement ce qui tient", "Only what fits")}
                  </label>
                </>
              )}
              <span className="explorer-outil">
              <label className="petit faible" htmlFor="ex-tri">{fr("Trier par", "Sort by")}</label>
              <select id="ex-tri" className="champ" value={tri} onChange={(e) => regler("tri", e.target.value === "trendingScore" ? null : e.target.value)} disabled={termes.length > 0} title={termes.length > 0 ? fr("Avec une phrase, les modèles qui répondent à plus de mots passent devant", "With a sentence, models matching more words come first") : undefined}>
                {TRIS.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}
              </select>
              </span>
            </div>
          </div>

          {compris.length > 0 && (
            <p className="explorer-compris" role="status">
              <span>{fr("J'ai compris que vous cherchez un modèle qui sait faire :", "I understood you want a model that can do:")}</span>
              {compris.map((c) => <Capacite key={c} id={c} />)}
            </p>
          )}
          {erreur && <div className="erreur-bloc">{fr("Recherche impossible : ", "Search failed: ")}{erreur}</div>}
          <div className="explorer-grille">
            {etatListe === "cours" && [0, 1, 2, 3, 4, 5].map((i) => <Squelette key={i} h={132} />)}
            {visibles.map((x) => {
              const url = `/modeles/fiche?depot=${encodeURIComponent(x.depot)}`;
              const c = compat[x.depot];
              return (
                <a key={x.depot} className="carte-hf" href={url} onClick={(e) => lien(e, url)}>
                  <span className="carte-hf-tete">
                    <Avatar auteur={x.auteur} nom={x.nom} />
                    <span className="carte-hf-titre">
                      <span className="carte-hf-nom" title={x.depot}>{x.nom}</span>
                      <span className="carte-hf-sous">
                        {x.auteur} · {nomTache(x.tache)}
                        {x.nb_param ? ` · ${parametres(x.nb_param)}` : ""}
                      </span>
                    </span>
                  </span>
                  {(x.capacites?.length || x.contexte) ? (
                    <span className="carte-hf-capacites">
                      {(x.capacites ?? []).filter((c) => c !== "contexte_long").slice(0, 4).map((c) => <Capacite key={c} id={c} />)}
                      {x.contexte ? <span className="capacite petit" title={fr("Longueur de contexte maximale", "Maximum context length")}>{tailleContexte(x.contexte)} {fr("de contexte", "context")}</span> : null}
                    </span>
                  ) : null}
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
                  </span>
                  {approuves.length > 0 && (
                    <span className="carte-hf-compat">
                      {c
                        ? noms.filter((n) => c[n.id]).map((n) => (
                            <span key={n.id} className="compat-puce" title={`${n.nom} : ${c[n.id].format ?? "–"}${c[n.id].total ? ` · ≈ ${octets(c[n.id].total!)}` : ""}${c[n.id].vitesse ? ` · ≈ ${Math.round(c[n.id].vitesse!)} tok/s` : ""}`}>
                              <span className="compat-nom">{n.nom}</span>
                              <Verdict v={c[n.id].verdict} />
                            </span>
                          ))
                        : indispo.has(x.depot)
                          ? <span className="petit tres-faible">{fr("Compatibilité inconnue (fiche illisible)", "Unknown (card unreadable)")}</span>
                          : <span className="petit tres-faible">{fr("Calcul de la compatibilité…", "Checking fit…")}</span>}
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
    </>
  );
}
