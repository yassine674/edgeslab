import { ArrowUp, Check, Columns2, MessageCircleDashed, Plus } from "lucide-react";
import { volet } from "../components/Coquille";
import { partager } from "../components/Onglets";
import { useEffect, useState } from "react";
import { api, estLLM, toast, useEtat, type Appareil, type Tache } from "../api";
import { Dictee } from "../components/Dictee";
import { LogoActivite, LogoAppareil, LogoGroupe, LogoPC, type Activite } from "../components/Logos";
import { Techniques } from "../components/Techniques";
import { langueActuelle, nomTest, t, useLangue } from "../i18n";
import { depuis, lien, naviguer, nomModele } from "../outils";
import { MenuAppareils, MenuModeles, useMenu } from "./Discussion";
import { ouvrirConnexion, useConnexions } from "../components/Connexions";
import { TropGros } from "../components/AideModele";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function libelleTache(x: Tache): string {
  if (x.type === "test") return `${t("Tests")} · ${nomTest(x.sous_type ?? "")}`;
  return (
    {
      discussion: t("Discuter"),
      telechargement: t("Télécharger sur le PC"),
      envoi: t("Envoi du modèle"),
      quantification: t("Fabriquer"),
      qualite: t("Mesurer la qualité"),
      ajout: t("Ajouter un appareil"),
      moteur: t("Moteur d'inférence"),
    } as Record<string, string>
  )[x.type] ?? x.type;
}

export function EtatTache({ x }: { x: Tache }) {
  if (x.etat === "en_cours")
    return (
      <span style={{ display: "grid", gap: 5, minWidth: 90 }}>
        <span className="petit faible">{t("En cours")} · <span className="num">{Math.round(x.progression * 100)} %</span></span>
        <span className="progres">
          <span style={{ width: `${Math.max(3, x.progression * 100)}%` }} />
        </span>
      </span>
    );
  // texte neutre + petit point : pas de pastille colorée (fond clair et texte de couleur)
  return <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><span className={`size-1.5 rounded-full ${x.etat === "termine" ? "bg-[var(--ok-fonce)]" : x.etat === "erreur" ? "bg-red-500" : "bg-foreground/30"}`} />{x.etat === "termine" ? t("Terminé") : x.etat === "erreur" ? t("Erreur") : t("Annulé")}</span>;
}

export function lienTache(x: Tache): string {
  if (x.type === "discussion" && x.parametres?.discussion) return `/discuter/${x.parametres.discussion}`;
  if (x.type === "test") return `/tests/${x.id}`;
  if (x.appareil) return `/appareils/${x.appareil}`;
  // téléchargement arrêté ou raté : retour sur la fiche du modèle, où « Télécharger » reprend le fichier partiel
  if (x.parametres?.depot) return `/modeles/fiche?depot=${encodeURIComponent(x.parametres.depot)}`;
  return "/modeles";
}

const activiteDe = (x: Tache): Activite => (x.type === "discussion" ? "discussion" : x.type === "test" ? "test" : "transfert");

function salutation() {
  const h = new Date().getHours();
  return h < 5 || h >= 18 ? fr("Bonsoir", "Good evening") : fr("Bonjour", "Hello");
}

function heure(ts: number) {
  const d = new Date(ts * 1000);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(langueActuelle(), { hour: "2-digit", minute: "2-digit" })
    : depuis(ts);
}

function jour(ts: number) {
  const d = new Date(ts * 1000), auj = new Date();
  if (d.toDateString() === auj.toDateString()) return fr("Aujourd'hui", "Today");
  auj.setDate(auj.getDate() - 1);
  if (d.toDateString() === auj.toDateString()) return fr("Hier", "Yesterday");
  return fr("Plus ancien", "Older");
}

