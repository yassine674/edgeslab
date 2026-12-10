// Assistant de choix de modèle : quelques questions (usage, français, priorité, longueur des textes),
// puis les modèles classés pour chaque appareil, avec les raisons (serveur/edgeslab/assistant.py).
import { ArrowLeft, ArrowRight, Boxes, Cpu, Gauge, Target, Play, SlidersHorizontal, Sparkles, TriangleAlert, Brain, Check, HardDrive, LoaderCircle, Lock, MemoryStick, Ruler, Scale, Code2, FileSearch, FileText, Zap, Headphones, Image, ImagePlus, Languages, MessageSquare, Mic, PenLine, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, toast, useEtat } from "../api";
import { Raisonnement, type EtapeRz, type LigneRz } from "../components/Raisonnement";
import { MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { Avatar } from "./Explorer";
import { Groupe, Rangee } from "../components/Fluent";
import { langueActuelle, useLangue } from "../i18n";
import { comprendre } from "../besoin";
import { lien, naviguer, nombre, octets, parametres, useRoute } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
export const CLE_PREFERENCES = "edgeslab.choisir.preferences";
let lancement = false;      // vrai juste après « Trouver le meilleur modèle » : les résultats jouent alors l'animation

const USAGES = [
  { cle: "discussion", icone: MessageSquare, nom: ["Discuter", "Chat"], desc: ["Questions, réponses, assistant", "Questions, answers, assistant"] },
  { cle: "redaction", icone: PenLine, nom: ["Rédiger et résumer", "Write and summarize"], desc: ["Résumés, courriels, traduction", "Summaries, emails, translation"] },
  { cle: "code", icone: Code2, nom: ["Écrire du code", "Write code"], desc: ["Fonctions, scripts, explications", "Functions, scripts, explanations"] },
  { cle: "raisonnement", icone: Brain, nom: ["Raisonner", "Reason"], desc: ["Logique, maths, étapes", "Logic, maths, steps"] },
  { cle: "images", icone: Image, nom: ["Comprendre des images", "Understand images"], desc: ["Décrire une photo, lire un document", "Describe a photo, read a document"] },
  { cle: "generation_image", icone: ImagePlus, nom: ["Créer des images", "Create images"], desc: ["Du texte vers une image (SD-Turbo)", "Text to image (SD-Turbo)"] },
  { cle: "dictee", icone: Mic, nom: ["Dicter", "Dictate"], desc: ["Voix vers texte (Whisper)", "Voice to text (Whisper)"] },
  { cle: "parole_vers_parole", icone: Headphones, nom: ["Voix vers voix", "Voice to voice"], desc: ["Pas encore disponible", "Not available yet"] },
  { cle: "documents", icone: FileSearch, nom: ["Chercher dans des documents", "Search documents"], desc: ["Embeddings pour la recherche (RAG)", "Embeddings for search (RAG)"] },
];
const THEMES: [string, string, string][] = [
  ["sans_censure", "Sans censure", "Uncensored"], ["cybersecurite", "Cybersécurité", "Cybersecurity"], ["medecine", "Médecine", "Medicine"],
  ["droit", "Droit", "Law"], ["finance", "Finance", "Finance"], ["education", "Cours et tutorat", "Teaching"], ["maths", "Maths", "Maths"],
  ["histoires", "Histoires et jeu de rôle", "Stories and roleplay"], ["traduction", "Traduction", "Translation"], ["sql", "SQL", "SQL"],
  ["outils", "Appel d'outils", "Tool use"], ["embarque", "Robotique et embarqué", "Robotics and embedded"],
];
const LANGUES: [string, string, string][] = [["", "Peu importe", "Any"], ["fr", "Français", "French"], ["en", "Anglais", "English"], ["ar", "Arabe", "Arabic"], ["es", "Espagnol", "Spanish"], ["de", "Allemand", "German"]];
const FAMILLES = ["llama", "qwen", "gemma", "mistral", "phi", "smollm", "deepseek", "granite", "falcon"];
const CURSEURS: [string, string, string][] = [
  ["intelligence", "Intelligence", "Intelligence"],
  ["equilibre", "Équilibré", "Balanced"],
  ["rapidite", "Rapidité", "Speed"],
];
const OBJECTIF: Record<string, string> = { intelligence: "equilibre", equilibre: "equilibre", rapidite: "rapide" };

type Reco = {
  depot: string; nom: string; format: string; modele: string; note: number; vitesse: number | null; vitesse_mesuree: boolean;
  memoire: number; utilisable: number; verdict: string; contexte: number; nb_param: number; raisons: string[]; alertes: string[];
  correspond?: string[] | null; telechargements?: number | null; licence?: string | null;
  streaming?: { debit_disque_go_s: number; debit_mesure: boolean; taille_octets: number; moe: boolean };
};
type Guide = { usage: string; disponible: boolean; message?: string; media?: { id: string; nom: string; taille_octets: number; en_stock: boolean }[]; appareils: ParAppareil[]; termes?: string[]; etapes: { appareil: string; nom: string; ram: number; trouves: number; lus: number; a_lire?: number; selection?: number }[] };
type Cible = { id: string; nom: string; groupe: boolean; budget: { totale: number; disponible: number; marge: number; utilisable: number };
  disque: { debit_go_s: number; mesure: boolean; support: string | null }; acceleration: string | null; bande_passante_go_s: number | null };
type ParAppareil = { appareil: string; nom: string; recommandes: Reco[]; autres: Reco[]; trop_gros: string[]; proteges?: { depot: string; nom: string; telechargements: number }[] };

function Segmente({ valeur, options, changer, nom }: { valeur: string; options: [string, string][]; changer: (v: string) => void; nom: string }) {
  return (
    <div className="segmente" role="group" aria-label={nom}>
      {options.map(([cle, texte]) => (
        <button key={cle} aria-pressed={valeur === cle} onClick={() => changer(cle)}>
          {texte}
        </button>
      ))}
    </div>
  );
}

export function Choisir() {
  useLangue();
  const { params, parties } = useRoute();
  const resultats = parties[2] === "resultats";     // les critères d'un côté, les résultats sur leur propre page
  const appareils = useEtat((e) => e.appareils);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const usage = params.get("usage") ?? "discussion";
  const mots = params.get("q") ?? "";
  const themes = (params.get("themes") ?? "").split(",").filter(Boolean);
  // un domaine précis est rarement documenté en français : on ne filtre par la langue que si on le demande
  const langue = params.get("langue") ?? (mots || themes.length ? "" : "fr");
  const francais = langue === "fr";
  const famille = params.get("famille") ?? "";
  const licence = params.get("licence") ?? "";
  const taille = params.get("taille") ?? "";
  const curseur = params.get("curseur") ?? "equilibre";
  const longs = params.get("longs") === "1";
  const choisi = params.get("appareil") ?? "";
  const [guide, setGuide] = useState<Guide | null>(null);
  const res = guide?.appareils ?? null;
  const [phrase, setPhrase] = useState(mots);
  const [puces, setPuces] = useState<string[]>([]);
  const [etape, setEtape] = useState(Math.min(3, Math.max(1, Number(params.get("etape")) || 1)));
  const [vu, setVu] = useState("");
  const [cibles, setCibles] = useState<Cible[]>([]);
  const streaming = params.get("streaming") === "1";
  const [erreur, setErreur] = useState<string | null>(null);
  const demande = useRef(0);

  const regler = (cle: string, v: string) => {
    const u = new URLSearchParams(params);
    if (v) u.set(cle, v);
    else u.delete(cle);
    naviguer(`/modeles/choisir?${u}`, true);
  };

  // la liste des appareils seulement (pas leur état en ligne : un appareil qui clignote relançait toute la recherche)
  const cleAppareils = approuves.map((a) => a.id).join(",");
  useEffect(() => {
    api<Cible[]>("/api/guide/appareils").then(setCibles, () => {});
  }, [cleAppareils]);
  const [enLigneHF, setEnLigneHF] = useState<"cours" | "fini" | "echec">("cours");
  const corps = (q = mots) => ({ usage, francais, curseur, textes_longs: longs, streaming, appareil: choisi || undefined,
    mots: q, themes, langue, famille, licence, taille_max: taille ? Number(taille) : undefined });
  useEffect(() => {
    if (!resultats) return;
    const n = ++demande.current;
    setErreur(null);
    setGuide(null);
    setEnLigneHF("cours");
    setPremiere(false);
    if (lancement) { lancement = false; setAttente(true); setRevele(0); }
    // d'abord la sélection de l'application (immédiate), puis la recherche Hugging Face qui complète
    api<Guide>("/api/guide", { corps: { ...corps(), rapide: true } })
      .then((r) => n === demande.current && setGuide((g) => g ?? r))
      .catch(() => {});
    // tant qu'il reste des fiches à lire côté PC, on redemande : la liste se complète
    const chercherEnLigne = (essai: number) =>
      api<Guide>("/api/guide", { corps: corps() })
        .then((r) => {
          if (n !== demande.current) return;
          setGuide(r);
          setPremiere(true);
          if (essai < 15 && r.etapes.some((e) => e.a_lire)) setTimeout(() => n === demande.current && chercherEnLigne(essai + 1), 3000);
          else setEnLigneHF("fini");
        })
        .catch((e) => n === demande.current && (setEnLigneHF("echec"), setErreur(e.message), setPremiere(true)));
    chercherEnLigne(0);
    return () => {
      demande.current++;
    };
  }, [resultats, usage, langue, curseur, longs, streaming, choisi, cleAppareils, mots, themes.join(","), famille, licence, taille]);

  // à la validation : on garde les préférences et on ouvre les résultats ; le workflow tourne jusqu'à la réponse de Hugging Face.
  // Les préférences restent : en revenant sur l'onglet, on retrouve les résultats sans rien ressaisir.
  const [attente, setAttente] = useState(false);
  const [revele, setRevele] = useState(0);              // nombre de vérifications déjà affichées dans le workflow
  const [premiere, setPremiere] = useState(false);       // première réponse complète de Hugging Face reçue
  const [affiches, setAffiches] = useState(13);          // modèles montrés ; la suite s'ajoute quand on défile
  const bas = useRef<HTMLDivElement>(null);
  function chercher(u = params) {
    const garde = new URLSearchParams(u);
    garde.delete("etape");
    garde.delete("modifier");
    try { localStorage.setItem(CLE_PREFERENCES, garde.toString()); } catch { /* stockage indisponible : tant pis */ }
    lancement = true;
    naviguer(`/modeles/choisir/resultats?${garde}`);
  }
  const ETAPES_ATTENTE = (): EtapeRz[] => [
    { cle: "appareil", titre: fr("Appareil", "Device"), sous: fr("Mémoire et disque", "Memory and disk") },
    { cle: "besoin", titre: fr("Besoin", "Need"), sous: fr("Ce que vous voulez faire", "What you want to do") },
    { cle: "vitesse", titre: fr("Vitesse", "Speed"), sous: fr("Mémoire ou streaming", "Memory or streaming") },
    { cle: "hf", titre: "Hugging Face", sous: fr("Recherche et lecture des fiches", "Search and card reading") },
  ];
  // Chaque étape a son petit texte, puis ses vérifications, une par une. La dernière étape attend la vraie réponse de Hugging Face.
  const sequence: LigneRz[] = (() => {
    if (!attente) return [];
    const choisies = choisi ? cibles.filter((c) => c.id === choisi) : cibles;
    const usageNom = fr(USAGES.find((u) => u.cle === usage)?.nom[0] ?? "", USAGES.find((u) => u.cle === usage)?.nom[1] ?? "");
    const curs = CURSEURS.find(([k]) => k === curseur)!;
    return [
      { etape: "appareil", niveau: "info", texte: fr(`Lecture de la mémoire et du disque de ${choisi ? (choisies[0]?.nom ?? "l'appareil") : "vos appareils"}.`, "Reading the memory and disk of your device(s).") },
      ...choisies.map((c): LigneRz => ({ etape: "appareil", niveau: "lu", texte: `${c.nom} : ${fr("mémoire utilisable", "usable memory")}`, valeur: `${octets(c.budget.utilisable)} / ${octets(c.budget.totale)}` })),
      ...choisies.map((c): LigneRz => ({ etape: "appareil", niveau: "lu", texte: `${c.nom} : ${fr("lecture du disque", "disk read")} (${c.disque.mesure ? fr("mesurée", "measured") : fr("supposée d'après son type", "assumed from its type")})`, valeur: `${nombre(c.disque.debit_go_s, 2)} Go/s` })),
      { etape: "besoin", niveau: "info", texte: fr("Analyse de ce que vous voulez faire.", "Analysing what you want to do.") },
      { etape: "besoin", niveau: "lu", texte: fr("Usage", "Use"), valeur: usageNom },
      ...(langue ? [{ etape: "besoin", niveau: "lu", texte: fr("Langue", "Language"), valeur: fr(LANGUES.find(([k]) => k === langue)?.[1] ?? "", LANGUES.find(([k]) => k === langue)?.[2] ?? "") } as LigneRz] : []),
      ...(themes.length || mots ? [{ etape: "besoin", niveau: "lu", texte: fr("Domaine ou mots cherchés", "Field or words searched"), valeur: [...themes.map((t) => fr(THEMES.find((x) => x[0] === t)?.[1] ?? t, THEMES.find((x) => x[0] === t)?.[2] ?? t)), mots].filter(Boolean).join(", ") } as LigneRz] : []),
      { etape: "vitesse", niveau: "info", texte: fr("Réglage du compromis entre intelligence et vitesse.", "Balancing intelligence and speed.") },
      { etape: "vitesse", niveau: "lu", texte: fr("Priorité", "Priority"), valeur: fr(curs[1], curs[2]) },
      { etape: "vitesse", niveau: "lu", texte: fr("Modèle plus gros que la mémoire", "Model bigger than memory"), valeur: streaming ? fr("streaming accepté", "streaming allowed") : fr("doit tenir", "must fit") },
      { etape: "hf", niveau: "info", texte: fr("Recherche sur Hugging Face et lecture des fiches des modèles.", "Searching Hugging Face and reading model cards.") },
      ...(guide?.etapes ?? []).flatMap((e): LigneRz[] => [
        ...(e.selection != null ? [{ etape: "hf", niveau: "lu", texte: `${e.nom} : ${fr("modèles de la sélection EdgesLab", "EdgesLab selection models")}`, valeur: String(e.selection) } as LigneRz] : []),
        ...(premiere ? [{ etape: "hf", niveau: "lu", texte: `${e.nom} : ${fr("modèles trouvés sur Hugging Face", "models found on Hugging Face")}`, valeur: String(e.trouves) } as LigneRz,
                        { etape: "hf", niveau: "lu", texte: `${e.nom} : ${fr("fiches lues", "cards read")}${e.a_lire ? ` (${e.a_lire} ${fr("encore à lire", "left to read")})` : ""}`, valeur: String(e.lus) } as LigneRz] : []),
      ]),
      ...(premiere && res ? res.map((r): LigneRz => ({ etape: "hf", niveau: "ok", texte: `${r.nom} : ${fr("modèles retenus", "models kept")}`, valeur: String(r.recommandes.length + r.autres.length) })) : []),
    ];
  })();
  const visibles: LigneRz[] = [
    ...sequence.slice(0, revele),
    ...(revele >= sequence.length && !premiere && attente ? [{ etape: "hf", niveau: "info", texte: fr("En attente de la réponse de Hugging Face…", "Waiting for Hugging Face…") } as LigneRz] : []),
  ];
  // l'étape active : celle de la dernière vérification montrée, ou la suivante quand l'étape est terminée
  const actifAnim = (() => {
    const cles = ETAPES_ATTENTE().map((e) => e.cle);
    if (revele === 0 || sequence.length === 0) return 0;
    const derniere = sequence[Math.min(revele, sequence.length) - 1];
    const i = cles.indexOf(derniere.etape);
    const finie = revele >= sequence.length || sequence[revele].etape !== derniere.etape;
    if (!premiere && i >= cles.length - 1) return cles.length - 1;
    return finie ? i + 1 : i;
  })();
  useEffect(() => {
    if (!attente || revele >= sequence.length) return;
    const id = setTimeout(() => setRevele((r) => r + 1), sequence[revele].niveau === "info" ? 520 : 330);
    return () => clearTimeout(id);
  }, [attente, revele, sequence.length]);
  useEffect(() => {
    if (!attente || !premiere || revele < sequence.length) return;
    const id = setTimeout(() => setAttente(false), 900);
    return () => clearTimeout(id);
  }, [attente, premiere, revele, sequence.length]);
  // défilement sans fin : en bas de la liste, on montre les modèles suivants
  useEffect(() => { setAffiches(13); }, [vu, params.toString()]);
  useEffect(() => {
    const el = bas.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setAffiches((n) => n + 12), { rootMargin: "500px" });
    io.observe(el);
    return () => io.disconnect();
  }, [affiches, vu, resultats, attente, res]);
  useEffect(() => {
    if (!resultats) return;
    const u = new URLSearchParams(params); u.delete("etape"); u.delete("modifier");
    try { localStorage.setItem(CLE_PREFERENCES, u.toString()); } catch { /* ignoré */ }
  }, [resultats, params.toString()]);
  const sauvees = (() => { try { return localStorage.getItem(CLE_PREFERENCES); } catch { return null; } })();
  // l'onglet rouvert sans critères : on retrouve ses résultats ; « Modifier mes préférences » rouvre le parcours
  useEffect(() => {
    if (!resultats && sauvees && !params.get("modifier") && !params.toString()) naviguer(`/modeles/choisir/resultats?${sauvees}`, true);
  }, [resultats]);

  // la phrase libre est cherchée telle quelle sur Hugging Face, et ses mots connus règlent aussi les critères
  const avecPhrase = (texte: string) => {
    const b = comprendre(texte);
    setPuces(b.puces);
    const u = new URLSearchParams(params);
    if (texte.trim()) u.set("q", texte.trim());
    else u.delete("q");
    if (b.usage) u.set("usage", b.usage);
    if (b.curseur) u.set("curseur", b.curseur);
    if (b.francais !== undefined) u.set("langue", b.francais ? "fr" : "en");
    if (b.longs) u.set("longs", "1");
    return u;
  };
  const basculerTheme = (t: string) => regler("themes", (themes.includes(t) ? themes.filter((x) => x !== t) : [...themes, t]).join(","));

  // de la recherche à la discussion en un clic : télécharger sur le PC si besoin, puis ouvrir la discussion
  const [enCours, setEnCours] = useState<{ cle: string; tache: string; cible: string; modele: string } | null>(null);
  const taches = useEtat((e) => e.taches);
  const stock = useEtat((e) => e.stock);
  const preparation = enCours ? taches[enCours.tache] : null;
  async function ouvrir(cible: string, modele: string) {
    try {
      const corpsD = cible.startsWith("groupe:") ? { groupe: cible.slice(7), modele, reglages: {} } : { appareil: cible, modele, reglages: {} };
      const d = await api<any>("/api/discussions", { corps: corpsD });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  async function discuter(cible: string, x: Reco) {
    const modele = `${x.depot}:${x.format}`;
    if (stock.some((m) => m.id === modele)) return ouvrir(cible, modele);
    try {
      const r = await api<any>("/api/stock/preparer", { corps: { depot: x.depot, format: x.format } });
      if (r.tache) setEnCours({ cle: cible + modele, tache: r.tache, cible, modele });
      else ouvrir(cible, modele);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  useEffect(() => {
    if (!enCours) return;
    if (preparation?.etat === "termine") {
      setEnCours(null);
      ouvrir(enCours.cible, enCours.modele);
    } else if (preparation?.etat === "erreur" || preparation?.etat === "annule") {
      toast(preparation.message ?? fr("Téléchargement impossible", "Download failed"), "erreur");
      setEnCours(null);
    }
  }, [preparation?.etat]);

  const objectif = OBJECTIF[curseur] ?? "equilibre";
  const lecture = usage === "documents";

  return (
    <>
          {!resultats && (
          <div className="pv2">
            <ol className="pv2-etapes" aria-label={fr("Étapes", "Steps")}>
              {[
                [fr("Appareil", "Device"), choisi ? (cibles.find((c) => c.id === choisi)?.nom ?? choisi) : fr("Tous", "All")],
                [fr("Besoin", "Need"), fr(USAGES.find((u) => u.cle === usage)?.nom[0] ?? "", USAGES.find((u) => u.cle === usage)?.nom[1] ?? "")],
                [fr("Vitesse", "Speed"), `${fr(CURSEURS.find(([k]) => k === curseur)![1], CURSEURS.find(([k]) => k === curseur)![2])}${streaming ? " + streaming" : ""}`],
              ].map(([nom, reponse], i) => (
                <li key={nom} data-etat={etape === i + 1 ? "cours" : etape > i + 1 ? "fait" : "attente"}>
                  <button type="button" onClick={() => setEtape(i + 1)} aria-current={etape === i + 1 ? "step" : undefined}>
                    <span className="pv2-puce">{etape > i + 1 ? <Check size={13} strokeWidth={2.6} /> : i + 1}</span>
                    <span className="pv2-etape-txt"><b>{nom}</b><small>{etape > i ? reponse : fr("À choisir", "To choose")}</small></span>
                  </button>
                </li>
              ))}
            </ol>

            <div className="pv2-corps" key={etape}>
            {etape === 1 && (
              <>
                <p className="pv2-sur">{fr("Étape 1 sur 3", "Step 1 of 3")}</p>
                <h2>{fr("Sur quel appareil voulez-vous un modèle ?", "On which device do you want a model?")}</h2>
                <p className="pv2-aide">{fr("Un clic suffit. La mémoire que l'appareil peut donner à un modèle décide de ce qu'on vous propose.", "One click is enough. The memory the device can give a model decides what is offered.")}</p>
                <div className="pv2-cibles" role="radiogroup" aria-label={fr("Appareil ou groupe", "Device or group")}>
                  {cibles.map((c) => {
                    const pct = c.budget.totale ? Math.min(100, Math.round((100 * c.budget.utilisable) / c.budget.totale)) : 0;
                    const a = appareils[c.id];
                    return (
                      <button key={c.id} type="button" role="radio" aria-checked={choisi === c.id} className="pv2-cible" onClick={() => { regler("appareil", c.id); setEtape(2); }}>
                        <span className="pv2-cible-tete">
                          {a ? <MarqueAppareil a={a} /> : <span className="marque-appareil" aria-hidden="true"><Boxes size={16} strokeWidth={1.8} /></span>}
                          <b>{c.nom}</b>
                          {c.groupe && <em>{fr("groupe", "group")}</em>}
                          {a && !a.en_ligne && <em>{fr("hors ligne", "offline")}</em>}
                        </span>
                        <span className="pv2-gros num">{octets(c.budget.utilisable)}</span>
                        <span className="pv2-legende num">{fr("utilisables sur", "usable of")} {octets(c.budget.totale)}</span>
                        <span className="pv2-barre" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
                        <span className="pv2-pied-carte num"><HardDrive size={13} strokeWidth={1.8} /> {fr("Disque", "Disk")} {nombre(c.disque.debit_go_s, 2)} Go/s · {c.disque.mesure ? fr("mesuré", "measured") : fr("supposé", "assumed")}</span>
                      </button>
                    );
                  })}
                </div>
                <button type="button" className="pv2-tous" onClick={() => { regler("appareil", ""); setEtape(2); }} aria-pressed={choisi === ""}>
                  <Boxes size={16} strokeWidth={1.8} /> {fr("Comparer tous mes appareils", "Compare all my devices")}
                </button>
                {approuves.length === 0 && <p className="faible" style={{ marginTop: 14 }}>{fr("Ajoutez d'abord un appareil : le choix dépend de sa mémoire et de sa vitesse.", "Add a device first: the choice depends on its memory and speed.")}</p>}
              </>
            )}

            {etape === 2 && (
              <>
                <p className="pv2-sur">{fr("Étape 2 sur 3", "Step 2 of 3")}</p>
                <h2>{fr("Que voulez-vous en faire ?", "What do you want to do with it?")}</h2>
                <div className="pv2-usages" role="radiogroup" aria-label={fr("Usage", "Use")}>
                  {USAGES.map((u) => {
                    const Icone = u.icone;
                    return (
                      <button key={u.cle} type="button" role="radio" aria-checked={usage === u.cle} className="pv2-usage" onClick={() => regler("usage", u.cle)}>
                        <span className="pv2-usage-icone"><Icone size={18} strokeWidth={1.8} /></span>
                        <b>{fr(u.nom[0], u.nom[1])}</b>
                        <small>{fr(u.desc[0], u.desc[1])}</small>
                      </button>
                    );
                  })}
                </div>
                <h3 className="pv2-sous">{fr("Un domaine précis ?", "A specific field?")} <small>{fr("facultatif", "optional")}</small></h3>
                <div className="besoin-puces" role="group">
                  {THEMES.map(([k, f, e]) => (
                    <button key={k} type="button" className="puce" aria-pressed={themes.includes(k)} onClick={() => basculerTheme(k)}>{fr(f, e)}</button>
                  ))}
                </div>
                <form className="besoin-phrase" onSubmit={(e) => { e.preventDefault(); naviguer(`/modeles/choisir?${avecPhrase(phrase)}`, true); setEtape(3); }}>
                  <Search size={16} strokeWidth={1.8} aria-hidden="true" />
                  <input className="champ" value={phrase} onChange={(e) => setPhrase(e.target.value)} onBlur={() => phrase !== mots && naviguer(`/modeles/choisir?${avecPhrase(phrase)}`, true)}
                         aria-label={fr("Décrivez ce que vous cherchez", "Describe what you are looking for")}
                         placeholder={fr("Ou en quelques mots : sans censure, cybersécurité, tajine, poésie arabe…", "Or in a few words: uncensored, cybersecurity, cooking, poetry…")} />
                </form>
                {puces.length > 0 && (
                  <p className="petit tres-faible" style={{ margin: 0 }}>
                    {fr("Critères réglés d'après votre phrase : ", "Criteria set from your sentence: ")}{puces.map((p) => <span key={p} className="etiquette accent" style={{ marginRight: 6 }}>{p}</span>)}
                  </p>
                )}
                <details className="pw-plus">
                  <summary>{fr("Affiner : langue, famille, taille, licence", "Refine: language, family, size, licence")}</summary>
                  <Groupe titre="">
                    <Rangee icone={<Languages size={20} strokeWidth={1.6} />} titre={fr("Langue des échanges", "Language")}
                      description={fr("D'après la fiche du modèle, quand elle l'indique", "From the model card, when it says")}
                      droite={<select className="champ" value={langue} onChange={(e) => { const u = new URLSearchParams(params); u.set("langue", e.target.value); naviguer(`/modeles/choisir?${u}`, true); }} style={{ width: 200 }}>{LANGUES.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}</select>} />
                    <Rangee icone={<Boxes size={20} strokeWidth={1.6} />} titre={fr("Famille de modèle", "Model family")}
                      droite={<select className="champ" value={famille} onChange={(e) => regler("famille", e.target.value)} style={{ width: 200 }}><option value="">{fr("Peu importe", "Any")}</option>{FAMILLES.map((f) => <option key={f} value={f}>{f}</option>)}</select>} />
                    <Rangee icone={<Ruler size={20} strokeWidth={1.6} />} titre={fr("Taille maximale", "Maximum size")} description={fr("En milliards de paramètres", "In billions of parameters")}
                      droite={<Segmente nom="taille" valeur={taille} changer={(v) => regler("taille", v)} options={[["", fr("Selon la mémoire", "By memory")], ["1", "≤ 1"], ["3", "≤ 3"], ["8", "≤ 8"]]} />} />
                    <Rangee icone={<Scale size={20} strokeWidth={1.6} />} titre={fr("Licence", "Licence")} description={fr("« Réutilisable » : Apache, MIT, BSD, CC-BY", "\"Reusable\": Apache, MIT, BSD, CC-BY")}
                      droite={<Segmente nom="licence" valeur={licence} changer={(v) => regler("licence", v)} options={[["", fr("Peu importe", "Any")], ["libre", fr("Réutilisable", "Reusable")]]} />} />
                    <Rangee icone={<FileText size={20} strokeWidth={1.6} />} titre={fr("Longueur des textes", "Text length")} description={fr("Longs documents : contexte de 16 384 tokens au lieu de 4 096", "Long documents: 16,384-token context instead of 4,096")}
                      droite={<Segmente nom="longueur" valeur={longs ? "1" : "0"} changer={(v) => regler("longs", v === "1" ? "1" : "")} options={[["0", fr("Courts", "Short")], ["1", fr("Longs documents", "Long documents")]]} />} />
                  </Groupe>
                </details>
                <div className="pv2-pied">
                  <button className="btn" onClick={() => setEtape(1)}><ArrowLeft size={15} /> {fr("Retour", "Back")}</button>
                  <button className="btn principal" onClick={() => { naviguer(`/modeles/choisir?${avecPhrase(phrase)}`, true); setEtape(3); }}>{fr("Continuer", "Continue")} <ArrowRight size={15} /></button>
                </div>
              </>
            )}

            {etape === 3 && (
              <>
                <p className="pv2-sur">{fr("Étape 3 sur 3", "Step 3 of 3")}</p>
                <h2>{fr("Qu'est-ce qui compte le plus ?", "What matters most?")}</h2>
                <div className="pv2-trio" role="radiogroup" aria-label={fr("Priorité", "Priority")}>
                  {CURSEURS.map(([k, f, e], i) => {
                    const Icone = [Brain, Scale, Zap][i];
                    const desc = [["Le modèle le plus capable qui tient, quitte à répondre moins vite.", "The most capable model that fits, even if slower."],
                                  ["Un bon compromis entre qualité et vitesse.", "A good balance of quality and speed."],
                                  ["Des réponses vives, avec un modèle plus petit.", "Snappy answers, with a smaller model."]][i];
                    return (
                      <button key={k} type="button" role="radio" aria-checked={curseur === k} className="pv2-usage" onClick={() => regler("curseur", k)}>
                        <span className="pv2-usage-icone"><Icone size={18} strokeWidth={1.8} /></span>
                        <b>{fr(f, e)}</b><small>{fr(desc[0], desc[1])}</small>
                      </button>
                    );
                  })}
                </div>
                <h3 className="pv2-sous">{fr("Si le modèle est trop gros pour la mémoire ?", "If the model is too big for memory?")}</h3>
                <div className="pv2-duo" role="radiogroup" aria-label="Streaming">
                  <button type="button" role="radio" aria-checked={!streaming} className="pv2-usage" onClick={() => regler("streaming", "")}>
                    <span className="pv2-usage-icone"><MemoryStick size={18} strokeWidth={1.8} /></span>
                    <b>{fr("Il doit tenir en mémoire", "It must fit in memory")}</b>
                    <small>{fr("Réponses fluides : on n'affiche que ce qui tient vraiment.", "Smooth answers: only what truly fits is shown.")}</small>
                  </button>
                  <button type="button" role="radio" aria-checked={streaming} className="pv2-usage" onClick={() => regler("streaming", "1")}>
                    <span className="pv2-usage-icone"><HardDrive size={18} strokeWidth={1.8} /></span>
                    <b>{fr("Peu importe la vitesse : streaming accepté", "Speed does not matter: streaming allowed")}</b>
                    <small>{fr("Les poids restent sur le disque et sont lus à chaque mot : des modèles bien plus gros que la mémoire, mais lents.", "Weights stay on disk and are read for each word: models much bigger than memory, but slow.")}</small>
                  </button>
                </div>
                {streaming && (() => {
                  const c = cibles.find((x) => x.id === choisi);
                  return (
                    <p className="pv2-note petit">
                      {c ? fr(`Sur ${c.nom}, le disque lit ${nombre(c.disque.debit_go_s, 2)} Go/s (${c.disque.mesure ? "mesuré" : "supposé d'après son type"}) : c'est lui qui limite la vitesse.`,
                              `On ${c.nom}, the disk reads ${nombre(c.disque.debit_go_s, 2)} GB/s (${c.disque.mesure ? "measured" : "assumed from its type"}): it limits the speed.`)
                        : fr("La vitesse dépend du disque de chaque appareil ; elle est indiquée pour chaque résultat.", "Speed depends on each device's disk; it is shown for each result.")}
                    </p>
                  );
                })()}
                <div className="pv2-pied">
                  <button className="btn" onClick={() => setEtape(2)}><ArrowLeft size={15} /> {fr("Retour", "Back")}</button>
                  <button className="btn principal grand" onClick={() => chercher(avecPhrase(phrase))} disabled={approuves.length === 0}>
                    <Search size={15} /> {fr("Trouver le meilleur modèle", "Find the best model")}
                  </button>
                </div>
              </>
            )}
            </div>
          </div>
          )}
          {resultats && (() => {
            const cibleNom = choisi ? (cibles.find((c) => c.id === choisi)?.nom ?? choisi) : fr("Tous mes appareils", "All my devices");
            const vitesseLisible = (t: number) => (t >= 1 ? `≈ ${nombre(t, 1)} tok/s` : t >= 1 / 60 ? `≈ ${nombre(1 / t, 0)} s/token` : `≈ ${nombre(1 / t / 60, 0)} min/token`);
            const reglerRes = (cle: string, v: string) => {
              const u = new URLSearchParams(params);
              if (v) u.set(cle, v); else u.delete(cle);
              naviguer(`/modeles/choisir/resultats?${u}`, true);
            };
            const actuel = res?.find((r) => r.appareil === vu) ?? res?.[0] ?? null;
            const cibleActuelle = actuel ? cibles.find((c) => c.id === actuel.appareil) : undefined;
            const puces_ = [
              [Cpu, cibleNom],
              [null, fr(USAGES.find((u) => u.cle === usage)?.nom[0] ?? "", USAGES.find((u) => u.cle === usage)?.nom[1] ?? "")],
              ...(langue ? [[null, fr(LANGUES.find(([k]) => k === langue)?.[1] ?? "", LANGUES.find(([k]) => k === langue)?.[2] ?? "")]] : []),
              [null, fr(CURSEURS.find(([k]) => k === curseur)![1], CURSEURS.find(([k]) => k === curseur)![2])],
              ...(streaming ? [[HardDrive, fr("Streaming accepté", "Streaming allowed")]] : []),
              ...themes.map((t) => [null, fr(THEMES.find((x) => x[0] === t)?.[1] ?? t, THEMES.find((x) => x[0] === t)?.[2] ?? t)]),
              ...(mots ? [[Search, mots]] : []),
            ] as [any, string][];

            const carte = (x: Reco, r: ParAppareil, i: number) => {
              const grand = i === 0;
              const auteur = x.depot.split("/")[0];
              const estGroupe = r.appareil.startsWith("groupe:");
              const pct = x.utilisable ? Math.min(100, Math.round((100 * x.memoire) / x.utilisable)) : 100;
              const enTelechargement = enCours?.cle === r.appareil + `${x.depot}:${x.format}`;
              const toutes = x.raisons.filter((t) => !/tokens\/s/.test(t) || x.verdict === "streaming");   // la vitesse a déjà sa colonne
              const raisons = grand ? toutes : toutes.slice(0, 2);
              return (
                <article key={x.depot} className={`rc${grand ? " rc-grand" : ""}`} data-verdict={x.verdict}>
                  <header className="rc-tete">
                    <Avatar auteur={auteur} nom={x.nom} />
                    <div className="rc-titre">
                      <h3>{x.nom}</h3>
                      <span>{auteur}{x.telechargements != null && ` · ${nombre(x.telechargements / 1000, 0)} k ${fr("téléchargements", "downloads")}`}{x.licence && ` · ${x.licence}`}</span>
                    </div>
                    {grand && <span className="rc-meilleur"><Sparkles size={12} strokeWidth={2} /> {fr("Meilleur choix", "Best match")}</span>}
                    <Verdict v={x.verdict} />
                  </header>
                  <div className="rc-badges num">
                    <span>{x.format}</span><span>{parametres(x.nb_param)}</span><span>{nombre(x.contexte / 1024, 0)} K tokens</span>
                    {x.correspond?.map((c) => <span key={c} className="rc-corresp">{c}</span>)}
                  </div>
                  <div className="rc-stats">
                    <div className="rc-stat">
                      <small>{fr("Mémoire", "Memory")}</small>
                      <strong className="num">{octets(x.memoire)}</strong>
                      <span className="rc-barre" aria-hidden="true"><i style={{ width: `${pct}%` }} data-fort={pct > 85 ? "1" : undefined} /></span>
                      <em className="num">{fr("sur", "of")} {octets(x.utilisable)} {fr("utilisables", "usable")}</em>
                    </div>
                    {!lecture && x.vitesse != null && (
                      <div className="rc-stat">
                        <small>{fr("Vitesse", "Speed")}</small>
                        <strong className="num">{x.verdict === "streaming" ? vitesseLisible(x.vitesse) : `${x.vitesse_mesuree ? "" : "≈ "}${nombre(x.vitesse, 1)} tok/s`}</strong>
                        <em>{x.vitesse_mesuree ? fr("mesuré sur cet appareil", "measured on this device") : x.verdict === "streaming" ? fr("lecture du disque", "disk reads") : fr("estimé", "estimated")}</em>
                      </div>
                    )}
                  </div>
                  {(raisons.length > 0 || x.alertes.length > 0) && (
                    <ul className="rc-raisons">
                      {raisons.map((t) => <li key={t}><Check size={14} strokeWidth={2.4} />{t}</li>)}
                      {x.alertes.slice(0, grand ? 4 : 1).map((t) => <li key={t} className="alerte"><TriangleAlert size={14} strokeWidth={2} />{t}</li>)}
                    </ul>
                  )}
                  <footer className="rc-actions">
                    {enTelechargement ? (
                      <span className="petit faible num">{fr("Téléchargement", "Downloading")} {Math.round((preparation?.progression ?? 0) * 100)} %</span>
                    ) : (
                      <button className={`btn${grand ? " principal" : ""}`} disabled={!!enCours} onClick={() => discuter(r.appareil, x)}>
                        <Play size={13} strokeWidth={2.2} /> {fr("Lancer sur", "Run on")} {r.nom}
                      </button>
                    )}
                    {!estGroupe && (
                      <a className="btn fantome" href={`/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`}
                         onClick={(e) => lien(e, `/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`)}>{fr("Optimiser", "Optimize")}</a>
                    )}
                    <a className="btn fantome" href={`/modeles/fiche?depot=${encodeURIComponent(x.depot)}`} onClick={(e) => lien(e, `/modeles/fiche?depot=${encodeURIComponent(x.depot)}`)}>{fr("Fiche", "Details")}</a>
                  </footer>
                </article>
              );
            };

            if (attente) {
              return (
                <div className="rs rs-attente">
                  <Raisonnement titre={fr("Recherche du meilleur modèle", "Finding the best model")} sous={cibleNom} etapes={ETAPES_ATTENTE()} lignes={visibles} actif={actifAnim} seulActif ecart={262} icones={{ appareil: <Cpu size={18} strokeWidth={1.8} />, besoin: <Target size={18} strokeWidth={1.8} />, vitesse: <Gauge size={18} strokeWidth={1.8} />, hf: <Search size={18} strokeWidth={1.8} /> }} />
                </div>
              );
            }
            return (
          <div className="rs">
            <div className="rs-tete">
              <div className="rs-prefs" aria-label={fr("Vos préférences", "Your preferences")}>
                {puces_.map(([Icone, texte], k) => <span key={k} className="rs-chip">{Icone && <Icone size={13} strokeWidth={1.9} />}{texte}</span>)}
              </div>
              <a className="btn" href={`/modeles/choisir?${params}&modifier=1&etape=1`} onClick={(e) => lien(e, `/modeles/choisir?${params}&modifier=1&etape=1`)}>
                <SlidersHorizontal size={14} /> {fr("Modifier mes préférences", "Change my preferences")}
              </a>
            </div>
            <p className="rs-statut petit faible" role="status">
              {enLigneHF === "cours" && <><LoaderCircle size={13} className="tourne" /> {guide?.etapes.some((e) => e.a_lire)
                ? fr(`Lecture des fiches : encore ${Math.max(...guide.etapes.map((e) => e.a_lire ?? 0))}, la liste se complète.`, `Reading cards: ${Math.max(...guide.etapes.map((e) => e.a_lire ?? 0))} left.`)
                : fr("Recherche sur Hugging Face en cours : la liste va se compléter.", "Searching Hugging Face: the list will fill up.")}</>}
              {enLigneHF === "fini" && guide?.disponible && !guide.message && fr(`Hugging Face consulté : ${guide.etapes.reduce((n, e) => n + e.lus, 0)} fiche(s) lue(s).`, `Hugging Face checked: ${guide.etapes.reduce((n, e) => n + e.lus, 0)} card(s) read.`)}
              {enLigneHF === "echec" && fr("Hugging Face injoignable : sélection de l'application seulement.", "Hugging Face unreachable: app selection only.")}
              {(guide?.termes?.length ?? 0) > 0 && <> {fr("Cherché dans les noms et étiquettes : ", "Searched in names and tags: ")}{guide!.termes!.map((x) => <span key={x} className="etiquette accent">{x}</span>)}</>}
            </p>
            {erreur && <div className="erreur-bloc">{erreur}</div>}
            {res === null && approuves.length > 0 && !erreur && (
              <div className="rs-grille"><Squelette h={190} /><Squelette h={190} /><Squelette h={190} /></div>
            )}
            {guide && !guide.disponible && (
              <div className="info-bloc" role="status"><span className="gras">{fr("Pas encore possible", "Not possible yet")}</span> · {guide.message}</div>
            )}
            {guide?.disponible && guide.message && (
              <div className="info-bloc">
                {guide.message}
                <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                  {guide.media?.map((m) => <li key={m.id}>{m.nom} · {octets(m.taille_octets)} · {m.en_stock ? fr("déjà sur le PC", "already on the PC") : fr("à télécharger", "to download")}</li>)}
                </ul>
                <a className="btn petit" style={{ marginTop: 10 }} href="/parametres/stockage" onClick={(e) => lien(e, "/parametres/stockage")}>{fr("Ouvrir Paramètres", "Open Settings")}</a>
              </div>
            )}
            {res && res.length > 1 && (
              <div className="rs-appareils" role="tablist" aria-label={fr("Appareil", "Device")}>
                {res.map((r) => (
                  <button key={r.appareil} role="tab" aria-selected={actuel?.appareil === r.appareil} onClick={() => setVu(r.appareil)}>
                    {r.nom}<small>{r.recommandes.length}</small>
                  </button>
                ))}
              </div>
            )}
            {actuel && (() => {
              const r = actuel;
              const a = appareils[r.appareil];
              const communes = r.recommandes.length > 1 ? r.recommandes[0].alertes.filter((x) => r.recommandes.every((y) => y.alertes.includes(x))) : [];
              const liste = [...r.recommandes, ...r.autres];
              // la même recherche, ouverte sur tout Hugging Face : même appareil, mêmes mots, même exigence de mémoire
              const versExplorer = `/modeles/catalogue?${new URLSearchParams({ appareil: r.appareil, tient: streaming ? "2" : "1", ...(guide?.termes?.[0] ? { q: guide.termes[0] } : {}) })}`;
              return (
                <>
                  <div className="rs-cible">
                    {a ? <MarqueAppareil a={a} /> : <span className="marque-appareil" aria-hidden="true"><Boxes size={16} strokeWidth={1.8} /></span>}
                    <b>{r.nom}</b>
                    {cibleActuelle && <span className="petit faible num">{octets(cibleActuelle.budget.utilisable)} {fr("utilisables", "usable")} · {fr("disque", "disk")} {nombre(cibleActuelle.disque.debit_go_s, 2)} Go/s</span>}
                    {a && !a.en_ligne && <span className="etiquette">{fr("hors ligne : mémoire de sa dernière connexion", "offline: memory from last connection")}</span>}
                    <a className="btn fantome petit rs-explorer" href={versExplorer} onClick={(e) => lien(e, versExplorer)}><Search size={13} /> {fr("Voir tout dans l'Explorer", "See everything in Explore")}</a>
                  </div>
                  {communes.map((x) => <p key={x} className="reco-commune petit">{x}</p>)}
                  {liste.length === 0 ? (
                    <div className="rs-vide">
                      <b>{enLigneHF === "cours" ? fr("Rien de prêt pour l'instant…", "Nothing ready yet…") : fr("Rien trouvé qui tienne sur cet appareil.", "Nothing found that fits.")}</b>
                      {enLigneHF !== "cours" && (
                        <span>{fr("Essayez moins de filtres, « Langue : peu importe », ou acceptez le streaming pour voir des modèles plus gros.", "Try fewer filters, any language, or allow streaming to see bigger models.")}</span>
                      )}
                      {enLigneHF !== "cours" && !streaming && <button className="btn" onClick={() => reglerRes("streaming", "1")}><HardDrive size={14} /> {fr("Inclure le streaming", "Include streaming")}</button>}
                    </div>
                  ) : (
                    <>
                      {carte(liste[0], r, 0)}
                      {liste.length > 1 && <h3 className="rs-titre">{fr("Autres bons choix", "Other good options")} <small>{liste.length - 1}</small></h3>}
                      <div className="rs-grille">{liste.slice(1, affiches).map((x, k) => carte(x, r, k + 1))}</div>
                      <div ref={bas} className="rs-bas">
                        {affiches < liste.length
                          ? <button className="btn" onClick={() => setAffiches((n) => n + 12)}>{fr(`Voir plus (${liste.length - affiches} restants)`, `Show more (${liste.length - affiches} left)`)}</button>
                          : null}
                      </div>
                    </>
                  )}
                  {r.trop_gros.length > 0 && !streaming && (
                    <button className="btn rs-voir" onClick={() => reglerRes("streaming", "1")}><HardDrive size={14} /> {fr(`Voir ${r.trop_gros.length} modèles trop gros, en streaming`, `Show ${r.trop_gros.length} oversized models, streamed`)}</button>
                  )}
                  {(r.proteges?.length ?? 0) > 0 && (
                    <div className="petit rs-proteges">
                      <div className="faible"><Lock size={12} style={{ verticalAlign: -1 }} /> {fr("Protégés sur Hugging Face (licence à accepter, jeton nécessaire dans Paramètres)", "Gated on Hugging Face (licence to accept, token needed in Settings)")}</div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                        {r.proteges!.map((x) => <a key={x.depot} className="etiquette" href={`https://huggingface.co/${x.depot}`} target="_blank" rel="noreferrer" title={x.depot}><Lock size={11} /> {x.nom}</a>)}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
            );
          })()}
    </>
  );
}
