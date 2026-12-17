import {
  ChevronRight,
  Cpu,
  Gauge,
  History,
  MemoryStick,
  Monitor,
  MonitorPlay,
  Network,
  Pencil,
  Power,
  Scale,
  Thermometer,
  Trash2,
  TriangleAlert,
  Maximize2,
  X,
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
import { Analyser } from "../components/Analyse";
import { RoutesAppareil } from "../components/Routes";
import { InterfaceEdge } from "../components/InterfaceEdge";
import {
  Depliable,
  Groupe,
  MiniEcran,
  Rangee,
} from "../components/Fluent";
import { ComparaisonMemoire, Trace } from "../components/graphiques";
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
import { GroupesEdges } from "../components/Groupes";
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
        <Barre fil={retour} titre={fr("Groupes", "Groups")} />
        <div className="page"><div className="contenu"><GroupesEdges appareils={liste} /></div></div>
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
  const [libOccupe, setLibOccupe] = useState(false);
  const [libErreur, setLibErreur] = useState("");
  const libererMemoire = async (restaurer = false) => {
    setLibOccupe(true);
    setLibErreur("");
    try {
      setLib(
        await api(
          `/api/appareils/${a.id}/memoire/${restaurer ? "restaurer" : "liberer"}`,
          { methode: "POST" },
        ),
      );
    } catch (e: any) {
      setLibErreur(e?.message ?? String(e));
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
              ) : (
                <button
                  className="btn petit"
                  disabled={!a.en_ligne}
                  onClick={() => setPartage(true)}
                >
                  <MonitorPlay size={13} /> {t("Voir l'écran")}
                </button>
              )}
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
          {a.en_ligne && a.statut === "approuve" && (
            <div className="mt-3.5 flex flex-wrap gap-2">
              <a className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors disabled:opacity-40 bg-foreground font-medium text-background hover:opacity-90" href={`/discuter?appareil=${a.id}`} onClick={(ev) => lien(ev, `/discuter?appareil=${a.id}`)}>
                {t("Discuter")}
              </a>
              <a className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors disabled:opacity-40 bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]" href={`/benchmark/tester?appareil=${a.id}`} onClick={(ev) => lien(ev, `/benchmark/tester?appareil=${a.id}`)}>
                {t("Tester")}
              </a>
              <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors disabled:opacity-40 bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]" disabled={!bureau} title={!bureau ? fr("Aucun bureau détecté sur cet appareil", "No desktop detected on this device") : t("Le partage ne tourne que pendant que ce panneau est ouvert.")}
                onClick={() => setPartage(!partage)}>
                <MonitorPlay size={15} strokeWidth={1.7} />{partage ? fr("Arrêter le partage", "Stop sharing") : fr("Partager l'écran", "Share screen")}
              </button>
              {gui?.gestionnaire && (
                <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] transition-colors disabled:opacity-40 bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]" disabled={guiOccupe} onClick={basculerGui}
                  title={guiErreur || (gui.actif ? fr("L'éteindre libère jusqu'à 500 Mo pour le modèle ; l'écran devient noir.", "Turning it off frees up to 500 MB for the model; the screen goes black.") : fr("Éteinte : la mémoire est pour le modèle.", "Off: memory is reserved for the model."))}>
                  <Monitor size={15} strokeWidth={1.7} />{guiOccupe ? "…" : gui.actif ? fr("Éteindre le bureau", "Desktop off") : fr("Allumer le bureau", "Desktop on")}
                </button>
              )}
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
      <Titre>{fr("Suivi", "Monitoring")}</Titre>
      {a.en_ligne && m ? <SuiviEdge a={a} /> : <p className="faible petit">{fr("Les mesures reviennent dès que l'appareil se reconnecte.", "Measurements come back as soon as the device reconnects.")}</p>}
      {a.en_ligne && <><Titre droite={(a.sante ?? []).length ? `${(a.sante ?? []).length} ${fr("points", "points")}` : undefined}>{t("Santé de l'appareil")}</Titre><SanteEdge a={a} /></>}
      <Titre droite={`${(a.modeles_locaux ?? []).length}`}>{fr("Modèles sur l'appareil", "Models on the device")}</Titre>
      <ModelesEdge a={a} />
      <Groupe titre={fr("Outils", "Tools")}>
        {a.aide && (
          <Rangee
            icone={<Network size={20} strokeWidth={1.6} />}
            titre={fr("Prête sa mémoire à un modèle réparti", "Lends its memory to a split model")}
            description={`ggml-rpc-server · ${a.aide.hote}:${a.aide.port}${a.mesure?.aide_rss ? ` · ${octets(a.mesure.aide_rss)}` : ""}`}
          />
        )}
        {m?.alertes && m.alertes.length > 0 && <div className="erreur-bloc">{m.alertes.join(" · ")}</div>}
        <Rangee
          icone={<Gauge size={20} strokeWidth={1.6} />}
          titre={fr("Libérer la mémoire", "Free up memory")}
          description={
            libErreur ||
            (lib?.disponible_apres
              ? lib.services_relances
                ? fr(
                    `${lib.services_relances.length} service(s) relancé(s).`,
                    `${lib.services_relances.length} service(s) restarted.`,
                  )
                : fr(
                    `${Math.round((lib.disponible_apres - lib.disponible_avant) / 1048576)} Mo gagnés : ${lib.services_arretes.length} service(s) et ${lib.processus_arretes} processus arrêtés, caches vidés.`,
                    `${Math.round((lib.disponible_apres - lib.disponible_avant) / 1048576)} MB gained: ${lib.services_arretes.length} service(s) and ${lib.processus_arretes} process(es) stopped, caches cleared.`,
                  )
              : fr(
                  "Arrête ce qui tourne en arrière-plan sans servir au modèle (docker, ollama, mises à jour, indexation\u2026), vide les caches et le swap. Liste fixe, rien d'autre n'est touché.",
                  "Stops background services that do not help the model (docker, ollama, updates, indexing\u2026), clears caches and swap. Fixed list, nothing else is touched.",
                ))
          }
          droite={
            <>
              <button
                className="btn"
                disabled={!a.en_ligne || libOccupe}
                onClick={() => libererMemoire(false)}
              >
                {libOccupe ? "\u2026" : fr("Libérer", "Free up")}
              </button>
              {lib?.services_arretes?.length > 0 && (
                <button
                  className="btn"
                  disabled={!a.en_ligne || libOccupe}
                  onClick={() => libererMemoire(true)}
                >
                  {fr("Relancer", "Restart")}
                </button>
              )}
            </>
          }
        />
        <InterfaceEdge a={a} />
      </Groupe>
      <div className="mt-4"><Analyser a={a} /></div>
      </>}

      {onglet === "connexion" && <RoutesAppareil a={a} />}

      {onglet === "infos" && <>
      <InfosEdge a={a} accel={accel} />
      <Titre droite={`${(a.modeles_locaux ?? []).length}`}>{fr("Modèles sur l'appareil", "Models on the device")}</Titre>
      <ModelesEdge a={a} />
      {a.en_ligne && a.moteur?.etat === "pret" && a.moteur.modele && <RooflineAppareil appareil={a.id} modele={a.moteur.modele} />}
      <Groupe titre={fr("Inférence", "Inference")}>
        <Depliable
          ouvert
          icone={<Cpu size={20} strokeWidth={1.6} />}
          titre={fr("Moteur d'inférence", "Inference engine")}
          description={
            a.moteur_choisi
              ? `${a.moteur_choisi.titre ?? a.moteur_choisi.variante} · ${a.moteur_choisi.ok ? fr("essayé sur l'appareil", "tried on the device") : fr("ne démarre pas", "does not start")}`
              : fr("Aucun moteur choisi", "No engine chosen")
          }
          
        >
          <MoteurChoisi a={a} />
        </Depliable>
        <Rangee
          icone={<Power size={20} strokeWidth={1.6} />}
          titre={
            a.moteur?.etat === "pret"
              ? nomModele(a.moteur.modele)
              : a.moteur?.etat === "demarrage"
                ? t("Chargement du modèle")
                : a.moteur?.etat === "erreur"
                  ? t("Erreur")
                  : t("Aucun modèle chargé")
          }
          description={
            a.moteur?.etat === "pret"
              ? `${t("Chargement")} ${nombre(a.moteur.chargement_s, 1)} s · ${t("Mémoire mesurée")} ${octets(a.moteur.memoire_octets)}`
              : a.moteur?.detail ||
                fr(
                  "Le modèle se charge quand on discute ou qu'on lance un test",
                  "The model loads when you chat or run a test",
                )
          }
          droite={
            a.moteur?.etat === "pret" ? (
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await api(`/api/appareils/${a.id}/moteur/arreter`, {
                      corps: {},
                    });
                  } catch (err: any) {
                    toast(err.message, "erreur");
                  }
                }}
              >
                {t("Arrêter le moteur")}
              </button>
            ) : undefined
          }
        />
        {(details?.observations ?? []).length > 0 && (
          <Depliable
          ouvert
            icone={<Scale size={20} strokeWidth={1.6} />}
            titre={t("Estimation contre mesure")}
            description={`${details.observations.length} ${fr("comparaisons de la mémoire estimée et mesurée", "estimated vs measured memory comparisons")}`}
          >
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
          </Depliable>
        )}
      </Groupe>

      <Groupe titre={fr("Appareil", "Device")}>
        <Depliable
          ouvert
          icone={<History size={20} strokeWidth={1.6} />}
          titre={t("Historique")}
          description={
            historique.length
              ? `${historique.length} ${fr("tâches récentes", "recent tasks")}`
              : t("Aucune tâche pour l'instant.")
          }
        >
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
        </Depliable>
        <Rangee
          icone={<Trash2 size={20} strokeWidth={1.6} />}
          danger
          titre={fr("Retirer l'appareil", "Remove the device")}
          description={fr(
            "Efface aussi la clé du PC sur l'appareil",
            "Also deletes the PC key on the device",
          )}
          droite={
            <button
              className="btn danger"
              onClick={async () => {
                if (!confirm(`${fr("Retirer", "Remove")} ${a.nom} ?`)) return;
                await api(`/api/appareils/${a.id}`, { methode: "DELETE" });
                naviguer("/appareils");
              }}
            >
              {fr("Retirer", "Remove")}
            </button>
          }
        />
      </Groupe>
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
            {choix.ok ? (
              <span className="etiquette ok">
                {langueEn() ? "tried on the device" : "essayé sur l'appareil"}
              </span>
            ) : (
              <span className="etiquette trop">
                {langueEn() ? "does not start" : "ne démarre pas"}
              </span>
            )}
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
