// Atelier d'entraînement (plan « spécialiser les modèles », phase 3) : MiniMind-3 (64M) affiné sur le processeur du PC,
// dans le conteneur « entrainement ». Courbe de perte en direct, essai avant / après sur les mêmes questions,
// puis le modèle (GGUF) entre dans le stock et part sur les edges comme les autres.
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FlaskConical, Square, Trash2, Upload } from "lucide-react";
import { api, suivreTache, toast } from "../api";
import { langueActuelle } from "../i18n";
import { depuis, duree, lien, nombre, octets } from "../outils";
import { Courbe } from "./graphiques";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const APPRIS = 0.6;   // proximité (difflib) au-dessus de laquelle une réponse est jugée « comme la cible »

const METHODES: Record<string, [string, string]> = {
  lora: ["LoRA", "Ajoute de petites matrices au modèle, qui reste intact : rapide, peu de mémoire. Conseillé."],
  sft: ["SFT complet", "Modifie tous les poids : apprend plus, mais oublie plus vite le reste."],
  dpo: ["DPO", "Apprend à préférer la bonne réponse à la mauvaise (paires pouce haut / pouce bas)."],
};
const ETAPES: Record<string, string> = {
  depart: "Démarrage", avant: "Réponses du modèle de base", melange: "Exemples généraux pour ne pas oublier",
  entrainement: "Entraînement", apres: "Réponses du modèle entraîné", export: "Export GGUF",
};

