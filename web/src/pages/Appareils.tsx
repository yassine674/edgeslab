import {
  MessagesSquare,
  RotateCcw,
  SlidersHorizontal,
  ChevronRight,
  Cpu,
  Gauge,
  MemoryStick,
  Monitor,
  MonitorPlay,
  Network,
  Pencil,
  Power,
  Thermometer,
  Trash2,
  TriangleAlert,
  Maximize2,
  X,
  Plug,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  api,
  suivreTache,
  toast,
  useEtat,
  type Appareil,
} from "../api";
import { Barre } from "../components/commun";
import { RoutesAppareil } from "../components/Routes";
import {
  Groupe,
  MiniEcran,
  Rangee,
} from "../components/Fluent";
import { ComparaisonMemoire, Trace } from "../components/graphiques";
import { DepannageDialogue } from "../components/Depannage";
import { ouvrirInterface, ReglageLanEdge } from "../components/InterfaceEdge";
import { LogoDepot } from "../components/LogoDepot";
import { FicheGroupe } from "../components/FicheGroupe";
import { InfosEdge, ModelesEdge, SanteEdge, SuiviEdge, Titre } from "../components/FicheEdge";
import { VncDirect } from "../components/Ecran";
import { t, useLangue } from "../i18n";
import {
  depuis,
  entier,
  etatEdge,
  libelleEtat,
  lien,
  naviguer,
  nombre,
  nomModele,
  octets,
  useRoute,
} from "../outils";
import { TableauAppareils } from "../components/TableauAppareils";
import { ArrowLeft } from "lucide-react";
import { Orbe, etatOrbe } from "../components/Orbe";
import { RooflineAppareil } from "../components/Roofline";
import { EtatTache, libelleTache, lienTache } from "./Accueil";
import {
  Ajouter,
  ChoixMoteur,
  EchecMoteur,
  SuiviInstallation,
  type OptionMoteur,
} from "./Ajouter";

const fr = (f: string, e: string) =>
  document.documentElement.lang === "en" ? e : f;

export function Appareils() {
  useLangue();
  const { parties, params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const ajouter = params.get("ajouter") === "1";
  const id = parties[1];
  const liste = Object.values(appareils).sort(
    (a, b) =>
      Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom),
  );
  const choisi = id ? appareils[id] : undefined;
  const ici = id ? `/appareils/${id}` : "/appareils";

  if (ajouter)
    return (
      <>
        <Barre
          fil={
            <>
              <a href="/appareils" onClick={(e) => lien(e, "/appareils")}>
                {t("Appareils")}
              </a>
              <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
            </>
          }
          titre={t("Ajouter un appareil")}
        />
        <div className="page">
          <div className="contenu">
            <Ajouter fermer={() => naviguer(ici)} />
          </div>
        </div>
      </>
    );
  const groupe = params.get("groupe");
  const retour = (
    <button type="button" onClick={() => (history.length > 1 ? history.back() : naviguer("/appareils"))} title={fr("Retour", "Back")}
      className="-ml-1 mr-1 grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">
      <ArrowLeft size={18} />
    </button>
  );
  if (!choisi && !groupe) return <div className="h-full overflow-auto"><TableauAppareils liste={liste} taches={taches} /></div>;
  if (!choisi && groupe)
    return (
      <>
        <Barre fil={retour} titre={groupe === "nouveau" ? fr("Nouveau groupe", "New group") : fr("Groupe", "Group")} />
        <div className="page"><div className="contenu"><FicheGroupe id={groupe} appareils={liste} /></div></div>
      </>
    );
  return (
    <>
      {choisi ? (
        <Barre
          fil={retour}
          titre={choisi.nom}
        />
      ) : (
        <Barre titre={t("Appareils")} />
      )}
      <div className="page">
        <div className="contenu">
          {choisi ? (
            <FicheAppareil key={choisi.id} a={choisi} />
          ) : (
            <TableauAppareils liste={liste} taches={taches} />
          )}
        </div>
      </div>
    </>
  );
}

