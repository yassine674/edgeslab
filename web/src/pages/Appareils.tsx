import { ChevronDown, ChevronRight, MonitorPlay, Pencil, Plus, Power, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast, useEtat, useSeries, type Appareil } from "../api";
import { Barre, Copier, Fait, MarqueAppareil } from "../components/commun";
import { BarreRam, Trace } from "../components/graphiques";
import { Ecran } from "../components/Ecran";
import { t, useLangue } from "../i18n";
import { depuis, entier, etatEdge, identite, libelleEtat, lien, naviguer, nombre, nomModele, octets, useRoute } from "../outils";
import { EtatTache, libelleTache, lienTache } from "./Accueil";

export function Appareils() {
  useLangue();
  const { parties, params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const ajouter = params.get("ajouter") === "1";
  const id = parties[1];
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const attente = liste.filter((a) => a.statut === "en_attente");
  const approuves = liste.filter((a) => a.statut === "approuve");
  const choisi = id ? appareils[id] : !ajouter ? approuves[0] : undefined;

  useEffect(() => {
    if (!id && !ajouter && approuves[0]) naviguer(`/appareils/${approuves[0].id}`, true);
  }, [id, ajouter, approuves.length]);

  return (
    <>
      <Barre
        titre={t("Appareils")}
        actions={
          <a className="btn" href="/appareils?ajouter=1" onClick={(e) => lien(e, "/appareils?ajouter=1")}>
            <Plus size={14} /> {t("Ajouter un appareil")}
          </a>
        }
      />
      <div className="page volets" style={{ ["--cols" as any]: "300px minmax(0, 1fr)" }}>
        <div style={{ borderRight: "1px solid var(--edge)", overflow: "auto", padding: "14px 10px" }}>
          {attente.length > 0 && (
            <>
              <div className="side-section" style={{ padding: "2px 8px 8px" }}>{t("Nouveaux appareils détectés")}</div>
              {attente.map((a) => (
                <EnAttente key={a.id} a={a} />
              ))}
            </>
          )}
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
                  {a.fiche.nom_carte} · {libelleEtat(e)}
                </span>
              </a>
            );
          })}
          {approuves.length === 0 && attente.length === 0 && <p className="tres-faible petit" style={{ padding: 10 }}>{t("Aucun appareil approuvé.")}</p>}
        </div>
        <div style={{ overflow: "auto", minWidth: 0 }}>
          {ajouter ? <Ajouter /> : choisi ? <FicheAppareil key={choisi.id} a={choisi} /> : null}
        </div>
      </div>
    </>
  );
}

