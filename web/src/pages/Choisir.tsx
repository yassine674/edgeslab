// Assistant de choix de modèle : quelques questions (usage, français, priorité, longueur des textes),
// puis les modèles classés pour chaque appareil, avec les raisons (serveur/edgeslab/assistant.py).
import { Boxes, Brain, LoaderCircle, Lock, Ruler, Scale, Code2, Cpu, FileSearch, FileText, Gauge, Headphones, Image, ImagePlus, Languages, MessageSquare, Mic, PenLine, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, toast, useEtat } from "../api";
import { MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";
import { langueActuelle, useLangue } from "../i18n";
import { comprendre } from "../besoin";
import { lien, naviguer, nombre, octets, parametres, useRoute } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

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
const EXEMPLES: [string, string][] = [
  ["un modèle sans censure", "an uncensored model"], ["des cours de cybersécurité", "cybersecurity lessons"],
  ["un tuteur de maths en français", "a maths tutor"], ["écrire des requêtes SQL", "write SQL queries"],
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
};
type Guide = { usage: string; disponible: boolean; message?: string; media?: { id: string; nom: string; taille_octets: number; en_stock: boolean }[]; appareils: ParAppareil[]; termes?: string[]; etapes: { appareil: string; nom: string; ram: number; trouves: number; lus: number; a_lire?: number; selection?: number }[] };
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
  const [groupes, setGroupes] = useState<{ id: string; nom: string; membres: string[] }[]>([]);
  useEffect(() => {
    api<typeof groupes>("/api/groupes").then(setGroupes, () => {});
  }, []);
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
  const [enLigneHF, setEnLigneHF] = useState<"cours" | "fini" | "echec">("cours");
  const [fenetre, setFenetre] = useState(false);
  const corps = (q = mots) => ({ usage, francais, curseur, textes_longs: longs, appareil: choisi || undefined,
    mots: q, themes, langue, famille, licence, taille_max: taille ? Number(taille) : undefined });
  useEffect(() => {
    if (!resultats) return;
    const n = ++demande.current;
    setErreur(null);
    setGuide(null);
    setEnLigneHF("cours");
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
          if (essai < 15 && r.etapes.some((e) => e.a_lire)) setTimeout(() => n === demande.current && chercherEnLigne(essai + 1), 3000);
          else setEnLigneHF("fini");
        })
        .catch((e) => n === demande.current && (setEnLigneHF("echec"), setErreur(e.message)));
    chercherEnLigne(0);
    return () => {
      demande.current++;
    };
  }, [resultats, usage, langue, curseur, longs, choisi, cleAppareils, mots, themes.join(","), famille, licence, taille]);

  // petite fenêtre d'attente : elle se ferme toute seule dès que la première réponse est là
  async function chercher(u = params) {
    setFenetre(true);
    const debut = Date.now();
    await api("/api/guide", { corps: { ...corps(u.get("q") ?? ""), rapide: true } }).catch(() => {});
    setTimeout(() => {
      setFenetre(false);
      naviguer(`/modeles/choisir/resultats?${u}`);
    }, Math.max(0, 900 - (Date.now() - debut)));
  }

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
          <>
          <p className="sous-titre" style={{ marginTop: 18 }}>
            {fr(
              "Dites ce que vous voulez faire : EdgesLab classe les modèles recommandés pour chacun de vos appareils, d'après leur fiche officielle, la mémoire et la vitesse (mesurée quand un test a déjà tourné).",
              "Say what you want to do: EdgesLab ranks the recommended models for each of your devices, from their official model card, memory and speed (measured when a test already ran).",
            )}
          </p>

          <form className="besoin-phrase" onSubmit={(e) => { e.preventDefault(); chercher(avecPhrase(phrase)); }}>
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            <input className="champ" value={phrase} onChange={(e) => setPhrase(e.target.value)} onBlur={() => phrase !== mots && naviguer(`/modeles/choisir?${avecPhrase(phrase)}`, true)}
                   aria-label={fr("Décrivez ce que vous cherchez", "Describe what you are looking for")}
                   placeholder={fr("N'importe quoi : sans censure, cybersécurité, tajine, poésie arabe…", "Anything: uncensored, cybersecurity, cooking, poetry…")} />
            <button className="btn petit principal" type="submit" disabled={approuves.length === 0 || fenetre}>{fr("Chercher", "Search")}</button>
          </form>
          <div className="besoin-puces">
            <span className="petit tres-faible">{fr("Exemples", "Examples")}</span>
            {EXEMPLES.map(([f, e]) => (
              <button key={f} type="button" className="puce" onClick={() => { setPhrase(fr(f, e)); naviguer(`/modeles/choisir?${avecPhrase(fr(f, e))}`, true); }}>{fr(f, e)}</button>
            ))}
          </div>
          {puces.length > 0 && (
            <p className="petit tres-faible" style={{ margin: "8px 0 0" }}>
              {fr("Critères réglés d'après votre phrase : ", "Criteria set from your sentence: ")}{puces.map((p) => <span key={p} className="etiquette accent" style={{ marginRight: 6 }}>{p}</span>)}
            </p>
          )}

          <div className="section">
            <div className="section-tete">
              <h2>{fr("Dans quel domaine ?", "Which field?")}</h2>
              <span className="aide">{fr("plusieurs choix possibles", "several allowed")}</span>
            </div>
            <div className="besoin-puces" role="group">
              {THEMES.map(([k, f, e]) => (
                <button key={k} type="button" className="puce" aria-pressed={themes.includes(k)} onClick={() => basculerTheme(k)}>{fr(f, e)}</button>
              ))}
            </div>
          </div>

          <div className="section">
            <div className="section-tete">
              <h2>{fr("Pour quoi faire ?", "What for?")}</h2>
            </div>
            <div className="choix-usages" role="group" aria-label={fr("Usage", "Use")}>
              {USAGES.map((u) => {
                const Icone = u.icone;
                return (
                  <button key={u.cle} className="choix-usage" aria-pressed={usage === u.cle} onClick={() => regler("usage", u.cle)}>
                    <Icone size={20} strokeWidth={1.6} />
                    <span className="choix-usage-nom">{fr(u.nom[0], u.nom[1])}</span>
                    <span className="choix-usage-desc">{fr(u.desc[0], u.desc[1])}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <Groupe titre={fr("Vos besoins", "Your needs")}>
            <Rangee
              icone={<Languages size={20} strokeWidth={1.6} />}
              titre={fr("Langue des échanges", "Language")}
              description={fr("D'après la fiche du modèle, quand elle l'indique", "From the model card, when it says")}
              droite={
                <select className="champ" value={langue} onChange={(e) => { const u = new URLSearchParams(params); u.set("langue", e.target.value); naviguer(`/modeles/choisir?${u}`, true); }} style={{ width: 200 }}>
                  {LANGUES.map(([k, f, e]) => <option key={k} value={k}>{fr(f, e)}</option>)}
                </select>
              }
            />
            <Rangee
              icone={<Boxes size={20} strokeWidth={1.6} />}
              titre={fr("Famille de modèle", "Model family")}
              droite={
                <select className="champ" value={famille} onChange={(e) => regler("famille", e.target.value)} style={{ width: 200 }}>
                  <option value="">{fr("Peu importe", "Any")}</option>
                  {FAMILLES.map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              }
            />
            <Rangee
              icone={<Ruler size={20} strokeWidth={1.6} />}
              titre={fr("Taille maximale", "Maximum size")}
              description={fr("En milliards de paramètres ; « Selon la mémoire » écarte seulement ce qui ne tient pas", "In billions of parameters")}
              droite={<Segmente nom="taille" valeur={taille} changer={(v) => regler("taille", v)} options={[["", fr("Selon la mémoire", "By memory")], ["1", "≤ 1"], ["3", "≤ 3"], ["8", "≤ 8"]]} />}
            />
            <Rangee
              icone={<Scale size={20} strokeWidth={1.6} />}
              titre={fr("Licence", "Licence")}
              description={fr("« Réutilisable » : Apache, MIT, BSD, CC-BY", "\"Reusable\": Apache, MIT, BSD, CC-BY")}
              droite={<Segmente nom="licence" valeur={licence} changer={(v) => regler("licence", v)} options={[["", fr("Peu importe", "Any")], ["libre", fr("Réutilisable", "Reusable")]]} />}
            />
            <Rangee
              icone={<Gauge size={20} strokeWidth={1.6} />}
              titre={fr("Ce qui compte le plus", "What matters most")}
              description={fr("Du modèle le plus intelligent qui tient, à celui qui répond le plus vite", "From the smartest model that fits to the fastest one")}
              droite={
                <span className="curseur-objectif">
                  <input type="range" min={0} max={2} step={1} value={CURSEURS.findIndex(([k]) => k === curseur)} aria-label={fr("Ce qui compte le plus", "What matters most")}
                         onChange={(e) => regler("curseur", CURSEURS[Number(e.target.value)][0])} />
                  <span>{CURSEURS.map(([k, f, e]) => <i key={k} className={k === curseur ? "on" : ""}>{fr(f, e)}</i>)}</span>
                </span>
              }
            />
            <Rangee
              icone={<FileText size={20} strokeWidth={1.6} />}
              titre={fr("Longueur des textes", "Text length")}
              description={fr("Longs documents : contexte de 16 384 tokens au lieu de 4 096", "Long documents: 16,384-token context instead of 4,096")}
              droite={<Segmente nom="longueur" valeur={longs ? "1" : "0"} changer={(v) => regler("longs", v === "1" ? "1" : "")} options={[["0", fr("Courts", "Short")], ["1", fr("Longs documents", "Long documents")]]} />}
            />
            {approuves.length > 1 && (
              <Rangee
                icone={<Cpu size={20} strokeWidth={1.6} />}
                titre={fr("Appareil", "Device")}
                droite={<Segmente nom="appareil" valeur={choisi} changer={(v) => regler("appareil", v)} options={[["", fr("Tous", "All")], ...approuves.map((a) => [a.id, a.nom] as [string, string]), ...groupes.map((g) => [`groupe:${g.id}`, `${g.nom} (${fr("groupe", "group")})`] as [string, string])]} />}
              />
            )}
          </Groupe>

          <div style={{ marginTop: 18 }}>
            <button className="btn principal" onClick={() => chercher(avecPhrase(phrase))} disabled={approuves.length === 0 || fenetre}>
              <Search size={15} /> {fr("Chercher des modèles", "Search models")}
            </button>
          </div>
          {approuves.length === 0 && (
            <p className="faible" style={{ marginTop: 24 }}>
              {fr("Ajoutez d'abord un appareil : le choix dépend de sa mémoire et de sa vitesse.", "Add a device first: the choice depends on its memory and speed.")}
            </p>
          )}
          </>
          )}
          {fenetre && (
            <div className="voile" role="dialog" aria-modal="true" aria-label={fr("Recherche en cours", "Searching")}>
              <div className="dialogue attente-recherche" role="status">
                <LoaderCircle size={22} className="tourne" />
                <b>{fr("Recherche des modèles", "Searching models")}</b>
                <span className="faible petit">{fr("Lecture de la mémoire de vos appareils et classement…", "Reading your devices' memory and ranking…")}</span>
              </div>
            </div>
          )}
          {resultats && (
          <>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginTop: 18 }}>
            <a className="btn petit" href={`/modeles/choisir?${params}`} onClick={(e) => lien(e, `/modeles/choisir?${params}`)}>
              {fr("Modifier les critères", "Change criteria")}
            </a>
            <span className="faible petit" role="status" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {enLigneHF === "cours" && <><LoaderCircle size={13} className="tourne" /> {guide?.etapes.some((e) => e.a_lire)
                ? fr(`Lecture des fiches : encore ${Math.max(...guide.etapes.map((e) => e.a_lire ?? 0))}, la liste se complète.`, `Reading cards: ${Math.max(...guide.etapes.map((e) => e.a_lire ?? 0))} left.`)
                : fr("Recherche sur Hugging Face en cours : la liste va se compléter.", "Searching Hugging Face: the list will fill up.")}</>}
              {enLigneHF === "fini" && guide?.disponible && !guide.message && fr(`Hugging Face consulté : ${guide.etapes.reduce((n, e) => n + e.lus, 0)} fiche(s) lue(s).`, `Hugging Face checked: ${guide.etapes.reduce((n, e) => n + e.lus, 0)} card(s) read.`)}
              {enLigneHF === "echec" && fr("Hugging Face injoignable : sélection de l'application seulement.", "Hugging Face unreachable: app selection only.")}
            </span>
          </div>
          {(guide?.termes?.length ?? 0) > 0 && (
            <p className="petit faible" style={{ margin: "10px 0 0" }}>
              {fr("Cherché dans les noms et étiquettes : ", "Searched in names and tags: ")}{guide!.termes!.map((x) => <span key={x} className="etiquette accent" style={{ marginRight: 6 }}>{x}</span>)}
              {fr("Les modèles trouvés viennent d'auteurs variés : lisez la fiche avant de vous y fier.", "Found models come from various authors: read the card before relying on them.")}
            </p>
          )}
          {erreur && <div className="erreur-bloc" style={{ marginTop: 16 }}>{erreur}</div>}
          {res === null && approuves.length > 0 && (
            <div style={{ display: "grid", gap: 12, marginTop: 24 }}>
              <Squelette h={120} />
              <Squelette h={120} />
            </div>
          )}

          {guide && !guide.disponible && (
            <div className="info-bloc" role="status" style={{ marginTop: 18 }}>
              <span className="gras">{fr("Pas encore possible", "Not possible yet")}</span> · {guide.message}
            </div>
          )}
          {guide?.disponible && guide.message && (
            <div className="info-bloc" style={{ marginTop: 18 }}>
              {guide.message}
              <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                {guide.media?.map((m) => <li key={m.id}>{m.nom} · {octets(m.taille_octets)} · {m.en_stock ? fr("déjà sur le PC", "already on the PC") : fr("à télécharger", "to download")}</li>)}
              </ul>
              <a className="btn petit" style={{ marginTop: 10 }} href="/parametres/stockage" onClick={(e) => lien(e, "/parametres/stockage")}>{fr("Ouvrir Paramètres", "Open Settings")}</a>
            </div>
          )}
          {res?.map((r) => {
            const a = appareils[r.appareil];
            const estGroupe = r.appareil.startsWith("groupe:");
            // une alerte commune à tous les modèles (vitesse inconnue...) : écrite une fois, au-dessus
            const communes = r.recommandes.length > 1 ? r.recommandes[0].alertes.filter((x) => r.recommandes.every((y) => y.alertes.includes(x))) : [];
            return (
              <div className="section" key={r.appareil}>
                <div className="section-tete">
                  {a && <MarqueAppareil a={a} petite />}
                  <h2>{r.nom}</h2>
                  {a && !a.en_ligne && <span className="aide">{fr("hors ligne : mémoire mesurée à sa dernière connexion", "offline: memory measured at last connection")}</span>}
                </div>
                {communes.map((x) => (
                  <p key={x} className="reco-commune petit">
                    {x}
                  </p>
                ))}
                {r.recommandes.length === 0 ? (
                  <p className="faible petit" style={{ margin: 0 }}>
                    {enLigneHF === "cours" ? fr("Rien de prêt pour l'instant…", "Nothing ready yet…")
                      : fr("Rien trouvé qui tienne sur cet appareil. Essayez un mot en anglais, « Langue : peu importe », ou moins de filtres.", "Nothing found that fits. Try an English word, any language, or fewer filters.")}
                  </p>
                ) : (
                  <ol className="recos">
                    {r.recommandes.map((x, i) => (
                      <li key={x.depot} className="reco">
                        <span className="reco-rang num">{i + 1}</span>
                        <div className="reco-corps">
                          <div className="reco-tete">
                            <span className="reco-nom">{x.nom}</span>
                            <span className="tres-faible num">{x.format} · {parametres(x.nb_param)}</span>
                            <Verdict v={x.verdict} />
                          </div>
                          <div className="reco-chiffres num">
                            {!lecture && x.vitesse != null && (
                              <span>
                                {`${x.vitesse_mesuree ? "" : "≈ "}${nombre(x.vitesse, 1)} tokens/s`}
                                <span className="tres-faible"> {x.vitesse_mesuree ? fr("mesuré", "measured") : fr("estimé", "estimated")}</span>
                              </span>
                            )}
                            <span>
                              ≈ {octets(x.memoire)} <span className="tres-faible">{fr("de mémoire sur", "of memory out of")} {octets(x.utilisable)}</span>
                            </span>
                            <span>
                              {x.contexte} <span className="tres-faible">tokens</span>
                            </span>
                          </div>
                          {(x.correspond?.length || x.telechargements) ? (
                            <div className="petit tres-faible" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
                              {x.correspond?.map((c) => <span key={c} className="etiquette ok">{c}</span>)}
                              <span className="num">{x.depot.split("/")[0]}{x.telechargements != null && ` · ${x.telechargements.toLocaleString(langueActuelle())} ${fr("téléchargements", "downloads")}`}{x.licence && ` · ${x.licence}`}</span>
                            </div>
                          ) : null}
                          <ul className="reco-raisons">
                            {x.raisons.map((t) => (
                              <li key={t}>{t}</li>
                            ))}
                            {x.alertes.filter((t) => !communes.includes(t)).map((t) => (
                              <li key={t} className="alerte">
                                {t}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="reco-actions">
                          {enCours?.cle === r.appareil + `${x.depot}:${x.format}` ? (
                            <span className="petit faible num">{fr("Téléchargement", "Downloading")} {Math.round((preparation?.progression ?? 0) * 100)} %</span>
                          ) : (
                            <button className={`btn${i === 0 ? " principal" : ""}`} disabled={!!enCours} onClick={() => discuter(r.appareil, x)}>
                              {fr("Discuter", "Chat")}
                            </button>
                          )}
                          {!estGroupe && <a
                            className="btn"
                            href={`/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`}
                            onClick={(e) => lien(e, `/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`)}
                          >
                            {fr("Optimiser", "Optimize")}
                          </a>}
                          <a
                            className="btn fantome"
                            href={`/modeles/fiche?depot=${encodeURIComponent(x.depot)}`}
                            onClick={(e) => lien(e, `/modeles/fiche?depot=${encodeURIComponent(x.depot)}`)}
                          >
                            {fr("Fiche", "Details")}
                          </a>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {(r.proteges?.length ?? 0) > 0 && (
                  <div className="petit" style={{ margin: "12px 0 0" }}>
                    <div className="faible"><Lock size={12} style={{ verticalAlign: -1 }} /> {fr("Protégés sur Hugging Face (licence à accepter, jeton nécessaire dans Paramètres)", "Gated on Hugging Face (licence to accept, token needed in Settings)")}</div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      {r.proteges!.map((x) => (
                        <a key={x.depot} className="etiquette" href={`https://huggingface.co/${x.depot}`} target="_blank" rel="noreferrer" title={x.depot}><Lock size={11} /> {x.nom}</a>
                      ))}
                    </div>
                  </div>
                )}
                {(r.autres.length > 0 || r.trop_gros.length > 0) && (
                  <p className="tres-faible petit" style={{ margin: "10px 0 0" }}>
                    {r.autres.length > 0 && `${fr("Possibles aussi", "Also possible")} : ${r.autres.map((x) => x.nom).join(", ")}. `}
                    {r.trop_gros.length > 0 && `${fr("Trop gros pour cet appareil", "Too big for this device")} : ${r.trop_gros.join(", ")}.`}
                  </p>
                )}
              </div>
            );
          })}
          </>
          )}
    </>
  );
}
