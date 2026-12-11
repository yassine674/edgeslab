import { ArrowUp, Box, ChevronDown, Cpu, FileText, Layers, Plus, Square, Stethoscope, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, estLLM, suivreTache, toast, useEtat, useSeries } from "../api";
import { Barre, ChoixStreaming, Verdict, ModeleQuiTient } from "../components/commun";
import { Techniques } from "../components/Techniques";
import { ConstatsReponse } from "../components/Constats";
import { DepannageDialogue } from "../components/Depannage";
import { Dictee } from "../components/Dictee";
import { MiniEcran } from "../components/Fluent";
import { BarreRam, Trace } from "../components/graphiques";
import { langueActuelle, t, useLangue } from "../i18n";
import { attente, depuis, duree, entier, lien, naviguer, nombre, nomModele, octets, sourcePuissance, useRoute } from "../outils";
import { DebitEnvoi } from "../components/DebitEnvoi";
import { Coulisses } from "../components/Coulisses";
import { Orbe, etatOrbe } from "../components/Orbe";
const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

const ETAPES: Record<string, string> = {
  envoi: "Envoi du modèle",
  moteur: "Préparation du moteur",
  repartition: "Démarrage des appareils aides",
  chargement: "Chargement du modèle",
  generation: "Génération",
};

// liste des discussions (volet de gauche), commune à une discussion ouverte et à la création
function ListeDiscussions({ actif, liste }: { actif?: string; liste: any[] }) {
  const appareils = useEtat((e) => e.appareils);
  const [retirees, setRetirees] = useState<Set<string>>(new Set());
  async function supprimer(e: React.MouseEvent, x: any) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await api(`/api/discussions/${x.id}`, { methode: "DELETE" });
      setRetirees((r) => new Set([...r, x.id]));
      toast(fr("Discussion supprimée", "Chat deleted"));
      if (x.id === actif) naviguer("/discuter");
    } catch (err: any) {
      toast(err.message, "erreur");
    }
  }
  return (
    <nav className="volet-liste" style={{ borderRight: "1px solid var(--edge)", overflow: "auto", padding: "12px 8px" }} aria-label={t("Discussions")}>
      <a className="btn petit" aria-current={!actif ? "page" : undefined} style={{ width: "100%", marginBottom: 10 }} href="/discuter" onClick={(e) => lien(e, "/discuter")}>
        <Plus size={14} /> {t("Nouvelle discussion")}
      </a>
      {liste.filter((x) => !retirees.has(x.id)).map((x) => (
        <a key={x.id} href={`/discuter/${x.id}`} className="side-device ligne-discussion" aria-current={x.id === actif ? "page" : undefined} onClick={(e) => lien(e, `/discuter/${x.id}`)} style={{ gridTemplateColumns: "1fr auto" }}>
          <span className="nom">{x.titre || t("Nouvelle discussion")}</span>
          <button type="button" className="btn fantome icone petit supprimer-discussion" title={fr("Supprimer", "Delete")} aria-label={fr("Supprimer la discussion", "Delete chat")} onClick={(e) => supprimer(e, x)}>
            <Trash2 size={13} />
          </button>
          <span className="sous" style={{ gridColumn: "1 / -1" }}>
            {appareils[x.appareil]?.nom ?? "–"} · {nomModele(x.modele)} · {depuis(x.modifie)}
          </span>
        </a>
      ))}
    </nav>
  );
}