function EnAttente({ a }: { a: Appareil }) {
  return (
    <div className="cadre" style={{ padding: 12, margin: "0 4px 10px", display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <MarqueAppareil a={a} petite />
        <div style={{ minWidth: 0 }}>
          <div className="gras" style={{ fontSize: 13.5 }}>{a.nom}</div>
          <div className="tres-faible petit">{a.fiche.nom_carte}</div>
        </div>
      </div>
      <div className="petit faible">{t("Vérifiez que le même code s'affiche sur l'appareil.")}</div>
      <div className="mono" style={{ fontSize: 20, letterSpacing: "0.08em", fontWeight: 600 }}>{a.code}</div>
      <div style={{ display: "flex", gap: 6 }}>
        <button
          className="btn principal petit"
          onClick={async () => {
            await api(`/api/appareils/${a.id}/approuver`, { corps: {} });
            naviguer(`/appareils/${a.id}`);
          }}
        >
          {t("Approuver")}
        </button>
        <button className="btn petit fantome" onClick={() => api(`/api/appareils/${a.id}`, { methode: "DELETE" })}>
          {t("Oublier")}
        </button>
      </div>
    </div>
  );
}

function Ajouter() {
  const [inst, setInst] = useState<any>(null);
  useEffect(() => {
    api("/api/appareils/installation", { corps: {} }).then(setInst).catch((e) => toast(e.message, "erreur"));
  }, []);
  return (
    <div className="contenu" style={{ maxWidth: 760 }}>
      <h2 className="titre-page">{t("Ajouter un appareil")}</h2>
      <p className="sous-titre">
        Raspberry Pi, Jetson, Mac, {langueEn() ? "any Linux board" : "toute carte Linux"}. {langueEn()
          ? "The agent is a single ~6 MB file that uses about 10 MB of RAM; it changes nothing on the device's desktop or network."
          : "L'agent est un seul fichier d'environ 6 Mo qui utilise environ 10 Mo de RAM ; il ne change rien au bureau ni au réseau de l'appareil."}
      </p>
      <div className="section">
        <div className="section-tete">
          <h2>{t("Commande d'installation")}</h2>
        </div>
        <div className="cadre cadre-corps" style={{ display: "grid", gap: 12 }}>
          <p className="faible">{t("Collez cette commande dans un terminal de l'appareil (SSH ou clavier).")}</p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "start" }}>
            <div className="code-bloc">{inst?.commande ?? "…"}</div>
            {inst && <Copier texte={inst.commande} />}
          </div>
          <p className="tres-faible petit">{t("L'appareil apparaîtra tout seul ici. Le jeton expire dans 30 minutes.")}</p>
        </div>
      </div>
      <div className="section">
        <div className="section-tete">
          <h2>{langueEn() ? "From GitHub" : "Depuis GitHub"}</h2>
          <span className="aide">{langueEn() ? "the device needs Internet" : "l'appareil a besoin d'Internet"}</span>
        </div>
        <div className="cadre cadre-corps" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "start" }}>
            <div className="code-bloc">{COMMANDE_GITHUB}</div>
            <Copier texte={COMMANDE_GITHUB} />
          </div>
          <p className="faible">
            {langueEn()
              ? "A menu opens: install, change the PC address, update, status, restart, uninstall. The script finds this PC by itself on the local network; if it cannot (device behind a phone or another device), type this address:"
              : "Un menu s'ouvre : installer, changer l'adresse du PC, mettre à jour, état, redémarrer, désinstaller. Le script trouve ce PC tout seul sur le réseau local ; s'il n'y arrive pas (appareil derrière un téléphone ou un autre appareil), tapez cette adresse :"}{" "}
            <span className="mono">{inst?.adresse ?? "…"}</span>
          </p>
          <div className="cadre" style={{ padding: "10px 14px", display: "flex", gap: 16, alignItems: "baseline", flexWrap: "wrap" }}>
            <span className="faible">{langueEn() ? "PC fingerprint" : "Empreinte du PC"}</span>
            <span className="mono" style={{ fontSize: 17, letterSpacing: "0.04em" }}>{inst?.empreinte ?? "…"}</span>
          </div>
          <p className="faible">
            {langueEn()
              ? "The script shows the fingerprint of the PC it reached. Accept only if it is exactly this one: otherwise another machine is pretending to be this PC, and nothing is sent to it."
              : "Le script affiche l'empreinte du PC qu'il a joint. N'acceptez que si c'est exactement celle-ci : sinon, une autre machine se fait passer pour ce PC, et rien ne lui est envoyé."}
          </p>
          <p className="tres-faible petit">
            {langueEn()
              ? "Without a token, the device shows up on the left with a pairing code to approve."
              : "Sans jeton, l'appareil apparaît à gauche avec un code d'appairage à approuver."}
          </p>
        </div>
      </div>
      <div className="section">
        <div className="section-tete">
          <h2>{langueEn() ? "Already on the network" : "Déjà sur le réseau"}</h2>
        </div>
        <p className="faible">
          {langueEn()
            ? "An agent installed without a token shows up in the list on the left with its pairing code: approve it after checking the code matches."
            : "Un agent installé sans jeton apparaît dans la liste à gauche avec son code d'appairage : approuvez-le après avoir vérifié que le code est le même."}
        </p>
        <p className="faible" style={{ marginTop: 10 }}>
          {langueEn()
            ? "A device plugged behind another one (a Jetson on the Ethernet port of a Raspberry Pi) connects through it: it shows up with « via »."
            : "Un appareil branché derrière un autre (une Jetson sur le port Ethernet d'une Raspberry Pi) se connecte à travers lui : il apparaît avec la mention « via »."}
        </p>
      </div>
    </div>
  );
}

const COMMANDE_GITHUB = "curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh | bash";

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

      <aside style={{ borderLeft: "1px solid var(--edge)", background: "var(--panel)", minWidth: 0 }}>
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
