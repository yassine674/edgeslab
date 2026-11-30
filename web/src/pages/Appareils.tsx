import { ChevronDown, ChevronRight, Cpu, MonitorPlay, Pencil, Plus, Power, Trash2, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, suivreTache, toast, useEtat, useSeries, type Appareil } from "../api";
import { Barre, Fait, MarqueAppareil } from "../components/commun";
import { BarreRam, Trace } from "../components/graphiques";
import { Ecran } from "../components/Ecran";
import { t, useLangue } from "../i18n";
import { depuis, entier, etatEdge, identite, libelleEtat, lien, naviguer, nombre, nomModele, octets, useRoute } from "../outils";
import { EtatTache, libelleTache, lienTache } from "./Accueil";
import { Ajouter, ChoixMoteur, EchecMoteur, SuiviInstallation, type OptionMoteur } from "./Ajouter";

export function Appareils() {
  useLangue();
  const { parties, params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const ajouter = params.get("ajouter") === "1";
  const id = parties[1];
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const approuves = liste;
  const choisi = id ? appareils[id] : approuves[0];

  useEffect(() => {
    if (!id && approuves[0]) naviguer(`/appareils/${approuves[0].id}${ajouter ? "?ajouter=1" : ""}`, true);
  }, [id, approuves.length]);

  return (
    <>
      <Barre
        titre={t("Appareils")}
        actions={
          <a className="btn principal" href="/appareils?ajouter=1" onClick={(e) => lien(e, `${id ? `/appareils/${id}` : "/appareils"}?ajouter=1`)}>
            <Plus size={14} /> {t("Ajouter un appareil")}
          </a>
        }
      />
      <div className="page volets" style={{ ["--cols" as any]: "300px minmax(0, 1fr)" }}>
        <div style={{ borderRight: "1px solid var(--edge)", overflow: "auto", padding: "14px 10px" }}>
          <div className="side-section" style={{ padding: "8px 8px 8px" }}>
            <span>{t("Appareils")}</span>
            <span className="num">{approuves.length}</span>
          </div>
          {approuves.map((a) => {
            const e = etatEdge(a, taches);
            return (
              <a
                key={a.id}
                href={`/appareils/${a.id}`}
                className="side-device"
                aria-current={choisi?.id === a.id && !ajouter ? "page" : undefined}
                onClick={(ev) => lien(ev, `/appareils/${a.id}`)}
              >
                <MarqueAppareil a={a} />
                <span className="nom" style={{ fontWeight: 520 }}>{a.nom}</span>
                <span className={`point ${e}`} title={libelleEtat(e)} />
                <span className="sous">
                  {a.fiche.nom_carte} · {!a.en_ligne && a.probleme ? a.probleme.message : libelleEtat(e)}
                </span>
              </a>
            );
          })}
          {approuves.length === 0 && <p className="tres-faible petit" style={{ padding: "4px 12px" }}>{t("Aucun appareil pour l'instant.")}</p>}
        </div>
        <div style={{ overflow: "auto", minWidth: 0 }}>
          {choisi ? <FicheAppareil key={choisi.id} a={choisi} /> : <SansAppareil />}
        </div>
      </div>
      {ajouter && <Ajouter fermer={() => naviguer(id ? `/appareils/${id}` : "/appareils")} />}
    </>
  );
}

// aucun appareil : une seule action, bien visible
function SansAppareil() {
  return (
    <div className="contenu" style={{ maxWidth: 620, paddingTop: 48 }}>
      <div className="cadre" style={{ padding: "32px 28px", display: "grid", gap: 14, justifyItems: "start" }}>
        <span className="marque-appareil" style={{ ["--ident" as any]: "var(--accent)", width: 44, height: 44, borderRadius: 10 }} aria-hidden="true">
          <Cpu size={22} strokeWidth={1.8} />
        </span>
        <h2 style={{ fontSize: 20 }}>{langueEn() ? "No device yet" : "Aucun appareil pour l'instant"}</h2>
        <p className="faible" style={{ maxWidth: "52ch" }}>
          {langueEn()
            ? "Add a Raspberry Pi, a Jetson or any Linux board: EdgesLab connects over SSH, detects its hardware and installs the right inference engine."
            : "Ajoutez une Raspberry Pi, une Jetson ou une carte Linux : EdgesLab s'y connecte par SSH, détecte son matériel et installe le bon moteur d'inférence."}
        </p>
        <a className="btn principal" href="/appareils?ajouter=1" onClick={(e) => lien(e, "/appareils?ajouter=1")}>
          <Plus size={15} /> {t("Ajouter un appareil")}
        </a>
      </div>
    </div>
  );
}

function langueEn() {
  return document.documentElement.lang === "en";
}

function Mesure({ titre, valeur, serie, max, couleur }: { titre: string; valeur: string; serie: (number | undefined)[]; max?: number; couleur?: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "2px 12px", alignItems: "center", padding: "12px 14px", borderTop: "1px solid var(--hairline)" }}>
      <span className="tres-faible petit">{titre}</span>
      <span style={{ gridRow: "1 / 3", gridColumn: 2 }}>
        <Trace valeurs={serie.slice(-120)} max={max} couleur={couleur} largeur={110} hauteur={30} />
      </span>
      <span className="num" style={{ fontSize: 17, fontWeight: 560 }}>{valeur}</span>
    </div>
  );
}