export function Atelier({ exemples }: { exemples: { sft: number; dpo: number } }) {
  const [etat, setEtat] = useState<any>(null);
  const charger = () => api<any>("/api/atelier").then(setEtat, () => {});
  useEffect(() => { charger(); const t = setInterval(charger, 10000); return () => clearInterval(t); }, []);
  const [base, setBase] = useState<number | null>(null);
  const [nom, setNom] = useState("Assistant");
  const [methode, setMethode] = useState("lora");
  const [source, setSource] = useState<"retours" | "fichier">("retours");
  const [fichier, setFichier] = useState<{ nom: string; texte: string; lignes: number } | null>(null);
  const [passes, setPasses] = useState<string>("");
  const [melange, setMelange] = useState(true);
  const [envoi, setEnvoi] = useState(false);
  const entree = useRef<HTMLInputElement>(null);

  const enCours = (etat?.entrainements ?? []).find((e: any) => e.etat === "attente" || e.etat === "en_cours");
  const nbDonnees = source === "fichier" ? fichier?.lignes ?? 0 : methode === "dpo" ? exemples.dpo : exemples.sft;

  function telechargerBase() {
    api<any>("/api/atelier/base", { methode: "POST" }).then((r) => {
      setBase(0);
      suivreTache(r.tache, (ev) => {
        if (ev.type === "progression") setBase(ev.valeur);
        if (ev.type === "termine") { setBase(null); charger(); }
        if (ev.type === "erreur") { setBase(null); toast(ev.message, "erreur"); }
      });
    }, (e) => toast(e.message, "erreur"));
  }
  async function lire(f?: File) {
    if (!f) return;
    const texte = await f.text();
    setFichier({ nom: f.name, texte, lignes: texte.split("\n").filter((l) => l.trim()).length });
    setSource("fichier");
  }
  async function lancer() {
    setEnvoi(true);
    try {
      await api("/api/entrainements", { corps: { nom, methode, source, fichier: fichier?.texte, melange,
        passes: passes ? +passes : undefined } });
      charger();
    } catch (e: any) { toast(e.message, "erreur"); }
    setEnvoi(false);
  }

  if (!etat) return null;
  const bouton = "inline-flex h-8 items-center gap-1.5 rounded-lg border-[0.5px] border-border px-3 text-[13px] hover:bg-accent disabled:opacity-40";
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="m-0 text-[17px] font-semibold">{fr("Atelier d'entraînement", "Training workshop")}</h2>
        <p className="mt-1 max-w-[680px] text-[13.5px] text-muted-foreground">
          {fr("Affine MiniMind-3 (64M paramètres) sur le processeur du PC avec vos exemples, compare ses réponses avant et après, puis le range dans le stock : il part ensuite sur les edges comme les autres modèles. MiniMind répond en anglais.",
            "Fine-tunes MiniMind-3 (64M parameters) on the PC's processor with your examples, compares its answers before and after, then stores it: it then goes to the edges like any other model. MiniMind answers in English.")}
        </p>
      </div>

      {!etat.vivant ? (
        <div className="max-w-[680px] rounded-xl border-[0.5px] border-border px-4 py-3 text-[13.5px]">
          <div className="flex items-center gap-2 font-medium"><span className="point" />{fr("L'atelier ne tourne pas", "The workshop is not running")}</div>
          <p className="mt-1 text-muted-foreground">
            {fr("Il démarre avec EdgesLab, dans son propre conteneur (edgeslab-entrainement), construit une fois (environ 1 Go). Après une mise à jour, depuis le dossier d'EdgesLab :",
              "It starts with EdgesLab, in its own container (edgeslab-entrainement), built once (about 1 GB). After an update, from the EdgesLab folder:")}
          </p>
          <code className="mt-2 block rounded-md bg-muted px-2 py-1 text-[12.5px]">docker compose up -d --build entrainement</code>
        </div>
      ) : !etat.base ? (
        <div className="flex max-w-[680px] items-center gap-3 rounded-xl border-[0.5px] border-border px-4 py-3 text-[13.5px]">
          <span className="min-w-0 flex-1">{fr("Il faut d'abord le modèle de base MiniMind-3 (jingyaogong/minimind-3-pytorch, Apache-2.0).", "The base model MiniMind-3 is needed first (jingyaogong/minimind-3-pytorch, Apache-2.0).")}</span>
          {base != null ? <span className="tabular-nums text-muted-foreground">{Math.round(base * 100)} %</span>
            : <button className={bouton} onClick={telechargerBase}><Download size={14} /> {fr("Télécharger", "Download")} ({octets(etat.taille_base)})</button>}
        </div>
      ) : (
        <div className="grid max-w-[720px] gap-3 rounded-xl border-[0.5px] border-border p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="grid gap-1 text-[12px] text-muted-foreground">
              {fr("Nom du modèle", "Model name")}
              <input className="champ h-9 w-[220px] text-[13.5px] text-foreground" value={nom} onChange={(e) => setNom(e.target.value)} />
            </label>
            <div className="grid gap-1 text-[12px] text-muted-foreground">
              {fr("Méthode", "Method")}
              <div className="flex rounded-full bg-accent/50 p-0.5" role="group">
                {Object.entries(METHODES).map(([k, [n]]) => (
                  <button key={k} type="button" aria-pressed={methode === k} onClick={() => setMethode(k)}
                    className={`rounded-full px-3 py-1 text-[12.5px] ${methode === k ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{n}</button>
                ))}
              </div>
            </div>
          </div>
          <p className="m-0 text-[12.5px] text-muted-foreground">{fr(METHODES[methode][1], METHODES[methode][1])}</p>

          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-muted-foreground">{fr("Données", "Data")} :</span>
            <button type="button" aria-pressed={source === "retours"} onClick={() => setSource("retours")}
              className={`${bouton} ${source === "retours" ? "border-foreground/40" : ""}`}>
              {fr("Réponses notées", "Rated answers")} · {methode === "dpo" ? exemples.dpo : exemples.sft}
            </button>
            <button type="button" aria-pressed={source === "fichier"} onClick={() => entree.current?.click()}
              className={`${bouton} ${source === "fichier" ? "border-foreground/40" : ""}`}>
              <Upload size={14} /> {fichier ? `${fichier.nom} · ${fichier.lignes}` : fr("Fichier JSONL", "JSONL file")}
            </button>
            <input ref={entree} type="file" accept=".jsonl,.json,.txt" hidden onChange={(e) => lire(e.target.files?.[0])} />
          </div>

          <details className="text-[13px]">
            <summary className="cursor-pointer text-muted-foreground">{fr("Réglages", "Settings")}</summary>
            <div className="mt-2 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                {fr("Passes sur les données", "Passes over the data")}
                <input className="champ h-8 w-20" inputMode="numeric" placeholder="auto"
                  value={passes} onChange={(e) => setPasses(e.target.value.replace(/\D/g, ""))} />
              </label>
              {methode !== "dpo" && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={melange} onChange={(e) => setMelange(e.target.checked)} />
                  {fr("Mélanger des exemples généraux (évite d'oublier le reste)", "Mix in general examples (avoids forgetting the rest)")}
                </label>
              )}
            </div>
          </details>

          <div className="flex items-center gap-3">
            <button className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40"
              disabled={envoi || !!enCours || !nom.trim() || !nbDonnees} onClick={lancer}>
              <FlaskConical size={15} /> {fr("Entraîner", "Train")}
            </button>
            {!nbDonnees && <span className="text-[12.5px] text-muted-foreground">{fr("Aucun exemple : notez des réponses dans Discuter, ou choisissez un fichier.", "No example: rate answers in Chat, or pick a file.")}</span>}
            {enCours && <span className="text-[12.5px] text-muted-foreground">{fr("Un entraînement est déjà en cours.", "A training run is already going.")}</span>}
          </div>
        </div>
      )}

      {(etat.lignees ?? []).length > 0 && (
        <div className="grid gap-2">
          <h3 className="m-0 text-[14px] font-semibold">{fr("Vos modèles entraînés", "Your trained models")}</h3>
          {etat.lignees.map((l: any) => <Lignee key={l.id} l={l} apres={charger} occupe={!!enCours || !etat.vivant} />)}
        </div>
      )}

      {(etat.entrainements ?? []).length > 0 && <h3 className="m-0 text-[14px] font-semibold">{fr("Entraînements", "Training runs")}</h3>}
      <ul className="m-0 grid list-none gap-2 p-0">
        {(etat.entrainements ?? []).map((e: any) => <Passage key={e.id} e={e} apres={charger}
          servi={(etat.lignees ?? []).find((l: any) => l.id === e.lignee)?.servi} />)}
      </ul>
    </section>
  );
}

// Une lignée : les versions successives d'un modèle entraîné. Quand assez de nouveaux retours sont arrivés, un nouvel
// entraînement est proposé (jamais lancé sans ce clic) ; la nouvelle version n'est servie que si elle fait mieux.
function Lignee({ l, apres, occupe }: { l: any; apres: () => void; occupe: boolean }) {
  const [seuil, setSeuil] = useState(String(l.seuil));
  useEffect(() => setSeuil(String(l.seuil)), [l.seuil]);
  const court = (m: string) => m?.split("/").pop()?.replace(/:Q8_0$/, "");
  const reentrainer = () => api(`/api/lignees/${l.id}/reentrainer`, { methode: "POST" }).then(apres, (x) => toast(x.message, "erreur"));
  const changerSeuil = () => { if (+seuil && +seuil !== l.seuil) api(`/api/lignees/${l.id}`, { methode: "PATCH", corps: { seuil: +seuil } }).then(apres, (x) => toast(x.message, "erreur")); };
  return (
    <div className="grid gap-2 rounded-xl border-[0.5px] border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium">{l.nom} <span className="font-normal text-muted-foreground">· {METHODES[l.methode]?.[0]} · {l.versions.length} {l.versions.length > 1 ? fr("versions", "versions") : fr("version", "version")}</span></div>
          <div className="text-[12px] text-muted-foreground">
            {l.servi ? <>{fr("Version servie", "Served version")} : <span className="text-foreground">{court(l.servi)}</span> · API : <code>minimind-3-{l.id}</code></> : fr("Aucune version servie", "No served version")}
          </div>
        </div>
        {l.servi && <a className="inline-flex h-8 items-center rounded-lg border-[0.5px] border-border px-3 text-[13px] !text-foreground !no-underline hover:bg-accent"
          href={`/discuter?modele=${encodeURIComponent(l.servi)}`} onClick={(ev) => lien(ev, `/discuter?modele=${encodeURIComponent(l.servi)}`)}>{fr("Essayer", "Try")}</a>}
      </div>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] ${l.proposition ? "rounded-lg bg-foreground/[0.04] px-3 py-2" : ""}`}>
        <span className="tabular-nums">
          {l.nouveaux === 1 ? fr("1 nouveau retour", "1 new rating") : fr(`${l.nouveaux} nouveaux retours`, `${l.nouveaux} new ratings`)}
          <span className="text-muted-foreground"> {fr("depuis le dernier entraînement", "since the last training")}</span>
        </span>
        {l.proposition && <span className="text-muted-foreground">{fr("Assez pour un nouvel entraînement. La version servie ne change que si la nouvelle répond mieux.", "Enough for a new training. The served version only changes if the new one answers better.")}</span>}
        <span className="flex-1" />
        <label className="flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
          {fr("proposer à partir de", "suggest from")}
          <input className="champ text-center" style={{ width: 56, height: 28 }} inputMode="numeric" value={seuil} onChange={(e) => setSeuil(e.target.value.replace(/\D/g, ""))}
            onBlur={changerSeuil} onKeyDown={(e) => { if (e.key === "Enter") changerSeuil(); }} aria-label={fr("Seuil de nouveaux retours", "New ratings threshold")} />
        </label>
        <button type="button" disabled={occupe || l.en_cours || !l.nouveaux} onClick={reentrainer}
          className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium disabled:opacity-40 ${l.proposition ? "bg-foreground text-background" : "border-[0.5px] border-border hover:bg-accent"}`}>
          <FlaskConical size={14} /> {fr("Réentraîner", "Retrain")}
        </button>
      </div>
    </div>
  );
}

const pc = (x: number) => `${Math.round(x * 100)} %`;

function Passage({ e, apres, servi }: { e: any; apres: () => void; servi?: string }) {
  const actif = e.etat === "attente" || e.etat === "en_cours";
  const [courbe, setCourbe] = useState<number[][]>(e.courbe ?? []);
  const [direct, setDirect] = useState<{ etape?: string; reste_s?: number; total?: number }>({});
  const [ouvert, setOuvert] = useState(false);
  useEffect(() => { setCourbe(e.courbe ?? []); }, [e.courbe?.length]);
  useEffect(() => {
    if (!actif || !e.tache) return;
    return suivreTache(e.tache, (ev) => {
      if (ev.type === "perte") { setCourbe((c) => (c.some((p) => p[0] === ev.pas) ? c : [...c, [ev.pas, ev.perte]])); setDirect((d) => ({ ...d, etape: "entrainement", reste_s: ev.reste_s, total: ev.total })); }
      if (ev.type === "etape") setDirect((d) => ({ ...d, etape: ev.etape, total: ev.total ?? d.total }));
      if (ev.type === "termine" || ev.type === "erreur" || ev.type === "annule") apres();
    });
  }, [actif, e.tache]);

  const r = e.resultat ?? {};
  const essai: any[] = r.essai ?? [];
  const appris = essai.filter((x) => !x.temoin);
  const nAppris = appris.filter((x) => x.proximite_apres >= APPRIS).length;
  const nAvant = appris.filter((x) => x.proximite_avant >= APPRIS).length;
  const derniere = courbe.length ? courbe[courbe.length - 1][1] : null;
  const compare = essai.some((x) => x.ancien != null);
  const point = e.etat === "termine" ? "pret" : e.etat === "erreur" ? "erreur" : actif ? "travail" : "";

  return (
    <li className="rounded-xl border-[0.5px] border-border">
      <div className="flex items-center gap-3 px-4 py-3">
        <span className={`point ${point}`} />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium">{e.nom} <span className="font-normal text-muted-foreground">· {METHODES[e.methode]?.[0]} · {e.exemples} {fr("exemples", "examples")}</span></div>
          <div className="text-[12px] tabular-nums text-muted-foreground">
            {actif ? [fr(ETAPES[direct.etape ?? ""] ?? "En attente de l'atelier", "Waiting"), direct.total ? `${courbe.length}/${direct.total}` : null,
              direct.reste_s != null && direct.etape === "entrainement" ? fr(`encore ${duree(direct.reste_s)}`, `${duree(direct.reste_s)} left`) : null].filter(Boolean).join(" · ")
              : e.etat === "erreur" ? e.erreur : e.etat === "annule" ? fr("arrêté", "stopped")
              : [depuis(e.fini ?? e.cree), r.duree_s ? duree(r.duree_s) : null, derniere != null ? `${fr("perte", "loss")} ${nombre(derniere, 3)}` : null,
                r.taille_octets ? octets(r.taille_octets) : null].filter(Boolean).join(" · ")}
          </div>
        </div>
        {r.verdict && e.modele && (
          <span className="flex items-center gap-1.5 text-[12.5px] tabular-nums text-muted-foreground"
            title={r.comparaison ? fr(`Proximité moyenne avec les réponses attendues, sur ${r.comparaison.questions} questions : version servie avant ${pc(r.comparaison.ancien)}, celle-ci ${pc(r.comparaison.nouveau)}`, `Mean closeness to expected answers on ${r.comparaison.questions} questions: previous ${pc(r.comparaison.ancien)}, this one ${pc(r.comparaison.nouveau)}`) : undefined}>
            {servi === e.modele ? <><span className="point pret" />{fr("servie", "served")}</> :
              r.verdict === "pas_meilleure" ? fr(`pas mieux (${pc(r.comparaison.ancien)} → ${pc(r.comparaison.nouveau)})`, `not better (${pc(r.comparaison.ancien)} → ${pc(r.comparaison.nouveau)})`) :
              r.verdict === "sans_comparaison" ? fr("non comparée", "not compared") : fr("remplacée", "replaced")}
            {r.verdict === "meilleure" && r.comparaison && servi === e.modele && <span>· {pc(r.comparaison.ancien)} → {pc(r.comparaison.nouveau)}</span>}
            {servi !== e.modele && e.lignee && (
              <button type="button" className="underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => api(`/api/lignees/${e.lignee}`, { methode: "PATCH", corps: { servi: e.modele } }).then(apres, (x) => toast(x.message, "erreur"))}>
                {fr("servir", "serve")}
              </button>
            )}
          </span>
        )}
        {e.etat === "termine" && appris.length > 0 && (
          <span className="text-[12.5px] tabular-nums text-muted-foreground" title={fr("Réponses de vos données proches de la réponse attendue, avant puis après l'entraînement", "Answers from your data close to the expected one, before then after training")}>
            {fr("appris", "learned")} {nAvant} → {nAppris}/{appris.length}
          </span>
        )}
        {e.modele && !e.lignee && <a className="inline-flex h-8 items-center rounded-lg border-[0.5px] border-border px-3 text-[13px] !text-foreground !no-underline hover:bg-accent"
          href={`/discuter?modele=${encodeURIComponent(e.modele)}`} onClick={(ev) => lien(ev, `/discuter?modele=${encodeURIComponent(e.modele)}`)}>{fr("Essayer", "Try")}</a>}
        {actif ? (
          <button type="button" title={fr("Arrêter", "Stop")} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => api(`/api/entrainements/${e.id}/annuler`, { methode: "POST" }).then(apres, (x) => toast(x.message, "erreur"))}><Square size={14} /></button>
        ) : (
          <button type="button" title={fr("Supprimer (le modèle reste dans le stock)", "Delete (the model stays in the stock)")} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => api(`/api/entrainements/${e.id}`, { methode: "DELETE" }).then(apres, (x) => toast(x.message, "erreur"))}><Trash2 size={14} /></button>
        )}
        {(courbe.length > 1 || essai.length > 0) && (
          <button type="button" aria-expanded={ouvert || actif} onClick={() => setOuvert(!ouvert)} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent">
            <ChevronDown size={15} className={ouvert || actif ? "rotate-180" : ""} />
          </button>
        )}
      </div>
      {(ouvert || actif) && courbe.length > 1 && (
        <div className="border-t-[0.5px] border-border px-4 py-3">
          <Courbe series={[{ nom: fr("perte", "loss"), couleur: "var(--el-accent)", points: courbe.map(([x, y]) => ({ x, y })) }]}
            hauteur={180} unitX={fr("pas", "step")} unitY={fr("perte", "loss")} formatY={(y) => nombre(y, 2)} pointsVisibles={false} />
        </div>
      )}
      {ouvert && essai.length > 0 && (
        <div className="overflow-x-auto border-t-[0.5px] border-border">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="text-left text-[11.5px] text-muted-foreground">
                <th className="w-[26%] px-4 py-2 font-normal">{fr("Question", "Question")}</th>
                <th className="px-3 py-2 font-normal">{fr("Modèle de base", "Base model")}</th>
                {compare && <th className="px-3 py-2 font-normal">{fr("Version servie avant", "Previously served")}</th>}
                <th className="px-3 py-2 font-normal">{fr("Cette version", "This version")}</th>
              </tr>
            </thead>
            <tbody>
              {essai.map((x, i) => (
                <tr key={i} className="border-t-[0.5px] border-border align-top">
                  <td className="px-4 py-2">
                    {x.question}
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{x.temoin ? fr("question générale (témoin)", "general question (control)") : fr("de vos données", "from your data")}</div>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{x.avant}</td>
                  {compare && <td className="px-3 py-2 text-muted-foreground">{x.ancien ?? ""}{x.ancien != null && <div className="mt-0.5 text-[11px] tabular-nums">{fr("proche de la cible", "close to target")} : {pc(x.proximite_ancien)}</div>}</td>}
                  <td className="px-3 py-2">
                    {x.apres}
                    <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">
                      {x.temoin ? fr(`ressemble à avant : ${Math.round(x.proximite_apres * 100)} %`, `similar to before: ${Math.round(x.proximite_apres * 100)} %`)
                        : fr(`proche de la cible : ${Math.round(x.proximite_avant * 100)} → ${Math.round(x.proximite_apres * 100)} %`, `close to target: ${Math.round(x.proximite_avant * 100)} → ${Math.round(x.proximite_apres * 100)} %`)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </li>
  );
}
