import {
  Activity,
  HeartPulse,
  Boxes,
  ChevronRight,
  CircuitBoard,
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
  useSeries,
  type Appareil,
} from "../api";
import { Barre, Fait } from "../components/commun";
import { Analyser } from "../components/Analyse";
import { RoutesAppareil } from "../components/Routes";
import { InterfaceEdge } from "../components/InterfaceEdge";
import { Constats, compteConstats } from "../components/Constats";
import {
  Depliable,
  Groupe,
  MiniEcran,
  Rangee,
  TuileAjouter,
  TuileAppareil,
} from "../components/Fluent";
import { BarreRam, ComparaisonMemoire, Trace } from "../components/graphiques";
import { VncDirect } from "../components/Ecran";
import { t, useLangue } from "../i18n";
import {
  depuis,
  entier,
  etatEdge,
  identite,
  libelleEtat,
  lien,
  naviguer,
  nombre,
  nomModele,
  octets,
  useRoute,
} from "../outils";
import { GroupesEdges } from "../components/Groupes";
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
  return (
    <>
      {choisi ? (
        <Barre
          fil={
            <>
              <a href="/appareils" onClick={(e) => lien(e, "/appareils")}>
                {t("Appareils")}
              </a>
              <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
            </>
          }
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
            <VueTuiles liste={liste} taches={taches} />
          )}
        </div>
      </div>
    </>
  );
}

// tous les appareils en tuiles, comme « Bluetooth et appareils »
function VueTuiles({ liste, taches }: { liste: Appareil[]; taches: any }) {
  const enLigne = liste.filter((a) => a.en_ligne).length;
  return (
    <>
      <div className="tuiles">
        {liste.map((a) => (
          <TuileAppareil key={a.id} a={a} taches={taches} />
        ))}
        <TuileAjouter href="/appareils?ajouter=1" />
      </div>
      <GroupesEdges appareils={liste} />
      <Groupe titre={fr("Réseau", "Network")}>
        <Rangee
          icone={<Network size={20} strokeWidth={1.6} />}
          titre={fr("Connexion aux appareils", "Connection to devices")}
          description={fr(
            "Le PC appelle chaque appareil par SSH. Rien n'est ouvert sur votre PC.",
            "The PC calls each device over SSH. Nothing is opened on your PC.",
          )}
          droite={
            <span className="num">
              {enLigne} / {liste.length} {fr("en ligne", "online")}
            </span>
          }
        />
        <Rangee
          icone={<CircuitBoard size={20} strokeWidth={1.6} />}
          titre={t("Ajouter un appareil")}
          description={fr(
            "Raspberry Pi, Jetson, Mac ou toute carte Linux avec SSH",
            "Raspberry Pi, Jetson, Mac or any Linux board with SSH",
          )}
          href="/appareils?ajouter=1"
        />
      </Groupe>
    </>
  );
}

