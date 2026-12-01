// Assistant de choix de modèle : quelques questions (usage, français, priorité, longueur des textes),
// puis les modèles classés pour chaque appareil, avec les raisons (serveur/edgeslab/assistant.py).
import { Brain, ChevronRight, Code2, Cpu, FileSearch, FileText, Gauge, Image, Languages, MessageSquare, PenLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, useEtat } from "../api";
import { Barre, MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";
import { langueActuelle, useLangue } from "../i18n";
import { lien, naviguer, nombre, octets, parametres, useRoute } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

const USAGES = [
  { cle: "discussion", icone: MessageSquare, nom: ["Discuter", "Chat"], desc: ["Questions, réponses, assistant", "Questions, answers, assistant"] },
  { cle: "redaction", icone: PenLine, nom: ["Rédiger et résumer", "Write and summarize"], desc: ["Résumés, courriels, traduction", "Summaries, emails, translation"] },
  { cle: "code", icone: Code2, nom: ["Écrire du code", "Write code"], desc: ["Fonctions, scripts, explications", "Functions, scripts, explanations"] },
  { cle: "raisonnement", icone: Brain, nom: ["Raisonner", "Reason"], desc: ["Logique, maths, étapes", "Logic, maths, steps"] },
  { cle: "images", icone: Image, nom: ["Comprendre des images", "Understand images"], desc: ["Décrire une photo, lire un document", "Describe a photo, read a document"] },
  { cle: "documents", icone: FileSearch, nom: ["Chercher dans des documents", "Search documents"], desc: ["Embeddings pour la recherche (RAG)", "Embeddings for search (RAG)"] },
];
const PRIORITES = [
  { cle: "rapide", nom: ["Rapidité", "Speed"], objectif: "rapide" },
  { cle: "qualite", nom: ["Qualité", "Quality"], objectif: "equilibre" },
  { cle: "economie", nom: ["Économie", "Economy"], objectif: "memoire" },
];

type Reco = {
  depot: string; nom: string; format: string; modele: string; note: number; vitesse: number | null; vitesse_mesuree: boolean;
  memoire: number; utilisable: number; verdict: string; contexte: number; nb_param: number; raisons: string[]; alertes: string[];
};
type ParAppareil = { appareil: string; nom: string; recommandes: Reco[]; autres: Reco[]; trop_gros: string[] };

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
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const usage = params.get("usage") ?? "discussion";
  const francais = params.get("fr") !== "0";
  const priorite = params.get("priorite") ?? "qualite";
  const longs = params.get("longs") === "1";
  const choisi = params.get("appareil") ?? "";
  const [res, setRes] = useState<ParAppareil[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const demande = useRef(0);

  const regler = (cle: string, v: string) => {
    const u = new URLSearchParams(params);
    if (v) u.set(cle, v);
    else u.delete(cle);
    naviguer(`/modeles/choisir?${u}`, true);
  };

  const cleAppareils = approuves.map((a) => `${a.id}:${a.en_ligne}`).join(",");
  useEffect(() => {
    const n = ++demande.current;
    setErreur(null);
    api<ParAppareil[]>("/api/assistant", { corps: { usage, francais, priorite, textes_longs: longs, appareil: choisi || undefined } })
      .then((r) => n === demande.current && setRes(r))
      .catch((e) => n === demande.current && (setErreur(e.message), setRes([])));
  }, [usage, francais, priorite, longs, choisi, cleAppareils]);

  const objectif = PRIORITES.find((p) => p.cle === priorite)?.objectif ?? "equilibre";
  const lecture = usage === "documents";

  return (
    <>
      <Barre
        fil={
          <>
            <a href="/modeles" onClick={(e) => lien(e, "/modeles")}>
              {fr("Modèles", "Models")}
            </a>
            <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
          </>
        }
        titre={fr("Choisir un modèle", "Choose a model")}
      />
      <div className="page">
        <div className="contenu">
          <p className="sous-titre" style={{ marginTop: 0 }}>
            {fr(
              "Dites ce que vous voulez faire : EdgesLab classe les modèles recommandés pour chacun de vos appareils, d'après leur fiche officielle, la mémoire et la vitesse (mesurée quand un test a déjà tourné).",
              "Say what you want to do: EdgesLab ranks the recommended models for each of your devices, from their official model card, memory and speed (measured when a test already ran).",
            )}
          </p>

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
              titre={fr("Priorité", "Priority")}
              description={fr("Réponses rapides, meilleures réponses, ou le moins de mémoire possible", "Fast answers, best answers, or the least memory")}
              droite={<Segmente nom="priorité" valeur={priorite} changer={(v) => regler("priorite", v)} options={PRIORITES.map((p) => [p.cle, fr(p.nom[0], p.nom[1])])} />}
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

          {erreur && <div className="erreur-bloc" style={{ marginTop: 16 }}>{erreur}</div>}
          {approuves.length === 0 && (
            <p className="faible" style={{ marginTop: 24 }}>
              {fr("Ajoutez d'abord un appareil : le choix dépend de sa mémoire et de sa vitesse.", "Add a device first: the choice depends on its memory and speed.")}
            </p>
          )}
          {res === null && approuves.length > 0 && (
            <div style={{ display: "grid", gap: 12, marginTop: 24 }}>
              <Squelette h={120} />
              <Squelette h={120} />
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
                            href={`/executer?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`}
                            onClick={(e) => lien(e, `/executer?depot=${encodeURIComponent(x.depot)}&appareil=${r.appareil}&objectif=${objectif}`)}
                          >
                            {fr("Exécuter", "Run")}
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
                {(r.autres.length > 0 || r.trop_gros.length > 0) && (
                  <p className="tres-faible petit" style={{ margin: "10px 0 0" }}>
                    {r.autres.length > 0 && `${fr("Possibles aussi", "Also possible")} : ${r.autres.map((x) => x.nom).join(", ")}. `}
                    {r.trop_gros.length > 0 && `${fr("Trop gros pour cet appareil", "Too big for this device")} : ${r.trop_gros.join(", ")}.`}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
