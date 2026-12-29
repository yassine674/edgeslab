import { LogoAppareil, LogoMoteur } from "../components/Logos";
import { grouperParMachine, libelleMoteur, machineConnexion, MarqueConnexion, nomConnexion, ouvrirConnexion, useConnexions, type Connexion } from "../components/Connexions";
import { LogoDepot } from "../components/LogoDepot";
import { ouvrirOnglet } from "../components/Onglets";
import { ArrowUp, Check, ChevronDown, Copy, Layers, MessageCircleDashed, PanelRightClose, PanelRightOpen, Plus, Ellipsis, Pencil, RefreshCw, Search, Shuffle, Sparkles, Square, SquarePen, ThumbsDown, ThumbsUp, Trash2, WandSparkles, X, Zap, Download, SquareArrowOutUpRight, SlidersHorizontal } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, estLLM, suivreTache, toast, useEtat, useSeries } from "../api";
import { ModeleQuiTient } from "../components/commun";
import { Techniques } from "../components/Techniques";
import { DepannageDialogue } from "../components/Depannage";
import { Dictee } from "../components/Dictee";
import { ChoixConnaissances, Sources } from "../components/Connaissances";
import { langueActuelle, t, useLangue } from "../i18n";
import { attente, depuis, duree, entier, lien, naviguer, nombre, nomModele, octets, sourcePuissance, useRoute } from "../outils";
import { Trace } from "../components/graphiques";
import { DebitEnvoi } from "../components/DebitEnvoi";
import { IconeEdge, IconeGroupe } from "../components/IconeEdge";
import { NoteGroupe, RepartitionCouches, TropGros } from "../components/AideModele";
const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

const ETAPES: Record<string, string> = {
  envoi: "Envoi du modèle",
  moteur: "Préparation du moteur",
  repartition: "Démarrage des appareils aides",
  chargement: "Chargement du modèle",
  documents: "Recherche dans les documents",
  generation: "Génération",
};

// liste des discussions (volet de gauche), commune à une discussion ouverte et à la création
function ListeDiscussions({ actif, liste }: { actif?: string; liste: any[] }) {
  const appareils = useEtat((e) => e.appareils);
  const [retirees, setRetirees] = useState<Set<string>>(new Set());
  const [titres, setTitres] = useState<Record<string, string>>({});
  async function renommer(x: any, titre: string) {
    if (!titre.trim() || titre === x.titre) return;
    try {
      await api(`/api/discussions/${x.id}`, { methode: "PATCH", corps: { titre: titre.trim() } });
      setTitres((t0) => ({ ...t0, [x.id]: titre.trim() }));
    } catch (err: any) {
      toast(err.message, "erreur");
    }
  }
  async function supprimer(e: React.MouseEvent | null, x: any) {
    e?.preventDefault();
    e?.stopPropagation();
    try {
      await api(`/api/discussions/${x.id}`, { methode: "DELETE" });
      setRetirees((r) => new Set([...r, x.id]));
      toast(fr("Discussion supprimée", "Chat deleted"));
      if (x.id === actif) naviguer("/discuter");
    } catch (err: any) {
      toast(err.message, "erreur");
    }
  }
  const [recherche, setRecherche] = useState<string | null>(null);
  const icone = "flex size-8 items-center justify-center rounded-lg text-foreground-secondary hover:bg-accent hover:text-foreground";
  const visibles = liste.filter((x) => !retirees.has(x.id) && (!recherche || (titres[x.id] ?? x.titre ?? "").toLowerCase().includes(recherche.toLowerCase())));
  // rangées par date, comme Open WebUI : aujourd'hui, hier, 7 derniers jours, 30 derniers jours, plus ancien
  const debut = new Date().setHours(0, 0, 0, 0) / 1000;
  const periode = (t0: number) => t0 >= debut ? fr("Aujourd'hui", "Today") : t0 >= debut - 86400 ? fr("Hier", "Yesterday")
    : t0 >= debut - 7 * 86400 ? fr("7 derniers jours", "Previous 7 days") : t0 >= debut - 30 * 86400 ? fr("30 derniers jours", "Previous 30 days") : fr("Plus ancien", "Older");
  let derniere = "";
  return (
    <nav className="liste-discussions flex w-[250px] shrink-0 flex-col overflow-auto border-r-[0.5px] border-border px-2 pt-2" aria-label={t("Discussions")}>
      <div className="flex h-10 shrink-0 items-center gap-0.5 pr-0.5 pl-2.5">
        <span className="flex-1 text-sm font-semibold">{t("Discussions")}</span>
        <button type="button" className={`${icone} ${recherche !== null ? "bg-accent" : ""}`} title={fr("Rechercher", "Search")} aria-label={fr("Rechercher", "Search")} onClick={() => setRecherche(recherche === null ? "" : null)}>
          <Search size={17} strokeWidth={1.7} />
        </button>
        <a className={icone} href="/discuter" title={t("Nouvelle discussion")} aria-label={t("Nouvelle discussion")} onClick={(e) => lien(e, "/discuter")}>
          <SquarePen size={17} strokeWidth={1.7} />
        </a>
      </div>
      {recherche !== null && (
        <input autoFocus value={recherche} onChange={(e) => setRecherche(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRecherche(null)}
          placeholder={fr("Rechercher une discussion", "Search chats")} className="mx-1 mt-1 mb-1 h-8 shrink-0 rounded-lg bg-accent/60 px-2.5 text-[13px] outline-none placeholder:text-muted-foreground" />
      )}
      {visibles.map((x) => {
        const p = periode(x.modifie);
        const titre = p !== derniere ? (derniere = p) : null;
        return (
          <div key={x.id} className="contents">
            {titre && <div className="shrink-0 px-2.5 pt-3 pb-1 text-[11.5px] text-muted-foreground">{titre}</div>}
            <LigneDiscussion x={{ ...x, titre: titres[x.id] ?? x.titre }} actif={x.id === actif} detail={`${appareils[x.appareil]?.nom ?? "–"} · ${nomModele(x.modele)} · ${depuis(x.modifie)}`}
              supprimer={(e) => supprimer(e, x)} renommer={(titre) => renommer(x, titre)} />
          </div>
        );
      })}
      {recherche && !visibles.length && <p className="px-2.5 pt-2 text-[12.5px] text-muted-foreground">{fr("Aucune discussion ne correspond.", "No chat matches.")}</p>}
    </nav>
  );
}

// Une discussion de l'historique : « ⋯ » au survol (ou clic droit) ouvre Nouvel onglet / Renommer / Supprimer
function LigneDiscussion({ x, actif, detail, supprimer, renommer }: { x: any; actif: boolean; detail: string; supprimer: (e: React.MouseEvent | null) => void; renommer: (t: string) => void }) {
  const [menu, setMenu] = useState(false);
  const [edition, setEdition] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  useEffect(() => {
    if (!menu) return;
    const fermer = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", fermer);
    return () => document.removeEventListener("mousedown", fermer);
  }, [menu]);
  const titre = x.titre || t("Nouvelle discussion");
  if (edition)
    return (
      <input autoFocus defaultValue={titre} aria-label={fr("Nouveau titre", "New title")}
        className="h-8 shrink-0 rounded-lg bg-background px-2.5 text-[13px] outline-none ring-1 ring-border"
        onBlur={(e) => { renommer(e.target.value); setEdition(false); }}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEdition(false); }} />
    );
  const item = "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-accent";
  return (
    <div ref={ref} className="relative shrink-0">
      <a href={`/discuter/${x.id}`} aria-current={actif ? "page" : undefined} onClick={(e) => lien(e, `/discuter/${x.id}`)} title={detail}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}
        className={`group flex h-8 items-center gap-1 rounded-lg pr-1 pl-2.5 text-[13px] ${actif || menu ? "bg-accent text-foreground" : "text-foreground-secondary hover:bg-accent/60"}`}>
        <span className="flex-1 truncate">{titre}</span>
        <button type="button" aria-label={fr("Options", "Options")} aria-expanded={menu}
          className={`size-6 items-center justify-center rounded-md text-muted-foreground hover:text-foreground ${menu ? "flex" : "hidden group-hover:flex"}`}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setMenu(!menu); }}>
          <Ellipsis size={15} />
        </button>
      </a>
      {menu && (
        <div role="menu" className="absolute top-9 right-0 z-30 w-40 rounded-lg border-[0.5px] border-border bg-popover p-1 shadow-lg">
          <button role="menuitem" className={item} onClick={() => { setMenu(false); ouvrirOnglet(`/discuter/${x.id}`); }}><SquareArrowOutUpRight size={14} /> {fr("Nouvel onglet", "New tab")}</button>
          <button role="menuitem" className={item} onClick={() => { setMenu(false); setEdition(true); }}><Pencil size={14} /> {fr("Renommer", "Rename")}</button>
          <button role="menuitem" className={`${item} text-destructive`} onClick={() => { setMenu(false); supprimer(null); }}><Trash2 size={14} /> {fr("Supprimer", "Delete")}</button>
        </div>
      )}
    </div>
  );
}

// petit menu déroulant commun : se ferme au clic dehors ou avec Échap
export function useMenu() {
  const [ouvert, setOuvert] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOuvert(false); };
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", fermer);
    document.addEventListener("keydown", echap);
    return () => { document.removeEventListener("mousedown", fermer); document.removeEventListener("keydown", echap); };
  }, [ouvert]);
  // place du menu : du côté où il y a le plus de place, jamais coupé (au pire, il défile)
  const [place, setPlace] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!ouvert || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const dessus = r.top - 12, dessous = innerHeight - r.bottom - 12;
    const bas = dessous >= 360 || dessous >= dessus;
    setPlace(bas ? { top: "100%", bottom: "auto", marginTop: 6, maxHeight: Math.max(160, dessous) } : { bottom: "100%", top: "auto", marginBottom: 6, maxHeight: Math.max(160, dessus) });
  }, [ouvert]);
  return { ouvert, setOuvert, ref, place };
}


// Choix du modèle (en-tête) : ceux déjà sur l'edge d'abord, puis ceux du PC ; à droite, chargé / vitesse / ne tient pas
export function MenuModeles({ modeles, valeur, onChange, compat, reseau = [], petit = false }: { modeles: any[]; valeur: string; onChange: (v: string) => void; compat: Record<string, any> | null; edge?: string; reseau?: any[]; petit?: boolean }) {
  const { ouvert, setOuvert, ref, place } = useMenu();
  const [filtre, setFiltre] = useState("");
  const cnxs = useConnexions();
  // « Ce PC · Ollama » plutôt que le nom de la connexion : la machine une fois, le moteur ensuite
  const source = (m: any) => { const c = cnxs.find((x) => x.id === m.connexion); return c ? `${machineConnexion(c).nom} · ${libelleMoteur(c)}` : m.connexion_nom; };
  // modèles servis par une connexion (moteur joint par son adresse) : valeur « cnx:<connexion>|<modèle> »
  const cleReseau = (m: any) => `cnx:${m.connexion}|${m.id}`;
  const reseauChoisi = reseau.find((m) => cleReseau(m) === valeur);
  const choisi = modeles.find((m) => m.id === valeur) ?? (reseauChoisi ? { id: reseauChoisi.nom, format: reseauChoisi.quant } : undefined);
  const reseauVisible = reseau.filter((m) => !m.hors_ligne && (!filtre || m.nom.toLowerCase().includes(filtre.toLowerCase())));
  const visibles = modeles.filter((m) => !filtre || m.id.toLowerCase().includes(filtre.toLowerCase()));
  const surEdge = visibles.filter((m) => compat?.[m.id]?.sur_edge || compat?.[m.id]?.charge);
  const surPc = visibles.filter((m) => !surEdge.includes(m));
  const ligne = (m: any) => {
    const c = compat?.[m.id];
    const nom = nomModele(m.id);
    return (
      <button key={m.id} type="button" role="option" aria-selected={m.id === valeur} onClick={() => { onChange(m.id); setOuvert(false); setFiltre(""); }}
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left ${m.id === valeur ? "bg-accent" : "hover:bg-accent/60"}`}>
        <LogoDepot depot={m.depot ?? m.id} taille={26} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium">{nom}{m.format && !nom.includes(m.format) && <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">{m.format}</span>}</span>
          <span className="block truncate text-[11.5px] text-muted-foreground">{m.depot?.split("/")[0]} · {octets(m.taille_octets)}</span>
        </span>
        {!c ? null : c.charge ? <span className="rounded-full bg-green-500/12 px-2 py-px text-[11px] text-green-700 dark:text-green-400">{fr("chargé", "loaded")}</span>
          : !c.tient ? <span className="text-[11.5px] text-destructive">{fr("ne tient pas", "does not fit")}</span>
          : c.vitesse ? <span className="text-[12px] text-muted-foreground" title={c.mesuree ? fr("mesuré", "measured") : fr("estimé", "estimated")}>{c.mesuree ? "" : "≈ "}{nombre(c.vitesse, 1)} t/s</span> : null}
        <span className="w-4 shrink-0">{m.id === valeur && <Check size={15} />}</span>
      </button>
    );
  };
  return (
    <div ref={ref} className="relative">
      <button type="button" className={`flex items-center gap-1.5 hover:bg-accent ${petit ? "h-8 rounded-full px-2.5 text-[13px]" : "h-9 rounded-lg px-2.5 text-[16px] font-medium"}`} aria-haspopup="listbox" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <span>{choisi ? nomModele(choisi.id) : fr("Choisir un modèle", "Pick a model")}</span>
        {choisi?.format && !nomModele(choisi.id).includes(choisi.format) && <span className="text-[14px] font-normal text-muted-foreground">{choisi.format}</span>}
        <ChevronDown size={16} className="text-muted-foreground" />
      </button>
      {ouvert && (
        <div role="listbox" style={place} className="absolute left-0 z-40 flex w-[440px] flex-col rounded-xl border-[0.5px] border-border bg-popover p-1.5 shadow-xl">
          <label className="mb-1 flex shrink-0 items-center gap-2 border-b-[0.5px] border-border px-2.5 pt-1 pb-2.5 text-muted-foreground">
            <Search size={16} strokeWidth={1.7} />
            <input autoFocus value={filtre} onChange={(e) => setFiltre(e.target.value)} placeholder={fr("Chercher un modèle", "Search a model")}
              style={{ outline: "none", border: 0, boxShadow: "none" }} className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground" />
          </label>
          <div className="min-h-0 overflow-auto">
            {/* une seule liste : l'état sur l'appareil choisi (chargé, vitesse, ne tient pas) est dit sur chaque ligne */}
            {surEdge.length + surPc.length > 0 && <><div className="px-2.5 pt-1.5 pb-1 text-[11.5px] text-muted-foreground">{fr("Mes modèles", "My models")}</div>{[...surEdge, ...surPc].map(ligne)}</>}
            {reseauVisible.length > 0 && <><div className="px-2.5 pt-2 pb-1 text-[11.5px] text-muted-foreground">{fr("Sur le réseau", "On the network")}</div>{reseauVisible.map((m) => (
              <button key={cleReseau(m)} type="button" role="option" aria-selected={cleReseau(m) === valeur} onClick={() => { onChange(cleReseau(m)); setOuvert(false); setFiltre(""); }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left ${cleReseau(m) === valeur ? "bg-accent" : "hover:bg-accent/60"}`}>
                <LogoDepot depot={m.id} editeur={m.editeur ?? undefined} taille={26} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">{m.nom}{m.quant && <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">{m.quant}</span>}</span>
                  <span className="block truncate text-[11.5px] text-muted-foreground">{source(m)}{m.taille ? ` · ${octets(m.taille)}` : ""}</span>
                </span>
                <span className="w-4 shrink-0">{cleReseau(m) === valeur && <Check size={15} />}</span>
              </button>))}</>}
            {!visibles.length && !reseauVisible.length && <p className="px-2.5 py-2 text-[12.5px] text-muted-foreground">{fr("Aucun modèle téléchargé ne correspond.", "No downloaded model matches.")}</p>}
          </div>
          <a href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")} className="mt-1 flex shrink-0 items-center gap-2 rounded-lg border-t-[0.5px] border-border px-2.5 pt-2.5 pb-1.5 text-[13px] text-foreground-secondary hover:text-foreground hover:no-underline">
            <Download size={16} strokeWidth={1.7} />{fr("Chercher d'autres modèles", "Find more models")}
          </a>
        </div>
      )}
    </div>
  );
}

