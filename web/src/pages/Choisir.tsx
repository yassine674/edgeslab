// Assistant de choix de modèle : quelques questions (usage, français, priorité, longueur des textes),
// puis les modèles classés pour chaque appareil, avec les raisons (serveur/edgeslab/assistant.py).
import { Brain, LoaderCircle, Lock, Code2, Cpu, FileSearch, FileText, Gauge, Headphones, Image, ImagePlus, Languages, MessageSquare, Mic, PenLine, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useEtat } from "../api";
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
const CURSEURS: [string, string, string][] = [
  ["intelligence", "Intelligence", "Intelligence"],
  ["equilibre", "Équilibré", "Balanced"],
  ["rapidite", "Rapidité", "Speed"],
];
const OBJECTIF: Record<string, string> = { intelligence: "equilibre", equilibre: "equilibre", rapidite: "rapide" };

type Reco = {
  depot: string; nom: string; format: string; modele: string; note: number; vitesse: number | null; vitesse_mesuree: boolean;
  memoire: number; utilisable: number; verdict: string; contexte: number; nb_param: number; raisons: string[]; alertes: string[];
};
type Guide = { usage: string; disponible: boolean; message?: string; media?: { id: string; nom: string; taille_octets: number; en_stock: boolean }[]; appareils: ParAppareil[]; etapes: { appareil: string; nom: string; ram: number; trouves: number; lus: number; selection?: number }[] };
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
  const francais = params.get("fr") !== "0";
  const curseur = params.get("curseur") ?? "equilibre";
  const longs = params.get("longs") === "1";
  const choisi = params.get("appareil") ?? "";
  const [guide, setGuide] = useState<Guide | null>(null);
  const res = guide?.appareils ?? null;
  const [phrase, setPhrase] = useState("");
  const [puces, setPuces] = useState<string[]>([]);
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
  const corps = () => ({ usage, francais, curseur, textes_longs: longs, appareil: choisi || undefined });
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
    api<Guide>("/api/guide", { corps: corps() })
      .then((r) => n === demande.current && (setGuide(r), setEnLigneHF("fini")))
      .catch((e) => n === demande.current && (setEnLigneHF("echec"), setErreur(e.message)));
  }, [resultats, usage, francais, curseur, longs, choisi, cleAppareils]);

  // petite fenêtre d'attente : elle se ferme toute seule dès que la première réponse est là
  async function chercher() {
    setFenetre(true);
    const debut = Date.now();
    await api("/api/guide", { corps: { ...corps(), rapide: true } }).catch(() => {});
    setTimeout(() => {
      setFenetre(false);
      naviguer(`/modeles/choisir/resultats?${params}`);
    }, Math.max(0, 900 - (Date.now() - debut)));
  }

  // la phrase libre remplit les critères (mots-clés) et dit ce qui a été compris
  const appliquerPhrase = () => {
    const b = comprendre(phrase);
    setPuces(b.puces);
    const u = new URLSearchParams(params);
    if (b.usage) u.set("usage", b.usage);
    if (b.curseur) u.set("curseur", b.curseur);
    if (b.francais !== undefined) u.set("fr", b.francais ? "1" : "0");
    if (b.longs) u.set("longs", "1");
    naviguer(`/modeles/choisir?${u}`, true);
  };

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

          <form className="besoin-phrase" onSubmit={(e) => { e.preventDefault(); appliquerPhrase(); }}>
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
            <input className="champ" value={phrase} onChange={(e) => setPhrase(e.target.value)} aria-label={fr("Décrivez votre besoin", "Describe your need")}
                   placeholder={fr("Décrivez votre besoin : résumer des PDF en français, rapide…", "Describe your need: summarize PDFs in French, fast…")} />
            <button className="btn petit" type="submit" disabled={!phrase.trim()}>{fr("Remplir", "Fill in")}</button>
          </form>
          {puces.length > 0 && (
            <p className="petit tres-faible" style={{ margin: "8px 0 0" }}>
              {fr("J'ai compris : ", "I understood: ")}{puces.map((p) => <span key={p} className="etiquette accent" style={{ marginRight: 6 }}>{p}</span>)}
              {fr("Corrigez ci-dessous si ce n'est pas ça.", "Fix below if that is not it.")}
            </p>
          )}
          {phrase && puces.length === 0 && <p className="petit tres-faible" style={{ margin: "8px 0 0" }}>{fr("Aucun mot connu dans cette phrase : choisissez ci-dessous.", "No known word in that sentence: choose below.")}</p>}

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
              description={fr("Les modèles qui ne parlent qu'anglais sont écartés", "English-only models are left out")}
              droite={<Segmente nom="langue" valeur={francais ? "1" : "0"} changer={(v) => regler("fr", v)} options={[["1", fr("Français", "French")], ["0", fr("Peu importe", "Any")]]} />}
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
                droite={<Segmente nom="appareil" valeur={choisi} changer={(v) => regler("appareil", v)} options={[["", fr("Tous", "All")], ...approuves.map((a) => [a.id, a.nom] as [string, string])]} />}
              />
            )}
          </Groupe>

          <div style={{ marginTop: 18 }}>
            <button className="btn principal" onClick={chercher} disabled={approuves.length === 0 || fenetre}>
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
              {enLigneHF === "cours" && <><LoaderCircle size={13} className="tourne" /> {fr("Recherche sur Hugging Face en cours : la liste va se compléter.", "Searching Hugging Face: the list will fill up.")}</>}
              {enLigneHF === "fini" && guide?.disponible && !guide.message && fr(`Hugging Face consulté : ${guide.etapes.reduce((n, e) => n + e.lus, 0)} fiche(s) lue(s).`, `Hugging Face checked: ${guide.etapes.reduce((n, e) => n + e.lus, 0)} card(s) read.`)}
              {enLigneHF === "echec" && fr("Hugging Face injoignable : sélection de l'application seulement.", "Hugging Face unreachable: app selection only.")}
            </span>
          </div>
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
                    {fr("Aucun modèle de la sélection ne convient à ce besoin sur cet appareil.", "No model from the selection fits this need on this device.")}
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
                          <a
                            className={`btn${i === 0 ? " principal" : ""}`}
                            href={`/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`}
                            onClick={(e) => lien(e, `/modeles/optimiser?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`)}
                          >
                            {fr("Optimiser", "Optimize")}
                          </a>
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
