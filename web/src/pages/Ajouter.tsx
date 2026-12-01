// Ajouter un appareil, dans l'ordre :
//   1. Où est-il ?        adresse (ou trouvé sur le réseau), éventuellement derrière un autre appareil
//   2. Est-ce bien lui ?  empreinte SSH à vérifier, utilisateur et mot de passe (une seule fois)
//   3. Matériel détecté   et choix du moteur d'inférence (recommandé d'office, modifiable)
//   4. Installation       clé du PC, service, moteur envoyé puis ESSAYÉ sur l'appareil
import { Check, ChevronDown, ChevronRight, LoaderCircle, RefreshCw, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, suivreTache, useEtat } from "../api";
import { Copier, Fait } from "../components/commun";
import { useLangue } from "../i18n";
import { naviguer, octets } from "../outils";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

type Sonde = { hote: string; adresse: string; port: number; via: string | null; cle_hote: string; empreinte: string; deja_ajoute: string | null };
export type OptionMoteur = {
  variante: string;
  acceleration: string | null;
  titre: string;
  possible: boolean;
  raison: string;
  detail: string | null;
  recommande: boolean;
};
type Detection = { session: string; materiel: any; fiche: any; moteurs: OptionMoteur[]; conseil: string | null; mode: "mdp" | "cle"; nom: string };
type EtapeInstall = { etape: string; detail?: string; etat?: string };

const ETAPES_INSTALL: [string, string, string][] = [
  ["cle", "Clé du PC déposée, limitée à EdgesLab", "PC key installed, restricted to EdgesLab"],
  ["service", "Service de l'agent", "Agent service"],
  ["liaison", "Connexion avec la clé (sans mot de passe)", "Key-only connection (no password)"],
  ["moteur", "Moteur d'inférence envoyé", "Inference engine sent"],
  ["essai", "Moteur essayé sur l'appareil", "Engine tried on the device"],
];