// Choix du modèle : une liste avec recherche, la taille et l'auteur de chaque modèle, au lieu du menu natif
function ChoixModele({ modeles, valeur, onChange }: { modeles: any[]; valeur: string; onChange: (v: string) => void }) {
  const [ouvert, setOuvert] = useState(false);
  const [filtre, setFiltre] = useState("");
  const boite = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: MouseEvent) => !boite.current?.contains(e.target as Node) && setOuvert(false);
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", fermer);
    document.addEventListener("keydown", echap);
    return () => { document.removeEventListener("mousedown", fermer); document.removeEventListener("keydown", echap); };
  }, [ouvert]);
  const visibles = modeles.filter((m) => !filtre || m.id.toLowerCase().includes(filtre.toLowerCase()));
  const choisi = modeles.find((m) => m.id === valeur);
  return (
    <div className="choix-modele" ref={boite}>
      <button type="button" className="pastille-choix" aria-haspopup="listbox" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <Box size={14} />
        <span>{choisi ? nomModele(choisi.id) : fr("Choisir un modèle", "Pick a model")}</span>
        <ChevronDown size={13} />
      </button>
      {ouvert && (
        <div className="choix-modele-menu" role="listbox">
          <input autoFocus className="champ" placeholder={fr("Chercher un modèle…", "Search a model…")} value={filtre} onChange={(e) => setFiltre(e.target.value)} />
          <ul>
            {visibles.map((m) => (
              <li key={m.id}>
                <button type="button" role="option" aria-selected={m.id === valeur} onClick={() => { onChange(m.id); setOuvert(false); setFiltre(""); }}>
                  <span className="cm-nom">{nomModele(m.id)}</span>
                  <span className="cm-detail">{m.depot?.split("/")[0]} · {m.format} · {octets(m.taille_octets)}</span>
                </button>
              </li>
            ))}
            {visibles.length === 0 && <li className="cm-vide">{fr("Aucun modèle téléchargé ne correspond.", "No downloaded model matches.")} <a href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")}>{fr("En chercher un", "Find one")}</a></li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// Choix d'un modèle ou d'un appareil sous la barre de saisie : une pastille qui montre le choix actuel, par-dessus un
// <select> natif transparent (clavier, lecteurs d'écran et mobile fonctionnent sans menu à réécrire).
function Pastille({ icone, valeur, etiquette, enligne, children, onChange }: { icone: ReactNode; valeur: string; etiquette: string; enligne?: boolean; children: ReactNode; onChange: (v: string) => void }) {
  return (
    <label className="pastille-choix">
      {icone}
      {enligne !== undefined && <i className={`point ${enligne ? "ok" : "off"}`} />}
      <span>{etiquette}</span>
      <ChevronDown size={13} />
      <select value={valeur} aria-label={etiquette} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  );
}

// Nouvelle discussion, comme Ollama : la barre de saisie est là d'emblée, le modèle et l'appareil se choisissent en
// dessous. Le premier message crée la discussion puis part ; les réglages sont automatiques (ou réglés à la main
// dans Modèles > Optimiser).
function NouvelleDiscussion() {
  useLangue();
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const [liste, setListe] = useState<any[]>([]);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve").sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne));
  const textes = stock.filter((m) => (estLLM(m) && m.categorie !== "embeddings") || m.categorie === "generation");
  const [modele, setModele] = useState(params.get("modele") ?? textes[0]?.id ?? "");
  const [appareil, setAppareil] = useState(params.get("appareil") ?? approuves.find((x) => x.en_ligne)?.id ?? approuves[0]?.id ?? "");
  const [apercu, setApercu] = useState<any>(null);
  const [envoi, setEnvoi] = useState(false);
  const [texte, setTexte] = useState("");
  const [groupes, setGroupes] = useState<any[]>([]);
  // « groupe:ID » = un groupe d'edges : un seul appareil, le modèle découpé entre eux (ou, au choix, les requêtes réparties)
  const groupe = appareil.startsWith("groupe:") ? groupes.find((g) => g.id === appareil.slice(7)) : null;
  const cible = groupe ? groupe.membres[0] ?? "" : appareil;
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const choisi = stock.find((m) => m.id === modele);
  const [modeGroupe, setModeGroupe] = useState<"decouper" | "repartir">("decouper");
  const [bilan, setBilan] = useState<any>(null);
  // trop gros pour la mémoire : l'utilisateur accepte (ou non) que les poids soient lus sur le disque
  const [streaming, setStreaming] = useState(false);
  // techniques : décodage spéculatif (brouillon du modèle), couches choisies à la main dans un groupe
  const [speculatif, setSpeculatif] = useState(false);
  const [brouillonOk, setBrouillonOk] = useState(true);
  const [couches, setCouches] = useState<number[] | null>(null);
  useEffect(() => { setStreaming(false); setSpeculatif(false); setCouches(null); }, [modele, appareil]);
  const [ordre, setOrdre] = useState<string[]>([]);    // edges du plan, dans l'ordre des couches choisies
  useEffect(() => {
    if (!groupe || !choisi || choisi.categorie === "generation") return setBilan(null);
    let actuel = true;
    const voulues = couches && ordre.length === couches.length ? `&couches=${encodeURIComponent(JSON.stringify(Object.fromEntries(ordre.map((id, i) => [id, couches[i]]))))}` : "";
    const temps = setTimeout(() => {
      api<any>(`/api/groupes/${groupe.id}?modele=${encodeURIComponent(choisi.id)}&streaming=${streaming}${voulues}`).then((g) => {
        if (!actuel) return;
        setBilan(g.decoupage ?? null);
        const p = g.decoupage?.streaming ?? g.decoupage?.plan;
        if (p && !couches) setOrdre(p.appareils.map((x: any) => x.id));
      }, () => {});
    }, couches ? 250 : 0);
    return () => { actuel = false; clearTimeout(temps); };
  }, [groupe?.id, modele, streaming, couches?.join(",")]);

  useEffect(() => {
    api<any[]>("/api/discussions").then(setListe).catch(() => {});
    api<any[]>("/api/groupes").then(setGroupes).catch(() => {});
  }, []);
  useEffect(() => {
    if (!modele && textes[0]) setModele(textes[0].id);
  }, [textes.length]);
  useEffect(() => {
    if (!appareil && approuves[0]) setAppareil(approuves.find((x) => x.en_ligne)?.id ?? approuves[0].id);
  }, [approuves.length]);
  useEffect(() => {
    setApercu(null);
    if (!choisi || !cible || groupe || choisi.categorie === "generation") return;
    api<any[]>("/api/optimiser", { corps: { depot: choisi.depot, appareil: cible, imposer: { format: choisi.format } } })
      .then((r) => setApercu(r[0] ?? null))
      .catch(() => setApercu(null));
  }, [modele, cible, !!groupe]);

  const p = apercu?.proposition;
  const a = appareils[cible];
  const enLigne = groupe ? groupe.membres_detail.some((m: any) => m.en_ligne) : !!a?.en_ligne;
  const image = choisi?.categorie === "generation";
  const stSeul = !groupe && apercu && !p && !image ? apercu.streaming : null;
  const refus = !groupe && apercu && !p && !image ? apercu.refus_streaming : null;
  const stGroupe = groupe && modeGroupe === "decouper" && bilan && !bilan.ids && !image ? bilan.streaming : null;
  const tient = image || !!p || !apercu || (!!stSeul && streaming);
  const pret = !!texte.trim() && !!choisi && !!appareil && enLigne && tient && (!stGroupe || streaming) && brouillonOk && !envoi;
  const planGroupe = groupe && modeGroupe === "decouper" ? (stGroupe ?? bilan?.plan ?? null) : null;

  async function commencer() {
    if (!pret || !choisi) return;
    setEnvoi(true);
    try {
      const enStreaming = streaming && (groupe ? !!stGroupe : !!stSeul);
      const reglages: Record<string, any> = groupe && modeGroupe === "repartir" ? { mode_groupe: "repartir" } : enStreaming ? { streaming: true } : {};
      if (speculatif) reglages.speculatif = true;
      if (groupe && modeGroupe === "decouper" && couches && ordre.length === couches.length)
        reglages.couches_choisies = Object.fromEntries(ordre.map((id, i) => [id, couches[i]]));
      const d = await api<any>("/api/discussions", { corps: groupe ? { groupe: groupe.id, modele: choisi.id, reglages } : { appareil, modele: choisi.id, reglages } });
      // la discussion ouverte reprend la tâche en cours : on n'a qu'à envoyer le premier message puis y aller
      await api(`/api/discussions/${d.id}/messages`, { corps: { contenu: texte.trim() } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
      setEnvoi(false);
    }
  }

  const nomCible = groupe ? groupe.nom : a?.nom ?? fr("Choisir un appareil", "Pick a device");
  const lien_optimiser = choisi && cible && !groupe ? `/modeles/optimiser?depot=${encodeURIComponent(choisi.depot)}&appareil=${appareil}` : null;
  return (
    <>
      <Barre titre={t("Discuter")} />
      <div className="page volets discussion" style={{ ["--cols" as any]: "230px minmax(0, 1fr)" }}>
        <ListeDiscussions liste={liste} />
        <div className="nd">
          {textes.length === 0 ? (
            <div className="nd-centre">
              <h2 className="nd-titre">{fr("Aucun modèle sur le PC", "No model on the PC")}</h2>
              <p className="tres-faible" style={{ margin: 0, maxWidth: 420, textAlign: "center" }}>
                {fr("Choisissez-en un : il sera envoyé à l'appareil au premier message.", "Pick one: it is sent to the device with the first message.")}
              </p>
              <span style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                <a className="btn principal" href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")}>{t("Rechercher un modèle")}</a>
              </span>
            </div>
          ) : (
            <div className="nd-centre">
              <h2 className="nd-titre">{fr("Que voulez-vous demander ?", "What do you want to ask?")}</h2>
              <form className="nd-compositeur" onSubmit={(e) => { e.preventDefault(); commencer(); }}>
                <textarea
                  autoFocus
                  className="nd-saisie"
                  rows={Math.min(8, Math.max(2, texte.split("\n").length))}
                  placeholder={choisi?.categorie === "generation" ? fr("Décrivez l'image à créer", "Describe the image to create") : t("Écrivez un message")}
                  value={texte}
                  onChange={(e) => setTexte(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      commencer();
                    }
                  }}
                  aria-label={t("Écrivez un message")}
                />
                <div className="nd-pied">
                  <ChoixModele modeles={textes} valeur={modele} onChange={setModele} />
                  <Pastille icone={groupe ? <Layers size={14} /> : <Cpu size={14} />} valeur={appareil} etiquette={nomCible} enligne={enLigne} onChange={setAppareil}>
                    {approuves.map((x) => <option key={x.id} value={x.id}>{x.nom}{x.en_ligne ? "" : ` (${t("Hors connexion")})`}</option>)}
                    {groupes.length > 0 && (
                      <optgroup label={fr("Groupes d'edges", "Edge groups")}>
                        {groupes.map((g) => <option key={g.id} value={`groupe:${g.id}`}>{g.nom} · {g.membres.length} edges</option>)}
                      </optgroup>
                    )}
                  </Pastille>
                  <span style={{ flex: 1 }} />
                  <Dictee appareil={cible} enLigne={enLigne} ajouter={(x) => setTexte((v) => (v.trim() ? `${v.trimEnd()} ` : "") + x)} />
                  <button className="btn principal icone" aria-label={t("Envoyer")} title={t("Envoyer")} disabled={!pret}>
                    {envoi ? <span className="point travail" /> : <ArrowUp size={15} />}
                  </button>
                </div>
              </form>
              <p className="nd-note petit tres-faible">
                {!enLigne ? (groupe ? fr("Aucun edge du groupe n'est en ligne.", "No edge in the group is online.") : fr("L'appareil est hors ligne.", "The device is offline."))
                  : stSeul ? null
                  : refus ? (
                    <span className="erreur-texte">
                      {fr(`Trop gros pour la mémoire de ${a?.nom ?? "l'appareil"}, et son fichier (${octets(refus.requis)}) dépasse la place libre de son disque (${octets(refus.libre)}).`,
                        `Too big for ${a?.nom ?? "the device"}'s memory, and its file (${octets(refus.requis)}) exceeds its free disk space (${octets(refus.libre)}).`)}{" "}
                      <ModeleQuiTient cible={appareil} />
                    </span>
                  )
                  : apercu && !p && !image ? <span className="erreur-texte">{fr("Ce modèle ne tient pas dans la mémoire de cet appareil.", "This model does not fit in this device's memory.")} <ModeleQuiTient cible={appareil} /></span>
                  : groupe ? null
                  : p ? (
                    <>
                      {fr("Réglages automatiques", "Automatic settings")} · {fr("contexte", "context")} {p.contexte} · {fr("environ", "about")} {octets(p.estimation.total)} {fr("de mémoire", "of memory")}
                      {p.vitesse_estimee ? ` · ≈ ${nombre(p.vitesse_estimee, 1)} tokens/s` : ""} <Verdict v={p.verdict} />
                      {lien_optimiser && <> · <a href={lien_optimiser} onClick={(e) => lien(e, lien_optimiser)}>{t("Changer les réglages")}</a></>}
                    </>
                  ) : null}
              </p>
              {stSeul && enLigne && <ChoixStreaming st={stSeul} cible={a?.nom ?? ""} actif={streaming} basculer={setStreaming} />}
              {groupe && enLigne && choisi?.categorie !== "generation" && (
                <div className="gd">
                  <div className="segments" role="group" aria-label={fr("Utilisation du groupe", "Group usage")}>
                    <button type="button" aria-pressed={modeGroupe === "decouper"} onClick={() => setModeGroupe("decouper")}>{fr("Un seul modèle découpé", "One model, split")}</button>
                    <button type="button" aria-pressed={modeGroupe === "repartir"} onClick={() => setModeGroupe("repartir")}>{fr("Un modèle par edge", "One model per edge")}</button>
                  </div>
                  {modeGroupe === "repartir" ? (
                    <p>{fr("Chaque réponse part sur un seul edge, celui qui a la file la plus courte.", "Each answer runs on a single edge, the one with the shortest queue.")}</p>
                  ) : !bilan ? (
                    <p>{fr("Calcul de la répartition des couches…", "Computing the layer split…")}</p>
                  ) : stGroupe ? (
                    <ChoixStreaming
                      st={{ tokens_s: stGroupe.vitesse?.tokens_s, premier_mot_s: stGroupe.premier_mot_s, lent: (stGroupe.vitesse?.tokens_s ?? 0) < 1, calibre: stGroupe.calibre }}
                      cible={groupe.nom}
                      actif={streaming}
                      basculer={setStreaming}
                      lignes={
                        <>
                          <ul>
                            {stGroupe.appareils.map((x: any) => (
                              <li key={x.id}>
                                <b>{x.nom}</b>
                                <span className="num">
                                  {x.streaming
                                    ? fr(`${x.couches} / ${stGroupe.couches} couches lues sur son disque`, `${x.couches} / ${stGroupe.couches} layers read from its disk`)
                                    : x.couches
                                      ? fr(`${x.couches} couche${x.couches > 1 ? "s" : ""} en mémoire`, `${x.couches} layer${x.couches > 1 ? "s" : ""} in memory`)
                                      : fr("aucune couche : mémoire trop petite", "no layer: memory too small")}
                                </span>
                              </li>
                            ))}
                          </ul>
                          {(bilan.annonces_streaming ?? []).slice(1).map((x: string) => <p key={x} className="tres-faible">{x}</p>)}
                        </>
                      }
                    />
                  ) : (
                    <>
                      {bilan.plan && (
                        <ul>
                          {bilan.plan.appareils.map((x: any) => (
                            <li key={x.id}><b>{x.nom}</b><span className="num">{x.couches} / {bilan.plan.couches} {fr("couches", "layers")}</span><span className="num">≈ {octets(x.memoire)} / {octets(x.utilisable)}</span></li>
                          ))}
                        </ul>
                      )}
                      {bilan.annonces.map((x: string) => <p key={x} className="gd-alerte">{x}</p>)}
                      {!bilan.ids && <p className="gd-alerte">{fr("Le découpage n'est pas possible : le modèle tournera sur un seul edge.", "Splitting is not possible: the model will run on a single edge.")}</p>}
                    </>
                  )}
                </div>
              )}
              {choisi && !image && enLigne && (
                <Techniques
                  modele={choisi}
                  speculatif={speculatif}
                  setSpeculatif={setSpeculatif}
                  brouillonPret={setBrouillonOk}
                  plan={planGroupe}
                  couches={planGroupe ? couches : undefined}
                  setCouches={planGroupe ? setCouches : undefined}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function Discussion() {
  const { parties } = useRoute();
  if (!parties[1]) return <NouvelleDiscussion />;
  return <DiscussionOuverte id={parties[1]} />;
}

function DiscussionOuverte({ id }: { id: string }) {
  useLangue();
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const [d, setD] = useState<any>(null);
  const [liste, setListe] = useState<any[]>([]);
  const [texte, setTexte] = useState("");
  const [flux, setFlux] = useState<{ texte: string; pense: string; etape: string | null; debut: number; n: number; progression?: number; edge?: { nom: string; reprise: boolean }; lecture?: { fait: number; total: number } } | null>(null);
  const [tache, setTache] = useState<string | null>(null);
  const [tropGros, setTropGros] = useState<string | null>(null);
  const bas = useRef<HTMLDivElement>(null);

  const charger = async () => {
    const x = await api(`/api/discussions/${id}`);
    setD(x);
    return x;
  };

  useEffect(() => {
    setD(null);
    setFlux(null);
    setTache(null);
    setTropGros(null);
    charger().then((x) => x.tache_en_cours && suivre(x.tache_en_cours)).catch((e) => toast(e.message, "erreur"));
    api<any[]>("/api/discussions").then(setListe).catch(() => {});
  }, [id]);

  useEffect(() => {
    bas.current?.scrollIntoView({ block: "end" });
  }, [d?.messages?.length, flux?.texte.length, flux?.etape]);

  function suivre(tacheId: string) {
    setTache(tacheId);
    setTropGros(null);
    setFlux({ texte: "", pense: "", etape: null, debut: performance.now(), n: 0 });
    return suivreTache(tacheId, (ev) => {
      if (ev.type === "token") {
        setFlux((f) => f && { ...f, texte: f.texte + (ev.texte ?? ""), pense: f.pense + (ev.pense ?? ""), n: f.n + 1, debut: f.n === 0 ? performance.now() : f.debut });
      } else if (ev.type === "etape") {
        setFlux((f) => f && { ...f, etape: ev.etape });
      } else if (ev.type === "appareil") {
        setFlux((f) => f && { ...f, edge: { nom: ev.nom, reprise: !!ev.reprise } });
      } else if (ev.type === "progression") {
        setFlux((f) => f && { ...f, progression: ev.valeur });
      } else if (ev.type === "lecture") {
        setFlux((f) => f && { ...f, lecture: { fait: ev.fait, total: ev.total } });
      } else if (ev.type === "termine" || ev.type === "erreur" || ev.type === "annule" || ev.type === "etat") {
        if (ev.type === "erreur") toast(ev.message, "erreur");
        if (ev.type === "erreur") {
          setTropGros(ev.message);
          api<any>(`/api/taches/${tacheId}/remedes`).then((r) => setRemedes(r.corrections ?? []), () => {});
        }
        setTache(null);
        setFlux(null);
        charger();
      }
    });
  }

  const estImage = stock.find((m) => m.id === d?.modele)?.categorie === "generation";
  const [plus, setPlus] = useState(false);
  const [remedes, setRemedes] = useState<any[]>([]);
  async function reparer(a: any) {
    try {
      if (a.type === "streaming") return relancerEnStreaming();
      if (a.type === "lien") return naviguer(a.url);
      if (a.type === "appel") await api(a.url, { methode: a.methode, corps: a.corps ?? {} });
      setRemedes([]);
      if (a.type === "relancer" || a.relancer) {
        const r = await api(`/api/discussions/${id}/messages`, { corps: { relancer: true } });
        await charger();
        suivre(r.tache);
      } else toast(fr("Fait", "Done"));
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  const [imageReg, setImageReg] = useState({ etapes: 4, graine: "", taille: 512 });

  // le modèle s'est révélé trop gros : la même question, relancée en lisant les poids sur le disque
  async function relancerEnStreaming() {
    try {
      await api(`/api/discussions/${id}`, { methode: "PATCH", corps: { reglages: { ...(d?.reglages ?? {}), streaming: true } } });
      const r = await api(`/api/discussions/${id}/messages`, { corps: { relancer: true } });
      await charger();
      suivre(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function envoyer() {
    const c = texte.trim();
    if (!c || tache) return;
    setTexte("");
    setD((x: any) => ({ ...x, messages: [...x.messages, { id: "local", role: "user", contenu: c }] }));
    try {
      const r = await api(`/api/discussions/${id}/messages`, { corps: { contenu: c, ...(estImage ? { reglages_image: { etapes: imageReg.etapes, largeur: imageReg.taille, hauteur: imageReg.taille, graine: imageReg.graine ? +imageReg.graine : undefined } } : {}) } });
      suivre(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
      charger();
    }
  }

  if (!d) return <Barre titre="…" />;
  const a = appareils[d.appareil];
  const derniere = [...d.messages].reverse().find((m: any) => m.role === "assistant" && m.mesures);
  const vitesseLive = flux && flux.n > 2 ? (flux.n - 1) / ((performance.now() - flux.debut) / 1000) : null;

  return (
    <>
      <Barre
        titre={d.titre || t("Nouvelle discussion")}
        actions={
          <>
            {d.reglages?.groupe && <SelecteurEdge d={d} apres={charger} actif={!tache} />}
            <span className="tres-faible petit">{nomModele(d.modele)}</span>
            <button
              className="btn fantome petit icone"
              aria-label={t("Effacer")}
              title={t("Effacer")}
              onClick={async () => {
                await api(`/api/discussions/${id}`, { methode: "DELETE" });
                naviguer("/discuter");
              }}
            >
              <Trash2 size={14} />
            </button>
          </>
        }
      />
      <div className="page volets discussion" style={{ ["--cols" as any]: "230px minmax(0, 1fr) 290px" }}>
        <ListeDiscussions actif={id} liste={liste} />

        <div style={{ display: "grid", gridTemplateRows: "1fr auto", minHeight: 0 }}>
          <div style={{ overflow: "auto" }}>
            <div style={{ maxWidth: 760, margin: "0 auto", padding: "28px 24px 24px", display: "grid", gap: 22 }}>
              {d.messages.length === 0 && !flux && (
                <div className="cadre" style={{ padding: 24, display: "grid", gap: 10, justifyItems: "start" }}>
                  {a && <MiniEcran a={a} />}
                  <h3 style={{ fontSize: 18 }}>{nomModele(d.modele)}</h3>
                  <p>
                    {langueActuelle() === "fr"
                      ? `Le premier message envoie le modèle à ${a?.nom ?? "l'appareil"} si besoin, démarre llama.cpp avec les réglages choisis, puis mesure chaque réponse.`
                      : `The first message sends the model to ${a?.nom ?? "the device"} if needed, starts llama.cpp with the chosen settings, then measures every answer.`}
                  </p>
                </div>
              )}
              {d.messages.map((m: any) => (
                <Message key={m.id} m={m} appareil={d.appareil} modele={d.modele} />
              ))}
              {flux && (
                <div style={{ display: "grid", gap: 8 }}>
                  {flux.edge && (
                    <div className="petit faible">
                      {flux.edge.reprise ? fr("Reprise sur", "Resumed on") : fr("Edge choisi", "Chosen edge")} : <b>{flux.edge.nom}</b>
                    </div>
                  )}
                  {flux.etape && flux.etape !== "generation" && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }} className="petit faible">
                      <span className="point travail" />
                      {t(ETAPES[flux.etape] ?? flux.etape)}
                      {flux.progression != null && flux.etape === "envoi" && <DebitEnvoi progression={flux.progression} taille={stock.find((m) => m.id === d?.modele)?.taille_octets} />}
                    </div>
                  )}
                  {flux.etape === "generation" && !flux.texte && !flux.pense && (flux.lecture || d.reglages?.streaming) && (
                    <div className="lecture-prompt petit faible">
                      <span className="point travail" />
                      {flux.lecture ? (
                        <>
                          {fr("Lecture du message", "Reading the message")}
                          <progress value={flux.lecture.fait} max={flux.lecture.total} />
                          <span className="num">{Math.round((100 * flux.lecture.fait) / flux.lecture.total)} %</span>
                        </>
                      ) : (
                        fr("Poids lus sur le disque", "Weights read from disk")
                      )}
                      {d.reglages?.streaming && d.reglages?.premier_mot_s != null && (
                        <span className="tres-faible">· {fr("premier mot après", "first word after")} ≈ {attente(d.reglages.premier_mot_s)}</span>
                      )}
                    </div>
                  )}
                  {flux.pense && <div className="petit tres-faible" style={{ whiteSpace: "pre-wrap", borderLeft: "1px solid var(--hairline-strong)", paddingLeft: 12 }}>{flux.pense}</div>}
                  {(flux.texte || flux.etape === "generation") && (
                    <div className="markdown">
                      <Markdown remarkPlugins={[remarkGfm]}>{flux.texte || "…"}</Markdown>
                    </div>
                  )}
                </div>
              )}
              {tropGros && (
                <div className="erreur-bloc" style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
                  {tropGros}
                  <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {remedes.filter((c) => c.action.type !== "conseil").map((c, i) => (
                      <button key={i} className={`btn petit${i === 0 ? " principal" : ""}`} title={c.pourquoi} onClick={() => reparer(c.action)}>{c.titre}</button>
                    ))}
                    {remedes.filter((c) => c.action.type === "conseil").map((c, i) => <span key={"c" + i} className="petit">{c.pourquoi}</span>)}
                  </span>
                </div>
              )}
              <div ref={bas} />
            </div>
          </div>
          <div style={{ padding: "0 24px 20px" }}>
            <form
              className="compositeur"
              onSubmit={(e) => {
                e.preventDefault();
                envoyer();
              }}
            >
              <div style={{ position: "relative" }}>
                <button type="button" className="btn fantome icone" aria-label={fr("Ajouter", "Add")} aria-expanded={plus} title={fr("Ajouter", "Add")} onClick={() => setPlus(!plus)}>
                  <Plus size={16} />
                </button>
                {plus && (
                  <div className="cadre" role="dialog" style={{ position: "absolute", bottom: "calc(100% + 8px)", left: 0, width: 280, padding: 14, display: "grid", gap: 10, zIndex: 20, background: "var(--card)" }}>
                    <div className="tres-faible" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                      <FileText size={16} />
                      <span>
                        {fr("Ajouter un document", "Add a document")}
                        <span className="petit" style={{ display: "block" }}>{fr("Pas encore disponible", "Not available yet")}</span>
                      </span>
                    </div>
                    {estImage && (
                      <>
                        <div className="gras petit">{fr("Réglages de l'image", "Image settings")}</div>
                        <label className="petit" style={{ display: "grid", gap: 4 }}>
                          {fr("Étapes", "Steps")} · <span className="num">{imageReg.etapes}</span>
                          <input type="range" min={1} max={12} value={imageReg.etapes} onChange={(e) => setImageReg({ ...imageReg, etapes: +e.target.value })} />
                        </label>
                        <label className="petit" style={{ display: "grid", gap: 4 }}>
                          {fr("Taille", "Size")}
                          <select className="champ" value={imageReg.taille} onChange={(e) => setImageReg({ ...imageReg, taille: +e.target.value })}>
                            {[256, 384, 512, 640].map((v) => <option key={v} value={v}>{v} × {v}</option>)}
                          </select>
                        </label>
                        <label className="petit" style={{ display: "grid", gap: 4 }}>
                          {fr("Graine (vide : au hasard)", "Seed (empty: random)")}
                          <input className="champ" inputMode="numeric" value={imageReg.graine} onChange={(e) => setImageReg({ ...imageReg, graine: e.target.value.replace(/\D/g, "") })} />
                        </label>
                      </>
                    )}
                  </div>
                )}
              </div>
              <textarea
                className="champ"
                style={{ border: 0, background: "transparent", resize: "none", minHeight: 44, maxHeight: 200, padding: "10px 10px", boxShadow: "none", height: "auto" }}
                rows={Math.min(8, Math.max(1, texte.split("\n").length))}
                placeholder={stock.find((m) => m.id === d.modele)?.categorie === "generation" ? fr("Décrivez l'image à créer", "Describe the image to create") : t("Écrivez un message")}
                value={texte}
                onChange={(e) => setTexte(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    envoyer();
                  }
                }}
                aria-label={t("Écrivez un message")}
              />
              <Dictee appareil={d.appareil} enLigne={!!a?.en_ligne && !tache} ajouter={(x) => setTexte((v) => (v.trim() ? `${v.trimEnd()} ` : "") + x)} />
              {tache ? (
                <button type="button" className="btn icone" aria-label={t("Arrêter")} title={t("Arrêter")} onClick={() => api(`/api/taches/${tache}/annuler`, { corps: {} })}>
                  <Square size={13} />
                </button>
              ) : (
                <button className="btn principal icone" aria-label={t("Envoyer")} title={t("Envoyer")} disabled={!texte.trim() || !a?.en_ligne}>
                  <ArrowUp size={15} />
                </button>
              )}
            </form>
          </div>
        </div>

        <aside style={{ borderLeft: "1px solid var(--edge)", background: "var(--card)", overflow: "auto" }}>
          {a && <PanneauDirect a={a} d={d} vitesseLive={vitesseLive} derniere={derniere} />}
        </aside>
      </div>
    </>
  );
}

// Discussion servie par un groupe : « Auto » laisse le répartiteur choisir à chaque réponse, sinon on force un edge.
function SelecteurEdge({ d, apres, actif }: { d: any; apres: () => void; actif: boolean }) {
  const [g, setG] = useState<any>(null);
  const n = d.messages.length;
  useEffect(() => {
    api<any>(`/api/groupes/${d.reglages.groupe}?modele=${encodeURIComponent(d.modele)}`).then(setG).catch(() => setG(null));
  }, [d.reglages.groupe, d.modele, n]);
  if (!g) return null;
  // "" = découpé ; "auto" = un edge par réponse ; sinon l'edge imposé
  const valeur = d.reglages.mode_groupe === "repartir" ? d.reglages.forcer || "auto" : "";
  const regler = (v: string) => {
    const { forcer: _x, mode_groupe: _m, aides: _a, couches: _c, ...reste } = d.reglages;
    const reglages = v ? { ...reste, mode_groupe: "repartir", ...(v !== "auto" ? { forcer: v } : {}) } : reste;
    api(`/api/discussions/${d.id}`, { methode: "PATCH", corps: { reglages } }).then(apres, (e) => toast(e.message, "erreur"));
  };
  const etiquette = (m: any) => `${m.nom}${m.en_ligne ? "" : ` (${t("Hors connexion")})`}${m.file ? ` · ${m.file} ${langueActuelle() === "fr" ? "en cours" : "running"}` : ""}`;
  return (
    <label className="petit faible" style={{ display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }} title={langueActuelle() === "fr" ? "Edge qui répond : le répartiteur du groupe, ou un edge forcé" : "Edge that answers: the group's balancer, or a forced edge"}>
      {g.nom}
      <select className="champ" value={valeur} disabled={!actif} onChange={(e) => regler(e.target.value)} style={{ height: 28, fontSize: 12.5, paddingTop: 0, paddingBottom: 0 }}>
        <option value="">{langueActuelle() === "fr" ? "Découpé entre les edges" : "Split across edges"}</option>
        <option value="auto">{langueActuelle() === "fr" ? "Un edge par réponse (auto)" : "One edge per answer (auto)"}</option>
        {g.membres_detail.map((m: any) => (
          <option key={m.id} value={m.id}>{etiquette(m)}</option>
        ))}
      </select>
    </label>
  );
}

function Message({ m, appareil, modele }: { m: any; appareil?: string; modele?: string }) {
  const [depannage, setDepannage] = useState(false);
  if (m.role === "user")
    return (
      <div style={{ justifySelf: "end", maxWidth: "85%", background: "var(--raised)", borderRadius: 14, padding: "9px 14px", whiteSpace: "pre-wrap" }}>{m.contenu}</div>
    );
  const x = m.mesures ?? {};
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {x.raisonnement && (
        <details className="petit tres-faible">
          <summary style={{ cursor: "pointer" }}>{langueActuelle() === "fr" ? "Raisonnement" : "Reasoning"}</summary>
          <div style={{ whiteSpace: "pre-wrap", borderLeft: "1px solid var(--hairline-strong)", paddingLeft: 12, marginTop: 6 }}>{x.raisonnement}</div>
        </details>
      )}
      {x.image && (
        <figure style={{ margin: 0, display: "grid", gap: 6, justifyItems: "start" }}>
          <img src={`/api/images/${x.image}.png`} alt={x.prompt ?? ""} style={{ maxWidth: "min(100%, 420px)", borderRadius: 12, border: "1px solid var(--hairline)" }} />
          <figcaption className="petit tres-faible num">
            {x.etapes} {langueActuelle() === "fr" ? "étapes" : "steps"} · {langueActuelle() === "fr" ? "graine" : "seed"} {x.graine}
            {x.duree_s != null && ` · ${nombre(x.duree_s, 1)} s`}
            {x.memoire_max_octets ? ` · RAM ${octets(x.memoire_max_octets)}` : ""}
            {" · "}<a href={`/api/images/${x.image}.png`} download={`image-${x.image}.png`}>{langueActuelle() === "fr" ? "Télécharger" : "Download"}</a>
          </figcaption>
        </figure>
      )}
      {m.contenu && (
        <div className="markdown">
          <Markdown remarkPlugins={[remarkGfm]}>{m.contenu}</Markdown>
        </div>
      )}
      {x.interrompu && (
        <p className="petit tres-faible" style={{ margin: 0 }}>
          {langueActuelle() === "fr"
            ? `Réponse interrompue${x.appareil?.nom ? ` sur ${x.appareil.nom}` : ""} : ${x.interrompu}. Écrivez « continue » pour la suite.`
            : `Answer interrupted${x.appareil?.nom ? ` on ${x.appareil.nom}` : ""}: ${x.interrompu}. Write "continue" for the rest.`}
        </p>
      )}
      {x.ecriture_tokens_s != null && (
        <div className="petit tres-faible num" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <span title={t("Écriture")}>{nombre(x.ecriture_tokens_s, 1)} tok/s</span>
          <span title={t("Lecture")}>{t("Lecture")} {nombre(x.prefill_tokens_s, 0)} tok/s</span>
          <span title={t("Premier mot")}>{t("Premier mot")} {duree(x.ttft_s)}</span>
          <span>{entier(x.tokens_generes)} tokens</span>
          {x.appareil && <span>{langueActuelle() === "fr" ? "sur" : "on"} {x.appareil.nom}</span>}
          {x.ram_max_octets && <span>RAM {octets(x.ram_max_octets)}</span>}
          {x.joules_par_token && <span title={sourcePuissance(x.source_puissance, langueActuelle() === "fr")}>{nombre(x.joules_par_token, 2)} J/token</span>}
        </div>
      )}
      <ConstatsReponse liste={x.diagnostic} causes={x.causes} appareil={x.appareil?.id ?? appareil} />
      {x.ecriture_tokens_s != null && (x.appareil?.id ?? appareil) && (
        <button className="btn fantome petit" style={{ justifySelf: "start" }} onClick={() => setDepannage(true)}>
          <Stethoscope size={13} /> {langueActuelle() === "fr" ? "Pourquoi c'est lent ?" : "Why is it slow?"}
        </button>
      )}
      {depannage && (
        <DepannageDialogue onFermer={() => setDepannage(false)} appareil={(x.appareil?.id ?? appareil)!} nom={x.appareil?.nom ?? ""}
          constats={x.diagnostic ?? []} modele={modele} vitesse={x.ecriture_tokens_s} attendue={x.vitesse_attendue ?? x.causes?.gain?.vers} />
      )}
    </div>
  );
}

function PanneauDirect({ a, d, vitesseLive, derniere }: { a: any; d: any; vitesseLive: number | null; derniere: any }) {
  const serie = useSeries(a.id);
  const m = a.mesure;
  const r = d.reglages ?? {};
  const taches = useEtat((e) => e.taches);
  const x = derniere?.mesures ?? {};
  const ligne = (titre: string, valeur: React.ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid var(--hairline)", fontSize: 13 }}>
      <span className="tres-faible">{titre}</span>
      <span className="num">{valeur}</span>
    </div>
  );
  return (
    <div style={{ padding: 16, display: "grid", gap: 18 }}>
      <a href={`/appareils/${a.id}`} onClick={(e) => lien(e, `/appareils/${a.id}`)} style={{ display: "grid", gap: 10, justifyItems: "start", color: "var(--ink)" }}>
        <MiniEcran a={a} />
        <div>
          <div className="gras" style={{ display: "flex", alignItems: "center", gap: 6 }}>{a.nom}<Orbe etat={etatOrbe(a, taches)} taille={20} /></div>
          <div className="tres-faible petit">{a.fiche.nom_carte}</div>
        </div>
      </a>

      <Coulisses discussion={d.id} vitesse={vitesseLive} cle={`${d.appareil}|${JSON.stringify(r)}|${derniere?.id ?? ""}`} />

      <div>
        <div className="tres-faible petit">{t("Écriture")}</div>
        <div className="num" style={{ fontSize: 30, fontWeight: 560, letterSpacing: "-0.02em", lineHeight: 1.15 }}>
          {vitesseLive ? nombre(vitesseLive, 1) : x.ecriture_tokens_s ? nombre(x.ecriture_tokens_s, 1) : "–"}
          <span className="tres-faible" style={{ fontSize: 13, marginLeft: 6 }}>tokens/s</span>
        </div>
        <div className="tres-faible petit">{vitesseLive ? (langueActuelle() === "fr" ? "en direct" : "live") : t("Mesuré")}</div>
      </div>

      {m && a.en_ligne && (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span className="tres-faible petit">{t("Mémoire")}</span>
            <span className="num petit">
              {octets(m.ram_utilisee)} / {octets(m.ram_totale)}
            </span>
          </div>
          <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
          <Trace valeurs={serie.slice(-90).map((s) => s.ram_utilisee)} max={m.ram_totale} couleur="var(--ink-2)" largeur={256} hauteur={30} />
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
            <span className="tres-faible petit">{t("Processeur")}</span>
            <span className="num petit">{entier(m.cpu_pct)} %</span>
          </div>
          <Trace valeurs={serie.slice(-90).map((s) => s.cpu_pct)} max={100} largeur={256} hauteur={30} />
          {m.temp_c != null && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="tres-faible petit">{t("Température")}</span>
              <span className="num petit">{nombre(m.temp_c, 1)} °C</span>
            </div>
          )}
          {m.puissance_w != null && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="tres-faible petit">{t("Puissance")}</span>
              <span className="num petit">{nombre(m.puissance_w, 2)} W</span>
            </div>
          )}
        </div>
      )}

      <div>
        <div className="tres-faible petit" style={{ marginBottom: 4 }}>{t("Réglages")}</div>
        {ligne(t("Contexte"), entier(r.contexte))}
        {ligne(t("Cache KV"), r.type_k ?? "–")}
        {ligne(t("Threads"), r.threads ?? "–")}
        {ligne(t("Couches sur le GPU"), r.couches_gpu ?? "–")}
        {ligne(t("Micro-lot"), r.micro_lot ?? "–")}
        {a.moteur?.etat === "pret" && a.moteur.modele === d.modele && ligne(t("Mémoire mesurée"), octets(a.moteur.memoire_octets))}
        {x.chargement_s != null && ligne(t("Chargement"), duree(x.chargement_s))}
      </div>
    </div>
  );
}