export function MesureCarte({
  titre,
  valeur,
  serie,
  max,
  couleur,
}: {
  titre: string;
  valeur: string;
  serie: (number | undefined)[];
  max?: number;
  couleur?: string;
}) {
  return (
    <div className="mesure-carte">
      <span className="tres-faible petit">{titre}</span>
      <span style={{ gridRow: "1 / 3", gridColumn: 2 }}>
        <Trace
          valeurs={serie.slice(-120)}
          max={max}
          couleur={couleur}
          largeur={110}
          hauteur={30}
        />
      </span>
      <span className="num" style={{ fontSize: 17, fontWeight: 600 }}>
        {valeur}
      </span>
    </div>
  );
}

function FicheAppareil({ a }: { a: Appareil }) {
  const [onglet, setOnglet] = useState<"apercu" | "connexion" | "infos">("apercu");
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const [details, setDetails] = useState<any>(null);
  const [partage, setPartage] = useState(false);
  const [plein, setPlein] = useState(0);
  const bureau = !!mat_bureau(a);
  const [gui, setGui] = useState<{ gestionnaire: string; actif: boolean } | null>(null);
  const [guiOccupe, setGuiOccupe] = useState(false);
  const [guiErreur, setGuiErreur] = useState("");
  useEffect(() => {
    if (!a.en_ligne) return;
    api(`/api/appareils/${a.id}/bureau`).then(setGui, () => setGui(null));
  }, [a.id, a.en_ligne]);
  const [lib, setLib] = useState<any>(null);
  const [depanner, setDepanner] = useState(false);
  const [libOccupe, setLibOccupe] = useState(false);
  const libererMemoire = async (restaurer = false) => {
    setLibOccupe(true);
    try {
      const r: any = await api(`/api/appareils/${a.id}/memoire/${restaurer ? "restaurer" : "liberer"}`, { methode: "POST" });
      setLib(r);
      toast(r?.services_relances ? fr(`${r.services_relances.length} service(s) relancé(s)`, `${r.services_relances.length} service(s) restarted`)
        : r?.disponible_apres ? fr(`${Math.round((r.disponible_apres - r.disponible_avant) / 1048576)} Mo libérés`, `${Math.round((r.disponible_apres - r.disponible_avant) / 1048576)} MB freed`) : fr("Fait", "Done"));
    } catch (e: any) {
      toast(e?.message ?? String(e), "erreur");
    } finally {
      setLibOccupe(false);
    }
  };
  const basculerGui = async () => {
    if (!gui) return;
    setGuiOccupe(true);
    setGuiErreur("");
    try {
      if (gui.actif) setPartage(false);
      setGui(
        await api(`/api/appareils/${a.id}/bureau`, {
          methode: "POST",
          corps: { actif: !gui.actif },
        }),
      );
    } catch (e: any) {
      setGuiErreur(e?.message ?? String(e));
    } finally {
      setGuiOccupe(false);
    }
  };
  const [connexion, setConnexion] = useState(false);
  const connecter = async () => {
    setConnexion(true);
    try {
      const r: any = await api(`/api/appareils/${a.id}/connecter`, { methode: "POST" });
      toast(r?.en_ligne ? fr("Appareil joint", "Device reached") : fr("Aucune route ne répond pour l'instant : la reconnexion automatique continue.", "No route answers yet: automatic reconnection goes on."), r?.en_ligne ? undefined : "erreur");
    } catch (e: any) {
      toast(e?.message ?? String(e), "erreur");
    } finally {
      setConnexion(false);
    }
  };
  const [renommer, setRenommer] = useState(false);
  const [nom, setNom] = useState(a.nom);
  const m = a.mesure;
  const mat = a.materiel ?? {};
  const e = etatEdge(a, taches);

  useEffect(() => {
    api(`/api/appareils/${a.id}`)
      .then(setDetails)
      .catch(() => {});
  }, [a.id, a.modeles_locaux?.length, a.moteur?.etat]);

  const historique = Object.values(taches)
    .filter((x) => x.appareil === a.id)
    .sort((x, y) => y.cree - x.cree)
    .slice(0, 12);
  const enCours = historique.find((x) => x.etat === "en_cours");
  const liaison =
    a.liaison?.type === "passerelle" || a.liaison?.type === "via"
      ? `${fr("câble", "cable")} · ${appareils[a.liaison.via!]?.nom ?? a.liaison.via ?? ""}`
      : a.liaison?.type === "tailscale"
        ? "Tailscale"
        : a.liaison?.type === "iroh"
        ? "iroh"
        : a.liaison?.type === "pont"
        ? "Funnel"
        : "SSH";
  const accel =
    a.acceleration === "cpu"
      ? fr("processeur seul", "CPU only")
      : a.acceleration.toUpperCase();

  return (
    <>
      <div className={`heros${partage ? " partage" : ""}`}>
        <div className="heros-ecran">
          <MiniEcran
            a={a}
            grand
            contenu={partage ? <VncDirect a={a} plein={plein} /> : undefined}
          />
          {bureau && (
            <div className="heros-ecran-actions">
              {partage ? (
                <>
                  <button
                    className="btn petit"
                    onClick={() => setPlein(Date.now())}
                  >
                    <Maximize2 size={13} /> {fr("Plein écran", "Full screen")}
                  </button>
                  <button
                    className="btn petit"
                    onClick={() => setPartage(false)}
                  >
                    <X size={13} /> {fr("Arrêter le partage", "Stop sharing")}
                  </button>
                </>
              ) : null}
            </div>
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          {renommer ? (
            <form
              style={{ display: "flex", gap: 8 }}
              onSubmit={async (ev) => {
                ev.preventDefault();
                await api(`/api/appareils/${a.id}`, {
                  methode: "PATCH",
                  corps: { nom },
                });
                setRenommer(false);
              }}
            >
              <input
                className="champ"
                value={nom}
                onChange={(ev) => setNom(ev.target.value)}
                autoFocus
                style={{ maxWidth: 260 }}
              />
              <button className="btn principal">{t("Renommer")}</button>
            </form>
          ) : (
            <div className="heros-nom">
              {a.nom}
              <button
                className="btn fantome petit icone"
                onClick={() => setRenommer(true)}
                aria-label={t("Renommer")}
                title={t("Renommer")}
              >
                <Pencil size={14} />
              </button>
            </div>
          )}
          <div className="heros-sous">
            {a.fiche.nom_carte} · {mat.systeme ?? "–"}
          </div>
          <div className="heros-etat">
            <Orbe etat={etatOrbe(a, taches)} />
            {libelleEtat(e)} · {liaison}
            {a.liaison?.type === "direct" && a.liaison.adresse ? ` (${a.liaison.adresse})` : ""}
          </div>
          {a.statut === "approuve" && (
            <div className="mt-3.5 flex flex-nowrap gap-2 whitespace-nowrap">
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors disabled:opacity-40 bg-foreground text-background hover:bg-foreground/85" disabled={connexion}
                title={a.en_ligne ? fr("Remesure toutes les routes tout de suite et prend la meilleure.", "Measures every route now and takes the best one.") : fr("Essaie toutes les routes tout de suite, sans attendre la reconnexion automatique.", "Tries every route now, without waiting for automatic reconnection.")}
                onClick={connecter}>
                <Plug size={15} strokeWidth={1.7} className={connexion ? "tourne" : undefined} />{connexion ? fr("Connexion…", "Connecting…") : a.en_ligne ? fr("Reconnecter", "Reconnect") : fr("Connecter", "Connect")}
              </button>
              {a.en_ligne && (<>
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] transition-colors disabled:opacity-40 bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]" disabled={!bureau} title={!bureau ? fr("Aucun bureau détecté sur cet appareil", "No desktop detected on this device") : t("Le partage ne tourne que pendant que ce panneau est ouvert.")}
                onClick={() => setPartage(!partage)}>
                <MonitorPlay size={15} strokeWidth={1.7} />{partage ? fr("Arrêter le partage", "Stop sharing") : fr("Partager l'écran", "Share screen")}
              </button>
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3.5 text-[13px] text-foreground transition-colors hover:bg-foreground/[0.1]" onClick={() => setDepanner(true)}>
                <SlidersHorizontal size={15} strokeWidth={1.7} />{fr("Diagnostic et réglages", "Diagnose and tune")}
              </button>
              </>)}
            </div>
          )}
        </div>
        <div className="heros-chiffres">
          <div className="chiffre">
            <MemoryStick size={20} strokeWidth={1.6} />
            <span className="chiffre-val num">
              {m && a.en_ligne
                ? `${octets(m.ram_utilisee)} / ${octets(m.ram_totale)}`
                : octets(mat.ram_totale)}
            </span>
            <span className="chiffre-nom">{t("Mémoire")}</span>
          </div>
          <div className="chiffre">
            <Gauge size={20} strokeWidth={1.6} />
            <span className="chiffre-val num">
              {m && a.en_ligne
                ? `${entier(m.cpu_pct)} %`
                : `${mat.coeurs_physiques ?? "–"} ${fr("cœurs", "cores")}`}
            </span>
            <span className="chiffre-nom">{t("Processeur")}</span>
          </div>
          <div className="chiffre">
            <Thermometer size={20} strokeWidth={1.6} />
            <span className="chiffre-val num">
              {m?.temp_c != null && a.en_ligne
                ? `${nombre(m.temp_c, 0)} °C`
                : "–"}
            </span>
            <span className="chiffre-nom">{t("Température")}</span>
          </div>
          <div className="chiffre">
            <Cpu size={20} strokeWidth={1.6} />
            <span className="chiffre-val">{accel}</span>
            <span className="chiffre-nom">{t("Accélération")}</span>
          </div>
        </div>
      </div>

      {!a.en_ligne && a.probleme && (
        <div
          className="info-bloc"
          style={{
            display: "flex",
            gap: 10,
            alignItems: "flex-start",
            marginTop: 16,
          }}
        >
          <TriangleAlert
            size={16}
            style={{ flex: "none", marginTop: 2, color: "var(--warn)" }}
          />
          <span>
            <span className="gras">{t("Hors connexion")}</span>
            {a.vu ? ` · ${fr("vu pour la dernière fois", "last seen")} ${depuis(a.vu)}` : ""}
            <span className="petit tres-faible" style={{ display: "block" }}>{a.probleme.message}</span>
            <span className="petit faible" style={{ display: "block", marginTop: 4 }}>
              {fr(
                "Reconnexion automatique : EdgesLab guette l'appareil toutes les 2 secondes sur chaque route (réseau local, câble, Internet) et reprend dès qu'il répond. Rien à faire.",
                "Automatic reconnection: EdgesLab checks the device every 2 seconds on every route (local network, cable, Internet) and resumes as soon as it answers. Nothing to do.",
              )}
            </span>
            {a.probleme.code === "empreinte" && (
              <span
                className="petit faible"
                style={{ display: "block", marginTop: 4 }}
              >
                {fr(
                  "EdgesLab refuse de se connecter : si l'appareil a été réinstallé, retirez-le puis ajoutez-le à nouveau.",
                  "EdgesLab refuses to connect: if the device was reinstalled, remove it and add it again.",
                )}
              </span>
            )}
          </span>
        </div>
      )}

      {enCours && (
        <a
          className="info-bloc"
          href={lienTache(enCours)}
          onClick={(ev) => lien(ev, lienTache(enCours))}
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto",
            gap: 12,
            marginTop: 16,
            color: "var(--ink)",
            alignItems: "center",
          }}
        >
          <span>
            <span className="gras">{libelleTache(enCours)}</span> ·{" "}
            {nomModele(enCours.modele)}
          </span>
          <EtatTache x={enCours} />
        </a>
      )}

      <div className="mt-6 mb-1">
        <span className="inline-flex rounded-full bg-foreground/[0.05] p-[3px]">
          {([["apercu", fr("Aperçu", "Overview")], ["connexion", fr("Connexion", "Connection")], ["infos", fr("Informations", "Information")]] as const).map(([k, n]) => (
            <button key={k} type="button" onClick={() => setOnglet(k)}
              className={`rounded-full px-4 py-1.5 text-[13px] transition-colors ${onglet === k ? "bg-background font-medium text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.12)] dark:bg-white/[0.12]" : "text-muted-foreground hover:text-foreground"}`}>{n}</button>
          ))}
        </span>
      </div>

      {onglet === "apercu" && <>
      {a.aide && <Groupe titre={fr("Répartition", "Split")}>
        {a.aide && (
          <Rangee
            icone={<Network size={20} strokeWidth={1.6} />}
            titre={fr("Prête sa mémoire à un modèle réparti", "Lends its memory to a split model")}
            description={`ggml-rpc-server · ${a.aide.hote}:${a.aide.port}${a.mesure?.aide_rss ? ` · ${octets(a.mesure.aide_rss)}` : ""}`}
          />
        )}
      </Groupe>}
      <Titre>{fr("Suivi", "Monitoring")}</Titre>
      {a.en_ligne && m ? <SuiviEdge a={a} /> : <p className="faible petit">{fr("Les mesures reviennent dès que l'appareil se reconnecte.", "Measurements come back as soon as the device reconnects.")}</p>}
      {a.en_ligne && <><Titre droite={(a.sante ?? []).length ? `${(a.sante ?? []).length} ${fr("points", "points")}` : undefined}>{t("Santé de l'appareil")}</Titre><SanteEdge a={a} /></>}
      {a.en_ligne && a.statut === "approuve" && <>
      <Titre>{fr("Actions", "Actions")}</Titre>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={!bureau} onClick={() => setPartage(!partage)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><MonitorPlay size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{partage ? fr("Arrêter le partage", "Stop sharing") : fr("Partager l'écran", "Share screen")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{bureau ? fr("Voir et piloter le bureau de l'appareil", "See and control the device desktop") : fr("Aucun bureau détecté", "No desktop detected")}</span></span>
          </button>
          {gui?.gestionnaire && (
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={guiOccupe} onClick={basculerGui}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><Monitor size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{gui?.actif ? fr("Éteindre le bureau", "Turn off desktop") : fr("Allumer le bureau", "Turn on desktop")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{guiErreur || (gui?.actif ? fr("Libère jusqu'à 500 Mo pour le modèle", "Frees up to 500 MB for the model") : fr("La mémoire est réservée au modèle", "Memory is reserved for the model"))}</span></span>
          </button>
          )}
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={libOccupe} onClick={() => libererMemoire(false)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><Gauge size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{libOccupe ? "…" : fr("Libérer la mémoire", "Free up memory")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{fr("Arrête les services inutiles, vide caches et swap", "Stops unneeded services, clears caches and swap")}</span></span>
          </button>
          {lib?.services_arretes?.length > 0 && (
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={libOccupe} onClick={() => libererMemoire(true)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><RotateCcw size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{fr("Relancer les services", "Restart services")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{fr("Remet ce que « Libérer » a arrêté", "Brings back what Free up stopped")}</span></span>
          </button>
          )}
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={false} onClick={() => ouvrirInterface(a)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><MessagesSquare size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{fr("Interface de l'edge", "Edge interface")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{fr("Les discussions de l'appareil, même PC éteint", "Device conversations, even with the PC off")}</span></span>
          </button>
          <button type="button" className="group flex items-start gap-3 rounded-2xl border-[0.5px] border-border p-4 text-left transition-colors hover:bg-foreground/[0.03] disabled:opacity-45 disabled:hover:bg-transparent dark:border-white/[0.08] dark:bg-white/[0.025]" disabled={false} onClick={() => setDepanner(true)}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-foreground/[0.06] text-foreground/80"><SlidersHorizontal size={17} strokeWidth={1.7} /></span>
            <span className="min-w-0"><span className="block text-[13.5px] font-medium">{fr("Diagnostic et réglages", "Diagnose and tune")}</span><span className="block text-[12px] leading-snug text-muted-foreground">{fr("Vérifie l'agent, le moteur et la liaison", "Checks the agent, engine and link")}</span></span>
          </button>
        </div>
      </>}
      <ModelesEdge a={a} />
      </>}

      {onglet === "connexion" && <><RoutesAppareil a={a} /><Groupe titre={fr("Interface de l'edge", "Edge interface")}><ReglageLanEdge a={a} /></Groupe></>}
      {depanner && <DepannageDialogue appareil={a.id} nom={a.nom} onFermer={() => setDepanner(false)} />}

      {onglet === "infos" && <>
      <InfosEdge a={a} accel={accel} />
      <ModelesEdge a={a} />
      {a.en_ligne && a.moteur?.etat === "pret" && a.moteur.modele && <RooflineAppareil appareil={a.id} modele={a.moteur.modele} />}
      <Titre>{fr("Inférence", "Inference")}</Titre>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-2xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
          <div className="mb-2 text-[12.5px] text-muted-foreground">{fr("Moteur d'inférence", "Inference engine")}</div>
          <MoteurChoisi a={a} />
        </div>
        <div className="rounded-2xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025] flex items-center gap-3">
          {a.moteur?.modele ? <LogoDepot depot={a.moteur.modele} taille={36} /> : <span className="grid size-9 place-items-center rounded-[10px] bg-foreground/[0.06]"><Power size={17} strokeWidth={1.7} /></span>}
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] text-muted-foreground">{fr("Modèle chargé", "Loaded model")}</div>
            <div className="truncate text-[14px] font-medium">{a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : a.moteur?.etat === "demarrage" ? t("Chargement du modèle") : a.moteur?.etat === "erreur" ? t("Erreur") : t("Aucun modèle chargé")}</div>
            <div className="text-[12px] text-muted-foreground">{a.moteur?.etat === "pret" ? `${t("Chargement")} ${nombre(a.moteur.chargement_s, 1)} s · ${octets(a.moteur.memoire_octets)}` : a.moteur?.detail || fr("Se charge quand on discute ou qu'on lance un test", "Loads when you chat or run a test")}</div>
          </div>
          {a.moteur?.etat === "pret" && <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[13px] text-foreground transition-colors hover:bg-foreground/[0.1] disabled:opacity-40" onClick={() => api(`/api/appareils/${a.id}/moteur/arreter`, { corps: {} }).catch((err: any) => toast(err.message, "erreur"))}>{t("Arrêter le moteur")}</button>}
        </div>
      </div>
      {(details?.observations ?? []).length > 0 && <>
        <Titre droite={`${details.observations.length} ${fr("comparaisons", "comparisons")}`}>{t("Estimation contre mesure")}</Titre>
        <div className="rounded-2xl border-[0.5px] border-border p-4 dark:border-white/[0.08] dark:bg-white/[0.025] estimation-carte">
            {(() => {
              const o =
                details.observations.find((x: any) => x.detail?.estime) ?? null;
              return (
                o && (
                  <div className="observation-detail">
                    <div className="petit faible">
                      {t("Mémoire au chargement")} · {nomModele(o.modele)} ·{" "}
                      {entier(o.reglages?.contexte)} tokens
                    </div>
                    <ComparaisonMemoire
                      estime={o.detail.estime}
                      rapporte={o.detail.rapporte}
                      mesure={o.mesure_octets}
                    />
                  </div>
                )
              );
            })()}
            {a.surcout_moteur != null && (
              <p className="petit faible" style={{ margin: "0 0 10px" }}>
                {t("Surcoût du moteur mesuré sur cet appareil")} :{" "}
                <span className="num">{octets(a.surcout_moteur)}</span>
              </p>
            )}
            <div className="defile-x">
              <table className="donnees">
                <thead>
                  <tr>
                    <th>{t("Modèle")}</th>
                    <th className="d">{t("Contexte")}</th>
                    <th className="d">{t("Estimé")}</th>
                    <th className="d">llama.cpp</th>
                    <th className="d">{t("Mesuré")}</th>
                    <th className="d">{fr("Écart", "Gap")}</th>
                  </tr>
                </thead>
                <tbody>
                  {details.observations.slice(0, 8).map((o: any) => (
                    <tr key={o.id}>
                      <td>{nomModele(o.modele)}</td>
                      <td className="num d">{entier(o.reglages?.contexte)}</td>
                      <td className="num d">≈ {octets(o.estime_octets)}</td>
                      <td className="num d">
                        {o.detail?.rapporte
                          ? octets(
                              Object.values(
                                o.detail.rapporte as Record<string, number>,
                              ).reduce((x, y) => x + y, 0),
                            )
                          : "–"}
                      </td>
                      <td className="num d">{octets(o.mesure_octets)}</td>
                      <td className="num d faible">
                        {o.estime_octets
                          ? `${o.mesure_octets > o.estime_octets ? "+" : ""}${entier((100 * (o.mesure_octets - o.estime_octets)) / o.estime_octets)} %`
                          : "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </div>
      </>}
      <Titre droite={historique.length ? `${historique.length}` : undefined}>{t("Historique")}</Titre>
      <div className="overflow-hidden rounded-2xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025] [&>a]:border-t-[0.5px] [&>a]:border-border [&>a]:px-4 [&>a]:py-2.5 [&>a:first-child]:border-t-0 [&>a:hover]:bg-foreground/[0.03]">
        {historique.length === 0 && <p className="m-0 px-4 py-3 text-[13px] text-muted-foreground">{t("Aucune tâche pour l'instant.")}</p>}
          {historique.map((x) => (
            <a
              key={x.id}
              href={lienTache(x)}
              onClick={(ev) => lien(ev, lienTache(x))}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto auto",
                gap: 12,
                alignItems: "center",
                color: "var(--ink)",
              }}
            >
              <span>
                {libelleTache(x)}{" "}
                <span className="tres-faible">· {nomModele(x.modele)}</span>
              </span>
              <span className="tres-faible petit">{depuis(x.cree)}</span>
              <EtatTache x={x} />
            </a>
          ))}
      </div>
      <div className="mt-7 flex items-center justify-between gap-4 rounded-2xl border-[0.5px] border-border px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.025]">
        <div><div className="text-[13.5px] font-medium">{fr("Retirer l'appareil", "Remove the device")}</div><div className="text-[12px] text-muted-foreground">{fr("Efface aussi la clé du PC sur l'appareil", "Also deletes the PC key on the device")}</div></div>
        <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[13px] text-foreground hover:bg-foreground/[0.1]"
          onClick={async () => { if (!confirm(`${fr("Retirer", "Remove")} ${a.nom} ?`)) return; await api(`/api/appareils/${a.id}`, { methode: "DELETE" }); naviguer("/appareils"); }}>
          <Trash2 size={15} strokeWidth={1.7} />{fr("Retirer", "Remove")}
        </button>
      </div>
      </>}
    </>
  );
}

function mat_bureau(a: Appareil) {
  return a.materiel?.ecran?.bureau || a.materiel?.ecran?.vnc_actif;
}

function langueEn() {
  return document.documentElement.lang === "en";
}

// moteur d'inférence choisi pour l'appareil, et changement (essayé sur l'appareil avant d'être gardé)
function MoteurChoisi({ a }: { a: Appareil }) {
  const [ouvert, setOuvert] = useState(false);
  const [options, setOptions] = useState<{
    moteurs: OptionMoteur[];
    conseil: string | null;
  } | null>(null);
  const [variante, setVariante] = useState<string | null>(null);
  const [suivi, setSuivi] = useState<any[]>([]);
  const [fin, setFin] = useState<any>(null);
  const [progression, setProgression] = useState<number | null>(null);
  const [enCours, setEnCours] = useState(false);
  const choix = a.moteur_choisi;

  function ouvrir() {
    setOuvert(true);
    setFin(null);
    setSuivi([]);
    api(`/api/appareils/${a.id}/moteurs`).then((r) => {
      setOptions(r);
      setVariante(
        choix?.variante ??
          r.moteurs.find((o: OptionMoteur) => o.recommande)?.variante ??
          null,
      );
    });
  }

  async function installer() {
    try {
      const { tache } = await api<{ tache: string }>(
        `/api/appareils/${a.id}/moteur`,
        { corps: { variante } },
      );
      setEnCours(true);
      setSuivi([]);
      setFin(null);
      suivreTache(tache, (ev) => {
        if (ev.type === "etape") setSuivi((x) => [...x, ev]);
        else if (ev.type === "progression") setProgression(ev.valeur ?? null);
        else if (ev.type === "termine") {
          setFin({ moteur: ev.resultat });
          setEnCours(false);
        } else if (ev.type === "erreur") {
          setFin({ erreur: ev.message });
          setEnCours(false);
        }
      });
    } catch (err: any) {
      toast(err.message, "erreur");
    }
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div
        style={{
          display: "flex",
          gap: 10,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <Cpu size={15} style={{ color: "var(--ink-3)" }} />
        {choix ? (
          <>
            <span className="gras">{choix.titre ?? choix.variante}</span>
            <span className="mono tres-faible petit">{choix.variante}</span>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><span className={`size-1.5 rounded-full ${choix.ok ? "bg-[var(--ok-fonce)]" : "bg-red-500"}`} />{choix.ok ? (langueEn() ? "tried on the device" : "essayé sur l'appareil") : (langueEn() ? "does not start" : "ne démarre pas")}</span>
          </>
        ) : (
          <span className="faible">
            {langueEn()
              ? "No inference engine chosen yet"
              : "Aucun moteur d'inférence choisi"}
          </span>
        )}
        {!ouvert && (
          <button
            className="btn petit"
            style={{ marginLeft: "auto" }}
            disabled={!a.en_ligne}
            onClick={ouvrir}
          >
            {choix
              ? langueEn()
                ? "Change engine"
                : "Changer de moteur"
              : langueEn()
                ? "Choose an engine"
                : "Choisir un moteur"}
          </button>
        )}
      </div>
      {choix && !choix.ok && !ouvert && <EchecMoteur moteur={choix} />}
      {ouvert && options && !enCours && !fin && (
        <>
          <ChoixMoteur
            options={options.moteurs}
            conseil={options.conseil}
            choisi={variante}
            choisir={setVariante}
          />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn fantome" onClick={() => setOuvert(false)}>
              {t("Annuler")}
            </button>
            <button
              className="btn principal"
              disabled={!variante}
              onClick={installer}
            >
              {langueEn() ? "Install and try" : "Installer et essayer"}
            </button>
          </div>
        </>
      )}
      {ouvert && (enCours || fin) && (
        <>
          <SuiviInstallation
            suivi={suivi}
            fin={fin}
            progression={progression}
          />
          {fin && (
            <button
              className="btn petit"
              style={{ justifySelf: "end" }}
              onClick={() => setOuvert(false)}
            >
              {t("Fermer")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