function MesureCarte({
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

// santé en direct : ce qui freine l'appareil en ce moment (30 dernières secondes de mesures)
function Sante({ a }: { a: Appareil }) {
  const liste = a.sante ?? [];
  const compte = compteConstats(liste);
  return (
    <Depliable
      key={compte ? "a-signaler" : "rien"}
      icone={<HeartPulse size={20} strokeWidth={1.6} />}
      titre={t("Santé de l'appareil")}
      description={
        compte
          ? liste[0].titre
          : fr(
              "Ni swap, ni bridage, ni sous-tension, tous les cœurs actifs",
              "No swap, no throttling, no undervoltage, all cores online",
            )
      }
      droite={
        compte ? (
          <span className={`etiquette ${compte.classe}`}>{compte.texte}</span>
        ) : (
          <span className="etiquette ok">{t("Rien à signaler")}</span>
        )
      }
      ouvert={!!compte}
    >
      {compte ? (
        <Constats liste={liste} appareil={a.id} />
      ) : (
        <p className="faible petit" style={{ margin: 0 }}>
          {fr(
            "EdgesLab surveille la mémoire (swap, pages du modèle relues depuis la carte SD), la chaleur, l'alimentation, les cœurs et la fréquence du processeur, et le moteur.",
            "EdgesLab watches memory (swap, model pages re-read from the SD card), heat, power supply, CPU cores and frequency, and the engine.",
          )}
        </p>
      )}
    </Depliable>
  );
}

// un appareil, comme la page « Système » : le mini écran et ses chiffres, puis les réglages
function FicheAppareil({ a }: { a: Appareil }) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const serie = useSeries(a.id);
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
  const teinte = identite(a.id);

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
  const modeles = a.modeles_locaux ?? [];
  const tailleModeles = modeles.reduce((s, x) => s + (x.taille || 0), 0);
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
            <span className={`point ${e}`} />
            {libelleEtat(e)} · {liaison}
            {a.liaison?.type === "direct" && a.liaison.adresse ? ` (${a.liaison.adresse})` : ""}
          </div>
          {a.en_ligne && a.statut === "approuve" && (
            <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
              <a className="btn principal" href={`/discuter?appareil=${a.id}`} onClick={(ev) => lien(ev, `/discuter?appareil=${a.id}`)}>
                {t("Discuter")}
              </a>
              <a className="btn" href={`/benchmark/tester?appareil=${a.id}`} onClick={(ev) => lien(ev, `/benchmark/tester?appareil=${a.id}`)}>
                {t("Tester")}
              </a>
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
                "EdgesLab réessaie toutes les routes connues (réseau local, Tailscale, via un autre appareil, Internet) et reprend dès que l'une répond.",
                "EdgesLab keeps retrying every known route (local network, Tailscale, via another device, Internet) and resumes as soon as one answers.",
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
            <DiagnosticConnexion id={a.id} />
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

      <Groupe titre={fr("En direct", "Live")}>
        {a.en_ligne && <Sante a={a} />}
        {a.en_ligne && a.moteur?.etat === "pret" && a.moteur.modele && <RooflineAppareil appareil={a.id} modele={a.moteur.modele} />}
        {a.aide && (
          <Rangee
            icone={<Network size={20} strokeWidth={1.6} />}
            titre={fr("Prête sa mémoire à un modèle réparti", "Lends its memory to a split model")}
            description={`ggml-rpc-server · ${a.aide.hote}:${a.aide.port}${a.mesure?.aide_rss ? ` · ${octets(a.mesure.aide_rss)}` : ""}`}
          />
        )}
        <Depliable
          icone={<Activity size={20} strokeWidth={1.6} />}
          titre={t("Mesures en direct")}
          description={
            a.en_ligne
              ? fr(
                  "Mémoire, processeur, température, puissance, chaque seconde",
                  "Memory, CPU, temperature, power, every second",
                )
              : `${t("Hors connexion")} · ${depuis(a.vu)}`
          }
          ouvert={a.en_ligne}
        >
          {a.en_ligne && m ? (
            <>
              <div style={{ display: "grid", gap: 8 }}>
                <span className="num" style={{ fontSize: 15, fontWeight: 600 }}>
                  {octets(m.ram_utilisee)}{" "}
                  <span className="tres-faible" style={{ fontWeight: 420 }}>
                    / {octets(m.ram_totale)}
                  </span>
                </span>
                <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
              </div>
              <div className="mesures-grille">
                <MesureCarte
                  titre={t("Mémoire")}
                  valeur={octets(m.ram_utilisee)}
                  serie={serie.map((x) => x.ram_utilisee)}
                  max={m.ram_totale}
                  couleur={teinte}
                />
                <MesureCarte
                  titre={t("Processeur")}
                  valeur={`${entier(m.cpu_pct)} %`}
                  serie={serie.map((x) => x.cpu_pct)}
                  max={100}
                  couleur={teinte}
                />
                {m.gpu_pct != null && (
                  <MesureCarte
                    titre={t("GPU")}
                    valeur={`${entier(m.gpu_pct)} %`}
                    serie={serie.map((x) => x.gpu_pct)}
                    max={100}
                    couleur={teinte}
                  />
                )}
                {m.temp_c != null && (
                  <MesureCarte
                    titre={t("Température")}
                    valeur={`${nombre(m.temp_c, 1)} °C`}
                    serie={serie.map((x) => x.temp_c)}
                    couleur={m.temp_c >= 80 ? "var(--danger)" : teinte}
                  />
                )}
                {m.puissance_w != null && (
                  <MesureCarte
                    titre={t("Puissance")}
                    valeur={`${nombre(m.puissance_w, 2)} W`}
                    serie={serie.map((x) => x.puissance_w)}
                    couleur={teinte}
                  />
                )}
                <MesureCarte
                  titre={t("Swap")}
                  valeur={octets(m.swap_utilise)}
                  serie={serie.map((x) => x.swap_utilise)}
                  couleur={
                    // rouge seulement si le swap travaille (diagnostic), pas pour un vieux swap immobile
                    a.sante?.some((c) => c.code === "swap")
                      ? "var(--danger)"
                      : "var(--ink-3)"
                  }
                />
              </div>
              {m.alertes && m.alertes.length > 0 && (
                <div className="erreur-bloc">{m.alertes.join(" · ")}</div>
              )}
            </>
          ) : (
            <p className="faible petit">
              {fr(
                "Les mesures reviennent dès que l'appareil se reconnecte.",
                "Measurements come back as soon as the device reconnects.",
              )}
            </p>
          )}
        </Depliable>
        {gui?.gestionnaire && (
          <Rangee
            icone={<Monitor size={20} strokeWidth={1.6} />}
            titre={fr("Interface graphique", "Graphical interface")}
            description={
              guiErreur ||
              (gui.actif
                ? fr(
                    "Allumée. L'éteindre libère jusqu'à 500 Mo de mémoire pour le modèle ; l'écran de l'appareil devient noir.",
                    "On. Turning it off frees up to 500 MB of memory for the model; the device screen goes black.",
                  )
                : fr(
                    "Éteinte : la mémoire est pour le modèle. Rallumez-la pour voir l'écran.",
                    "Off: memory is reserved for the model. Turn it on to see the screen.",
                  ))
            }
            droite={
              <button
                className="btn"
                disabled={!a.en_ligne || guiOccupe}
                onClick={basculerGui}
              >
                {guiOccupe
                  ? "…"
                  : gui.actif
                    ? fr("Éteindre", "Turn off")
                    : fr("Allumer", "Turn on")}
              </button>
            }
          />
        )}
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
        <Rangee
          icone={<MonitorPlay size={20} strokeWidth={1.6} />}
          titre={t("Partage d'écran")}
          description={
            !mat.ecran?.bureau && !mat.ecran?.vnc_actif
              ? fr(
                  "Aucun bureau détecté sur cet appareil",
                  "No desktop detected on this device",
                )
              : t("Le partage ne tourne que pendant que ce panneau est ouvert.")
          }
          droite={
            <button
              className="btn"
              disabled={!a.en_ligne || !bureau}
              onClick={() => {
                setPartage(!partage);
                document
                  .querySelector(".page")
                  ?.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              {partage
                ? fr("Arrêter le partage", "Stop sharing")
                : t("Voir l'écran")}
            </button>
          }
        />
        <InterfaceEdge a={a} />
      </Groupe>

      <RoutesAppareil a={a} />

      <Groupe titre={fr("Inférence", "Inference")}>
        <Depliable
          icone={<Cpu size={20} strokeWidth={1.6} />}
          titre={fr("Moteur d'inférence", "Inference engine")}
          description={
            a.moteur_choisi
              ? `${a.moteur_choisi.titre ?? a.moteur_choisi.variante} · ${a.moteur_choisi.ok ? fr("essayé sur l'appareil", "tried on the device") : fr("ne démarre pas", "does not start")}`
              : fr("Aucun moteur choisi", "No engine chosen")
          }
          ouvert={!!a.moteur_choisi && !a.moteur_choisi.ok}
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
        <Depliable
          icone={<Boxes size={20} strokeWidth={1.6} />}
          titre={t("Modèles sur l'appareil")}
          description={
            modeles.length
              ? `${modeles.length} ${fr("fichiers", "files")} · ${octets(tailleModeles)}`
              : fr("Aucun modèle pour l'instant", "No model yet")
          }
        >
          {modeles.length === 0 && (
            <p className="tres-faible petit">{t("Rien à afficher.")}</p>
          )}
          {modeles.map((x) => (
            <div
              key={x.chemin}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(0, 1fr) auto auto",
                gap: 12,
                alignItems: "center",
              }}
            >
              <span className="mono petit" style={{ overflowWrap: "anywhere" }}>
                {x.chemin.split("/").pop()}
              </span>
              <span className="num faible petit">{octets(x.taille)}</span>
              <button
                className="btn fantome petit icone"
                aria-label={t("Effacer")}
                title={t("Effacer")}
                onClick={async () => {
                  try {
                    await api(`/api/appareils/${a.id}/supprimer_modele`, {
                      corps: { dossier: x.chemin.split("/")[0] },
                    });
                  } catch (err: any) {
                    toast(err.message, "erreur");
                  }
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </Depliable>
        {(details?.observations ?? []).length > 0 && (
          <Depliable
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

      <div className="actions-appareil" role="group" aria-label={fr("Actions", "Actions")}>
        <button className="btn petit" onClick={() => naviguer("/discuter")}>{fr("Discuter", "Chat")}</button>
        <button className="btn petit" onClick={() => naviguer("/tests")}>{fr("Tester et optimiser", "Test and optimise")}</button>
        <button className="btn petit" onClick={() => naviguer("/modeles")}>{fr("Choisir un modèle", "Pick a model")}</button>
        <Analyser a={a} />
        <button className="btn petit fantome" onClick={() => naviguer("/resultats")}>{fr("Résultats", "Results")}</button>
      </div>

      <Groupe titre={fr("Appareil", "Device")}>
        <Depliable
          icone={<CircuitBoard size={20} strokeWidth={1.6} />}
          titre={t("Matériel")}
          description={`${a.fiche.nom_carte} · ${octets(mat.ram_totale)} · ${accel}`}
        >
          <dl className="grille-faits">
            <Fait titre={t("Processeur")}>{mat.processeur || "–"}</Fait>
            <Fait titre={t("Cœurs")}>
              <span className="num">{mat.coeurs_physiques ?? "–"}</span>{" "}
              <span className="tres-faible">/ {mat.coeurs ?? "–"} log.</span>
            </Fait>
            <Fait titre={t("RAM")}>
              <span className="num">{octets(mat.ram_totale)}</span>
              {a.fiche.type_memoire && (
                <span className="tres-faible"> {a.fiche.type_memoire}</span>
              )}
            </Fait>
            <Fait titre="GPU">
              {mat.gpu?.nom || fr("aucun", "none")}
              {mat.gpu?.cuda && (
                <span className="tres-faible"> · CUDA {mat.gpu.cuda}</span>
              )}
            </Fait>
            <Fait titre={fr("Bande passante mémoire", "Memory bandwidth")}>
              {a.fiche.bande_passante_go_s ? (
                <span className="num">
                  {nombre(a.fiche.bande_passante_go_s, 1)} Go/s
                </span>
              ) : (
                "–"
              )}
              {a.fiche.bande_passante_go_s && (
                <span className="tres-faible">
                  {" "}
                  ({fr("fiche technique", "spec sheet")})
                </span>
              )}
            </Fait>
            <Fait titre={t("Système")}>
              {mat.systeme ?? "–"}
              {mat.glibc && (
                <span className="tres-faible"> · glibc {mat.glibc}</span>
              )}
            </Fait>
            <Fait titre={t("Disque")}>
              <span className="num">
                {octets(m?.disque_libre ?? mat.disque?.libre)}
              </span>{" "}
              <span className="tres-faible">{t("Libre").toLowerCase()}</span>
            </Fait>
            <Fait titre="Agent">
              <span className="num">{octets(m?.agent_rss)}</span>{" "}
              <span className="tres-faible">RAM</span>
            </Fait>
          </dl>
        </Depliable>
        <Depliable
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
// dépannage de la liaison : ce qui s'est passé, ce qui a été essayé, quoi faire (serveur/edgeslab/connexion.py)
export function DiagnosticConnexion({ id }: { id: string }) {
  const [res, setRes] = useState<{ resume: string; essais: { titre: string; ok: boolean; detail: string }[]; conseils: string[] } | null>(null);
  const [occupe, setOccupe] = useState(false);
  const lancer = async () => {
    setOccupe(true);
    try {
      setRes(await api(`/api/appareils/${id}/connexion/diagnostic`, { methode: "POST" }));
    } catch (e: any) {
      setRes({ resume: e.message, essais: [], conseils: [] });
    } finally {
      setOccupe(false);
    }
  };
  return (
    <span className="diag-cx">
      <button className="btn petit" style={{ justifySelf: "start" }} disabled={occupe} onClick={lancer}>
        {occupe ? fr("J'essaie chaque chemin…", "Trying every path…") : res ? fr("Recommencer le test", "Test again") : fr("Pourquoi est-il coupé ?", "Why is it offline?")}
      </button>
      {res && (
        <>
          <span className="gras">{res.resume}</span>
          {res.essais.length > 0 && (
            <span className="diag-cx-bloc">
              <span className="petit faible">{fr("Chemins essayés", "Paths tried")}</span>
              {res.essais.map((e) => (
                <span key={e.titre} className="diag-cx-ligne petit">
                  <span className={`point ${e.ok ? "ok" : "erreur"}`} aria-hidden />
                  <span>{e.titre}</span>
                  <span className="tres-faible">{e.detail}</span>
                </span>
              ))}
            </span>
          )}
          {res.conseils.length > 0 && (
            <span className="diag-cx-bloc">
              <span className="petit faible">{fr("À faire, dans l'ordre", "What to do, in order")}</span>
              <ol className="diag-cx-faire petit">
                {res.conseils.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ol>
            </span>
          )}
        </>
      )}
    </span>
  );
}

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