// Choix de l'edge ou du groupe (barre de saisie) : état de chaque edge pour le modèle choisi
export function MenuAppareils({ appareils, groupes, valeur, onChange, modele, compat }: { appareils: any[]; groupes: any[]; valeur: string; onChange: (v: string) => void; modele: string; compat: Record<string, any> | null }) {
  const { ouvert, setOuvert, ref, place } = useMenu();
  const connexions = useConnexions().filter((c) => c.actif);
  const cnx = nomConnexion(connexions, valeur);
  // à l'ouverture : si le modèle tient sur chaque edge en ligne, et à quelle vitesse (même calcul que /api/stock/compat)
  const [compats, setCompats] = useState<Record<string, Record<string, any>>>({});
  useEffect(() => {
    if (!ouvert || !modele || modele.startsWith("cnx:")) return;
    for (const x of appareils.filter((y) => y.en_ligne))
      api<Record<string, any>>(`/api/stock/compat?appareil=${encodeURIComponent(x.id)}`).then((c) => setCompats((v) => ({ ...v, [x.id]: c })), () => {});
  }, [ouvert, modele]);
  const groupe = valeur.startsWith("groupe:") ? groupes.find((g) => g.id === valeur.slice(7)) : null;
  const a = appareils.find((x) => x.id === valeur);
  const prefixe = modele.replace("/", "--").replace(":", "--");
  const etat = (x: any) => {
    if (!x.en_ligne) return { ok: false, texte: t("Hors connexion") };
    if (x.moteur?.etat === "pret" && x.moteur.modele === modele) return { ok: true, texte: fr("modèle chargé", "model loaded") };
    const libre = x.mesure?.ram_disponible;
    const present = (x.modeles_locaux ?? []).some((m: any) => m.chemin?.startsWith(prefixe));
    return { ok: true, texte: `${present ? fr("modèle présent", "model on the edge") : fr("modèle à envoyer", "model to send")}${libre ? ` · ${octets(libre)} ${fr("libres", "free")}` : ""}` };
  };
  const ligne = (v: string, icone: ReactNode, nom: string, sous: string, ok: boolean, enLigne: boolean) => (
    <button key={v} type="button" role="option" aria-selected={valeur === v} onClick={() => { onChange(v); setOuvert(false); }}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left ${valeur === v ? "bg-accent" : "hover:bg-accent/60"}`}>
      <span className="text-foreground-secondary">{icone}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[13.5px]">{nom}<span className={`size-1.5 rounded-full ${enLigne ? "bg-green-500" : "bg-foreground-tertiary/50"}`} /></span>
        <span className={`block truncate text-[11.5px] ${ok ? "text-muted-foreground" : "text-destructive"}`}>{sous}</span>
      </span>
      <span className="w-4 shrink-0">{valeur === v && <Check size={15} />}</span>
    </button>
  );
  const enLigne = groupe ? groupe.membres_detail?.some((m: any) => m.en_ligne) : !!a?.en_ligne;
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="listbox" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)} className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] hover:bg-accent">
        {cnx ? <MarqueConnexion genre={cnx.genre} /> : groupe ? <IconeGroupe taille={16} className="text-foreground-secondary" /> : a ? <LogoAppareil famille={a.fiche?.famille} taille={20} /> : <IconeEdge taille={16} className="text-foreground-secondary" />}
        <span>{cnx ? `${machineConnexion(cnx).nom} · ${libelleMoteur(cnx)}` : groupe?.nom ?? a?.nom ?? fr("Choisir un appareil", "Pick a device")}</span>
        {!cnx && <span className={`size-1.5 rounded-full ${enLigne ? "bg-green-500" : "bg-foreground-tertiary/50"}`} />}
        <ChevronDown size={14} className="text-muted-foreground" />
      </button>
      {ouvert && (
        <div role="listbox" style={place} className="absolute left-0 z-40 w-[320px] overflow-auto rounded-xl border-[0.5px] border-border bg-popover p-1.5 shadow-xl">
          <div className="px-2.5 pt-1 pb-1 text-[11.5px] text-muted-foreground">{fr("Edges", "Edges")}</div>
          {appareils.map((x) => {
            const e = etat(x);
            const c = compats[x.id]?.[modele] ?? (x.id === a?.id ? compat?.[modele] : null);
            const texte = c && !c.tient && x.en_ligne ? fr("le modèle ne tient pas dans sa mémoire", "the model does not fit in its memory")
              : c?.tient && x.en_ligne && !c.charge && c.vitesse ? `${e.texte} · ${c.mesuree ? "" : "≈ "}${nombre(c.vitesse, 1)} t/s` : e.texte;
            return ligne(x.id, <LogoAppareil famille={x.fiche?.famille} taille={26} />, x.nom, texte, e.ok && !(c && !c.tient), !!x.en_ligne);
          })}
          {groupes.length > 0 && <div className="mx-2 my-1 h-px bg-border" />}
          {groupes.length > 0 && <div className="px-2.5 pt-1 pb-1 text-[11.5px] text-muted-foreground">{fr("Groupes", "Groups")}</div>}
          {groupes.map((g) => ligne(`groupe:${g.id}`, <IconeGroupe taille={16} />, g.nom, `${g.membres.length} edges · ${fr("Auto, découpage ou load balancing", "Auto, split or load balancing")}`, true, (g.membres_detail ?? []).some((m: any) => m.en_ligne) || g.membres.some((id: string) => appareils.find((x) => x.id === id)?.en_ligne)))}
          {connexions.length > 0 && <div className="mx-2 my-1 h-px bg-border" />}
          {connexions.length > 0 && <div className="px-2.5 pt-1 pb-1 text-[11.5px] text-muted-foreground">API</div>}
          {grouperParMachine(connexions).map((g) => {
            // une machine, une ligne ; le clic prend le moteur le plus rapide mesuré (ou garde celui déjà choisi)
            const choisie = g.connexions.find((c) => valeur === `cnx:${c.id}`);
            const rapide = [...g.connexions].sort((x, y) => (y.ecriture ?? 0) - (x.ecriture ?? 0))[0];
            const cible = choisie ?? rapide;
            const nbModeles = new Set(g.connexions.flatMap((c) => c.infos.modeles.filter((m) => !c.masques.includes(m.id)).map((m) => m.nom))).size;
            return (
              <div key={g.cle}>
                <button type="button" role="option" aria-selected={!!choisie} onClick={() => { onChange(`cnx:${cible.id}`); setOuvert(false); }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left ${choisie ? "bg-accent" : "hover:bg-accent/60"}`}>
                  <MarqueConnexion genre={g.connexions[0].genre} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px]">{g.nom}</span>
                    <span className="block truncate text-[11.5px] text-muted-foreground">
                      {g.connexions.length > 1 ? `${g.connexions.length} ${fr("moteurs", "engines")} · ` : `${libelleMoteur(g.connexions[0])} · `}{nbModeles} {fr("modèles", "models")}
                    </span>
                  </span>
                  <span className="w-4 shrink-0">{choisie && <Check size={15} />}</span>
                </button>
                {g.connexions.length > 1 && (
                  <div className="flex flex-wrap gap-1 pt-0.5 pb-1.5 pl-[46px] pr-2">
                    {g.connexions.map((c) => (
                      <button key={c.id} type="button" title={c.nom} onClick={() => { onChange(`cnx:${c.id}`); setOuvert(false); }}
                        className={`flex h-6 items-center gap-1.5 rounded-full border-[0.5px] pl-1 pr-2 text-[11.5px] ${valeur === `cnx:${c.id}` ? "border-foreground/30 bg-accent text-foreground" : "border-border text-muted-foreground hover:bg-accent/60"}`}>
                        <LogoMoteur moteur={c.infos.moteur} taille={16} />
                        {libelleMoteur(c)}{c.ecriture ? <span className="tabular-nums">· {nombre(c.ecriture, 0)} t/s</span> : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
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
  // modèle trop gros pour cet edge : découpage prévu entre les edges en ligne, choisis par EdgesLab
  const [decoupeAuto, setDecoupeAuto] = useState<{ ids: string[] | null; seul?: boolean; noms: string[]; couches: number[] | null; tokens_s: number | null; regle?: string | null } | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const [texte, setTexte] = useState("");
  const [temporaire, setTemporaire] = useState(false);
  const [collections, setCollections] = useState<string[]>([]);    // documents consultés (RAG), menu +
  const { ouvert: plus, setOuvert: setPlus, ref: refPlus } = useMenu();
  const [compat, setCompat] = useState<Record<string, any> | null>(null);
  const [groupes, setGroupes] = useState<any[]>([]);
  const [reseau, setReseau] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/api/connexions/modeles").then(setReseau, () => {}); }, []);
  const cnxsN = useConnexions();
  const cnx = modele.startsWith("cnx:") ? { connexion: modele.slice(4).split("|")[0], id: modele.slice(4).split("|").slice(1).join("|") } : null;
  // choisir une connexion comme appareil prend son premier modèle ; choisir un modèle du réseau prend sa connexion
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
  useEffect(() => { if (cnx && appareil !== `cnx:${cnx.connexion}`) setAppareil(`cnx:${cnx.connexion}`); }, [modele]);
  // « groupe:ID » = un groupe d'edges : un seul appareil, le modèle découpé entre eux (ou, au choix, les requêtes réparties)
  const groupe = appareil.startsWith("groupe:") ? groupes.find((g) => g.id === appareil.slice(7)) : null;
  const cible = groupe ? groupe.membres[0] ?? "" : appareil;
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const choisi = stock.find((m) => m.id === modele);
  const [modeGroupe, setModeGroupe] = useState<"auto" | "decouper" | "repartir">("auto");
  const [bilan, setBilan] = useState<any>(null);
  const [autoGroupe, setAutoGroupe] = useState<any>(null);
  const [membresG, setMembresG] = useState<any[] | null>(null);
  // trop gros pour la mémoire : l'utilisateur accepte (ou non) que les poids soient lus sur le disque
  const [streaming, setStreaming] = useState(false);
  // techniques : décodage spéculatif (brouillon du modèle), couches choisies à la main dans un groupe
  const [speculatif, setSpeculatif] = useState(false);
  const [brouillonOk, setBrouillonOk] = useState(true);
  const [couches, setCouches] = useState<number[] | null>(null);
  useEffect(() => { setStreaming(false); setSpeculatif(false); setCouches(null); }, [modele, appareil]);
  const [ordre, setOrdre] = useState<string[]>([]);    // edges du plan, dans l'ordre des couches choisies
  useEffect(() => {
    if (!groupe || !choisi || choisi.categorie === "generation") { setMembresG(null); return setBilan(null); }
    let actuel = true;
    const voulues = couches && ordre.length === couches.length ? `&couches=${encodeURIComponent(JSON.stringify(Object.fromEntries(ordre.map((id, i) => [id, couches[i]]))))}` : "";
    const temps = setTimeout(() => {
      api<any>(`/api/groupes/${groupe.id}?modele=${encodeURIComponent(choisi.id)}&streaming=${streaming}${voulues}`).then((g) => {
        if (!actuel) return;
        setBilan(g.decoupage ?? null);
        setAutoGroupe(g.auto ?? null);
        setMembresG(g.membres_detail ?? null);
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
  useEffect(() => {
    setDecoupeAuto(null);
    if (!apercu || apercu.proposition || groupe || !choisi || !cible || image) return;
    api<any>(`/api/decoupage_auto?${new URLSearchParams({ appareil: cible, modele: choisi.id })}`).then(setDecoupeAuto, () => setDecoupeAuto(null));
  }, [apercu, cible, !!groupe]);

  useEffect(() => {
    setCompat(null);
    if (!cible) return;
    api<Record<string, any>>(`/api/stock/compat?appareil=${encodeURIComponent(cible)}`).then(setCompat, () => setCompat(null));
  }, [cible, stock.length]);
  const p = apercu?.proposition;
  const a = appareils[cible];
  const enLigne = groupe ? groupe.membres_detail.some((m: any) => m.en_ligne) : !!a?.en_ligne;
  const image = choisi?.categorie === "generation";
  const stSeul = !groupe && apercu && !p && !image ? apercu.streaming : null;
  const refus = !groupe && apercu && !p && !image ? apercu.refus_streaming : null;
  const stGroupe = groupe && modeGroupe === "decouper" && bilan && !bilan.ids && !image ? bilan.streaming : null;
  const auto = !groupe && !p && !streaming && (decoupeAuto?.ids || decoupeAuto?.seul) ? decoupeAuto : null;
  const tient = image || !!p || !apercu || (!!stSeul && streaming) || !!auto;
  // un edge seul répondra (réparti, ou auto sans découpage possible) : qui le peut vraiment
  const unSeul = !!groupe && !image && modeGroupe !== "decouper" && !(modeGroupe === "auto" && bilan?.ids);
  const noteGroupe = unSeul && membresG ? membresG : null;
  const groupeBloque = !!noteGroupe && !noteGroupe.some((m: any) => !m.exclu && m.en_ligne);
  const pret = cnx ? !!texte.trim() && !envoi : !!texte.trim() && !!choisi && !!appareil && enLigne && tient && (!stGroupe || streaming) && !groupeBloque && brouillonOk && !envoi;

  async function commencer() {
    if (pret && cnx) {
      setEnvoi(true);
      try {
        const d = await api<any>("/api/discussions", { corps: { appareil: `cnx:${cnx.connexion}`, modele: cnx.id, reglages: { ...(temporaire ? { temporaire: true } : {}), ...(collections.length ? { collections } : {}) } } });
        await api(`/api/discussions/${d.id}/messages`, { corps: { contenu: texte.trim() } });
        naviguer(`/discuter/${d.id}`);
      } catch (e: any) { toast(e.message, "erreur"); setEnvoi(false); }
      return;
    }
    if (!pret || !choisi) return;
    setEnvoi(true);
    try {
      const enStreaming = streaming && (groupe ? !!stGroupe || !!noteGroupe?.some((m: any) => m.disque) : !!stSeul);
      const reglages: Record<string, any> = groupe && modeGroupe !== "decouper" ? { mode_groupe: modeGroupe } : enStreaming ? { streaming: true } : {};
      if (speculatif) reglages.speculatif = true;
      if (temporaire) reglages.temporaire = true;
      if (collections.length) reglages.collections = collections;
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

  const lien_optimiser = choisi && cible && !groupe ? `/modeles/optimiser?depot=${encodeURIComponent(choisi.depot)}&appareil=${appareil}` : null;
  const icone = "flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground";
  const suggestions: [string, string][] = image
    ? [[fr("Un paysage", "A landscape"), fr("Un lac de montagne au lever du soleil, style aquarelle", "A mountain lake at sunrise, watercolor style")],
       [fr("Un objet", "An object"), fr("Une tasse de café posée sur un bureau en bois", "A coffee cup on a wooden desk")]]
    : [[fr("Expliquer un concept", "Explain a concept"), fr("Qu'est-ce que la quantification d'un modèle ?", "What is model quantization?")],
       [fr("Résumer un texte", "Summarize a text"), fr("Résume ce paragraphe en trois points :", "Summarize this paragraph in three points:")],
       [fr("Écrire du code", "Write code"), fr("Écris une fonction Python qui lit un fichier CSV", "Write a Python function that reads a CSV file")]];
  // ligne d'état sous le nom du modèle : où il tourne, s'il tient, sa vitesse
  const etat = !enLigne ? (groupe ? fr("Aucun edge du groupe n'est en ligne", "No edge in the group is online") : fr(`${a?.nom ?? "L'appareil"} est hors ligne`, `${a?.nom ?? "The device"} is offline`))
    : groupe ? fr(`sur ${groupe.nom} · ${groupe.membres.length} edges`, `on ${groupe.nom} · ${groupe.membres.length} edges`)
    : auto?.seul ? fr(`tient sur ${a?.nom} avec llama.cpp récent sur le processeur`, `fits on ${a?.nom} with recent llama.cpp on the CPU`)
    : auto ? `${fr("découpé sur", "split on")} ${auto.noms.map((n, i) => `${n} ${auto.couches?.[i] ?? ""}`).join(" + ")} ${fr("couches", "layers")}${auto.regle ? ` · ${fr("couches réglées par la mesure", "layers tuned by measurement")}` : auto.tokens_s ? ` · ≈ ${nombre(auto.tokens_s, 1)} t/s` : ""} · ${fr("edges choisis automatiquement", "edges picked automatically")}`
    : p ? `${fr("tient sur", "fits on")} ${a?.nom} · ${octets(p.estimation.total)} · ${fr("contexte", "context")} ${entier(p.contexte)}${p.vitesse_estimee ? ` · ≈ ${nombre(p.vitesse_estimee, 1)} t/s` : ""}`
    : apercu && !image ? fr(`ne tient pas dans la mémoire de ${a?.nom}`, `does not fit in ${a?.nom}'s memory`) : a?.nom ?? "";
  const tropGrosNd = (!!noteGroupe && noteGroupe.some((m: any) => m.exclu || m.disque)) || !refus && enLigne && !image && !!choisi && ((!groupe && !!apercu && !p && !auto) || !!stGroupe) && !streaming;
  const etatOk = enLigne && (!!p || !!groupe || image || !!auto);
  return (
    <div className="flex h-full min-h-0 w-full text-foreground">
      <ListeDiscussions liste={liste} />
      <section className="flex min-w-0 flex-1 flex-col">
        {/* modèle en haut, appareil dans la zone de saisie (préférence de Yassine, 28/12/2026) */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-3">
          {textes.length + reseau.length > 0 ? <MenuModeles modeles={appareil.startsWith("cnx:") ? [] : textes} valeur={modele} onChange={choisirModele} compat={compat} edge={appareils[cible]?.nom ?? ""} reseau={appareil.startsWith("cnx:") ? reseau.filter((m) => `cnx:${m.connexion}` === appareil) : reseau} /> : <span />}
          <button type="button" className={`flex size-9 items-center justify-center rounded-lg hover:bg-accent ${temporaire ? "bg-accent text-foreground" : "text-foreground-secondary"}`} aria-pressed={temporaire}
            title={fr("Discussion temporaire : elle n'apparaît pas dans l'historique et disparaît quand vous la quittez", "Temporary chat: not saved in history, deleted when you leave it")}
            onClick={() => setTemporaire(!temporaire)}>
            <MessageCircleDashed size={19} strokeWidth={1.7} />
          </button>
        </header>
        <div className="flex-1 overflow-auto">
          {textes.length === 0 ? (
            <div className="mx-auto flex max-w-md flex-col items-center gap-3 pt-[22vh] text-center">
              <h1 className="text-2xl font-semibold">{fr("Aucun modèle sur le PC", "No model on the PC")}</h1>
              <p className="text-sm text-muted-foreground">{fr("Choisissez-en un : il sera envoyé à l'appareil au premier message.", "Pick one: it is sent to the device with the first message.")}</p>
              <a className="btn principal" href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")}>{t("Rechercher un modèle")}</a>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-[760px] flex-col items-center px-6 pt-[16vh] pb-10">
              {temporaire ? (
                <>
                  <div className="mb-3.5 flex size-14 items-center justify-center rounded-full border-[0.5px] border-border bg-background-subtle text-foreground-secondary"><MessageCircleDashed size={24} strokeWidth={1.6} /></div>
                  <h1 className="text-[26px] font-semibold">{fr("Discussion temporaire", "Temporary chat")}</h1>
                  <div className="mt-2 mb-7 text-[13px] text-muted-foreground">{fr("Elle n'apparaîtra pas dans l'historique et sera supprimée quand vous la quitterez.", "It won't appear in history and is deleted when you leave it.")}</div>
                </>
              ) : (
                cnx ? (() => {
                  const m = reseau.find((x) => x.connexion === cnx.connexion && x.id === cnx.id);
                  return (
                    <>
                      <div className="mb-3.5"><LogoDepot depot={cnx.id} editeur={m?.editeur ?? undefined} taille={56} /></div>
                      <h1 className="text-[26px] font-semibold">{m?.nom ?? cnx.id}</h1>
                      <div className="mt-2 mb-7 flex items-center gap-2 text-[13px] text-muted-foreground">
                        <MarqueConnexion genre={m?.genre} />API · {(() => { const c = cnxsN.find((x) => x.id === m?.connexion); return c ? `${machineConnexion(c).nom} · ${libelleMoteur(c)}` : m?.connexion_nom; })()}{m?.quant ? ` · ${m.quant}` : ""}{m?.taille ? ` · ${octets(m.taille)}` : ""}
                      </div>
                    </>
                  );
                })() : <>
                  <div className="mb-3.5"><LogoDepot depot={choisi?.depot ?? modele} taille={56} /></div>
                  <h1 className="text-[26px] font-semibold">{nomModele(modele)}</h1>
                  <div className="mt-2 mb-7 flex items-center gap-2 text-[13px] text-muted-foreground">
                    <span className={`size-1.5 rounded-full ${etatOk ? "bg-green-500" : enLigne ? "bg-destructive" : "bg-foreground-tertiary/50"}`} />
                    {etat}
                    {lien_optimiser && p && <a className="underline-offset-2 hover:underline" href={lien_optimiser} onClick={(e) => lien(e, lien_optimiser)}>· {t("Réglages")}</a>}
                  </div>
                </>
              )}
              {noteGroupe && enLigne && <div className="w-full"><NoteGroupe membres={noteGroupe} streaming={streaming} basculer={setStreaming} /></div>}
              {!refus && enLigne && !image && choisi && ((!groupe && apercu && !p && !auto) || stGroupe) && (
                <div className="w-full">
                  <TropGros taille={choisi.taille_octets} cible={groupe ? groupe.nom : a?.nom ?? ""}
                    libre={groupe ? null : a?.mesure?.ram_disponible}
                    st={groupe ? (stGroupe ? { tokens_s: stGroupe.vitesse?.tokens_s, premier_mot_s: stGroupe.premier_mot_s, lent: (stGroupe.vitesse?.tokens_s ?? 0) < 1, calibre: stGroupe.calibre } : null) : stSeul}
                    streaming={streaming} basculer={setStreaming}
                    groupe={!groupe ? groupes.find((g) => g.membres.includes(appareil))?.nom : null}
                    choisirGroupe={!groupe && groupes.find((g) => g.membres.includes(appareil)) ? () => { setAppareil(`groupe:${groupes.find((g) => g.membres.includes(appareil))!.id}`); setModeGroupe("decouper"); } : undefined}
                    versions={`/modeles/fiche?depot=${encodeURIComponent(choisi.depot)}`} autre="/modeles" />
                </div>
              )}
              <form className="relative w-full rounded-3xl border-[0.5px] border-border bg-composer-surface shadow-sm" onSubmit={(e) => { e.preventDefault(); commencer(); }}>
                <textarea autoFocus style={{ outline: "none", boxShadow: "none", border: 0 }}
                  className="block max-h-[200px] w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[15px] outline-none placeholder:text-muted-foreground"
                  rows={Math.min(8, Math.max(2, texte.split("\n").length))}
                  placeholder={image ? fr("Décrivez l'image à créer", "Describe the image to create") : fr("Envoyer un message", "Send a message")}
                  value={texte} onChange={(e) => setTexte(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commencer(); } }}
                  aria-label={t("Écrivez un message")} />
                <div className="flex items-center justify-between px-3 pb-3">
                  <div className="flex min-w-0 items-center gap-1">
                    <div className="relative" ref={refPlus}>
                      <button type="button" className={icone} aria-label={fr("Techniques", "Techniques")} title={fr("Techniques pour aller plus vite", "Techniques to go faster")} aria-expanded={plus} onClick={() => setPlus(!plus)}>
                        <Plus size={18} strokeWidth={1.6} />
                      </button>
                      {plus && choisi && (
                        <div className="absolute bottom-10 left-0 z-30 max-h-[60vh] w-[380px] overflow-auto rounded-xl border-[0.5px] border-border bg-popover p-1.5 shadow-xl">
                          {!image && <ChoixConnaissances choisies={collections} onChange={setCollections} />}
                          {!image && <div className="my-1 border-t-[0.5px] border-border" />}
                          {!image && enLigne ? (
                            <Techniques modele={choisi} speculatif={speculatif} setSpeculatif={setSpeculatif} brouillonPret={setBrouillonOk}
                              plan={null} />
                          ) : <p className="p-3 text-[13px] text-muted-foreground">{fr("Aucune technique pour ce modèle ici.", "No technique for this model here.")}</p>}
                        </div>
                      )}
                    </div>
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
              {groupe && enLigne && !image && (
                <div className="mt-3 flex items-center gap-1 self-start rounded-full bg-accent/50 p-0.5 text-[12.5px]" role="group" aria-label={fr("Utilisation du groupe", "Group usage")}>
                  {([["auto", "Auto"], ["decouper", fr("Découpage en couches", "Layer split")], ["repartir", "Load balancing"]] as const).map(([v, n]) => (
                    <button key={v} type="button" aria-pressed={modeGroupe === v} onClick={() => setModeGroupe(v)}
                      className={`rounded-full px-3 py-1 ${modeGroupe === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>{n}</button>
                  ))}
                </div>
              )}
              {refus && (
                <p className="mt-3 self-start text-[13px] text-destructive">
                  {fr(`Trop gros pour la mémoire de ${a?.nom ?? "l'appareil"}, et son fichier (${octets(refus.requis)}) dépasse la place libre de son disque (${octets(refus.libre)}).`,
                    `Too big for ${a?.nom ?? "the device"}'s memory, and its file (${octets(refus.requis)}) exceeds its free disk space (${octets(refus.libre)}).`)}{" "}
                  <ModeleQuiTient cible={appareil} />
                </p>
              )}
              {groupe && enLigne && !image && modeGroupe === "decouper" && bilan && !stGroupe && (
                <div className="mt-3 w-full">
                  {bilan.plan?.appareils?.length > 1 ? (
                    <RepartitionCouches plan={bilan.plan} couches={couches} changer={setCouches} annonces={bilan.annonces ?? []}
                      mesure={!couches && autoGroupe?.decoupe?.source === "mesuree" ? autoGroupe.decoupe.tokens_s : null}
                      seul={compat?.[modele] ? { nom: appareils[cible]?.nom ?? "", tokens_s: compat[modele].vitesse, mesuree: compat[modele].mesuree } : null} />
                  ) : (
                    [...(bilan.annonces ?? []), ...(!bilan.ids ? [fr("Le découpage n'est pas possible : le modèle tournera sur un seul edge.", "Splitting is not possible: the model will run on a single edge.")] : [])]
                      .map((x: string) => <p key={x} className="text-[12.5px] text-destructive">{x}</p>)
                  )}
                </div>
              )}
              {!texte && !tropGrosNd && (
                <div className="mt-7 w-full">
                  <div className="flex items-center gap-1.5 px-2.5 pb-1.5 text-[12.5px] text-muted-foreground"><Zap size={14} strokeWidth={1.7} />{fr("Suggestions", "Suggestions")}</div>
                  {suggestions.map(([titre, phrase]) => (
                    <button key={titre} type="button" onClick={() => setTexte(phrase)} className="block w-full rounded-xl px-2.5 py-2 text-left hover:bg-accent/60">
                      <span className="block text-[14px] font-medium">{titre}</span>
                      <span className="block text-[13px] text-muted-foreground">{phrase}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export function Discussion() {
  const { parties } = useRoute();
  if (!parties[1]) return <NouvelleDiscussion />;
  return <DiscussionOuverte id={parties[1]} />;
}

function DiscussionOuverte({ id }: { id: string }) {
  useLangue();
  const connexionsD = useConnexions();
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
  const [panneau, setPanneau] = useState(() => localStorage.getItem("edgeslab.panneau") === "1");
  // discussion temporaire : supprimée dès qu'on la quitte (autre discussion, autre page ou onglet fermé)
  const temp = useRef(false);
  temp.current = !!d?.reglages?.temporaire;
  useEffect(() => {
    const quitter = () => { if (temp.current) fetch(`/api/discussions/${id}`, { method: "DELETE", keepalive: true }); };
    window.addEventListener("pagehide", quitter);
    return () => { window.removeEventListener("pagehide", quitter); quitter(); };
  }, [id]);
  const basculerPanneau = (v: boolean) => { setPanneau(v); try { localStorage.setItem("edgeslab.panneau", v ? "1" : "0"); } catch { /* stockage indisponible */ } };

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
  const { ouvert: plus, setOuvert: setPlus, ref: refPlus } = useMenu();
  const [groupesD, setGroupesD] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/api/groupes").then(setGroupesD).catch(() => {}); }, []);
  async function changerCible(v: string) {
    try {
      await api(`/api/discussions/${id}`, { methode: "PATCH", corps: v.startsWith("groupe:") ? { groupe: v.slice(7) } : { appareil: v } });
      await charger();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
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

  if (!d) return <div className="h-full" />;
  // discussion servie par une connexion (API) : un pseudo-appareil toujours joignable, avec son logo et son nom
  const cnxD = nomConnexion(connexionsD, d.appareil);
  const editeurCnx = cnxD?.infos.modeles.find((m) => m.id === d.modele)?.editeur ?? undefined;
  const a = String(d.appareil).startsWith("cnx:") ? { id: d.appareil, nom: cnxD?.nom ?? "API", en_ligne: true, connexion: cnxD ?? true, estApi: true } as any : appareils[d.appareil];
  const derniere = [...d.messages].reverse().find((m: any) => m.role === "assistant" && m.mesures);
  const vitesseLive = flux && flux.n > 2 ? (flux.n - 1) / ((performance.now() - flux.debut) / 1000) : null;
  const fiche = stock.find((m) => m.id === d.modele);
  const relancer = async () => {
    try {
      const r = await api(`/api/discussions/${id}/messages`, { corps: { relancer: true } });
      await charger();
      suivre(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  };
  const bouton = "flex size-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

  const temporaire = !!d.reglages?.temporaire;
  return (
    <div className="flex h-full min-h-0 w-full text-foreground">
      <ListeDiscussions actif={id} liste={liste} />

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 px-4">
          <span className="flex min-w-0 items-center gap-2 text-sm text-foreground-secondary">
            {temporaire && <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-[12px] text-foreground"><MessageCircleDashed size={14} strokeWidth={1.8} />{fr("Temporaire", "Temporary")}</span>}
            <span className="truncate">{d.titre || t("Nouvelle discussion")}</span>
          </span>
          <div className="flex items-center gap-0.5">
            <button className={`${bouton} ${panneau ? "bg-accent text-foreground" : ""}`} title={fr("Détails de l'inférence", "Inference details")} aria-pressed={panneau} onClick={() => basculerPanneau(!panneau)}>
              {panneau ? <PanelRightClose size={16} strokeWidth={1.6} /> : <PanelRightOpen size={16} strokeWidth={1.6} />}
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-auto">
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-7 px-6 pt-4 pb-8">
            {d.messages.length === 0 && !flux && (
              <div className="pt-16 text-center">
                <div className="text-lg font-medium">{nomModele(d.modele)}</div>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
                  {fr(`Le premier message envoie le modèle à ${a?.nom ?? "l'appareil"} si besoin, démarre llama.cpp, puis mesure chaque réponse.`,
                    `The first message sends the model to ${a?.nom ?? "the device"} if needed, starts llama.cpp, then measures every answer.`)}
                </p>
              </div>
            )}
            {d.messages.map((m: any, i: number) => (
              <Message key={m.id} m={m} appareil={d.appareil} modele={d.modele} format={fiche?.format} editeur={a?.estApi ? editeurCnx ?? "" : undefined}
                derniere={i === d.messages.length - 1 && !tache} relancer={relancer} />
            ))}
            {flux && (
              <div className="flex gap-3.5">
                <span className="shrink-0">{a?.estApi ? <LogoDepot depot={d.modele ?? ""} editeur={editeurCnx || undefined} taille={28} /> : <LogoDepot depot={d.modele ?? ""} taille={28} />}</span>
                <div className="grid min-w-0 flex-1 gap-2">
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

        <div className="mx-auto w-full max-w-[760px] px-6 pb-4">
          <form className="relative rounded-3xl border-[0.5px] border-border bg-composer-surface shadow-sm" onSubmit={(e) => { e.preventDefault(); envoyer(); }}>
            <textarea style={{ outline: "none", boxShadow: "none", border: 0 }}
              className="block max-h-[200px] w-full resize-none bg-transparent px-5 pt-4 pb-1 text-[15px] outline-none placeholder:text-muted-foreground"
              rows={Math.min(8, Math.max(1, texte.split("\n").length))}
              placeholder={estImage ? fr("Décrivez l'image à créer", "Describe the image to create") : fr("Envoyer un message", "Send a message")}
              value={texte}
              onChange={(e) => setTexte(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); envoyer(); } }}
              aria-label={t("Écrivez un message")}
            />
            <div className="flex items-center justify-between px-3 pb-3">
              <div className="flex min-w-0 items-center gap-1">
              <div ref={refPlus} style={{ position: "relative" }}>
                <button type="button" className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-accent" aria-label={fr("Ajouter", "Add")} aria-expanded={plus} title={fr("Ajouter", "Add")} onClick={() => setPlus(!plus)}>
                  <Plus size={18} strokeWidth={1.6} />
                </button>
                {plus && (
                  <div role="menu" className="absolute bottom-10 left-0 z-30 grid w-[300px] gap-1 rounded-xl border-[0.5px] border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
                    {!estImage && <ChoixConnaissances choisies={d.reglages?.collections ?? []} onChange={(ids) =>
                      api(`/api/discussions/${id}`, { methode: "PATCH", corps: { reglages: { ...(d?.reglages ?? {}), collections: ids } } }).then(charger, (e) => toast(e.message, "erreur"))} />}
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
                <span className="flex h-8 min-w-0 items-center gap-1.5 rounded-full pr-0.5 pl-1.5 text-[13px]" title={fiche?.depot}>
                  {a?.estApi ? <LogoDepot depot={d.modele ?? ""} editeur={editeurCnx || undefined} taille={20} /> : <LogoDepot depot={fiche?.depot ?? d.modele ?? ""} taille={20} />}
                  <span className="truncate font-medium">{nomModele(d.modele)}</span>
                  {fiche?.format && !nomModele(d.modele).includes(fiche.format) && <span className="text-[11px] text-muted-foreground">{fiche.format}</span>}
                  <span className="text-muted-foreground">·</span>
                </span>
                {a?.estApi ? <a href="#" onClick={(e) => { e.preventDefault(); ouvrirConnexion(String(d.appareil).slice(4)); }} title={fr("Voir la connexion", "See the connection")}
                  className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] !text-foreground !no-underline hover:bg-accent"><MarqueConnexion genre={cnxD?.genre} />{a.nom}</a> : <MenuAppareils appareils={Object.values(appareils).filter((x: any) => x.statut === "approuve")} groupes={groupesD}
                  valeur={d.reglages?.groupe ? `groupe:${d.reglages.groupe}` : d.appareil} onChange={(v) => { if (!tache) changerCible(v); }} modele={d.modele} compat={null} />}
                {d.reglages?.groupe && <ChoixCible d={d} apres={charger} actif={!tache} />}
                {!d.reglages?.groupe && !a?.estApi && d.modele.includes(":") && (() => {
                  const [depotD, formatD] = [d.modele.slice(0, d.modele.lastIndexOf(":")), d.modele.slice(d.modele.lastIndexOf(":") + 1)];
                  const url = `/modeles/optimiser?${new URLSearchParams({ depot: depotD, appareil: d.appareil, format: formatD, etape: "deployer", discussion: d.id })}`;
                  return <a href={url} onClick={(e) => lien(e, url)} title={fr("Changer les réglages de cette discussion", "Change this chat's settings")}
                    className="grid size-8 place-items-center rounded-full text-muted-foreground !no-underline hover:bg-foreground/[0.06] hover:text-foreground"><SlidersHorizontal size={15} /></a>;
                })()}
                {(() => {
                  const mx = derniere?.mesures ?? {};
                  const utilise = (mx.en_cache ?? 0) + (mx.tokens_prompt ?? 0) + (mx.tokens_generes ?? 0);
                  const total = d.reglages?.contexte;
                  if (!total || !utilise) return null;
                  const p = Math.min(100, (100 * utilise) / total);
                  const r = 6.5, c = 2 * Math.PI * r;
                  return (
                    <span className="flex h-8 items-center gap-1.5 rounded-full px-2 text-[12px] tabular-nums text-muted-foreground"
                      title={fr(`Contexte : ${entier(utilise)} / ${entier(total)} tokens utilisés`, `Context: ${entier(utilise)} / ${entier(total)} tokens used`)}>
                      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                        <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" />
                        <circle cx="8" cy="8" r={r} fill="none" stroke={p > 90 ? "var(--destructive)" : "currentColor"} strokeWidth="2" strokeLinecap="round"
                          strokeDasharray={`${(c * p) / 100} ${c}`} transform="rotate(-90 8 8)" />
                      </svg>
                      {entier(p)} %
                    </span>
                  );
                })()}
              </div>
              <div className="flex items-center gap-1">
                <Dictee appareil={d.appareil} enLigne={!!a?.en_ligne && !tache} ajouter={(x) => setTexte((v) => (v.trim() ? `${v.trimEnd()} ` : "") + x)} />
                {tache ? (
                  <button type="button" className="flex size-8 items-center justify-center rounded-full bg-foreground text-background" aria-label={t("Arrêter")} title={t("Arrêter")} onClick={() => api(`/api/taches/${tache}/annuler`, { corps: {} })}>
                    <Square size={12} fill="currentColor" />
                  </button>
                ) : (
                  <button className="flex size-8 items-center justify-center rounded-full bg-foreground text-background disabled:opacity-30" aria-label={t("Envoyer")} title={t("Envoyer")} disabled={!texte.trim() || !a?.en_ligne}>
                    <ArrowUp size={17} strokeWidth={2.4} />
                  </button>
                )}
              </div>
            </div>
          </form>
        </div>
      </section>

      {panneau && a?.estApi && <PanneauConnexion c={cnxD} d={d} derniere={derniere} vitesseLive={vitesseLive} fermer={() => basculerPanneau(false)} />}
      {panneau && a && !a.estApi && <PanneauInference a={a} d={d} fiche={fiche} vitesseLive={vitesseLive} derniere={derniere} fermer={() => basculerPanneau(false)} />}
    </div>
  );
}

// Discussion servie par un groupe : un edge précis, le découpage en couches, ou le load balancing (un edge par réponse).
// Chaque choix dit d'avance s'il est possible : mémoire insuffisante, modèle à envoyer puis charger, déjà chargé.
function ChoixCible({ d, apres, actif }: { d: any; apres: () => void; actif: boolean }) {
  const [g, setG] = useState<any>(null);
  const [ouvert, setOuvert] = useState(false);
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const ref = useRef<HTMLDivElement>(null);
  const fr = (u: string, w: string) => (langueActuelle() === "fr" ? u : w);
  const n = d.messages.length;
  useEffect(() => {
    api<any>(`/api/groupes/${d.reglages.groupe}?modele=${encodeURIComponent(d.modele)}&explorer=${!!d.reglages.explorer}`).then(setG).catch(() => setG(null));
  }, [d.reglages.groupe, d.modele, n, ouvert, d.reglages.explorer]);
  const explorer = (oui: boolean) => {
    const { explorer: _e, ...reste } = d.reglages;
    api(`/api/discussions/${d.id}`, { methode: "PATCH", corps: { reglages: oui ? { ...reste, mode_groupe: "auto", explorer: true } : reste } }).then(apres, (e) => toast(e.message, "erreur"));
  };
  // exploration finie : toutes les options possibles ont une vitesse mesurée
  useEffect(() => { if (d.reglages.explorer && g?.auto && !g.auto.a_explorer) explorer(false); }, [g]);
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOuvert(false); };
    document.addEventListener("mousedown", fermer);
    return () => document.removeEventListener("mousedown", fermer);
  }, [ouvert]);
  const valeur = d.reglages.mode_groupe === "auto" ? "plus" : d.reglages.mode_groupe === "repartir" ? d.reglages.forcer || "auto" : "";
  const regler = (v: string) => {
    setOuvert(false);
    const { forcer: _x, mode_groupe: _m, aides: _a, couches: _c, ...reste } = d.reglages;
    const reglages = v === "plus" ? { ...reste, mode_groupe: "auto" } : v ? { ...reste, mode_groupe: "repartir", ...(v !== "auto" ? { forcer: v } : {}) } : reste;
    api(`/api/discussions/${d.id}`, { methode: "PATCH", corps: { reglages } }).then(apres, (e) => toast(e.message, "erreur"));
  };
  const taille = stock.find((m) => m.id === d.modele)?.taille_octets;
  const cheminModele = d.modele.replace("/", "--").replace(":", "--");
  const etatEdge = (m: any): { ok: boolean; texte: string } => {
    if (!m.en_ligne) return { ok: false, texte: t("Hors connexion") };
    if (m.exclu) return { ok: false, texte: m.exclu };
    const a = appareils[m.id];
    if (a?.moteur?.etat === "pret" && a.moteur.modele === d.modele) return { ok: true, texte: `${fr("modèle chargé", "model loaded")}${m.vitesse ? ` · ≈ ${nombre(m.vitesse, 1)} t/s` : ""}` };
    const present = (a?.modeles_locaux ?? []).some((x: any) => x.chemin?.startsWith(cheminModele));
    return { ok: true, texte: `${present ? fr("présent, à charger : quelques secondes", "on the edge, to load: a few seconds") : fr(`à envoyer${taille ? ` (${octets(taille)})` : ""} puis charger`, `to send${taille ? ` (${octets(taille)})` : ""} then load`)}${m.vitesse ? ` · ≈ ${nombre(m.vitesse, 1)} t/s` : ""}` };
  };
  const dec = g?.decoupage;
  const decoupePossible = (dec?.ids?.length ?? 0) > 1;
  const au = g?.auto;
  const choixAuto = au ? (au.mode === "repartir" ? au.seul?.nom ?? "" : fr("découpage", "split")) : "";
  const pris = au ? (au.mode === "repartir" ? au.seul : au.decoupe) : null;
  const vitesseAuto = pris?.tokens_s;
  const sourceAuto = pris?.source === "mesuree" ? fr("mesuré", "measured") : fr("estimé", "estimated");
  const etiquette = valeur === "plus" ? `Auto${choixAuto ? ` · ${choixAuto}` : ""}` : valeur === "" ? fr("Découpage", "Split") : valeur === "auto" ? "Load balancing" : appareils[valeur]?.nom ?? valeur;
  const ligne = (v: string, titre: ReactNode, sous: ReactNode, ok: boolean, icone: ReactNode) => (
    <button key={v} type="button" role="menuitemradio" aria-checked={valeur === v} disabled={!ok || !actif} onClick={() => regler(v)}
      className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left ${valeur === v ? "bg-accent" : "hover:bg-accent/60"} disabled:cursor-not-allowed disabled:opacity-60`}>
      <span className="mt-0.5 text-foreground-secondary">{icone}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px]">{titre}</span>
        <span className={`block text-[11.5px] ${ok ? "text-muted-foreground" : "text-destructive"}`}>{sous}</span>
      </span>
      {valeur === v && <Check size={14} className="mt-1" />}
    </button>
  );
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}
        className="flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[13px] text-foreground hover:bg-accent">
        {valeur === "plus" ? <Sparkles size={15} strokeWidth={1.6} className="text-foreground-secondary" /> : valeur === "" ? <Layers size={15} strokeWidth={1.6} className="text-foreground-secondary" /> : valeur === "auto" ? <Shuffle size={15} strokeWidth={1.6} className="text-foreground-secondary" /> : <IconeEdge taille={16} className="text-foreground-secondary" />}
        <span>{etiquette}</span>
        <ChevronDown size={14} className="text-muted-foreground" />
      </button>
      {ouvert && g && (
        <div role="menu" className="absolute bottom-10 left-0 z-30 w-[330px] rounded-xl border-[0.5px] border-border bg-popover p-1.5 shadow-xl">
          {ligne("plus", fr("Auto (le plus rapide)", "Auto (fastest)"),
            au ? `${fr("maintenant", "now")} : ${au.mode === "repartir" ? `${au.seul?.nom}${fr(" seul", " alone")}` : fr("découpage en couches", "layer split")}${vitesseAuto ? ` · ${nombre(vitesseAuto, 1)} t/s (${sourceAuto})` : ""}` : fr("aucun edge disponible", "no edge available"),
            !!au && (!!au.seul || !!au.decoupe), <Sparkles size={16} strokeWidth={1.6} />)}
          {au?.a_explorer && (d.reglages.explorer ? (
            <div className="flex items-center gap-2 px-2.5 pb-1.5 pl-9 text-[11.5px] text-muted-foreground">
              <span>{fr("Exploration en cours : la prochaine réponse mesure une option pas encore testée.", "Exploring: the next answer measures an untested option.")}</span>
              <button type="button" className="shrink-0 underline hover:text-foreground" onClick={() => explorer(false)}>{fr("Arrêter", "Stop")}</button>
            </div>
          ) : (
            <button type="button" disabled={!actif} onClick={() => { setOuvert(false); explorer(true); }}
              className="ml-9 mb-1.5 rounded-md px-2 py-1 text-[11.5px] text-foreground-secondary hover:bg-accent disabled:opacity-60">
              {fr("Tester les options jamais mesurées (la réponse peut être plus lente)", "Test never-measured options (the answer may be slower)")}
            </button>
          ))}
          <div className="my-1 h-px bg-border" />
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] text-muted-foreground">{fr(`Un edge de ${g.nom}`, `One edge of ${g.nom}`)}</div>
          {g.membres_detail.map((m: any) => { const e = etatEdge(m); return ligne(m.id, m.nom, e.texte, e.ok, <IconeEdge taille={16} />); })}
          <div className="my-1 h-px bg-border" />
          <div className="px-2.5 pt-1 pb-1 text-[11px] text-muted-foreground">{fr("Plusieurs edges", "Several edges")}</div>
          {ligne("", fr("Découpage en couches", "Layer split"),
            decoupePossible ? `${dec.ids.map((id: string, i: number) => `${appareils[id]?.nom ?? id} ${dec.couches?.[i] ?? ""}`).join(" + ")} ${fr("couches", "layers")}` : (dec?.annonces?.[0] ?? fr("pas assez d'edges disponibles", "not enough edges available")),
            decoupePossible, <Layers size={16} strokeWidth={1.6} />)}
          {ligne("auto", "Load balancing", fr("chaque réponse va à l'edge qui finira le plus tôt", "each answer goes to the edge that will finish first"),
            g.membres_detail.some((m: any) => etatEdge(m).ok), <Shuffle size={16} strokeWidth={1.6} />)}
        </div>
      )}
    </div>
  );
}


function Message({ m, appareil, modele, format, derniere, relancer, editeur }: { m: any; appareil?: string; modele?: string; format?: string; derniere: boolean; relancer: () => void; editeur?: string }) {
  const [depannage, setDepannage] = useState(false);
  const idEdge = m.mesures?.appareil?.id ?? appareil;
  const nomEdge = useEtat((e) => (idEdge ? e.appareils[idEdge]?.nom : undefined));
  const [copie, setCopie] = useState(false);
  // note de la réponse (pouce, correction) : données pour spécialiser le modèle (page Entraîner)
  const [retour, setRetour] = useState<{ note: number; correction: string | null } | null>(m.retour ?? null);
  const [corrige, setCorrige] = useState<string | null>(null);
  const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
  const noter = (note: number, correction = retour?.correction ?? null) =>
    api<{ retour: any }>(`/api/messages/${m.id}/retour`, { methode: "PUT", corps: { note, correction } })
      .then((r) => setRetour(r.retour ? { note: r.retour.note, correction: r.retour.correction } : null),
        (e) => toast(String(e.message ?? e)));
  if (m.role === "user")
    return <div className="max-w-[85%] self-end whitespace-pre-wrap rounded-3xl bg-muted/50 px-5 py-2.5 text-[15px]">{m.contenu}</div>;
  const x = m.mesures ?? {};
  const action = "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";
  const val = (v: ReactNode) => <b className="font-medium text-foreground-secondary">{v}</b>;
  const cible = x.appareil?.id ?? appareil;
  return (
    <div className="flex gap-3.5">
      {editeur !== undefined ? <span className="shrink-0"><LogoDepot depot={modele ?? ""} editeur={editeur || undefined} taille={28} /></span> : <span className="shrink-0"><LogoDepot depot={modele ?? ""} taille={28} /></span>}
      <div className="grid min-w-0 flex-1 gap-2">
        <div className="flex items-baseline gap-2 pt-0.5">
          <span className="text-[14px] font-medium">{nomModele(modele ?? "")}</span>
          <span className="text-[11px] text-muted-foreground">{[format && !nomModele(modele ?? "").includes(format) ? format : null, x.appareil?.nom].filter(Boolean).join(" · ")}</span>
        </div>
        {x.raisonnement && (
          <details className="text-[13px] text-muted-foreground">
            <summary className="cursor-pointer">{fr("Raisonnement", "Reasoning")}</summary>
            <div className="mt-1.5 whitespace-pre-wrap border-l border-border pl-3">{x.raisonnement}</div>
          </details>
        )}
        {x.image && (
          <figure className="m-0 grid justify-items-start gap-1.5">
            <img src={`/api/images/${x.image}.png`} alt={x.prompt ?? ""} className="max-w-[min(100%,420px)] rounded-xl border-[0.5px] border-border" />
            <figcaption className="text-xs text-muted-foreground tabular-nums">
              {x.etapes} {fr("étapes", "steps")} · {fr("graine", "seed")} {x.graine}
              {x.duree_s != null && ` · ${nombre(x.duree_s, 1)} s`}
              {x.memoire_max_octets ? ` · RAM ${octets(x.memoire_max_octets)}` : ""}
              {" · "}<a href={`/api/images/${x.image}.png`} download={`image-${x.image}.png`}>{fr("Télécharger", "Download")}</a>
            </figcaption>
          </figure>
        )}
        {m.contenu && <div className="markdown"><Markdown remarkPlugins={[remarkGfm]}>{m.contenu}</Markdown></div>}
        {x.interrompu && (
          <p className="m-0 text-[13px] text-muted-foreground">
            {x.interrompu === "arrêtée" ? fr("Génération arrêtée.", "Generation stopped.") : fr(`Réponse interrompue${x.appareil?.nom ? ` sur ${x.appareil.nom}` : ""} : ${x.interrompu}. Écrivez « continue » pour la suite.`,
              `Answer interrupted${x.appareil?.nom ? ` on ${x.appareil.nom}` : ""}: ${x.interrompu}. Write "continue" for the rest.`)}
          </p>
        )}
        {x.speculatif && (
          <p className="m-0 text-[12.5px] text-muted-foreground tabular-nums">
            {!x.speculatif.sans ? fr(`Décodage spéculatif : ${nombre(x.speculatif.avec, 1)} t/s (pas encore de réponse sans brouillon pour comparer).`, `Speculative decoding: ${nombre(x.speculatif.avec, 1)} t/s (no answer without draft yet to compare).`)
              : x.speculatif.retire ? fr(`Décodage spéculatif retiré : ${nombre(x.speculatif.avec, 1)} t/s avec brouillon contre ${nombre(x.speculatif.sans, 1)} sans. La suite de la discussion se fait sans.`, `Speculative decoding removed: ${nombre(x.speculatif.avec, 1)} t/s with draft vs ${nombre(x.speculatif.sans, 1)} without. The rest of the chat runs without it.`)
              : fr(`Décodage spéculatif : ${nombre(x.speculatif.avec, 1)} t/s contre ${nombre(x.speculatif.sans, 1)} sans brouillon (×${nombre(x.speculatif.avec / x.speculatif.sans, 2)}${x.speculatif.source === "estimation" ? ", vitesse sans brouillon estimée" : ""}).`, `Speculative decoding: ${nombre(x.speculatif.avec, 1)} t/s vs ${nombre(x.speculatif.sans, 1)} without draft (×${nombre(x.speculatif.avec / x.speculatif.sans, 2)}).`)}
          </p>
        )}
        {corrige !== null ? (
          <div className="grid max-w-[720px] gap-2 rounded-xl border-[0.5px] border-border p-3">
            <div className="text-[12.5px] text-muted-foreground">{fr("La bonne réponse (elle servira d'exemple pour entraîner le modèle) :", "The right answer (used as a training example):")}</div>
            <textarea autoFocus value={corrige} onChange={(e) => setCorrige(e.target.value)} rows={Math.min(12, Math.max(3, corrige.split("\n").length + 1))}
              className="w-full resize-y rounded-lg border-[0.5px] border-border bg-transparent px-3 py-2 text-[14px] outline-none focus:border-foreground/30" />
            <div className="flex justify-end gap-2">
              <button className="h-8 rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-accent" onClick={() => setCorrige(null)}>{fr("Annuler", "Cancel")}</button>
              <button className="h-8 rounded-lg bg-foreground px-3 text-[13px] text-background disabled:opacity-40" disabled={!corrige.trim() || corrige.trim() === m.contenu.trim()}
                onClick={() => noter(retour?.note === 1 ? 0 : (retour?.note ?? 0), corrige).then(() => setCorrige(null))}>{fr("Enregistrer la correction", "Save correction")}</button>
            </div>
          </div>
        ) : retour?.correction ? (
          <div className="grid max-w-[720px] gap-1 border-l-2 border-foreground/20 pl-3">
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
              {fr("Votre correction", "Your correction")}
              <button className="underline-offset-2 hover:underline" onClick={() => setCorrige(retour.correction)}>{fr("modifier", "edit")}</button>
              <button className="underline-offset-2 hover:underline" onClick={() => noter(retour.note, null)}>{fr("retirer", "remove")}</button>
            </div>
            <div className="markdown text-[14px]"><Markdown remarkPlugins={[remarkGfm]}>{retour.correction}</Markdown></div>
          </div>
        ) : null}
        <Sources sources={x.sources} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="-ml-1.5 flex items-center">
            {m.contenu && (
              <button className={action} title={copie ? fr("Copié", "Copied") : fr("Copier", "Copy")}
                onClick={() => navigator.clipboard?.writeText(m.contenu).then(() => { setCopie(true); setTimeout(() => setCopie(false), 1500); })}>
                {copie ? <Check size={15} /> : <Copy size={15} />}
              </button>
            )}
            {derniere && <button className={action} title={fr("Régénérer", "Regenerate")} onClick={relancer}><RefreshCw size={15} /></button>}
            {typeof m.id === "number" && m.contenu && (
              <>
                <button className={`${action} ${retour?.note === 1 ? "text-foreground" : ""}`} aria-pressed={retour?.note === 1}
                  title={fr("Bonne réponse : la garder pour l'entraînement", "Good answer: keep it for training")}
                  onClick={() => noter(retour?.note === 1 ? 0 : 1)}>
                  <ThumbsUp size={15} fill={retour?.note === 1 ? "currentColor" : "none"} />
                </button>
                <button className={`${action} ${retour?.note === -1 ? "text-foreground" : ""}`} aria-pressed={retour?.note === -1}
                  title={fr("Mauvaise réponse", "Bad answer")}
                  onClick={() => { const n = retour?.note === -1 ? 0 : -1; noter(n); if (n === -1 && !retour?.correction) setCorrige(m.contenu); }}>
                  <ThumbsDown size={15} fill={retour?.note === -1 ? "currentColor" : "none"} />
                </button>
                <button className={action} title={fr("Écrire la bonne réponse", "Write the right answer")} onClick={() => setCorrige(retour?.correction ?? m.contenu)}>
                  <Pencil size={14} />
                </button>
              </>
            )}
            {x.ecriture_tokens_s != null && cible && !String(cible).startsWith("cnx:") && !x.diagnostic?.length && (
              <button className="ml-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground" onClick={() => setDepannage(true)}>
                <WandSparkles size={14} /> {fr("Optimiser", "Optimize")}
              </button>
            )}
          </div>
          {x.ecriture_tokens_s != null && (
            <div className="flex flex-wrap items-center gap-x-3 text-[12px] tabular-nums text-muted-foreground">
              {x.moteur_ia && (
                <span title={[`${x.moteur_ia.raison}`, x.moteur_ia.repli ? fr(`Pas encore intégré : ${x.moteur_ia.repli} lancé à sa place.`, `Not integrated yet: ${x.moteur_ia.repli} ran instead.`) : "",
                  ...(x.moteur_ia.ecartes ?? []).map((e: any) => `${e.nom} : ${e.raison}`), `${fr("Source", "Source")} : ${x.moteur_ia.source}`].filter(Boolean).join("\n")}
                  className="inline-flex items-center gap-1.5">
                  <LogoMoteur moteur={x.moteur_ia.repli ?? x.moteur_ia.nom} taille={15} />
                  {x.moteur_ia.repli ? `${x.moteur_ia.repli} (${x.moteur_ia.nom} ${fr("conseillé", "advised")})` : x.moteur_ia.nom}
                  {x.moteur_ia.version ? ` ${String(x.moteur_ia.version).split(":").pop()}` : ""}
                </span>
              )}
              <span>{val(nombre(x.ecriture_tokens_s, 1))} tokens/s</span>
              {x.ttft_s != null && <span>TTFT {val(duree(x.ttft_s))}</span>}
              {x.tokens_generes != null && <span>{val(entier(x.tokens_generes))} tokens</span>}
              {x.duree_s != null && <span>{val(duree(x.duree_s))}</span>}
              {x.ram_max_octets && <span>RAM {val(octets(x.ram_max_octets))}</span>}
              {x.joules_par_token && <span title={sourcePuissance(x.source_puissance, langueActuelle() === "fr")}>{val(nombre(x.joules_par_token, 2))} J/token</span>}
            </div>
          )}
        </div>
        {x.diagnostic?.length > 0 && (() => {
          const c = x.causes?.racine ?? x.diagnostic[0];
          const g = x.causes?.gain;
          const grave = x.diagnostic.some((z: any) => z.niveau === "probleme");
          return (
            <div className="flex max-w-[640px] items-center gap-3 rounded-xl border-[0.5px] border-border px-3 py-2.5">
              <span className={`flex size-[22px] shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${grave ? "bg-red-500/12 text-red-600 dark:text-red-400" : "bg-amber-500/15 text-amber-600 dark:text-amber-400"}`}>!</span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{c.titre}{x.diagnostic.length > 1 && <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">+{x.diagnostic.length - 1}</span>}</div>
                <div className="text-[12px] text-muted-foreground">{[c.detail, g?.facteur && g.facteur > 1.1 ? fr(`jusqu'à ×${nombre(g.facteur, 1)} plus rapide possible`, `up to ×${nombre(g.facteur, 1)} faster possible`) : null].filter(Boolean).join(" · ")}</div>
              </div>
              {cible && <button className="shrink-0 rounded-full bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background" onClick={() => setDepannage(true)}>{fr("Optimiser", "Optimize")}</button>}
            </div>
          );
        })()}
        {depannage && (
          <DepannageDialogue onFermer={() => setDepannage(false)} appareil={cible!} nom={x.appareil?.nom ?? nomEdge ?? ""}
            constats={x.diagnostic ?? []} speculatif={x.speculatif} modele={modele} vitesse={x.ecriture_tokens_s} attendue={x.vitesse_attendue ?? x.causes?.gain?.vers} />
        )}
      </div>
    </div>
  );
}

// panneau droit façon Cherry : ouvert seulement au clic sur le bouton de l'en-tête
function Groupe({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div className="px-3 pb-4">
      <div className="px-1 pb-2 text-[12px] font-medium text-foreground-secondary">{titre}</div>
      <div className="divide-y-[0.5px] divide-border overflow-hidden rounded-xl bg-background-subtle">{children}</div>
    </div>
  );
}
function Rang({ k, v, sous }: { k: string; v: ReactNode; sous?: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-3 px-3.5 py-2 text-[13px]">
      <div className="min-w-0"><div className="truncate">{k}</div>{sous && <div className="truncate text-[11px] text-muted-foreground">{sous}</div>}</div>
      <div className="shrink-0 text-right tabular-nums text-foreground-secondary">{v}</div>
    </div>
  );
}

// Répartition des couches, lue toutes les 2 à 4 s sur le serveur : recalculée depuis le matériel actuel des edges
// (ou depuis le moteur lancé), jamais figée sur le premier réglage. Une couleur par edge, teinte pleine = GPU,
// claire = processeur, hachurée = lue sur le disque.
const TEINTES = ["#5b8cff", "#1fa37f", "#a970ff", "#e08a2c"];
function useCoulisses(discussion: string, vivant: boolean, cle: string) {
  const [v, setV] = useState<any>(null);
  useEffect(() => {
    let fini = false;
    const lire = () => api<any>(`/api/discussions/${discussion}/coulisses`).then((x) => !fini && setV(x), () => {});
    lire();
    const minuteur = setInterval(() => document.visibilityState === "visible" && lire(), vivant ? 2000 : 4000);
    return () => { fini = true; clearInterval(minuteur); };
  }, [discussion, cle, vivant]);
  return v;
}
function fondCouche(teinte: string, lieu: string) {
  if (lieu === "disque") return `repeating-linear-gradient(135deg, ${teinte} 0 2px, color-mix(in srgb, ${teinte} 25%, transparent) 2px 4px)`;
  if (lieu === "gpu") return teinte;
  return `color-mix(in srgb, ${teinte} 45%, transparent)`;
}
const NOM_LIEU: Record<string, [string, string]> = { gpu: ["GPU", "GPU"], cpu: ["processeur", "CPU"], memoire: ["processeur", "CPU"], aide: ["processeur", "CPU"], disque: ["disque", "disk"] };
// une couleur fixe par edge, la même dans toutes les vues
function useTeinte() {
  const tous = Object.keys(useEtat((e) => e.appareils)).sort();
  return (id: string) => TEINTES[Math.max(0, tous.indexOf(id)) % TEINTES.length];
}
// vive : mesuré sur l'edge chaque seconde (agent, mincore) : couches en mémoire et couches que le moteur vient de lire.
// Les couches lues forment la « fenêtre » qui glisse sur le modèle pendant une réponse lue sur le disque.
function GrilleCouches({ v, vive }: { v: any; vive?: { ram?: number[]; lues?: number[] } }) {
  const fr = (u: string, w: string) => (langueActuelle() === "fr" ? u : w);
  const lues = new Set(vive?.lues ?? []);
  const fenetre = vive?.lues?.length ? [Math.min(...vive.lues), Math.max(...vive.lues)] : null;
  // agent 1.9.7 : liste d'octets encodée en base64 par Go ; les suivants envoient des nombres
  const ram: number[] | undefined = typeof vive?.ram === "string" ? Array.from(atob(vive.ram as unknown as string), (c) => c.charCodeAt(0)) : vive?.ram;
  const disque = !!ram && ram.some((x) => x < 90);       // tout n'est pas en mémoire : le modèle est lu sur le disque
  const teinte = useTeinte();
  const ids: string[] = [...new Set<string>(v.segments.map((s: any) => s.id))];
  const cellules = v.segments.flatMap((s: any) => Array.from({ length: s.couches }, () => s));
  const parEdge = ids.map((id) => {
    const segs = v.segments.filter((s: any) => s.id === id);
    return { id, nom: segs[0].nom, teinte: teinte(id), segs, total: segs.reduce((n: number, s: any) => n + s.couches, 0), ms: segs.find((s: any) => s.ms != null)?.ms };
  });
  return (
    <div className="px-3.5 py-3.5">
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${Math.min(16, v.total)}, minmax(0, 1fr))` }}
        role="img" aria-label={parEdge.map((e) => `${e.nom} : ${e.total}`).join(", ")}>
        {cellules.map((s: any, i: number) => (
          <div key={i} title={`${fr("Couche", "Layer")} ${i + 1} · ${s.nom} · ${NOM_LIEU[s.lieu]?.[langueActuelle() === "fr" ? 0 : 1] ?? s.lieu}${ram?.[i] != null ? ` · ${ram[i]} % ${fr("en mémoire", "in memory")}` : ""}`}
            className={`h-4 rounded-[3px] transition-[opacity,outline-color] duration-300 ${v.charge && !s.prevu ? "" : "opacity-60"}`}
            style={{ background: fondCouche(teinte(s.id), s.lieu), opacity: disque && ram?.[i] != null ? 0.25 + 0.75 * (ram[i] / 100) : undefined,
              outline: lues.has(i) ? "2px solid var(--color-foreground)" : "2px solid transparent", outlineOffset: 1 }} />
        ))}
      </div>
      <div className="mt-3 grid gap-1.5">
        {parEdge.map((e) => (
          <div key={e.id} className="flex items-center gap-2 text-[12.5px]">
            <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: e.teinte }} />
            <span className="font-medium">{e.nom}</span>
            <span className="flex-1 truncate text-muted-foreground">
              {e.segs.map((s: any) => `${s.couches} ${NOM_LIEU[s.lieu]?.[langueActuelle() === "fr" ? 0 : 1] ?? s.lieu}`).join(" + ")}
            </span>
            {e.ms != null && <span className="tabular-nums text-muted-foreground">{nombre(e.ms, 0)} ms</span>}
          </div>
        ))}
      </div>
      {disque && (
        <div className="mt-2.5 flex items-center gap-2 text-[12px]">
          <span className="size-3 rounded-[3px] outline-2 outline-offset-1 outline-foreground" style={{ outlineStyle: "solid" }} />
          {fenetre ? fr(`Couches ${fenetre[0] + 1} à ${fenetre[1] + 1} en lecture sur le disque`, `Layers ${fenetre[0] + 1} to ${fenetre[1] + 1} being read from disk`)
            : fr("En attente : aucune couche lue en ce moment", "Idle: no layer being read right now")}
          <span className="ml-auto text-muted-foreground">{fr("clair = sur le disque", "faded = on disk")}</span>
        </div>
      )}
      <div className="mt-2.5 text-[11px] text-muted-foreground">
        {v.charge ? fr("Moteur lancé : répartition réelle.", "Engine running: actual split.") : fr("Pas encore chargé : plan calculé sur le matériel actuel.", "Not loaded yet: plan computed from current hardware.")}
      </div>
    </div>
  );
}

// Répartiteur d'un groupe : qui peut répondre, qui répond, pourquoi les autres sont écartés
function RepartitionRequetes({ cs }: { cs: any }) {
  const fr = (u: string, w: string) => (langueActuelle() === "fr" ? u : w);
  const liste = [...(cs.equilibre ?? [])].sort((x: any, y: any) => Number(!!x.exclu) - Number(!!y.exclu) || (x.rang ?? 99) - (y.rang ?? 99));
  return (
    <Groupe titre="Load balancing">
      <div className="flex items-center justify-between px-3.5 py-2.5 text-[12px]">
        <span className="text-muted-foreground">{fr("Mode", "Mode")}</span>
        <span className="rounded-md bg-background px-2 py-0.5 font-medium shadow-[0_0_0_0.5px_var(--color-border)]">
          Load balancing
        </span>
      </div>
      {liste.map((c: any) => (
        <div key={c.id} className={`flex items-center gap-3 px-3.5 py-2.5 ${c.exclu ? "opacity-55" : ""}`}>
          <IconeEdge taille={18} className={c.sert ? "text-foreground" : "text-foreground-secondary"} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[13px]">
              <span className={c.sert ? "font-medium" : ""}>{c.nom}</span>
              <span className={`size-1.5 rounded-full ${c.en_ligne ? "bg-green-500" : "bg-foreground-tertiary/50"}`} />
              {c.sert && <span className="rounded bg-foreground px-1.5 text-[10.5px] text-background">{fr("répond", "answering")}</span>}
              {cs.forcer === c.id && !c.sert && <span className="rounded border-[0.5px] border-border px-1.5 text-[10.5px]">{fr("imposé", "forced")}</span>}
            </div>
            <div className="truncate text-[11.5px] text-muted-foreground">
              {c.exclu ? c.exclu : [c.charge ? fr("modèle chargé", "model loaded") : fr("devra charger le modèle", "must load the model"), c.vitesse ? `≈ ${nombre(c.vitesse, 1)} t/s` : null].filter(Boolean).join(" · ")}
            </div>
          </div>
          {!c.exclu && (
            <span className="text-right text-[11.5px] tabular-nums text-muted-foreground">
              {c.file ? `${entier(c.file)} ${fr("en file", "queued")}` : fr("libre", "free")}
            </span>
          )}
        </div>
      ))}
      <div className="px-3.5 py-2.5 text-[11px] leading-4 text-muted-foreground">
        {fr("Chaque réponse part vers l'edge qui finira le plus tôt : file la plus courte, modèle déjà chargé, puis le plus rapide.", "Each answer goes to the edge that will finish first: shortest queue, model already loaded, then fastest.")}
      </div>
    </Groupe>
  );
}

// petite ligne de monitoring : libellé, valeur, courbe des 90 dernières mesures
function Jauge({ k, v, valeurs, max }: { k: string; v: ReactNode; valeurs: number[]; max: number }) {
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 px-3.5 py-2 text-[13px]">
      <span>{k}</span>
      <span className="tabular-nums text-foreground-secondary">{v}</span>
      <div className="col-span-2 mt-1 text-foreground/70"><Trace valeurs={valeurs} max={max} couleur="currentColor" largeur={272} hauteur={22} /></div>
    </div>
  );
}

function PanneauInference({ a: a0, d, fiche, vitesseLive, derniere, fermer }: { a: any; d: any; fiche: any; vitesseLive: number | null; derniere: any; fermer: () => void }) {
  const appareils = useEtat((e) => e.appareils);
  const cs = useCoulisses(d.id, !!vitesseLive, `${d.appareil}|${JSON.stringify(d.reglages ?? {})}|${derniere?.id ?? ""}|${a0.en_ligne}`);
  // l'edge qui sert vraiment : imposé dans un groupe, choisi par le répartiteur, ou celui de la discussion
  const a = (cs?.cible && appareils[cs.cible]) || a0;
  const serie = useSeries(a.id).slice(-90);
  const m = a.mesure;
  const r = d.reglages ?? {};
  const x = derniere?.mesures ?? {};
  const arch = fiche?.architecture ?? {};
  const mo = a.moteur?.etat === "pret" && a.moteur.modele === d.modele ? a.moteur : null;
  const fr = (u: string, v: string) => (langueActuelle() === "fr" ? u : v);
  const vitesse = vitesseLive ?? x.ecriture_tokens_s;
  const [onglet, setOnglet] = useState<"inference" | "parametres">("inference");
  const decoupe = cs?.total && cs.segments?.length ? cs : null;
  const refus = cs?.mode === "equilibre" ? cs.equilibre?.find((c: any) => c.id === cs.cible)?.exclu : null;
  const ici = decoupe ? decoupe.segments.filter((s: any) => s.id === a.id) : [];
  const gpuIci = ici.filter((s: any) => s.lieu === "gpu").reduce((n: number, s: any) => n + s.couches, 0);
  const totalIci = ici.reduce((n: number, s: any) => n + s.couches, 0);
  const ailleurs = decoupe ? decoupe.total - totalIci : 0;
  const autres = decoupe ? decoupe.segments.filter((z: any) => z.id !== a.id) : [];
  const teinte = useTeinte();
  const lieu = (l: string) => (l === "gpu" ? "GPU" : l === "disque" ? fr("disque", "disk") : fr("processeur", "CPU"));
  const sert = cs?.mode === "equilibre" ? cs.equilibre?.find((c: any) => c.sert) : null;
  const vEquilibre = cs?.mode === "equilibre" ? cs.equilibre?.find((c: any) => c.id === cs.cible)?.vitesse : null;
  const prevu = decoupe?.prevu ?? (vEquilibre ? { tokens_s: vEquilibre, calcul_ms: 1000 / vEquilibre } : null);
  const reponses = d.messages.filter((z: any) => z.mesures?.ecriture_tokens_s != null).map((z: any) => z.mesures);
  const tampons = mo?.tampons;
  const totalTampons = tampons ? (tampons.poids ?? 0) + (tampons.cache_kv ?? 0) + (tampons.calcul ?? 0) + (tampons.sortie ?? 0) : 0;
  const pct = (v: number) => `${entier(v)} %`;
  return (
    <aside className="flex w-[340px] shrink-0 flex-col overflow-auto border-l-[0.5px] border-border">
      <div className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between bg-background px-4">
        <div className="flex rounded-lg bg-background-subtle p-0.5 text-[12.5px]" role="tablist">
          {(["inference", "parametres"] as const).map((o) => (
            <button key={o} role="tab" aria-selected={onglet === o} onClick={() => setOnglet(o)}
              className={`rounded-md px-3 py-1 ${onglet === o ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              {o === "inference" ? fr("Inférence", "Inference") : fr("Paramètres", "Settings")}
            </button>
          ))}
        </div>
        <button className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent" aria-label={t("Fermer")} onClick={fermer}><X size={15} /></button>
      </div>

      {onglet === "inference" && (<>
        <Groupe titre={fr("En cours", "Running")}>
          <Rang k={nomModele(d.modele).replace(fiche?.format ?? "\u0000", "").trim()} sous={[arch.architecture, arch.nb_param ? `${nombre(arch.nb_param / 1e9, 1)}B` : null].filter(Boolean).join(" · ")} v={fiche?.format ?? "–"} />
          {refus && (
            <div className="px-3.5 py-2.5 text-[12px] text-destructive">
              {a.nom} : {refus}.{sert && sert.id !== a.id ? ` ${fr(`C'est ${sert.nom} qui répondra.`, `${sert.nom} will answer instead.`)}` : ""}
            </div>
          )}
          {(prevu?.tokens_s || x.ecriture_tokens_s || vitesseLive) ? (() => {
            const msPrevu = prevu ? (prevu.calcul_ms ?? 0) + (prevu.reseau_ms ?? 0) + (prevu.disque_ms ?? 0) : 0;
            const vReel = vitesseLive ?? x.ecriture_tokens_s;
            const vPrevu = prevu?.tokens_s ?? null;
            const ecart = vReel && vPrevu ? Math.round((100 * (vReel - vPrevu)) / vPrevu) : null;
            const echelle = Math.max(vReel ?? 0, vPrevu ?? 0) * 1.15 || 1;
            const memMes = mo?.memoire_octets ?? null;
            const memEst = cs?.memoire_estimee ?? null;
            const detail = prevu ? [prevu.calcul_ms ? `${fr("calcul", "compute")} ${nombre(prevu.calcul_ms, 0)}` : null, prevu.reseau_ms ? `${fr("réseau", "network")} ${nombre(prevu.reseau_ms, 0)}` : null, prevu.disque_ms ? `${fr("disque", "disk")} ${nombre(prevu.disque_ms, 0)}` : null].filter(Boolean).join(" · ") : "";
            const ligne = (k: string, est: ReactNode, mes: ReactNode, sous?: string) => (
              <div className="grid grid-cols-[1fr_64px_64px] items-baseline gap-2 border-t-[0.5px] border-border px-3.5 py-2 text-[12.5px] tabular-nums">
                <span className="text-muted-foreground">{k}{sous && <span className="block text-[11px] text-muted-foreground/70">{sous}</span>}</span>
                <span className="text-right text-muted-foreground">{est}</span>
                <span className="text-right font-medium text-foreground">{mes}</span>
              </div>
            );
            return (<>
              <div className="px-3.5 pt-3 pb-3">
                <div className="flex items-baseline justify-between">
                  <span className={`text-2xl font-semibold tabular-nums ${vReel ? "" : "text-muted-foreground"}`}>{vReel ? nombre(vReel, 1) : "–"}<span className="ml-1.5 text-[12px] font-normal text-muted-foreground">t/s {vitesseLive ? fr("en direct", "live") : vReel ? fr("mesuré", "measured") : fr("pas encore mesuré", "not measured yet")}</span></span>
                  {ecart != null && <span className="rounded-full border-[0.5px] border-border px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">{ecart > 0 ? "+" : ""}{ecart} % {fr("vs estimé", "vs estimate")}</span>}
                </div>
                <div className="relative mt-2.5 h-1.5 rounded-full bg-background-subtle">
                  {vReel ? <div className="absolute inset-y-0 left-0 rounded-full bg-foreground/70 transition-[width] duration-300" style={{ width: `${(100 * vReel) / echelle}%` }} /> : null}
                  {vPrevu ? <div className="absolute -top-1 h-3.5 w-[2px] rounded-full bg-muted-foreground" style={{ left: `calc(${(100 * vPrevu) / echelle}% - 1px)` }} title={fr("estimé", "estimated")} /> : null}
                </div>
                {vPrevu ? <div className="mt-1.5 text-[11px] text-muted-foreground">{fr("trait", "mark")} : {fr("estimé", "estimated")} {nombre(vPrevu, 1)} t/s</div> : null}
              </div>
              <div className="grid grid-cols-[1fr_64px_64px] gap-2 px-3.5 pb-1 text-[11px] text-muted-foreground"><span /><span className="text-right">{fr("estimé", "estimated")}</span><span className="text-right">{fr("mesuré", "measured")}</span></div>
              {ligne(fr("Temps par token", "Time per token"), msPrevu ? `${nombre(msPrevu, 0)} ms` : "–", vReel ? `${nombre(1000 / vReel, 0)} ms` : "–", detail ? `${detail} ms` : undefined)}
              {ligne(fr("Premier mot", "First token"), "–", x.ttft_s != null ? duree(x.ttft_s) : "–")}
              {ligne(t("Mémoire"), memEst ? octets(memEst) : "–", memMes ? octets(memMes) : "–")}
              {!vReel && <div className="border-t-[0.5px] border-border px-3.5 py-2.5 text-[11.5px] text-muted-foreground">{fr("Les mesures arrivent avec la première réponse.", "Measurements arrive with the first answer.")}</div>}
            </>);
          })() : null}
        </Groupe>

        {/* répartition des couches entre les edges : où tourne l'inférence */}
        {decoupe && <Groupe titre={`${fr("Répartition des couches", "Layer split")} · ${decoupe.total}`}><GrilleCouches v={decoupe} vive={mo ? { ram: m?.couches_ram, lues: m?.couches_lues } : undefined} /></Groupe>}
        {cs?.mode === "equilibre" && !cs.forcer && <RepartitionRequetes cs={cs} />}
        <Groupe titre={fr("Edge en direct", "Live edge")}>
          {m && a.en_ligne ? (<>
            <Jauge k={t("Processeur")} v={`${pct(m.cpu_pct)}${m.freq_mhz ? ` · ${entier(m.freq_mhz)} MHz` : ""}`} valeurs={serie.map((z) => z.cpu_pct)} max={100} />
            {m.gpu_pct != null && <Jauge k="GPU" v={pct(m.gpu_pct)} valeurs={serie.map((z: any) => z.gpu_pct ?? 0)} max={100} />}
            <Jauge k={t("Mémoire")} v={`${octets(m.ram_utilisee)} / ${octets(m.ram_totale)}`} valeurs={serie.map((z) => z.ram_utilisee)} max={m.ram_totale} />
            {m.temp_c != null && <Jauge k={t("Température")} v={`${nombre(m.temp_c, 0)} °C${m.temp_gpu_c != null ? ` · GPU ${nombre(m.temp_gpu_c, 0)} °C` : ""}`} valeurs={serie.map((z: any) => z.temp_c ?? 0)} max={90} />}
            {m.puissance_w != null && <Jauge k={t("Puissance")} v={`${nombre(m.puissance_w, 2)} W`} valeurs={serie.map((z: any) => z.puissance_w ?? 0)} max={Math.max(5, ...serie.map((z: any) => z.puissance_w ?? 0))} />}
            {m.swap_utilise ? <Rang k="Swap" v={octets(m.swap_utilise)} /> : null}
          </>) : (
            <div className="px-3.5 py-3 text-[12.5px] text-muted-foreground">{fr("L'edge est hors connexion : pas de mesures en direct.", "The edge is offline: no live readings.")}</div>
          )}
        </Groupe>

        {!derniere && !vitesseLive && (
          <Groupe titre={fr("Dernière réponse", "Last answer")}>
            <div className="px-3.5 py-3 text-[12.5px] text-muted-foreground">{fr("Pas encore de réponse mesurée dans cette discussion : les mesures (vitesse, temps du premier mot, mémoire, énergie) s'affichent ici après la première réponse.", "No measured answer yet: speed, first-token time, memory and energy appear here after the first answer.")}</div>
          </Groupe>
        )}
        {(derniere || vitesseLive) && (
          <Groupe titre={fr("Dernière réponse", "Last answer")}>
            <div className="px-3.5 pt-3 pb-2.5">
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-semibold tabular-nums">{vitesse ? nombre(vitesse, 1) : "–"}<span className="ml-1.5 text-[12px] font-normal text-muted-foreground">tokens/s</span></span>
                <span className="text-[11.5px] text-muted-foreground">{vitesseLive ? fr("en direct", "live") : x.vitesse_attendue ? `${fr("attendu", "expected")} ${nombre(x.vitesse_attendue, 1)}` : t("Mesuré")}</span>
              </div>
            </div>
            {x.ttft_s != null && <Rang k="TTFT" v={duree(x.ttft_s)} />}
            {x.tokens_prompt != null && <Rang k="Prompt" sous={x.en_cache ? `${entier(x.en_cache)} ${fr("en cache", "cached")}` : undefined} v={`${entier(x.tokens_prompt)} tokens · ${nombre(x.prefill_tokens_s, 1)} t/s`} />}
            {x.tokens_generes != null && <Rang k={fr("Génération", "Generation")} v={`${entier(x.tokens_generes)} tokens${x.ecriture_ms ? ` · ${duree(x.ecriture_ms / 1000)}` : ""}`} />}
            {x.duree_s != null && <Rang k={fr("Durée totale", "Total time")} v={duree(x.duree_s)} />}
            {(x.ram_max_octets || x.temp_max_c != null) && <Rang k={fr("Pics", "Peaks")} v={[x.ram_max_octets ? `RAM ${octets(x.ram_max_octets)}` : null, x.temp_max_c != null ? `${entier(x.temp_max_c)} °C` : null].filter(Boolean).join(" · ")} />}
            {x.cpu_moyen_pct != null && <Rang k={fr("Charge moyenne", "Average load")} v={`CPU ${pct(x.cpu_moyen_pct)} · GPU ${pct(x.gpu_moyen_pct ?? 0)}`} />}
            {x.joules_par_token && <Rang k={fr("Énergie", "Energy")} v={`${nombre(x.joules_par_token, 2)} J/token`} />}
          </Groupe>
        )}

        {reponses.length > 1 && (
          <Groupe titre={fr(`Sur la discussion · ${reponses.length} réponses`, `This chat · ${reponses.length} answers`)}>
            <Jauge k={fr("Vitesse par réponse", "Speed per answer")} v={`${nombre(Math.min(...reponses.map((z: any) => z.ecriture_tokens_s)), 1)}–${nombre(Math.max(...reponses.map((z: any) => z.ecriture_tokens_s)), 1)} t/s`}
              valeurs={reponses.map((z: any) => z.ecriture_tokens_s)} max={Math.max(...reponses.map((z: any) => z.ecriture_tokens_s)) * 1.1} />
            <Rang k={fr("Tokens générés", "Tokens generated")} v={entier(reponses.reduce((n: number, z: any) => n + (z.tokens_generes ?? 0), 0))} />
          </Groupe>
        )}
      </>)}

      {onglet === "parametres" && (<>
        {mo && tampons ? (
          <Groupe titre={fr("Mémoire du moteur", "Engine memory")}>
            <div className="px-3.5 pt-3 pb-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xl font-semibold tabular-nums">{octets(totalTampons)}</span>
                <span className="text-[12px] text-muted-foreground">{fr("rapporté par llama.cpp", "reported by llama.cpp")}</span>
              </div>
              <div className="mt-2 flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-muted">
                {[["poids", "bg-foreground"], ["cache_kv", "bg-foreground/55"], ["calcul", "bg-foreground/30"]].map(([c, cl]) => (
                  <div key={c} className={`rounded-full ${cl}`} style={{ width: `${(100 * (tampons[c] ?? 0)) / totalTampons}%` }} />
                ))}
              </div>
            </div>
            <Rang k={fr("Poids", "Weights")} v={octets(tampons.poids ?? 0)} />
            <Rang k="KV cache" sous={`${r.type_k ?? "f16"} / ${r.type_v ?? r.type_k ?? "f16"}`} v={octets(tampons.cache_kv ?? 0)} />
            <Rang k={fr("Tampon de calcul", "Compute buffer")} v={octets(tampons.calcul ?? 0)} />
            <Rang k={fr("Mesurée sur l'edge", "Measured on the edge")} sous={fr("mémoire réelle du processus llama.cpp", "actual llama.cpp process memory")} v={octets(mo.memoire_octets ?? m?.moteur_rss ?? 0)} />
            {mo.distants && Object.keys(mo.distants).length > 0 && <Rang k={fr("Sur d'autres edges", "On other edges")} v={octets(Object.values(mo.distants as Record<string, any>).reduce((n, z) => n + (z.poids ?? 0) + (z.cache_kv ?? 0) + (z.calcul ?? 0), 0))} />}
          </Groupe>
        ) : (
          <Groupe titre={fr("Mémoire du moteur", "Engine memory")}>
            <Rang k={fr("Pas encore chargé", "Not loaded yet")} sous={fr("les tampons s'affichent au prochain message", "buffers appear with the next message")} v="–" />
            {fiche?.taille_octets ? <Rang k={fr("Poids (fichier)", "Weights (file)")} v={octets(fiche.taille_octets)} /> : null}
          </Groupe>
        )}
        {decoupe ? (
          <Groupe titre={`${fr("Couches sur", "Layers on")} ${a.nom} · ${decoupe.total}`}>
            <div className="px-3.5 py-3.5">
              <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${Math.min(16, decoupe.total)}, minmax(0, 1fr))` }}>
                {Array.from({ length: totalIci }, (_, i) => (
                  <div key={i} title={`${fr("Couche", "Layer")} ${i + 1}`} className={`h-4 rounded-[3px] ${i < gpuIci ? "bg-foreground" : "bg-foreground/20"}`} />
                ))}
                {autres.flatMap((z: any) => Array.from({ length: z.couches }, (_, i) => (
                  <div key={`${z.id}${z.lieu}${i}`} title={`${z.nom} · ${lieu(z.lieu)}`} className="h-4 rounded-[3px]" style={{ background: fondCouche(teinte(z.id), z.lieu) }} />
                )))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground">
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-foreground" />GPU · {gpuIci}</span>
                <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-foreground/20" />{fr("Processeur", "CPU")} · {totalIci - gpuIci}</span>
                {autres.map((z: any) => (
                  <span key={z.id + z.lieu} className="flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: fondCouche(teinte(z.id), z.lieu) }} />{z.nom} {lieu(z.lieu)} · {z.couches}</span>
                ))}
              </div>
            </div>
            {gpuIci === 0 && <Rang k="GPU" v={<span className="text-[11.5px]">{a.acceleration === "cpu" ? fr("pas de GPU utilisable", "no usable GPU") : ailleurs > 0 ? fr("découpé : version processeur", "split: CPU build") : fr("non utilisé", "unused")}</span>} />}
          </Groupe>
        ) : null}
        <Groupe titre="llama.cpp">
          <Rang k={t("Contexte")} v={`${entier(r.contexte)}${arch.context_max ? ` / ${entier(arch.context_max)}` : ""}`} />
          <Rang k="KV cache" v={`${r.type_k ?? "f16"} / ${r.type_v ?? r.type_k ?? "f16"}`} />
          <Rang k="Flash attention" v={r.flash ? fr("activé", "on") : fr("désactivé", "off")} />
          <Rang k="Threads" v={r.threads ?? "–"} />
          <Rang k={t("Micro-lot")} v={r.micro_lot ?? "–"} />
          {r.streaming && <Rang k={fr("Poids lus sur le disque", "Weights from disk")} v={fr("oui", "yes")} />}
          {mo?.chargement_s != null && <Rang k={fr("Chargement", "Load")} v={duree(mo.chargement_s)} />}
          {mo?.variante && <Rang k={fr("Version", "Build")} v={<span className="text-[11.5px]">{mo.variante}</span>} />}
        </Groupe>


        <Groupe titre={fr("Modèle", "Model")}>
          <Rang k={fr("Dépôt", "Repository")} v={<span className="text-[11.5px]">{fiche?.depot ?? "–"}</span>} />
          <Rang k="Architecture" v={arch.architecture ?? "–"} />
          {arch.nb_param && <Rang k={fr("Paramètres", "Parameters")} v={`${nombre(arch.nb_param / 1e9, 2)} B`} />}
          {arch.num_kv_heads && <Rang k="KV heads · head dim" v={`${arch.num_kv_heads} · ${arch.head_dim ?? "–"}`} />}
          {fiche?.taille_octets ? <Rang k={fr("Fichier", "File")} v={`${fiche.format} · ${octets(fiche.taille_octets)}`} /> : null}
        </Groupe>

        <Groupe titre={fr("Matériel", "Hardware")}>
          <Rang k={a.fiche?.nom_carte ?? a.nom} sous={a.fiche?.type_memoire} v={a.fiche?.bande_passante_go_s ? `${nombre(a.fiche.bande_passante_go_s, 1)} Go/s` : "–"} />
          {m?.coeurs_total && <Rang k={fr("Cœurs", "Cores")} sous={m.gouverneur} v={`${m.coeurs_actifs ?? m.coeurs_total} / ${m.coeurs_total}${m.freq_max_mhz ? ` · ${entier(m.freq_max_mhz)} MHz` : ""}`} />}
          {m?.ram_totale && <Rang k={t("Mémoire")} v={octets(m.ram_totale)} />}
          {m?.disque_libre && <Rang k={fr("Disque libre", "Free disk")} v={octets(m.disque_libre)} />}
        </Groupe>

      </>)}
    </aside>
  );
}

// Panneau latéral d'une discussion servie par une connexion (API) : même forme que celui des edges
// (en cours, connexion en direct, dernière réponse, sur la discussion), avec ce qu'un moteur distant laisse lire.
function PanneauConnexion({ c, d, derniere, vitesseLive, fermer }: { c?: Connexion; d: any; derniere: any; vitesseLive: number | null; fermer: () => void }) {
  const fr = (u: string, v: string) => (langueActuelle() === "fr" ? u : v);
  const x = derniere?.mesures ?? {};
  const [direct, setDirect] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  useEffect(() => {
    if (!c) return;
    let fini = false;
    const lire = () => {
      api<any>(`/api/connexions/${c.id}/direct`).then((r) => !fini && setDirect(r), () => {});
      api<any>(`/api/connexions/${c.id}/stats?periode=24h`).then((r) => !fini && setStats(r), () => {});
    };
    lire(); const t = setInterval(lire, 5000);
    return () => { fini = true; clearInterval(t); };
  }, [c?.id, derniere?.id]);
  const m = c?.infos.modeles.find((z) => z.id === d.modele);
  const vitesse = vitesseLive ?? x.ecriture_tokens_s;
  const reponses = d.messages.filter((z: any) => z.mesures?.ecriture_tokens_s != null).map((z: any) => z.mesures);
  const recentes = (stats?.recentes ?? []).filter((r: any) => r.ecriture).slice(0, 20).reverse();
  const charge = direct?.modele && (direct.modele.id === d.modele || direct.modele.nom === d.modele);
  return (
    <aside className="flex w-[340px] shrink-0 flex-col overflow-auto border-l-[0.5px] border-border">
      <div className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between bg-background px-4">
        <a href="#" onClick={(e) => { e.preventDefault(); if (c) ouvrirConnexion(c.id); }} className="flex min-w-0 items-center gap-2 text-[13px] font-medium !text-foreground !no-underline">
          <MarqueConnexion genre={c?.genre} /><span className="truncate">{c?.nom ?? "API"}</span><span className="text-[11.5px] font-normal text-muted-foreground">API</span>
        </a>
        <button className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent" aria-label={t("Fermer")} onClick={fermer}><X size={15} /></button>
      </div>

      <Groupe titre={fr("En cours", "Running")}>
        <Rang k={m?.nom ?? nomModele(d.modele)} sous={[m?.famille, m?.params].filter(Boolean).join(" · ")} v={m?.quant ?? "–"} />
        <div className="px-3.5 pt-3 pb-3">
          <span className={`text-2xl font-semibold tabular-nums ${vitesse ? "" : "text-muted-foreground"}`}>{vitesse ? nombre(vitesse, 1) : "–"}<span className="ml-1.5 text-[12px] font-normal text-muted-foreground">t/s {vitesseLive ? fr("en direct", "live") : vitesse ? fr("mesuré", "measured") : fr("pas encore mesuré", "not measured yet")}</span></span>
          {stats?.ecriture_mediane ? <div className="mt-1 text-[11px] text-muted-foreground">{fr("médiane 24 h", "24 h median")} {nombre(stats.ecriture_mediane, 1)} t/s</div> : null}
        </div>
        <Rang k={fr("Chargé en mémoire", "Loaded in memory")} v={charge ? fr("oui", "yes") : fr("non", "no")} />
        {charge && direct?.vram ? <Rang k="VRAM" v={octets(direct.vram)} /> : null}
        {charge && direct?.contexte ? <Rang k={fr("Contexte", "Context")} v={`${entier(direct.contexte)} tokens`} /> : null}
        {direct?.slots_total ? <Rang k="Slots" v={`${direct.slots_occupes ?? 0} / ${direct.slots_total}`} /> : null}
        {m?.taille ? <Rang k={fr("Fichier", "File")} v={octets(m.taille)} /> : null}
      </Groupe>

      <Groupe titre={fr("Connexion en direct", "Live connection")}>
        <Rang k={fr("Moteur d'inférence", "Inference engine")} v={`${c?.infos.moteur ?? "–"}${c?.infos.version ? ` ${c.infos.version}` : ""}`} />
        <Rang k={fr("Adresse", "Address")} v={c?.url.replace(/^https?:\/\//, "") ?? "–"} />
        {c?.infos.latence_ms != null && <Rang k={fr("Réponse réseau", "Network latency")} v={`${nombre(c.infos.latence_ms, 0)} ms`} />}
        {c?.infos.acceleration && <Rang k={fr("Accélération", "Acceleration")} v={c.infos.acceleration} />}
        {recentes.length > 1 && <Jauge k={fr("Vitesse des dernières requêtes", "Speed of recent requests")} v={`${stats.n} ${fr("en 24 h", "in 24 h")}`} valeurs={recentes.map((r: any) => r.ecriture)} max={Math.max(...recentes.map((r: any) => r.ecriture)) * 1.1} />}
        {stats?.ttft_mediane != null && <Rang k={fr("TTFT médian", "Median TTFT")} v={duree(stats.ttft_mediane)} />}
      </Groupe>

      <Groupe titre={fr("Dernière réponse", "Last answer")}>
        {x.ttft_s == null && x.n_gen == null && !vitesseLive ? (
          <div className="px-3.5 py-3 text-[12.5px] text-muted-foreground">{fr("Les mesures (vitesse, TTFT, prefill, durée) s'affichent ici après la première réponse.", "Speed, TTFT, prefill and duration appear here after the first answer.")}</div>
        ) : (<>
          {x.ttft_s != null && <Rang k="TTFT" v={duree(x.ttft_s)} />}
          {x.n_prompt != null && <Rang k="Prompt" v={`${entier(x.n_prompt)} tokens${x.prefill_tokens_s ? ` · ${nombre(x.prefill_tokens_s, 1)} t/s` : ""}`} />}
          {x.n_gen != null && <Rang k={fr("Génération", "Generation")} v={`${entier(x.n_gen)} tokens`} />}
          {x.duree_s != null && <Rang k={fr("Durée totale", "Total time")} v={duree(x.duree_s)} />}
        </>)}
      </Groupe>

      {reponses.length > 1 && (
        <Groupe titre={fr(`Sur la discussion · ${reponses.length} réponses`, `This chat · ${reponses.length} answers`)}>
          <Jauge k={fr("Vitesse par réponse", "Speed per answer")} v={`${nombre(Math.min(...reponses.map((z: any) => z.ecriture_tokens_s)), 1)}–${nombre(Math.max(...reponses.map((z: any) => z.ecriture_tokens_s)), 1)} t/s`}
            valeurs={reponses.map((z: any) => z.ecriture_tokens_s)} max={Math.max(...reponses.map((z: any) => z.ecriture_tokens_s)) * 1.1} />
          <Rang k={fr("Tokens générés", "Tokens generated")} v={entier(reponses.reduce((n: number, z: any) => n + (z.n_gen ?? 0), 0))} />
        </Groupe>
      )}
    </aside>
  );
}