function FicheAppareil({ a }: { a: Appareil }) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const serie = useSeries(a.id);
  const [details, setDetails] = useState<any>(null);
  const [ecran, setEcran] = useState(false);
  const [journal, setJournal] = useState(false);
  const [renommer, setRenommer] = useState(false);
  const [nom, setNom] = useState(a.nom);
  const m = a.mesure;
  const mat = a.materiel ?? {};
  const e = etatEdge(a, taches);
  const teinte = identite(a.id);

  useEffect(() => {
    api(`/api/appareils/${a.id}`).then(setDetails).catch(() => {});
  }, [a.id, a.modeles_locaux?.length, a.moteur?.etat]);

  const historique = Object.values(taches)
    .filter((x) => x.appareil === a.id)
    .sort((x, y) => y.cree - x.cree)
    .slice(0, 12);
  const enCours = historique.find((x) => x.etat === "en_cours");

  return (
    <div className="volets interieur" style={{ ["--cols" as any]: "minmax(0, 1fr) 300px", minHeight: "100%" }}>
      <div style={{ padding: "26px 28px 60px", minWidth: 0 }}>
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <MarqueAppareil a={a} />
          {renommer ? (
            <form
              style={{ display: "flex", gap: 6 }}
              onSubmit={async (ev) => {
                ev.preventDefault();
                await api(`/api/appareils/${a.id}`, { methode: "PATCH", corps: { nom } });
                setRenommer(false);
              }}
            >
              <input className="champ" value={nom} onChange={(ev) => setNom(ev.target.value)} autoFocus style={{ width: 240 }} />
              <button className="btn petit">{t("Renommer")}</button>
            </form>
          ) : (
            <h2 className="titre-page" style={{ margin: 0 }}>{a.nom}</h2>
          )}
          {!renommer && (
            <button className="btn fantome petit icone" onClick={() => setRenommer(true)} aria-label={t("Renommer")} title={t("Renommer")}>
              <Pencil size={13} />
            </button>
          )}
          <span style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            <span className={`point ${e}`} />
            <span className="petit faible">{libelleEtat(e)}</span>
          </span>
        </div>
        <p className="sous-titre" style={{ marginTop: 6 }}>
          {a.fiche.nom_carte} · {mat.systeme ?? "–"} ·{" "}
          {a.liaison?.type === "passerelle"
            ? `${t("via")} ${appareils[a.liaison.via!]?.nom ?? a.liaison.adresse}`
            : a.liaison?.type === "distant"
              ? t("À distance")
              : t("Réseau local")}
          {a.liaison?.adresse ? ` (${a.liaison.adresse})` : ""}
        </p>

        {!a.en_ligne && a.probleme && (
          <div className="info-bloc" style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 18 }}>
            <TriangleAlert size={15} style={{ flex: "none", marginTop: 2, color: "var(--warn)" }} />
            <span>
              <span className="gras">{t("Hors ligne")}</span> · {a.probleme.message}
              {a.probleme.code === "empreinte" && (
                <span className="petit faible" style={{ display: "block", marginTop: 4 }}>
                  {langueEn()
                    ? "EdgesLab refuses to connect: if the device was reinstalled, remove it and add it again."
                    : "EdgesLab refuse de se connecter : si l'appareil a été réinstallé, retirez-le puis ajoutez-le à nouveau."}
                </span>
              )}
            </span>
          </div>
        )}

        {enCours && (
          <a className="info-bloc" href={lienTache(enCours)} onClick={(ev) => lien(ev, lienTache(enCours))} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 12, marginTop: 18, color: "var(--ink)", alignItems: "center" }}>
            <span>
              <span className="gras">{libelleTache(enCours)}</span> · {nomModele(enCours.modele)}
            </span>
            <EtatTache x={enCours} />
          </a>
        )}

        <div className="section">
          <div className="section-tete">
            <h2>{t("Moteur")}</h2>
            <span className="aide">llama.cpp {a.moteur?.etat === "pret" ? `· ${t("Modèle chargé")}` : ""}</span>
            {a.moteur?.etat === "pret" && (
              <button
                className="btn petit droite"
                onClick={async () => {
                  try {
                    await api(`/api/appareils/${a.id}/moteur/arreter`, { corps: {} });
                  } catch (err: any) {
                    toast(err.message, "erreur");
                  }
                }}
              >
                <Power size={13} /> {t("Arrêter le moteur")}
              </button>
            )}
          </div>
          <div className="cadre">
            <MoteurChoisi a={a} />
            <div className="ligne" style={{ gridTemplateColumns: "1fr auto auto" }}>
              <div>
                <div>{a.moteur?.etat === "pret" ? nomModele(a.moteur.modele) : a.moteur?.etat === "demarrage" ? t("Chargement du modèle") : a.moteur?.etat === "erreur" ? t("Erreur") : t("Aucun modèle chargé")}</div>
                {a.moteur?.detail && <div className="petit" style={{ color: a.moteur.etat === "erreur" ? "var(--danger)" : "var(--ink-3)" }}>{a.moteur.detail}</div>}
              </div>
              {a.moteur?.etat === "pret" && (
                <>
                  <span className="petit faible">
                    {t("Chargement")} <span className="num">{nombre(a.moteur.chargement_s, 1)} s</span>
                  </span>
                  <span className="petit faible">
                    {t("Mémoire mesurée")} <span className="num">{octets(a.moteur.memoire_octets)}</span>
                  </span>
                </>
              )}
            </div>
            {a.moteur?.args && (
              <div className="ligne" style={{ gridTemplateColumns: "1fr" }}>
                <button className="btn fantome petit" style={{ justifySelf: "start" }} onClick={() => setJournal(!journal)}>
                  {journal ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {t("Ligne de commande")}
                </button>
                {journal && (
                  <>
                    <div className="code-bloc">llama-server {a.moteur.args.join(" ")}</div>
                    {a.moteur.journal && a.moteur.journal.length > 0 && <div className="code-bloc tres-faible" style={{ maxHeight: 220, overflow: "auto" }}>{a.moteur.journal.join("\n")}</div>}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="section">
          <div className="section-tete">
            <h2>{t("Matériel")}</h2>
          </div>
          <dl className="grille-faits">
            <Fait titre={t("Carte")}>{a.fiche.nom_carte}</Fait>
            <Fait titre={t("Processeur")}>{mat.processeur || "–"}</Fait>
            <Fait titre={t("Cœurs")}>
              <span className="num">{mat.coeurs_physiques ?? "–"}</span> <span className="tres-faible">/ {mat.coeurs ?? "–"} log.</span>
            </Fait>
            <Fait titre={t("RAM")}>
              <span className="num">{octets(mat.ram_totale)}</span>
              {a.fiche.type_memoire && <span className="tres-faible"> {a.fiche.type_memoire}</span>}
            </Fait>
            <Fait titre={t("Accélération")}>
              {a.acceleration === "cpu" ? (langueEn() ? "CPU only" : "Processeur seul") : a.acceleration.toUpperCase()}
              {mat.gpu?.cuda && <span className="tres-faible"> · CUDA {mat.gpu.cuda}</span>}
              {mat.gpu?.vulkan_nom && <span className="tres-faible"> · {mat.gpu.vulkan_nom}</span>}
            </Fait>
            <Fait titre={langueEn() ? "Memory bandwidth" : "Bande passante mémoire"}>
              {a.fiche.bande_passante_go_s ? <span className="num">{nombre(a.fiche.bande_passante_go_s, 1)} Go/s</span> : "–"}
              {a.fiche.bande_passante_go_s && <span className="tres-faible"> ({langueEn() ? "spec sheet" : "fiche technique"})</span>}
            </Fait>
            <Fait titre={t("Système")}>
              {mat.systeme ?? "–"}
              {mat.glibc && <span className="tres-faible"> · glibc {mat.glibc}</span>}
              {mat.jetson?.l4t && <span className="tres-faible"> · L4T {mat.jetson.l4t}</span>}
            </Fait>
            <Fait titre={t("Disque")}>
              <span className="num">{octets(m?.disque_libre ?? mat.disque?.libre)}</span> <span className="tres-faible">{t("Libre").toLowerCase()}</span>
            </Fait>
            <Fait titre={langueEn() ? "Connection" : "Connexion"}>
              <span className="mono petit">
                {a.connexion?.utilisateur}@{a.connexion?.hote}
                {a.connexion?.port && a.connexion.port !== 22 ? `:${a.connexion.port}` : ""}
              </span>{" "}
              <span className="tres-faible">SSH</span>
            </Fait>
            <Fait titre="Agent">
              <span className="num">{octets(m?.agent_rss)}</span> <span className="tres-faible">RAM</span>
            </Fait>
          </dl>
        </div>

        <div className="section">
          <div className="section-tete">
            <h2>{t("Modèles sur l'appareil")}</h2>
          </div>
          <div className="cadre liste">
            {(a.modeles_locaux ?? []).length === 0 && <p className="tres-faible petit" style={{ padding: 16 }}>{t("Rien à afficher.")}</p>}
            {(a.modeles_locaux ?? []).map((x) => (
              <div key={x.chemin} className="ligne" style={{ gridTemplateColumns: "1fr auto auto" }}>
                <span className="mono petit" style={{ overflowWrap: "anywhere" }}>{x.chemin.split("/").pop()}</span>
                <span className="num faible petit">{octets(x.taille)}</span>
                <button
                  className="btn fantome petit icone"
                  aria-label={t("Effacer")}
                  title={t("Effacer")}
                  onClick={async () => {
                    try {
                      await api(`/api/appareils/${a.id}/supprimer_modele`, { corps: { dossier: x.chemin.split("/")[0] } });
                    } catch (err: any) {
                      toast(err.message, "erreur");
                    }
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {(details?.observations ?? []).length > 0 && (
          <div className="section">
            <div className="section-tete">
              <h2>{t("Estimation contre mesure")}</h2>
              <span className="aide">{t("Mémoire estimée")} / {t("Mémoire mesurée").toLowerCase()}</span>
            </div>
            <div className="cadre">
              <table className="donnees">
                <thead>
                  <tr>
                    <th>{t("Modèle")}</th>
                    <th className="d">{t("Contexte")}</th>
                    <th className="d">{t("Estimé")}</th>
                    <th className="d">{t("Mesuré")}</th>
                    <th className="d">Écart</th>
                  </tr>
                </thead>
                <tbody>
                  {details.observations.slice(0, 8).map((o: any) => (
                    <tr key={o.id}>
                      <td>{nomModele(o.modele)}</td>
                      <td className="num d">{entier(o.reglages?.contexte)}</td>
                      <td className="num d">≈ {octets(o.estime_octets)}</td>
                      <td className="num d">{octets(o.mesure_octets)}</td>
                      <td className="num d faible">{o.estime_octets ? `${o.mesure_octets > o.estime_octets ? "+" : ""}${entier((100 * (o.mesure_octets - o.estime_octets)) / o.estime_octets)} %` : "–"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="section">
          <div className="section-tete">
            <h2>{t("Historique")}</h2>
          </div>
          <div className="cadre liste">
            {historique.length === 0 && <p className="tres-faible petit" style={{ padding: 16 }}>{t("Aucune tâche pour l'instant.")}</p>}
            {historique.map((x) => (
              <a key={x.id} className="ligne" href={lienTache(x)} onClick={(ev) => lien(ev, lienTache(x))} style={{ gridTemplateColumns: "1fr auto auto" }}>
                <span>
                  {libelleTache(x)} <span className="tres-faible">· {nomModele(x.modele)}</span>
                </span>
                <span className="tres-faible petit">{depuis(x.cree)}</span>
                <EtatTache x={x} />
              </a>
            ))}
          </div>
        </div>
      </div>

      <aside style={{ borderLeft: "1px solid var(--edge)", background: "var(--card)", minWidth: 0 }}>
        <div className="cadre-tete" style={{ borderColor: "var(--edge)" }}>
          {t("Mesures en direct")}
          {a.en_ligne && <span className="point travail" style={{ marginLeft: "auto" }} />}
        </div>
        {!a.en_ligne && <p className="tres-faible petit" style={{ padding: 14 }}>{t("Hors ligne")} · {depuis(a.vu)}</p>}
        {a.en_ligne && m && (
          <>
            <div style={{ padding: "12px 14px", display: "grid", gap: 8 }}>
              <span className="tres-faible petit">{t("Mémoire")}</span>
              <span className="num" style={{ fontSize: 17, fontWeight: 560 }}>
                {octets(m.ram_utilisee)} <span className="tres-faible" style={{ fontSize: 13 }}>/ {octets(m.ram_totale)}</span>
              </span>
              <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
              <Trace valeurs={serie.slice(-120).map((x) => x.ram_utilisee)} max={m.ram_totale} couleur={teinte} largeur={270} hauteur={34} />
            </div>
            <Mesure titre={t("Processeur")} valeur={`${entier(m.cpu_pct)} %`} serie={serie.map((x) => x.cpu_pct)} max={100} couleur={teinte} />
            {m.gpu_pct != null && <Mesure titre={t("GPU")} valeur={`${entier(m.gpu_pct)} %`} serie={serie.map((x) => x.gpu_pct)} max={100} couleur={teinte} />}
            {m.temp_c != null && <Mesure titre={t("Température")} valeur={`${nombre(m.temp_c, 1)} °C`} serie={serie.map((x) => x.temp_c)} couleur={m.temp_c >= 80 ? "var(--danger)" : teinte} />}
            {m.puissance_w != null && <Mesure titre={t("Puissance")} valeur={`${nombre(m.puissance_w, 2)} W`} serie={serie.map((x) => x.puissance_w)} couleur={teinte} />}
            <Mesure titre={t("Swap")} valeur={octets(m.swap_utilise)} serie={serie.map((x) => x.swap_utilise)} couleur={m.swap_utilise > 64 * 1024 ** 2 ? "var(--danger)" : "var(--ink-3)"} />
            {m.alertes && m.alertes.length > 0 && (
              <div className="erreur-bloc" style={{ margin: 14 }}>
                {m.alertes.join(" · ")}
              </div>
            )}
          </>
        )}
        <div style={{ padding: 14, borderTop: "1px solid var(--hairline)", display: "grid", gap: 10 }}>
          <div className="tres-faible petit">{t("Partage d'écran")}</div>
          {!mat.ecran?.bureau && !mat.ecran?.vnc_actif ? (
            <p className="petit faible">{langueEn() ? "No desktop detected on this device." : "Aucun bureau détecté sur cet appareil."}</p>
          ) : (
            <button className="btn" disabled={!a.en_ligne} onClick={() => setEcran(true)}>
              <MonitorPlay size={14} /> {t("Voir l'écran")}
            </button>
          )}
          <p className="tres-faible petit">{t("Le partage ne tourne que pendant que ce panneau est ouvert.")}</p>
          <button
            className="btn fantome petit danger"
            style={{ justifySelf: "start" }}
            onClick={async () => {
              if (!confirm(`${t("Oublier")} ${a.nom} ?`)) return;
              await api(`/api/appareils/${a.id}`, { methode: "DELETE" });
              naviguer("/appareils");
            }}
          >
            <X size={13} /> {t("Oublier")}
          </button>
        </div>
      </aside>
      {ecran && <Ecran a={a} fermer={() => setEcran(false)} />}
    </div>
  );
}

// moteur d'inférence choisi pour l'appareil, et changement (essayé sur l'appareil avant d'être gardé)
function MoteurChoisi({ a }: { a: Appareil }) {
  const [ouvert, setOuvert] = useState(false);
  const [options, setOptions] = useState<{ moteurs: OptionMoteur[]; conseil: string | null } | null>(null);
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
      setVariante(choix?.variante ?? r.moteurs.find((o: OptionMoteur) => o.recommande)?.variante ?? null);
    });
  }

  async function installer() {
    try {
      const { tache } = await api<{ tache: string }>(`/api/appareils/${a.id}/moteur`, { corps: { variante } });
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
    <div className="ligne" style={{ gridTemplateColumns: "1fr", gap: 10 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <Cpu size={15} style={{ color: "var(--ink-3)" }} />
        {choix ? (
          <>
            <span className="gras">{choix.titre ?? choix.variante}</span>
            <span className="mono tres-faible petit">{choix.variante}</span>
            {choix.ok ? <span className="etiquette ok">{langueEn() ? "tried on the device" : "essayé sur l'appareil"}</span> : <span className="etiquette trop">{langueEn() ? "does not start" : "ne démarre pas"}</span>}
          </>
        ) : (
          <span className="faible">{langueEn() ? "No inference engine chosen yet" : "Aucun moteur d'inférence choisi"}</span>
        )}
        {!ouvert && (
          <button className="btn petit" style={{ marginLeft: "auto" }} disabled={!a.en_ligne} onClick={ouvrir}>
            {choix ? (langueEn() ? "Change engine" : "Changer de moteur") : langueEn() ? "Choose an engine" : "Choisir un moteur"}
          </button>
        )}
      </div>
      {choix && !choix.ok && !ouvert && <EchecMoteur moteur={choix} />}
      {ouvert && options && !enCours && !fin && (
        <>
          <ChoixMoteur options={options.moteurs} conseil={options.conseil} choisi={variante} choisir={setVariante} />
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn fantome" onClick={() => setOuvert(false)}>{t("Annuler")}</button>
            <button className="btn principal" disabled={!variante} onClick={installer}>{langueEn() ? "Install and try" : "Installer et essayer"}</button>
          </div>
        </>
      )}
      {ouvert && (enCours || fin) && (
        <>
          <SuiviInstallation suivi={suivi} fin={fin} progression={progression} />
          {fin && (
            <button className="btn petit" style={{ justifySelf: "end" }} onClick={() => setOuvert(false)}>
              {t("Fermer")}
            </button>
          )}
        </>
      )}
    </div>
  );
}
