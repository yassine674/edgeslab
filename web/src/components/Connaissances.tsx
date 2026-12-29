// Connaissances sans entraînement (plan « spécialiser les modèles », phase 2) : des collections de documents que le
// modèle consulte avant de répondre (RAG), et la collection Mémoire (réponses notées bonnes ou corrigées).
// Affichage des sources repris d'Open WebUI (Citations.svelte) : un bouton « N sources » qui déplie une liste numérotée.
import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, FileText, Plus, Trash2, Upload } from "lucide-react";
import { api, toast } from "../api";
import { langueActuelle } from "../i18n";
import { lien, octets } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export type Collection = { id: string; nom: string; systeme: number; documents: any[] };

export function useCollections() {
  const [etat, setEtat] = useState<{ collections: Collection[]; modele_embeddings: string | null; suggestion: string } | null>(null);
  const charger = () => api<any>("/api/collections").then(setEtat, () => {});
  useEffect(() => { charger(); }, []);
  return { ...(etat ?? { collections: [], modele_embeddings: null, suggestion: "" }), pret: etat != null, charger };
}

const nbDocs = (n: number) => (n === 1 ? fr("1 document", "1 document") : fr(`${n} documents`, `${n} documents`));

/** Section du menu « + » de la zone de saisie : collections consultées par le modèle dans cette discussion. */
export function ChoixConnaissances({ choisies, onChange }: { choisies: string[]; onChange: (ids: string[]) => void }) {
  const { collections, pret } = useCollections();
  const utiles = collections.filter((c) => c.documents.length > 0);
  return (
    <div className="grid gap-0.5">
      <div className="px-2.5 pt-1.5 pb-1 text-[11.5px] font-medium text-muted-foreground">{fr("Connaissances", "Knowledge")}</div>
      {pret && utiles.length === 0 && (
        <p className="px-2.5 pb-1.5 text-[12.5px] text-muted-foreground">{fr("Aucun document pour l'instant.", "No document yet.")}</p>
      )}
      {utiles.map((c) => {
        const oui = choisies.includes(c.id);
        return (
          <button key={c.id} type="button" role="menuitemcheckbox" aria-checked={oui}
            className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-accent"
            onClick={() => onChange(oui ? choisies.filter((x) => x !== c.id) : [...choisies, c.id])}>
            <span className="flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-accent text-muted-foreground">
              {c.systeme ? <BookOpen size={16} strokeWidth={1.7} /> : <FileText size={16} strokeWidth={1.7} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium">{c.systeme ? fr("Mémoire", "Memory") : c.nom}</span>
              <span className="block text-[11.5px] text-muted-foreground">{nbDocs(c.documents.length)}</span>
            </span>
            <span className={`flex size-4 items-center justify-center rounded border ${oui ? "border-foreground bg-foreground text-background" : "border-border"}`}>
              {oui && <Check size={12} strokeWidth={3} />}
            </span>
          </button>
        );
      })}
      <a href="/entrainer" onClick={(e) => lien(e, "/entrainer")} className="rounded-lg px-2.5 py-1.5 text-[12.5px] !text-muted-foreground !no-underline hover:bg-accent hover:!text-foreground">
        {fr("Gérer les documents", "Manage documents")}
      </a>
    </div>
  );
}

/** Sources utilisées pour une réponse : « N sources », dépliable, chaque source avec son extrait. */
export function Sources({ sources }: { sources: any[] }) {
  const [ouvert, setOuvert] = useState(false);
  const [vue, setVue] = useState<number | null>(null);
  if (!sources?.length) return null;
  return (
    <div className="grid gap-1.5">
      <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}
        className="flex h-7 w-fit items-center gap-1.5 rounded-full border-[0.5px] border-border px-3 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
        <BookOpen size={13} />
        {sources.length === 1 ? fr("1 source", "1 source") : fr(`${sources.length} sources`, `${sources.length} sources`)}
        <ChevronDown size={13} className={ouvert ? "rotate-180" : ""} />
      </button>
      {ouvert && (
        <ol className="grid max-w-[720px] gap-1 text-[12.5px]">
          {sources.map((s) => (
            <li key={s.numero}>
              <button type="button" className="flex w-full items-center gap-2 text-left text-muted-foreground hover:text-foreground"
                aria-expanded={vue === s.numero} onClick={() => setVue(vue === s.numero ? null : s.numero)}>
                <span className="rounded-md bg-muted px-1.5 tabular-nums">{s.numero}</span>
                <span className="min-w-0 flex-1 truncate">{String(s.nom).startsWith("retour-") ? fr("Mémoire", "Memory") : s.nom}</span>
                <span className="tabular-nums" title={fr("Proximité avec la question (cosinus)", "Closeness to the question (cosine)")}>{Math.round(s.score * 100)} %</span>
              </button>
              {vue === s.numero && (
                <p className="mt-1 ml-7 whitespace-pre-wrap border-l-2 border-foreground/15 pl-3 text-[12.5px] text-muted-foreground">{s.extrait}{s.extrait?.length >= 400 ? "…" : ""}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Gestion des collections et des documents (page Entraîner). */
export function GestionConnaissances() {
  const { collections, modele_embeddings, suggestion, pret, charger } = useCollections();
  const [nom, setNom] = useState("");
  const [envoi, setEnvoi] = useState<string | null>(null);
  const fichier = useRef<HTMLInputElement>(null);
  const cible = useRef<string | null>(null);
  // une indexation en cours : on recharge jusqu'à ce que tous les documents soient prêts
  const enCours = collections.some((c) => c.documents.some((d) => d.etat === "indexation"));
  useEffect(() => {
    if (!enCours) return;
    const t = setInterval(charger, 1500);
    return () => clearInterval(t);
  }, [enCours]);

  async function creer() {
    if (!nom.trim()) return;
    try {
      await api("/api/collections", { corps: { nom: nom.trim() } });
      setNom("");
      charger();
    } catch (e: any) { toast(e.message, "erreur"); }
  }
  async function envoyer(fs: FileList | null) {
    const id = cible.current;
    if (!fs?.length || !id) return;
    for (const f of Array.from(fs)) {
      setEnvoi(f.name);
      try {
        const r = await fetch(`/api/collections/${id}/documents?nom=${encodeURIComponent(f.name)}`, { method: "PUT", body: f });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? r.statusText);
      } catch (e: any) { toast(`${f.name} : ${e.message}`, "erreur"); }
    }
    setEnvoi(null);
    if (fichier.current) fichier.current.value = "";
    charger();
  }
  async function supprimer(url: string) {
    try { await api(url, { methode: "DELETE" }); charger(); } catch (e: any) { toast(e.message, "erreur"); }
  }

  return (
    <section id="connaissances" className="grid gap-4">
      <div>
        <h2 className="text-[17px] font-semibold">{fr("Connaissances", "Knowledge")}</h2>
        <p className="mt-1 max-w-[680px] text-[13.5px] text-muted-foreground">
          {fr("Des documents que le modèle lit avant de répondre, sans entraînement : ils sont découpés en morceaux, et les morceaux proches de la question sont ajoutés au message, avec leur source. À choisir dans le menu + d'une discussion.",
            "Documents the model reads before answering, without training: they are split into chunks, and the chunks close to the question are added to the message, with their source. Pick them in a chat's + menu.")}
        </p>
      </div>
      {pret && !modele_embeddings && (
        <p className="max-w-[680px] text-[13.5px]">
          {fr("Il faut d'abord un modèle d'embeddings dans le stock du PC (il transforme les textes en vecteurs). Conseillé : ", "An embeddings model is needed first in the PC's stock (it turns texts into vectors). Advised: ")}
          <a href={`/modeles/fiche?depot=${encodeURIComponent(suggestion)}`} onClick={(e) => lien(e, `/modeles/fiche?depot=${encodeURIComponent(suggestion)}`)}>{suggestion}</a> (Q8_0, 330 Mo).
        </p>
      )}
      {modele_embeddings && <p className="text-[12.5px] text-muted-foreground">{fr("Embeddings", "Embeddings")} : {modele_embeddings}</p>}
      <input ref={fichier} type="file" multiple hidden accept=".pdf,.txt,.md,.csv,.json,.html,.py,.ts,.tsx,.js,.go,.rs,.c,.h,.cpp,.java,.yaml,.yml,.toml,.ini,.log"
        onChange={(e) => envoyer(e.target.files)} />
      <div className="grid gap-3">
        {collections.map((c) => (
          <div key={c.id} className="rounded-xl border-[0.5px] border-border">
            <div className="flex items-center gap-3 px-4 py-3">
              {c.systeme ? <BookOpen size={16} className="text-muted-foreground" /> : <FileText size={16} className="text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium">{c.systeme ? fr("Mémoire", "Memory") : c.nom}</div>
                <div className="text-[12px] text-muted-foreground">
                  {c.systeme ? fr("Réponses notées bonnes ou corrigées, ajoutées toutes seules", "Answers rated good or corrected, added automatically") : nbDocs(c.documents.length)}
                </div>
              </div>
              {!c.systeme && (
                <button type="button" disabled={!modele_embeddings || envoi != null}
                  className="flex h-8 items-center gap-1.5 rounded-full border-[0.5px] border-border px-3 text-[12.5px] hover:bg-accent disabled:opacity-40"
                  onClick={() => { cible.current = c.id; fichier.current?.click(); }}>
                  <Upload size={14} /> {envoi && cible.current === c.id ? envoi : fr("Ajouter des fichiers", "Add files")}
                </button>
              )}
              <button type="button" title={fr("Supprimer la collection", "Delete the collection")} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => { if (confirm(fr(`Supprimer « ${c.systeme ? "Mémoire" : c.nom} » et ses documents ?`, `Delete "${c.nom}" and its documents?`))) supprimer(`/api/collections/${c.id}`); }}>
                <Trash2 size={15} />
              </button>
            </div>
            {c.documents.length > 0 && (
              <ul className="border-t-[0.5px] border-border">
                {c.documents.slice(0, c.systeme ? 8 : 200).map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{c.systeme ? d.titre : d.nom}</span>
                    <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground tabular-nums">
                      <span className={`point ${d.etat === "pret" ? "pret" : d.etat === "erreur" ? "erreur" : "travail"}`} />
                      {d.etat === "pret" ? (d.morceaux === 1 ? fr("1 morceau", "1 chunk") : `${d.morceaux} ${fr("morceaux", "chunks")}`) : d.etat === "erreur" ? d.erreur : fr("indexation", "indexing")}
                    </span>
                    {!c.systeme && d.taille >= 1024 && <span className="w-16 text-right text-[12px] text-muted-foreground tabular-nums">{octets(d.taille)}</span>}
                    <button type="button" title={fr("Retirer", "Remove")} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      onClick={() => supprimer(`/api/documents/${d.id}`)}><Trash2 size={13} /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); creer(); }}>
          <input className="champ h-9 max-w-[320px] flex-1" placeholder={fr("Nouvelle collection (ex. Documentation)", "New collection (e.g. Documentation)")}
            value={nom} onChange={(e) => setNom(e.target.value)} aria-label={fr("Nom de la collection", "Collection name")} />
          <button className="flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40" disabled={!nom.trim()}>
            <Plus size={15} /> {fr("Créer", "Create")}
          </button>
        </form>
      </div>
    </section>
  );
}