// barre de saisie : la même que « Nouvelle discussion », le premier message ouvre la discussion
function Saisie({ approuves, groupes, temporaire }: { approuves: Appareil[]; groupes: any[]; temporaire: boolean }) {
  const stock = useEtat((e) => e.stock);
  const appareils = useEtat((e) => e.appareils);
  const textes = stock.filter((m) => (estLLM(m) && m.categorie !== "embeddings") || m.categorie === "generation");
  const [modele, setModele] = useState(textes[0]?.id ?? "");
  const [appareil, setAppareil] = useState(approuves.find((x) => x.en_ligne)?.id ?? approuves[0]?.id ?? "");
  const [texte, setTexte] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [speculatif, setSpeculatif] = useState(false);
  const [brouillonOk, setBrouillonOk] = useState(true);
  const [compat, setCompat] = useState<Record<string, any> | null>(null);
  const { ouvert: plus, setOuvert: setPlus, ref: refPlus } = useMenu();
  useEffect(() => { if (!modele && textes[0]) setModele(textes[0].id); }, [textes.length]);
  useEffect(() => { if (!appareil && approuves[0]) setAppareil(approuves.find((x) => x.en_ligne)?.id ?? approuves[0].id); }, [approuves.length]);
  const groupe = appareil.startsWith("groupe:") ? groupes.find((g) => g.id === appareil.slice(7)) : null;
  const cible = groupe ? groupe.membres[0] ?? "" : appareil;
  const choisi = stock.find((m) => m.id === modele);
  // même calcul que la discussion : le modèle tient-il sur cet appareil, sinon quelles aides
  const [apercu, setApercu] = useState<any>(null);
  const [streaming, setStreaming] = useState(false);
  useEffect(() => {
    setApercu(null);
    if (!choisi || !cible || groupe || choisi.categorie === "generation") return;
    api<any[]>("/api/optimiser", { corps: { depot: choisi.depot, appareil: cible, imposer: { format: choisi.format } } })
      .then((r) => setApercu(r[0] ?? null), () => setApercu(null));
  }, [modele, cible, !!groupe]);
  const pApercu = apercu?.proposition;
  const stSeul = !groupe && apercu && !pApercu ? apercu.streaming : null;
  const refusApercu = !groupe && apercu && !pApercu ? apercu.refus_streaming : null;
  const aCible = approuves.find((x) => x.id === cible);
  const tropGros = !!choisi && !groupe && !!aCible?.en_ligne && !!apercu && !pApercu && !refusApercu;
  useEffect(() => {
    setCompat(null);
    if (cible) api<Record<string, any>>(`/api/stock/compat?appareil=${encodeURIComponent(cible)}`).then(setCompat, () => setCompat(null));
  }, [cible, stock.length]);
  // une connexion (API) comme appareil : son premier modèle visible répond
  const [reseau, setReseau] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/api/connexions/modeles").then(setReseau, () => {}); }, []);
  // modèle du réseau choisi (« cnx:<connexion>|<modèle> »), sinon le premier de la connexion choisie comme appareil
  const cnxModele = modele.startsWith("cnx:") ? reseau.find((m) => `cnx:${m.connexion}|${m.id}` === modele)
    : appareil.startsWith("cnx:") ? reseau.find((m) => `cnx:${m.connexion}` === appareil && !m.hors_ligne) : null;
  const choisirAppareil = (v: string) => {
    setAppareil(v);
    if (v.startsWith("cnx:")) { const m = reseau.find((x) => `cnx:${x.connexion}` === v && !x.hors_ligne); if (m) setModele(`cnx:${m.connexion}|${m.id}`); }
    else if (modele.startsWith("cnx:")) setModele(textes[0]?.id ?? "");
  };
  const choisirModele = (v: string) => {
    setModele(v);
    if (v.startsWith("cnx:")) setAppareil(`cnx:${v.slice(4).split("|")[0]}`);
    else if (appareil.startsWith("cnx:")) setAppareil(approuves.find((x) => x.en_ligne)?.id ?? approuves[0]?.id ?? "");
  };
  const enLigne = groupe ? groupe.membres.some((id: string) => appareils[id]?.en_ligne) : !!appareils[cible]?.en_ligne;
  const pret = cnxModele ? !!texte.trim() && !envoi : !!texte.trim() && !!choisi && !!appareil && enLigne && brouillonOk && !envoi;
  const icone = "flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground";

  async function envoyer() {
    if (pret && cnxModele) {
      setEnvoi(true);
      try {
        const d = await api<any>("/api/discussions", { corps: { appareil, modele: cnxModele.id, reglages: temporaire ? { temporaire: true } : {} } });
        await api(`/api/discussions/${d.id}/messages`, { corps: { contenu: texte.trim() } });
        naviguer(`/discuter/${d.id}`);
      } catch (e: any) { toast(e.message, "erreur"); setEnvoi(false); }
      return;
    }
    if (!pret || !choisi) return;
    setEnvoi(true);
    try {
      const reglages: Record<string, any> = groupe ? { mode_groupe: "auto" } : {};
      if (speculatif) reglages.speculatif = true;
      if (temporaire) reglages.temporaire = true;
      const d = await api<any>("/api/discussions", { corps: groupe ? { groupe: groupe.id, modele: choisi.id, reglages } : { appareil, modele: choisi.id, reglages } });
      await api(`/api/discussions/${d.id}/messages`, { corps: { contenu: texte.trim() } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
      setEnvoi(false);
    }
  }

  return (
    <div className="w-full">
    {tropGros && <TropGros taille={choisi!.taille_octets} cible={aCible?.nom ?? ""} libre={aCible?.mesure?.ram_disponible} st={stSeul} streaming={streaming} basculer={setStreaming} versions={`/modeles/fiche?depot=${encodeURIComponent(choisi!.depot)}`} autre="/modeles" />}
    <form className="relative w-full rounded-3xl border-[0.5px] border-border bg-composer-surface shadow-sm" onSubmit={(e) => { e.preventDefault(); envoyer(); }}>
      <textarea autoFocus style={{ outline: "none", boxShadow: "none", border: 0 }}
        className="block max-h-[200px] w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[15px] outline-none placeholder:text-muted-foreground"
        rows={Math.min(8, Math.max(2, texte.split("\n").length))}
        placeholder={fr("Envoyer un message", "Send a message")}
        value={texte} onChange={(e) => setTexte(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); envoyer(); } }}
        aria-label={t("Écrivez un message")} />
      <div className="flex items-center justify-between px-3 pb-3">
        <div className="flex min-w-0 items-center gap-1">
          <div className="relative" ref={refPlus}>
            <button type="button" className={icone} aria-label={fr("Techniques", "Techniques")} title={fr("Techniques pour aller plus vite", "Techniques to go faster")} aria-expanded={plus} onClick={() => setPlus(!plus)}>
              <Plus size={18} strokeWidth={1.6} />
            </button>
            {plus && choisi && (
              <div className="absolute bottom-10 left-0 z-30 max-h-[60vh] w-[380px] overflow-auto rounded-xl border-[0.5px] border-border bg-popover p-1.5 shadow-xl">
                {choisi.categorie !== "generation" && enLigne ? (
                  <Techniques modele={choisi} speculatif={speculatif} setSpeculatif={setSpeculatif} brouillonPret={setBrouillonOk} plan={null} />
                ) : <p className="p-3 text-[13px] text-muted-foreground">{fr("Aucune technique pour ce modèle ici.", "No technique for this model here.")}</p>}
              </div>
            )}
          </div>
          {textes.length + reseau.length > 0 && <MenuModeles petit modeles={appareil.startsWith("cnx:") ? [] : textes} valeur={modele} onChange={choisirModele} compat={compat}
            reseau={appareil.startsWith("cnx:") ? reseau.filter((m) => `cnx:${m.connexion}` === appareil) : reseau} />}
          <MenuAppareils appareils={approuves} groupes={groupes} valeur={appareil} onChange={choisirAppareil} modele={modele} compat={compat} />
        </div>
        <div className="flex items-center gap-1">
          <Dictee appareil={cible} enLigne={enLigne} ajouter={(x) => setTexte((v) => (v.trim() ? `${v.trimEnd()} ` : "") + x)} />
          <button className="flex size-8 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-30" aria-label={t("Envoyer")} title={t("Envoyer")} disabled={!pret}>
            {envoi ? <span className="point travail" /> : <ArrowUp size={17} strokeWidth={2.4} />}
          </button>
        </div>
      </div>
    </form>
    </div>
  );
}