export function Ajouter({ fermer }: { fermer: () => void }) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const [etape, setEtape] = useState(1);
  const [erreur, setErreur] = useState<string | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [github, setGithub] = useState(false);
  // 1
  const [hote, setHote] = useState("");
  const [port, setPort] = useState(22);
  const [via, setVia] = useState("");
  const [avance, setAvance] = useState(false);
  // 2
  const [sonde, setSonde] = useState<Sonde | null>(null);
  const [utilisateur, setUtilisateur] = useState("");
  const [motDePasse, setMotDePasse] = useState("");
  // 3
  const [detection, setDetection] = useState<Detection | null>(null);
  const [variante, setVariante] = useState<string | null>(null);
  const [nom, setNom] = useState("");
  // 4
  const [suivi, setSuivi] = useState<EtapeInstall[]>([]);
  const [fin, setFin] = useState<any>(null);
  const [progression, setProgression] = useState<number | null>(null);

  const passerelles = Object.values(appareils).filter((a) => a.en_ligne);
  const titres = [fr("Où est-il ?", "Where is it?"), fr("Est-ce bien lui ?", "Is it the right one?"), fr("Matériel et moteur", "Hardware and engine"), fr("Installation", "Installation")];

  function quitter() {
    if (detection && etape === 3) api(`/api/appareils/sessions/${detection.session}`, { methode: "DELETE" }).catch(() => {});
    fermer();
  }

  // Échap ferme la fenêtre (une installation lancée, elle, continue en arrière-plan)
  useEffect(() => {
    const touche = (e: KeyboardEvent) => e.key === "Escape" && !occupe && quitter();
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  });

  async function agir(f: () => Promise<void>) {
    setErreur(null);
    setOccupe(true);
    try {
      await f();
    } catch (e: any) {
      setErreur(e.message);
    } finally {
      setOccupe(false);
    }
  }

  const sonder = () =>
    agir(async () => {
      const s = await api<Sonde>("/api/appareils/sonder", { corps: { hote: hote.trim(), port, via: via || null } });
      setSonde(s);
      setEtape(2);
    });

  const connecter = () =>
    agir(async () => {
      const d = await api<Detection>("/api/appareils/connecter", {
        corps: { hote: sonde!.hote, adresse: sonde!.adresse, port: sonde!.port, via: sonde!.via, utilisateur: utilisateur.trim(), mot_de_passe: motDePasse || null, cle_hote: sonde!.cle_hote },
      });
      setMotDePasse("");
      setDetection(d);
      setNom(d.nom);
      setVariante(d.moteurs.find((o) => o.recommande)?.variante ?? null);
      setEtape(3);
    });

  const appairer = (adresse: string, code: string) =>
    agir(async () => {
      const d = await api<Detection>("/api/appairage", { corps: { adresse, code } });
      setDetection(d);
      setNom(d.nom);
      setVariante(d.moteurs.find((o) => o.recommande)?.variante ?? null);
      setEtape(3);
    });

  const installer = () =>
    agir(async () => {
      const { tache } = await api<{ tache: string }>("/api/appareils/finaliser", { corps: { session: detection!.session, variante, nom } });
      setEtape(4);
      setSuivi([]);
      suivreTache(tache, (ev) => {
        if (ev.type === "etape") setSuivi((s) => [...s, ev]);
        else if (ev.type === "progression") setProgression(ev.valeur ?? null);
        else if (ev.type === "termine") setFin(ev.resultat);
        else if (ev.type === "erreur") setFin({ erreur: ev.message ?? fr("échec de l'installation", "installation failed") });
      });
    });

  function retour() {
    setErreur(null);
    if (etape === 3 && detection) {
      api(`/api/appareils/sessions/${detection.session}`, { methode: "DELETE" }).catch(() => {});
      setDetection(null);
    }
    setEtape(etape - 1);
  }

  function recommencer() {
    setEtape(1);
    setSonde(null);
    setDetection(null);
    setSuivi([]);
    setFin(null);
    setErreur(null);
  }

  const optionChoisie = detection?.moteurs.find((o) => o.variante === variante);

  return (
    <div className="voile" onMouseDown={(e) => e.target === e.currentTarget && !occupe && etape !== 4 && quitter()}>
      <div className="dialogue" role="dialog" aria-modal="true" aria-labelledby="titre-ajout">
        <div className="dialogue-tete">
          <h2 id="titre-ajout">
            {github ? fr("Installer depuis l'appareil", "Install from the device") : fr("Ajouter un appareil", "Add a device")}
            <button className="btn fantome petit icone" onClick={quitter} aria-label={fr("Fermer", "Close")} title={fr("Fermer", "Close")}>
              <X size={16} />
            </button>
          </h2>
          {!github && (
            <ol className="etapes">
              {titres.map((n, i) => {
                const faite = etape > i + 1 || (i === 3 && fin && !fin.erreur);
                return (
                  <li key={n} className={`etape${etape === i + 1 && !faite ? " active" : ""}${faite ? " faite" : ""}`} aria-current={etape === i + 1 ? "step" : undefined}>
                    <span className="etape-num">{faite ? <Check size={14} strokeWidth={2.4} /> : i + 1}</span>
                    <span className="etape-nom">{n}</span>
                    <span className="etape-trait">
                      <span />
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <div className="dialogue-corps">
          {github ? (
            <DepuisAppareil />
          ) : etape === 1 ? (
            <>
              <Appairage occupe={occupe} appairer={appairer} />
              <p className="faible">
                {fr(
                  "Ou sans code : EdgesLab se connecte par SSH avec le mot de passe. Rien n'est ouvert sur votre PC.",
                  "Or without a code: EdgesLab connects over SSH with the password. Nothing is opened on your PC.",
                )}
              </p>
              <Reseau choisir={(a) => setHote(a)} choisi={hote} />
              <label htmlFor="hote">
                {fr("Adresse ou nom de l'appareil", "Device address or name")}
                <input id="hote" className="champ" placeholder="192.168.1.42 · nano.local" value={hote} onChange={(e) => setHote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && hote.trim() && sonder()} autoFocus />
              </label>
              <button className="btn fantome petit" style={{ justifySelf: "start" }} onClick={() => setAvance(!avance)} aria-expanded={avance}>
                {avance ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {fr("Port SSH, appareil branché derrière un autre", "SSH port, device plugged behind another")}
              </button>
              {avance && (
                <div style={{ display: "grid", gridTemplateColumns: "120px minmax(0, 1fr)", gap: 12 }}>
                  <label>
                    {fr("Port SSH", "SSH port")}
                    <input className="champ" type="number" value={port} min={1} max={65535} onChange={(e) => setPort(Number(e.target.value) || 22)} />
                  </label>
                  <label>
                    {fr("Branché derrière (passerelle)", "Plugged behind (gateway)")}
                    <select className="champ" value={via} onChange={(e) => setVia(e.target.value)}>
                      <option value="">{fr("Aucun : même réseau que le PC", "None: same network as the PC")}</option>
                      {passerelles.map((a) => (
                        <option key={a.id} value={a.id}>{a.nom}</option>
                      ))}
                    </select>
                  </label>
                  {via && <Voisins via={via} choisir={setHote} />}
                </div>
              )}
            </>
          ) : etape === 2 && sonde ? (
            <>
              <div className="cadre" style={{ padding: "14px 16px", display: "grid", gap: 4 }}>
                <span className="tres-faible petit">
                  {fr("Empreinte SSH de", "SSH fingerprint of")} {sonde.hote}
                </span>
                <span className="mono" style={{ fontSize: 14.5, overflowWrap: "anywhere" }}>{sonde.empreinte}</span>
              </div>
              <p className="petit faible">
                {fr(
                  "C'est la carte d'identité SSH de l'appareil. Elle sera exigée à chaque connexion : une autre machine à la même adresse serait refusée. Pour la comparer, sur l'appareil :",
                  "This is the device's SSH identity. It will be required on every connection: another machine at the same address would be refused. To compare it, on the device:",
                )}
              </p>
              <div className="code-bloc">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</div>
              {sonde.deja_ajoute && (
                <div className="info-bloc">
                  {fr(`Cet appareil est déjà ajouté (« ${sonde.deja_ajoute} ») : continuer le met à jour.`, `This device is already added ("${sonde.deja_ajoute}"): continuing updates it.`)}
                </div>
              )}
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 12 }}>
                <label>
                  {fr("Utilisateur", "User")}
                  <input className="champ" autoComplete="off" placeholder="jetson · pi" value={utilisateur} onChange={(e) => setUtilisateur(e.target.value)} autoFocus />
                </label>
                <label>
                  {fr("Mot de passe", "Password")}
                  <input className="champ" type="password" autoComplete="off" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} onKeyDown={(e) => e.key === "Enter" && utilisateur.trim() && connecter()} />
                </label>
              </div>
              <p className="tres-faible petit">
                {fr(
                  "Le mot de passe ne sert qu'une fois, pour installer l'agent et la clé du PC. Il n'est jamais enregistré. Laissez-le vide si l'agent a été installé depuis l'appareil.",
                  "The password is used once, to install the agent and the PC key. It is never stored. Leave it empty if the agent was installed from the device.",
                )}
              </p>
            </>
          ) : etape === 3 && detection ? (
            <>
              <DetectionMateriel m={detection.materiel} fiche={detection.fiche} />
              <ChoixMoteur options={detection.moteurs} conseil={detection.conseil} choisi={variante} choisir={setVariante} />
              <label>
                {fr("Nom dans EdgesLab", "Name in EdgesLab")}
                <input className="champ" value={nom} onChange={(e) => setNom(e.target.value)} />
              </label>
            </>
          ) : (
            <SuiviInstallation suivi={suivi} fin={fin} progression={progression} sansMoteur={!variante} />
          )}
          {erreur && <div className="erreur-bloc">{erreur}</div>}
        </div>

        <div className="dialogue-pied">
          {github ? (
            <button className="btn" onClick={() => setGithub(false)}>
              {fr("Retour", "Back")}
            </button>
          ) : etape === 1 ? (
            <>
              <button className="btn fantome gauche" onClick={() => setGithub(true)}>
                {fr("Installer depuis l'appareil", "Install from the device")}
              </button>
              <button className="btn" onClick={quitter}>
                {fr("Annuler", "Cancel")}
              </button>
              <button className="btn principal" disabled={!hote.trim() || occupe} onClick={sonder}>
                {occupe && <LoaderCircle size={15} className="tourne" />} {fr("Suivant", "Next")}
              </button>
            </>
          ) : etape === 2 ? (
            <>
              <button className="btn gauche" disabled={occupe} onClick={retour}>
                {fr("Retour", "Back")}
              </button>
              <button className="btn principal" disabled={!utilisateur.trim() || occupe} onClick={connecter}>
                {occupe && <LoaderCircle size={15} className="tourne" />} {occupe ? fr("Connexion et détection…", "Connecting and detecting…") : fr("Accepter et se connecter", "Accept and connect")}
              </button>
            </>
          ) : etape === 3 ? (
            <>
              <button className="btn gauche" disabled={occupe} onClick={retour}>
                {fr("Retour", "Back")}
              </button>
              <button className="btn principal" disabled={occupe || (!!variante && !optionChoisie?.possible)} onClick={installer}>
                {variante ? fr("Installer", "Install") : fr("Ajouter sans moteur", "Add without an engine")}
              </button>
            </>
          ) : !fin ? (
            <>
              <span className="petit tres-faible gauche">{fr("L'installation continue même si vous fermez cette fenêtre.", "Installation continues even if you close this window.")}</span>
              <button className="btn" onClick={fermer}>
                {fr("Masquer", "Hide")}
              </button>
            </>
          ) : fin.appareil ? (
            <button className="btn principal" style={{ marginLeft: "auto" }} onClick={() => naviguer(`/appareils/${fin.appareil}`)}>
              {fr("Voir l'appareil", "Open the device")}
            </button>
          ) : (
            <>
              <button className="btn gauche" onClick={fermer}>
                {fr("Fermer", "Close")}
              </button>
              <button className="btn principal" onClick={recommencer}>
                {fr("Recommencer", "Start over")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// machines qui s'annoncent sur le réseau local (mDNS)
function Reseau({ choisir, choisi }: { choisir: (adresse: string) => void; choisi?: string }) {
  const [trouves, setTrouves] = useState<any[] | null>(null);
  const [cherche, setCherche] = useState(false);
  const chercher = () => {
    setCherche(true);
    api<any[]>("/api/appareils/reseau")
      .then(setTrouves)
      .catch(() => setTrouves([]))
      .finally(() => setCherche(false));
  };
  useEffect(chercher, []);
  return (
    <div className="cadre">
      <div className="cadre-tete">
        <Search size={13} /> {fr("Sur le réseau local", "On the local network")}
        <button className="btn fantome petit icone" style={{ marginLeft: "auto" }} onClick={chercher} disabled={cherche} aria-label={fr("Chercher à nouveau", "Search again")} title={fr("Chercher à nouveau", "Search again")}>
          <RefreshCw size={13} className={cherche ? "tourne" : undefined} />
        </button>
      </div>
      <div className="liste">
        {trouves === null && <p className="tres-faible petit" style={{ padding: 12 }}>{fr("Recherche…", "Searching…")}</p>}
        {trouves?.length === 0 && (
          <p className="tres-faible petit" style={{ padding: 12 }}>
            {fr("Aucune machine ne s'annonce (certains Wi-Fi bloquent ces annonces). Tapez l'adresse ci-dessous ; sur l'appareil, « hostname -I » l'affiche.", "No machine announces itself (some Wi-Fi networks block this). Type the address below; on the device, \"hostname -I\" shows it.")}
          </p>
        )}
        {trouves?.map((x) => (
          <button key={x.hote || x.adresses[0]} className="ligne" aria-pressed={choisi === x.adresses[0]} style={{ gridTemplateColumns: "minmax(0, 1fr) auto auto", textAlign: "left", width: "100%", color: "inherit", cursor: "pointer", ...(choisi === x.adresses[0] ? { background: "var(--accent-soft)" } : {}) }} onClick={() => choisir(x.adresses[0])}>
            <span>
              <span className="gras">{x.nom}</span> <span className="tres-faible petit">{x.hote}</span>
            </span>
            <span className="num faible petit">{x.adresses.join(", ")}</span>
            {x.deja_ajoute ? <span className="etiquette">{fr("déjà ajouté", "already added")}</span> : x.ssh ? <span className="etiquette accent">SSH</span> : <span />}
          </button>
        ))}
      </div>
    </div>
  );
}

function Voisins({ via, choisir }: { via: string; choisir: (a: string) => void }) {
  const [voisins, setVoisins] = useState<any[] | null>(null);
  useEffect(() => {
    setVoisins(null);
    api<any[]>(`/api/appareils/${via}/voisins`).then(setVoisins).catch(() => setVoisins([]));
  }, [via]);
  return (
    <div style={{ gridColumn: "1 / -1" }} className="petit faible">
      {voisins === null ? fr("Appareils vus par la passerelle…", "Devices seen by the gateway…") : voisins.length === 0 ? fr("La passerelle ne voit encore personne derrière elle : tapez l'adresse.", "The gateway sees nobody behind it yet: type the address.") : (
        <span style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {fr("Vus par la passerelle :", "Seen by the gateway:")}
          {voisins.map((v) => (
            <button key={v.adresse} className="btn petit" onClick={() => choisir(v.adresse)}>
              <span className="num">{v.adresse}</span> <span className="tres-faible">{v.interface}</span>
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

export function DetectionMateriel({ m, fiche }: { m: any; fiche: any }) {
  const gpu = m.gpu ?? {};
  return (
    <dl className="grille-faits">
      <Fait titre={fr("Carte", "Board")}>{fiche?.nom_carte ?? m.modele ?? "–"}</Fait>
      <Fait titre={fr("Processeur", "Processor")}>
        {m.processeur || "–"} <span className="tres-faible">· {m.architecture}</span>
      </Fait>
      <Fait titre={fr("Cœurs", "Cores")}>
        <span className="num">{m.coeurs_physiques ?? "–"}</span> <span className="tres-faible">/ {m.coeurs ?? "–"} log.</span>
      </Fait>
      <Fait titre="RAM">
        <span className="num">{octets(m.ram_totale)}</span>
        {m.swap_total > 0 && <span className="tres-faible"> + swap {octets(m.swap_total)}</span>}
      </Fait>
      <Fait titre={fr("Système", "System")}>
        {m.systeme ?? "–"}
        {m.glibc && <span className="tres-faible"> · glibc {m.glibc}</span>}
        {m.jetson?.l4t && <span className="tres-faible"> · L4T {m.jetson.l4t}</span>}
      </Fait>
      <Fait titre="GPU">
        {gpu.nom || fr("aucun détecté", "none detected")}
        {gpu.cuda && <span className="tres-faible"> · CUDA {gpu.cuda}</span>}
        {gpu.vulkan && <span className="tres-faible"> · Vulkan{gpu.vulkan_verifie ? "" : fr(" (pilote)", " (driver)")}</span>}
      </Fait>
      <Fait titre={fr("Instructions", "Instructions")}>{(m.instructions ?? []).join(" · ") || "–"}</Fait>
      <Fait titre={fr("Disque libre", "Free disk")}>
        <span className="num">{octets(m.disque?.libre)}</span>
      </Fait>
      {m.moteur_systeme && <Fait titre={fr("llama.cpp déjà présent", "llama.cpp already present")}><span className="mono petit">{m.moteur_systeme}</span></Fait>}
    </dl>
  );
}

export function ChoixMoteur({ options, conseil, choisi, choisir }: { options: OptionMoteur[]; conseil: string | null; choisi: string | null; choisir: (v: string) => void }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div className="tres-faible petit">{fr("Moteur d'inférence", "Inference engine")}</div>
      {options.map((o) => (
        <label key={o.variante} className={`option-moteur${choisi === o.variante ? " choisie" : ""}${o.possible ? "" : " impossible"}`}>
          <input type="radio" name="moteur" disabled={!o.possible} checked={choisi === o.variante} onChange={() => choisir(o.variante)} />
          <span style={{ display: "grid", gap: 3, minWidth: 0 }}>
            <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="gras">{o.titre}</span>
              {o.recommande && <span className="etiquette ok">{fr("recommandé", "recommended")}</span>}
              {!o.possible && <span className="etiquette trop">{fr("impossible", "not possible")}</span>}
            </span>
            <span className="petit faible">{o.raison}</span>
            {o.detail && <span className="petit tres-faible">{o.detail}</span>}
          </span>
          <span className="mono tres-faible petit">{o.variante}</span>
        </label>
      ))}
      {conseil && <div className="info-bloc">{conseil}</div>}
      <p className="tres-faible petit">{fr("Le moteur choisi sera essayé sur l'appareil avant d'être gardé.", "The chosen engine is tried on the device before being kept.")}</p>
    </div>
  );
}

export function SuiviInstallation({ suivi, fin, progression, sansMoteur }: { suivi: EtapeInstall[]; fin: any; progression: number | null; sansMoteur?: boolean }) {
  const vues = new Set(suivi.map((s) => s.etape));
  const derniere = suivi[suivi.length - 1]?.etape;
  const moteur = fin?.moteur;
  const etapes = ETAPES_INSTALL.filter(([cle]) => !(sansMoteur && (cle === "moteur" || cle === "essai")) && (vues.has(cle) || !["cle", "service"].includes(cle) || !fin));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="cadre liste">
        {etapes.map(([cle, f, e]) => {
          const details = suivi.filter((s) => s.etape === cle);
          const echec = details.some((s) => s.etat === "erreur") || (cle === "essai" && moteur && !moteur.ok);
          const enCours = !fin && derniere === cle;
          const fait = vues.has(cle) && !enCours && !echec;
          return (
            <div key={cle} className="ligne" style={{ gridTemplateColumns: "20px minmax(0, 1fr)" }}>
              <span style={{ color: echec ? "var(--danger)" : fait ? "var(--ok)" : "var(--ink-3)" }}>
                {echec ? <X size={14} /> : fait ? <Check size={14} /> : enCours ? <LoaderCircle size={14} className="tourne" /> : "·"}
              </span>
              <span>
                <span className={vues.has(cle) ? undefined : "tres-faible"}>{fr(f, e)}</span>
                {details.length > 0 && details[details.length - 1].detail && cle !== "essai" && <span className="tres-faible petit"> · {details[details.length - 1].detail}</span>}
                {enCours && cle === "moteur" && progression != null && (
                  <span className="progres" style={{ display: "block", marginTop: 6 }}>
                    <span style={{ width: `${Math.round(progression * 100)}%` }} />
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {fin?.erreur && <div className="erreur-bloc">{fin.erreur}</div>}
      {moteur && moteur.ok && (
        <div className="info-bloc">
          {fr("Le moteur démarre sur l'appareil.", "The engine starts on the device.")} <span className="mono petit">{moteur.sortie?.split("\n")[0]}</span>
        </div>
      )}
      {moteur && !moteur.ok && <EchecMoteur moteur={moteur} />}
    </div>
  );
}

export function EchecMoteur({ moteur }: { moteur: any }) {
  const d = moteur.diagnostic;
  return (
    <div className="erreur-bloc" style={{ display: "grid", gap: 8 }}>
      <span className="gras">{fr("Le moteur ne démarre pas sur cet appareil", "The engine does not start on this device")}{d ? ` : ${d.explication}` : ""}.</span>
      {d?.commande && (
        <span style={{ display: "grid", gap: 6 }}>
          <span className="petit">{fr("À taper sur l'appareil, puis réessayez depuis sa page :", "Type this on the device, then retry from its page:")}</span>
          <span style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8 }}>
            <span className="code-bloc">{d.commande}</span>
            <Copier texte={d.commande} />
          </span>
        </span>
      )}
      {moteur.sortie && <span className="code-bloc tres-faible" style={{ maxHeight: 140, overflow: "auto" }}>{moteur.sortie}</span>}
    </div>
  );
}

function DepuisAppareil() {
  const [pc, setPc] = useState<any>(null);
  useEffect(() => {
    api("/api/pc").then(setPc).catch(() => {});
  }, []);
  if (!pc) return <p className="tres-faible petit">{fr("Chargement…", "Loading…")}</p>;
  return (
    <>
      <p className="faible">
        {fr(
          "À taper dans un terminal de l'appareil (il lui faut Internet). Le script installe l'agent, vérifie que SSH est actif, puis affiche un code d'appairage. Revenez ensuite à « Ajouter un appareil » : choisissez l'appareil et tapez ce code.",
          "Type this in a terminal on the device (it needs Internet). The script installs the agent, checks that SSH is on, then shows a pairing code. Then go back to \"Add a device\": pick the device and type that code.",
        )}
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "start" }}>
        <div className="code-bloc">{pc.commande}</div>
        <Copier texte={pc.commande} />
      </div>
      <p className="tres-faible petit">
        {fr("Déjà installé ? Sur l'appareil :", "Already installed? On the device:")} <span className="mono">~/.local/bin/edgeslab-agent appairer</span>
      </p>
    </>
  );
}

// appairage par code : les appareils qui affichent un code sont trouvés tout seuls (ou on tape
// l'adresse), puis les 5 caractères du code remplacent le mot de passe
function Appairage({ occupe, appairer }: { occupe: boolean; appairer: (adresse: string, code: string) => void }) {
  const [trouves, setTrouves] = useState<any[] | null>(null);
  const [cherche, setCherche] = useState(false);
  const [adresse, setAdresse] = useState("");
  const [code, setCode] = useState("");
  const chercher = async () => {
    setCherche(true);
    try {
      const l = await api<any[]>("/api/appairage/radar");
      setTrouves(l);
      if (l.length === 1) setAdresse(l[0].adresse);
    } catch {
      setTrouves([]);
    } finally {
      setCherche(false);
    }
  };
  useEffect(() => {
    chercher();
  }, []);
  const pret = !!adresse.trim() && code.length === 5 && !occupe;
  return (
    <div className="cadre cadre-corps" style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span className="gras">{fr("Avec un code d'appairage", "With a pairing code")}</span>
        <button type="button" className="btn fantome petit" onClick={chercher} disabled={cherche}>
          {cherche && <LoaderCircle size={14} className="tourne" />} {cherche ? fr("Recherche…", "Searching…") : fr("Chercher", "Search")}
        </button>
      </div>
      {trouves?.length === 0 && !cherche && (
        <p className="petit faible" style={{ margin: 0 }}>
          {fr("Aucun appareil en attente. Lancez la commande d'installation sur l'appareil (bouton en bas), ou tapez son adresse.", "No device waiting. Run the install command on the device (button below), or type its address.")}
        </p>
      )}
      {trouves?.map((r) => (
        <label key={r.adresse} className={`option-moteur${adresse === r.adresse ? " choisie" : ""}`}>
          <input type="radio" name="appairage" checked={adresse === r.adresse} onChange={() => setAdresse(r.adresse)} />
          <span>
            <span className="gras">{r.nom}</span> <span className="tres-faible">{r.carte || r.processeur}</span>
          </span>
          <span className="mono petit">{r.adresse}</span>
        </label>
      ))}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, alignItems: "end" }}>
        <label className="champ-ligne">
          <span>{fr("Adresse (si non trouvé)", "Address (if not found)")}</span>
          <input className="champ" placeholder="192.168.1.42" value={adresse} onChange={(e) => setAdresse(e.target.value)} />
        </label>
        <label className="champ-ligne">
          <span>{fr("Code affiché sur l'appareil", "Code shown on the device")}</span>
          <input
            className="champ mono"
            style={{ letterSpacing: "0.3em", textTransform: "uppercase" }}
            maxLength={5}
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && pret && appairer(adresse.trim(), code)}
          />
        </label>
        <button type="button" className="btn principal" disabled={!pret} onClick={() => appairer(adresse.trim(), code)}>
          {occupe && <LoaderCircle size={15} className="tourne" />} {fr("Appairer", "Pair")}
        </button>
      </div>
    </div>
  );
}
