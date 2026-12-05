// Ajouter un appareil, dans l'ordre :
//   1. Où est-il ?        adresse (ou trouvé sur le réseau), éventuellement derrière un autre appareil
//   2. Est-ce bien lui ?  empreinte SSH à vérifier, utilisateur et mot de passe (une seule fois)
//   3. Matériel détecté   et choix du moteur d'inférence (recommandé d'office, modifiable)
//   4. Installation       clé du PC, service, moteur envoyé puis ESSAYÉ sur l'appareil
import { ArrowLeft, Check, ChevronDown, ChevronRight, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, suivreJournal, suivreTache, useEtat } from "../api";
import { Copier, Fait } from "../components/commun";
import { useLangue } from "../i18n";
import { naviguer, octets } from "../outils";
import { RadarAjout } from "./RadarAjout";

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
  const [onglet, setOnglet] = useState<"adresse" | "commande" | "appareil">("adresse");
  const [accueil, setAccueil] = useState<any>(null);
  useEffect(() => {
    const charger = () => api("/api/accueil").then(setAccueil, () => {});
    charger();
    const t = setInterval(charger, 3000);
    return () => clearInterval(t);
  }, []);
  const repondre = async (id: string, accepter: boolean) => {
    setErreur(null);
    try {
      await api(`/api/accueil/${id}/${accepter ? "accepter" : "refuser"}`, { methode: "POST" });
      setAccueil(await api("/api/accueil"));
    } catch (e: any) {
      setErreur(e.message);
    }
  };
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

  const [suiviId] = useState(() => Math.random().toString(36).slice(2) + Date.now().toString(36));
  const [journal, setJournal] = useState<{ ligne: string; genre: string }[]>([]);
  const finJournal = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      suivreJournal(suiviId, (l) =>
        setJournal((j) => (l.remplace && j.length ? [...j.slice(0, -1), l] : [...j, l])),
      ),
    [suiviId],
  );
  useEffect(() => finJournal.current?.scrollIntoView({ block: "end" }), [journal]);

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

  const sonder = (adresse?: string) =>
    agir(async () => {
      const s = await api<Sonde>("/api/appareils/sonder", { corps: { hote: (adresse ?? hote).trim(), port, via: via || null } });
      setSonde(s);
      setEtape(2);
    });

  const connecter = () =>
    agir(async () => {
      const d = await api<Detection>("/api/appareils/connecter", {
        corps: { suivi: suiviId, hote: sonde!.hote, adresse: sonde!.adresse, port: sonde!.port, via: sonde!.via, utilisateur: utilisateur.trim(), mot_de_passe: motDePasse || null, cle_hote: sonde!.cle_hote },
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

  function recommencer() {
    setEtape(1);
    setSonde(null);
    setDetection(null);
    setSuivi([]);
    setFin(null);
    setErreur(null);
  }

  const optionChoisie = detection?.moteurs.find((o) => o.variante === variante);

  const retourRadar = () => {
    setErreur(null);
    if (etape === 3 && detection) api(`/api/appareils/sessions/${detection.session}`, { methode: "DELETE" }).catch(() => {});
    setDetection(null);
    setEtape(1);
  };

  const manuel = (
    <section className="aj-autres" aria-labelledby="aj-manuel">
      <h2 id="aj-manuel">{fr("Pas sur le radar ?", "Not on the radar?")}</h2>
      <div className="onglets" role="tablist">
        {([["adresse", fr("Adresse", "Address")], ["commande", fr("Commande", "Command")], ["appareil", fr("Depuis l'appareil", "From the device")]] as const).map(([cle, nomOnglet]) => (
          <button key={cle} role="tab" aria-selected={onglet === cle} onClick={() => setOnglet(cle)}>{nomOnglet}</button>
        ))}
      </div>
      {onglet === "adresse" && (
        <div style={{ display: "grid", gap: 10 }}>
          <div className="aj-adresse">
            <input id="hote" className="champ" aria-label={fr("Adresse ou nom de l'appareil", "Device address or name")} placeholder="192.168.1.42 · nano.local" value={hote} onChange={(e) => setHote(e.target.value)} onKeyDown={(e) => e.key === "Enter" && hote.trim() && sonder()} />
            <button className="btn principal" disabled={!hote.trim() || occupe} onClick={() => sonder()}>
              {occupe && <LoaderCircle size={15} className="tourne" />} {fr("Continuer", "Continue")}
            </button>
          </div>
          <button className="btn fantome petit" style={{ justifySelf: "start" }} onClick={() => setAvance(!avance)} aria-expanded={avance}>
            {avance ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {fr("Port SSH, passerelle", "SSH port, gateway")}
          </button>
          {avance && (
            <div style={{ display: "grid", gridTemplateColumns: "120px minmax(0, 1fr)", gap: 12 }}>
              <label>
                {fr("Port SSH", "SSH port")}
                <input className="champ" type="number" value={port} min={1} max={65535} onChange={(e) => setPort(Number(e.target.value) || 22)} />
              </label>
              <label>
                {fr("Branché derrière", "Plugged behind")}
                <select className="champ" value={via} onChange={(e) => setVia(e.target.value)}>
                  <option value="">{fr("Aucun (même réseau que le PC)", "None (same network as the PC)")}</option>
                  {passerelles.map((p) => (
                    <option key={p.id} value={p.id}>{p.nom}</option>
                  ))}
                </select>
              </label>
              {via && <Voisins via={via} choisir={setHote} />}
            </div>
          )}
        </div>
      )}
      {onglet === "commande" && <Commande a={accueil} setA={setAccueil} />}
      {onglet === "appareil" && <DepuisAppareil />}
    </section>
  );

  const titreEtape = titres[etape - 1];

  if (etape === 1) {
    return (
      <div className="aj">
        <RadarAjout occupe={occupe} ajouter={(a) => { setHote(a); sonder(a); }} appairer={appairer} accueil={accueil} repondre={repondre} />
        {erreur && <div className="erreur-bloc">{erreur}</div>}
        {manuel}
      </div>
    );
  }

  return (
    <div className="aj focus">
      <section className="aj-panneau" aria-labelledby="titre-ajout">
        <header className="aj-tete">
          {!(etape === 4 && !fin?.erreur) && (
            <button className="btn fantome petit" disabled={occupe} onClick={retourRadar}>
              <ArrowLeft size={14} /> {fr("Radar", "Radar")}
            </button>
          )}
          <h2 id="titre-ajout">{titreEtape}</h2>
        </header>

        <div className="aj-corps">
          {etape === 2 && sonde ? (
            <>
              <div className="cadre" style={{ padding: "14px 16px", display: "grid", gap: 4 }}>
                <span className="tres-faible petit">
                  {fr("Empreinte SSH de", "SSH fingerprint of")} {sonde.hote}
                </span>
                <span className="mono" style={{ fontSize: 14.5, overflowWrap: "anywhere" }}>{sonde.empreinte}</span>
              </div>
              <details className="petit faible">
                <summary style={{ cursor: "pointer" }}>{fr("Comparer avec l'appareil", "Compare with the device")}</summary>
                <div className="code-bloc" style={{ marginTop: 6 }}>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</div>
              </details>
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
                {fr("Mot de passe utilisé une fois, jamais enregistré. Vide si l'agent est déjà installé.", "Password used once, never stored. Empty if the agent is already installed.")}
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
          {journal.length > 0 && etape >= 2 && (
            <div className="terminal" role="log" aria-label={fr("Journal de l'installation", "Installation log")}>
              {journal.map((l, i) => (
                <div key={i} className={`t-${l.genre}`}>
                  {l.genre === "commande" && <span className="t-ps">$ </span>}
                  {l.genre === "ok" && <span className="t-ps">✓ </span>}
                  {l.ligne}
                </div>
              ))}
              {occupe && <span className="t-curseur" />}
              <div ref={finJournal} />
            </div>
          )}
          {erreur && <div className="erreur-bloc">{erreur}</div>}
        </div>

        {(
          <footer className="aj-pied">
            {etape === 2 ? (
              <button className="btn principal" disabled={!utilisateur.trim() || occupe} onClick={connecter}>
                {occupe && <LoaderCircle size={15} className="tourne" />} {occupe ? fr("Connexion et détection…", "Connecting and detecting…") : fr("Accepter et se connecter", "Accept and connect")}
              </button>
            ) : etape === 3 ? (
              <button className="btn principal" disabled={occupe || (!!variante && !optionChoisie?.possible)} onClick={installer}>
                {variante ? fr("Installer", "Install") : fr("Ajouter sans moteur", "Add without an engine")}
              </button>
            ) : !fin ? (
              <>
                <span className="petit tres-faible">{fr("L'installation continue même si vous quittez cette page.", "Installation continues even if you leave this page.")}</span>
                <button className="btn" onClick={fermer}>{fr("Masquer", "Hide")}</button>
              </>
            ) : fin.appareil ? (
              <button className="btn principal" onClick={() => naviguer(`/appareils/${fin.appareil}`)}>{fr("Voir l'appareil", "Open the device")}</button>
            ) : (
              <>
                <button className="btn" onClick={fermer}>{fr("Fermer", "Close")}</button>
                <button className="btn principal" onClick={recommencer}>{fr("Recommencer", "Start over")}</button>
              </>
            )}
          </footer>
        )}
      </section>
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

const COMMANDE_GITHUB = "curl -fsSL https://raw.githubusercontent.com/yassine674/edgeslab/master/agent/install.sh | bash";

function Ligne({ texte }: { texte: string }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 8, alignItems: "start" }}>
      <div className="code-bloc" style={{ wordBreak: "break-all" }}>{texte}</div>
      <Copier texte={texte} />
    </div>
  );
}

// commande fixe depuis GitHub : l'appareil appelle l'accueil du PC (lien secret dans install.sh) et apparaît sur le radar
function Commande({ a, setA }: { a: any; setA: (a: any) => void }) {
  useLangue();
  const [url, setUrl] = useState("");
  if (!a) return null;
  if (!a.url) {
    return (
      <div style={{ display: "grid", gap: 8 }}>
        <span className="faible petit">
          {fr("Dans un terminal : tailscale funnel --bg 8485, puis collez l'adresse https affichée.", "In a terminal: tailscale funnel --bg 8485, then paste the https address it shows.")}
        </span>
        <div className="aj-adresse">
          <input className="champ" placeholder="https://mon-pc.tail1234.ts.net" value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className="btn principal" disabled={!url.trim()} onClick={async () => setA(await api("/api/accueil/url", { corps: { url } }))}>
            {fr("Enregistrer", "Save")}
          </button>
        </div>
      </div>
    );
  }
  const ligne = `LIEN_ACCUEIL="${a.lien}"`;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <span className="faible petit">{fr("Sur l'appareil, avec Internet. Il apparaît sur le radar avec un code à comparer.", "On the device, with Internet. It shows on the radar with a code to compare.")}</span>
      <Ligne texte={COMMANDE_GITHUB} />
      <details className="petit faible">
        <summary style={{ cursor: "pointer" }}>{fr("Lien secret du script (agent/install.sh)", "Script secret link (agent/install.sh)")}</summary>
        <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
          <Ligne texte={ligne} />
          <button
            className="btn fantome petit"
            style={{ justifySelf: "start" }}
            onClick={async () => {
              if (window.confirm(fr("L'ancien lien ne marchera plus. Continuer ?", "The old link will stop working. Continue?")))
                setA(await api("/api/accueil/lien/regenerer", { methode: "POST" }));
            }}
          >
            {fr("Générer un nouveau lien", "Generate a new link")}
          </button>
        </div>
      </details>
      {a.commande && (
        <details className="petit faible">
          <summary style={{ cursor: "pointer" }}>{fr("Sans GitHub : commande servie par le PC", "Without GitHub: command served by the PC")}</summary>
          <div style={{ marginTop: 8 }}><Ligne texte={a.commande} /></div>
        </details>
      )}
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
    <div style={{ display: "grid", gap: 10 }}>
      <span className="faible petit">{fr("Sur l'appareil : installe l'agent et affiche un code à taper sur le radar.", "On the device: installs the agent and shows a code to type on the radar.")}</span>
      <Ligne texte={pc.commande} />
      <span className="tres-faible petit">
        {fr("Déjà installé :", "Already installed:")} <span className="mono">~/.local/bin/edgeslab-agent appairer</span>
      </span>
    </div>
  );
}