// ce qui tourne maintenant : schéma PC -> edges actifs, puis une ligne par tâche
function EnCours({ taches, appareils, approuves }: { taches: Tache[]; appareils: Record<string, Appareil>; approuves: Appareil[] }) {
  const actifs = [...new Set(taches.flatMap((x) => [x.appareil, ...((x.parametres as any)?.reglages?.aides ?? [])]).filter(Boolean) as string[])].slice(0, 4);
  // rien ne tourne : les edges en ligne, au repos
  const ids = actifs.length ? actifs : approuves.filter((a) => a.en_ligne).map((a) => a.id).slice(0, 4);
  const places = [[18, 27], [82, 27], [18, 76], [82, 76]];
  const tacheDe = (id: string) => taches.find((x) => x.appareil === id || (x.parametres as any)?.reglages?.aides?.includes(id));
  return (
    <div className="overflow-hidden rounded-2xl border-[0.5px] border-border">
      {ids.length > 0 && (
        <div className="acc-scene">
          <svg className="absolute inset-0 z-[1] h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {ids.map((id, i) => {
              const [x, y] = places[i];
              return <path key={id} className={actifs.includes(id) ? "acc-lien" : ""} strokeDasharray={actifs.includes(id) ? undefined : "3 4"} d={`M50 52 C ${(50 + x) / 2} 52, ${(50 + x) / 2} ${y}, ${x} ${y}`} stroke={actifs.includes(id) ? "#22a05a" : "var(--ink-3)"} strokeOpacity={actifs.includes(id) ? 1 : 0.5} strokeWidth="1.4" fill="none" vectorEffect="non-scaling-stroke" />;
            })}
          </svg>
          <div className="acc-noeud" style={{ left: "50%", top: "52%" }}><LogoPC taille={46} /><span className="text-[11px] text-muted-foreground">PC</span></div>
          {ids.map((id, i) => {
            const [x, y] = places[i];
            const x0 = tacheDe(id);
            return (
              <div key={id}>
                <div className={`acc-noeud ${actifs.includes(id) ? "actif" : ""}`} style={{ left: `${x}%`, top: `${y}%` }}>
                  <LogoAppareil famille={appareils[id]?.fiche?.famille} taille={46} />
                  <span className="text-[11px] text-muted-foreground">{appareils[id]?.nom ?? id}</span>
                </div>
                {x0 && <span className="acc-etiquette" style={{ left: `${(50 + x) / 2}%`, top: `${(52 + y) / 2}%` }}>
                  {x0.progression > 0 ? `${Math.round(x0.progression * 100)} %` : libelleTache(x0)}
                </span>}
              </div>
            );
          })}
        </div>
      )}
      {taches.length === 0 && (
        <div className="flex items-center gap-3 px-4 py-3.5 text-[13px] text-muted-foreground">
          <span className="size-1.5 rounded-full bg-zinc-400" />
          {fr("Rien ne tourne pour l'instant. Une discussion, un test ou un envoi de modèle apparaîtra ici.", "Nothing running. A chat, a test or a model transfer will show up here.")}
        </div>
      )}
      {taches.map((x) => {
        const noms = [x.appareil, ...((x.parametres as any)?.reglages?.aides ?? [])].map((i: string) => i && appareils[i]?.nom).filter(Boolean).join(" + ");
        return (
          <div key={x.id} className="grid grid-cols-[30px_1fr_auto] items-center gap-3 border-t-[0.5px] border-border px-4 py-3 first:border-t-0">
            <LogoActivite type={activiteDe(x)} />
            <a href={lienTache(x)} onClick={(e) => lien(e, lienTache(x))} className="min-w-0">
              <div className="flex items-center gap-2 text-[13.5px] font-medium">
                {libelleTache(x)}
                {noms && <span className="rounded-md bg-accent px-1.5 py-px text-[11px] font-normal text-muted-foreground">{noms}</span>}
              </div>
              <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
                {[nomModele(x.modele), typeof x.message === "string" ? x.message : null].filter(Boolean).join(" · ")}
              </div>
              {x.progression > 0 && (
                <div className="mt-1.5 h-1 w-48 overflow-hidden rounded-full bg-accent">
                  <div className="h-full rounded-full bg-foreground" style={{ width: `${Math.max(3, x.progression * 100)}%` }} />
                </div>
              )}
            </a>
            <div className="flex items-center gap-2.5 text-[12px] text-muted-foreground tabular-nums">
              {x.progression > 0 && <span>{Math.round(x.progression * 100)} %</span>}
              <button type="button" className="h-7 rounded-lg border-[0.5px] border-border px-2.5 text-[12px] text-foreground hover:bg-accent"
                onClick={() => api(`/api/taches/${x.id}/annuler`, { corps: {} }).catch((e) => toast(e.message, "erreur"))}>
                {x.type === "discussion" ? fr("Arrêter", "Stop") : fr("Annuler", "Cancel")}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function Tuile({ href, logo, nom, detail, point, pale, auClic }: { auClic?: () => void; href: string; logo: React.ReactNode; nom: string; detail: string; point?: "ok" | "occupe" | "hors"; pale?: boolean }) {
  return (
    <a href={href} onClick={(e) => { if (auClic) { e.preventDefault(); auClic(); } else lien(e, href); }}
      className={`flex flex-col items-center gap-2 rounded-2xl px-1 py-2 text-center transition-transform duration-200 hover:scale-105 active:scale-95 ${pale ? "opacity-55" : ""}`}>
      <span className="relative">
        {logo}
        {point && <span className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-[2.5px] border-[var(--ground)] ${point === "ok" ? "bg-green-500" : point === "occupe" ? "bg-amber-500" : "bg-zinc-300"}`} />}
      </span>
      <span className="w-full truncate text-[13px] leading-[18px]">{nom}</span>
      <span className="-mt-1.5 w-full truncate text-[11.5px] text-muted-foreground">{detail || " "}</span>
    </a>
  );
}

export function Accueil() {
  // le moteur d'inférence de ce PC, s'il est joint comme connexion (API)
  const cePc = useConnexions().find((c) => /\/\/(127\.|localhost)/.test(c.url));
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const stock = useEtat((e) => e.stock);
  const [discussions, setDiscussions] = useState<any[] | null>(null);
  const [groupes, setGroupes] = useState<any[]>([]);
  const [temporaire, setTemporaire] = useState(false);
  useEffect(() => {
    api<any[]>("/api/discussions").then(setDiscussions, () => setDiscussions([]));
    api<any[]>("/api/groupes").then(setGroupes, () => {});
  }, []);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve")
    .sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const enLigne = approuves.filter((a) => a.en_ligne).length;
  const enCours = Object.values(taches).filter((x) => x.etat === "en_cours").sort((a, b) => b.cree - a.cree);
  const textes = stock.filter((m) => (estLLM(m) && m.categorie !== "embeddings") || m.categorie === "generation");

  // tant qu'il manque un appareil, un modèle ou une première discussion : la prochaine étape
  const etapes = [
    { nom: t("Ajouter un appareil"), href: "/appareils?ajouter=1", fait: approuves.length > 0 },
    { nom: t("Choisir un modèle"), href: "/modeles/rechercher", fait: textes.length > 0 },
  ];
  const suivante = etapes.find((e) => !e.fait);

  // récent : discussions et tâches finies, mêlées, groupées par jour
  const recents = [
    ...(discussions ?? []).map((d) => ({ cle: `d${d.id}`, ts: d.modifie, type: "discussion" as Activite, titre: d.titre || t("Nouvelle discussion"),
      detail: [nomModele(d.modele), appareils[d.appareil]?.nom].filter(Boolean).join(" · "), href: `/discuter/${d.id}` })),
    ...Object.values(taches).filter((x) => x.etat !== "en_cours" && x.type !== "discussion").map((x) => ({
      cle: `t${x.id}`, ts: x.fini ?? x.cree, type: (x.etat === "erreur" ? "erreur" : x.etat === "termine" ? "ok" : activiteDe(x)) as Activite,
      titre: libelleTache(x) + (x.etat === "annule" ? ` · ${t("Annulé")}` : ""),
      detail: [appareils[x.appareil ?? ""]?.nom, nomModele(x.modele), x.etat === "erreur" && typeof x.message === "string" ? x.message : null].filter(Boolean).join(" · "),
      href: lienTache(x) })),
  ].sort((a, b) => b.ts - a.ts).slice(0, 6);

  const detailEdge = (a: Appareil) => {
    if (!a.en_ligne) return fr("Hors ligne", "Offline");
    const temp = a.mesure?.temp_c != null ? ` · ${Math.round(a.mesure.temp_c)} °C` : "";
    if (a.activite) return `${a.activite.libelle}${temp}`;
    return `${a.moteur?.modele ? nomModele(a.moteur.modele) : fr("Libre", "Idle")}${temp}`;
  };

  return (
    <div className="relative h-full overflow-auto">
      {/* coins, comme Open WebUI : discussion temporaire et écran partagé */}
      <div className="absolute top-2.5 right-3 z-20 flex gap-1">
        <button type="button" aria-pressed={temporaire} onClick={() => setTemporaire(!temporaire)}
          title={fr("Discussion temporaire : elle n'apparaît pas dans l'historique", "Temporary chat: not saved in history")}
          className={`grid size-[34px] place-items-center rounded-full ${temporaire ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
          <MessageCircleDashed size={18} strokeWidth={1.75} />
        </button>
        {!volet && (
          <button type="button" onClick={() => partager("/discuter")} title={fr("Écran partagé : nouvelle discussion à droite", "Split view: new chat on the right")}
            className="grid size-[34px] place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground">
            <Columns2 size={18} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="mx-auto w-full max-w-[780px] px-6 pt-[9vh] pb-12">
        <h1 style={{ margin: 0 }} className="text-center text-[28px] font-semibold">{temporaire ? fr("Discussion temporaire", "Temporary chat") : salutation()}</h1>
        <p style={{ margin: "6px 0 24px" }} className="text-center text-[14px] text-muted-foreground">
          {temporaire ? fr("Elle n'apparaîtra pas dans l'historique et sera supprimée quand vous la quitterez.", "It won't be saved and is deleted when you leave it.") : enCours.length > 0
            ? fr(`${enCours.length} tâche${enCours.length > 1 ? "s" : ""} en cours · ${enLigne} edge${enLigne > 1 ? "s" : ""} en ligne`, `${enCours.length} running · ${enLigne} online`)
            : fr(`${enLigne} edge${enLigne > 1 ? "s" : ""} en ligne sur ${approuves.length}`, `${enLigne} of ${approuves.length} edges online`)}
        </p>

        {suivante ? (
          <ol className="demarrage">
            {etapes.map((e, i) => (
              <li key={e.href}>
                {e === suivante ? (
                  <a className="btn principal" href={e.href} onClick={(ev) => lien(ev, e.href)}>{i + 1}. {e.nom}</a>
                ) : (
                  <span className="faible">{e.fait ? <Check size={14} /> : `${i + 1}.`} {e.nom}</span>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <Saisie approuves={approuves} groupes={groupes} temporaire={temporaire} />
        )}

        {enCours.length > 0 && (
          <>
            <h2 style={{ margin: "40px 0 10px" }} className="flex items-center gap-1.5 px-1 text-[14px] font-medium text-muted-foreground">
              {fr("En cours", "Running")} <span className="text-[12px] text-foreground-tertiary tabular-nums">{enCours.length}</span>
            </h2>
            <EnCours taches={enCours} appareils={appareils} approuves={approuves} />
          </>
        )}

        <h2 style={{ margin: "40px 0 10px" }} className="flex items-center gap-1.5 px-1 text-[14px] font-medium text-muted-foreground">
          {fr("Appareils", "Devices")} <span className="text-[12px] text-foreground-tertiary tabular-nums">{approuves.length}</span>
          <a className="ml-auto text-[12.5px] font-normal text-foreground-tertiary hover:text-foreground" href="/appareils" onClick={(e) => lien(e, "/appareils")}>{fr("Gérer", "Manage")}</a>
        </h2>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
          {approuves.map((a) => (
            <Tuile key={a.id} href={`/appareils/${a.id}`} logo={<LogoAppareil famille={a.fiche?.famille} />} nom={a.nom} detail={detailEdge(a)}
              point={!a.en_ligne ? "hors" : a.activite ? "occupe" : "ok"} pale={!a.en_ligne} />
          ))}
          {groupes.map((g) => {
            const actifs = g.membres.filter((id: string) => appareils[id]?.en_ligne).length;
            return <Tuile key={g.id} href={`/appareils?groupe=${g.id}`} logo={<LogoGroupe />} nom={g.nom}
              detail={fr(`${g.membres.length} edges`, `${g.membres.length} edges`)} point={actifs ? "ok" : "hors"} pale={!actifs} />;
          })}
          <Tuile href="#" auClic={() => ouvrirConnexion(cePc?.id ?? "ajouter")} logo={<LogoPC />} nom={fr("Ce PC", "This PC")} detail={cePc ? `API · ${cePc.infos.moteur}` : fr("Passerelle", "Gateway")} point="ok" />
          <Tuile href="/appareils?ajouter=1" logo={<LogoActivite type="ajouter" taille={56} className="logo-appareil" />} nom={fr("Ajouter", "Add")} detail="" />
        </div>

        {recents.length > 0 && (
          <>
            <h2 style={{ margin: "40px 0 4px" }} className="flex items-center px-1 text-[14px] font-medium text-muted-foreground">
              {fr("Récent", "Recent")}
              <a className="ml-auto text-[12.5px] font-normal text-foreground-tertiary hover:text-foreground" href="/discuter" onClick={(e) => lien(e, "/discuter")}>{fr("Tout voir", "See all")}</a>
            </h2>
            {recents.map((r, i) => (
              <div key={r.cle}>
                {(i === 0 || jour(recents[i - 1].ts) !== jour(r.ts)) && <div className="px-1 pt-3.5 pb-1 text-[12px] text-foreground-tertiary">{jour(r.ts)}</div>}
                <a href={r.href} onClick={(e) => lien(e, r.href)} className="flex items-center gap-3 border-b-[0.5px] border-border px-1 py-2.5 last:border-b-0 hover:bg-accent/40">
                  <LogoActivite type={r.type} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px]">{r.titre}</span>
                    {r.detail && <span className="block truncate text-[12px] text-muted-foreground">{r.detail}</span>}
                  </span>
                  <span className="text-[12px] text-foreground-tertiary tabular-nums">{heure(r.ts)}</span>
                </a>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
