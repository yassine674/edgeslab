// Ajouter un appareil, dans l'ordre :
//   1. Où est-il ?        adresse (ou trouvé sur le réseau), éventuellement derrière un autre appareil
//   2. Est-ce bien lui ?  empreinte SSH à vérifier, utilisateur et mot de passe (une seule fois)
//   3. Matériel détecté   et choix du moteur d'inférence (recommandé d'office, modifiable)
//   4. Installation       clé du PC, service, moteur envoyé puis ESSAYÉ sur l'appareil
import { Raisonnement } from "../components/Raisonnement";
import { Check, ChevronDown, ChevronRight, LoaderCircle, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, suivreJournal, suivreTache, useEtat } from "../api";
import { Copier, Fait } from "../components/commun";
import { useLangue } from "../i18n";
import { naviguer, octets } from "../outils";
import { Degrades, Glyphe, genreDe } from "../components/Radar";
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
  const [voie, setVoie] = useState<"ssh" | "code">("ssh");
  const [cible, setCible] = useState("");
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

  const sonder = (adresse?: string, viaChoisi?: string) => {
    const hoteCible = (adresse ?? hote).trim();
    const viaUtilise = viaChoisi ?? via;
    if (viaChoisi !== undefined) setVia(viaChoisi);
    setHote(hoteCible);
    setCible(hoteCible);
    setVoie("ssh");
    setSonde(null);
    setDetection(null);
    setErreur(null);
    setEtape(2);
    return agir(async () => {
      setSonde(await api<Sonde>("/api/appareils/sonder", { corps: { hote: hoteCible, port, via: viaUtilise || null } }));
    });
  };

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

  const appairer = (adresse: string, code: string, viaChoisi?: string) => {
    setCible(adresse);
    setVoie("code");
    setSonde(null);
    setDetection(null);
    setErreur(null);
    setEtape(2);
    return agir(async () => {
      const d = await api<Detection>("/api/appairage", { corps: { adresse, code, via: viaChoisi || null } });
      setDetection(d);
      setNom(d.nom);
      setVariante(d.moteurs.find((o) => o.recommande)?.variante ?? null);
      setEtape(3);
    });
  };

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


  const echecInitial = !!erreur && etape === 2 && !sonde && !detection;
  const dernierJournal = journal.length ? journal[journal.length - 1].ligne : "";
  const genreCible = genreDe(`${detection?.fiche?.nom_carte ?? ""} ${detection?.materiel?.modele ?? ""} ${cible}`);

  // état du fil entre le PC et l'appareil, et phrase courte sous le fil
  const installe = etape === 4 && !!fin && !fin.erreur;
  const filEtat: "attente" | "cours" | "ok" | "erreur" =
    echecInitial || fin?.erreur ? "erreur" : detection ? "ok" : voie === "ssh" && sonde && !occupe ? "attente" : "cours";
  const phrase = echecInitial
    ? fr("Appareil injoignable", "Device unreachable")
    : etape === 4
      ? fin ? (fin.erreur ? fr("Installation interrompue", "Installation stopped") : fr("Appareil ajouté", "Device added")) : fr("Installation…", "Installing…")
      : detection
        ? fr("Connexion établie", "Connection established")
        : voie === "code"
          ? dernierJournal || fr("Vérification du code…", "Verifying the code…")
          : !sonde
            ? fr("Recherche de l'appareil…", "Looking for the device…")
            : occupe
              ? dernierJournal || fr("Connexion SSH…", "SSH connection…")
              : fr("Empreinte vérifiée", "Fingerprint verified");
  const etapes = [fr("Appareil", "Device"), fr("Empreinte", "Fingerprint"), fr("Connexion", "Connection"), fr("Moteur", "Engine"), fr("Installation", "Install")];
  const actif = etape === 4 ? (installe ? 5 : 4) : detection ? 3 : voie === "code" ? 1 : sonde ? 2 : 0;

  const quitterFenetre = () => {
    if (etape === 3 && detection) api(`/api/appareils/sessions/${detection.session}`, { methode: "DELETE" }).catch(() => {});
    setErreur(null);
    setDetection(null);
    setSonde(null);
    setEtape(1);
  };
  useEffect(() => {
    if (etape < 2) return;
    const touche = (e: KeyboardEvent) => e.key === "Escape" && !(occupe && etape === 3) && quitterFenetre();
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  });

  const fenetre = etape >= 2 && (
    <div className="cx-voile" onMouseDown={(e) => e.target === e.currentTarget && quitterFenetre()}>
      <Degrades />
      <div className="cx" role="dialog" aria-modal="true" aria-labelledby="cx-titre">
        <button className="cx-fermer" aria-label={fr("Fermer", "Close")} onClick={quitterFenetre}>
          <X size={16} />
        </button>
        <header className="cx-tete">
          <h2 id="cx-titre">{fr("Connexion", "Connection")}</h2>
          <span className="cx-adresse">{detection ? `${nom || detection.nom} · ${cible}` : cible}</span>
        </header>

        <div className={`cx-liaison ${filEtat}`}>
          <span className="cx-noeud"><Glyphe genre="pc" taille={36} /></span>
          <svg className="cx-fil" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
            <line className="cx-fil-base" x1="0" y1="4" x2="100" y2="4" vectorEffect="non-scaling-stroke" />
            <line className="cx-fil-comete" x1="0" y1="4" x2="100" y2="4" pathLength={100} vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="cx-noeud cx-appareil">{detection ? <Glyphe genre={genreCible} taille={36} /> : <span className="cx-inconnu" />}</span>
        </div>
        <p className="cx-phrase" role="status" aria-live="polite">{phrase}</p>
        {sonde && !detection && etape === 2 && <p className="cx-empreinte mono">{sonde.empreinte}</p>}

        <div className="cx-segments" aria-hidden="true">
          {etapes.map((n, i) => (
            <span key={n} className={i < actif ? "cx-fait" : i === actif ? "cx-actif" : ""}>
              <i />
              {n}
            </span>
          ))}
        </div>

        <div className="cx-corps">
          {echecInitial && (
            <>
              <div className="erreur-bloc">{erreur}</div>
              <div className="cx-actions">
                <button className="btn" onClick={quitterFenetre}>{fr("Fermer", "Close")}</button>
                {voie === "ssh" && <button className="btn principal" disabled={occupe} onClick={() => sonder(cible)}>{fr("Réessayer", "Retry")}</button>}
              </div>
            </>
          )}

          {etape === 2 && voie === "ssh" && sonde && !detection && !occupe && (
            <>
              <Raisonnement
                titre={fr("Vérification de l'appareil", "Checking the device")}
                sous={`${sonde.adresse}:${sonde.port}`}
                etapes={[
                  { cle: "contact", titre: fr("Contact", "Contact"), sous: fr("Je contacte l'appareil", "I contact the device") },
                  { cle: "identite", titre: fr("Identité", "Identity"), sous: fr("Je relève son empreinte", "I read its fingerprint") },
                  { cle: "confiance", titre: fr("Confiance", "Trust"), sous: fr("Vous vérifiez que c'est lui", "You check it is the right one") },
                  { cle: "lien", titre: fr("Liaison", "Link"), sous: fr("Je me connecte", "I connect") },
                ]}
                actif={2}
                lignes={[
                  { etape: "contact", niveau: "ok", texte: fr("L'appareil répond : on peut s'y connecter", "The device answers: we can connect to it"), valeur: `${sonde.adresse}:${sonde.port}` },
                  ...(sonde.via ? [{ etape: "contact", niveau: "info" as const, texte: fr("Joint à travers un autre appareil (relais)", "Reached through another device (relay)"), valeur: sonde.via }] : []),
                  { etape: "identite", niveau: "ok", texte: fr("Son empreinte (sa « carte d'identité ») est relevée", "Its fingerprint (its \"ID card\") is read"), valeur: sonde.empreinte.slice(0, 22) + "…" },
                  sonde.deja_ajoute
                    ? { etape: "identite", niveau: "info", texte: fr("Déjà ajouté : si l'empreinte change, EdgesLab refuse de se connecter", "Already added: if the fingerprint changes, EdgesLab refuses to connect"), valeur: sonde.deja_ajoute }
                    : { etape: "identite", niveau: "info", texte: fr("Première fois : elle sera mémorisée, puis vérifiée à chaque connexion", "First time: it will be remembered, then checked on every connection") },
                  { etape: "confiance", niveau: "mal", texte: fr("Vérifiez que cette empreinte est bien celle de votre appareil avant de continuer", "Check that this fingerprint is your device's before continuing") },
                ]}
              />
              {sonde.deja_ajoute && <div className="info-bloc">{fr(`Déjà ajouté (« ${sonde.deja_ajoute} ») : cela le met à jour.`, `Already added ("${sonde.deja_ajoute}"): this updates it.`)}</div>}
              <div className="cx-champs">
                <label>
                  {fr("Utilisateur", "User")}
                  <input className="champ" autoComplete="off" placeholder="jetson · pi" value={utilisateur} onChange={(e) => setUtilisateur(e.target.value)} autoFocus />
                </label>
                <label>
                  {fr("Mot de passe", "Password")}
                  <input className="champ" type="password" autoComplete="off" value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} onKeyDown={(e) => e.key === "Enter" && utilisateur.trim() && connecter()} />
                </label>
              </div>
              {erreur && <div className="erreur-bloc">{erreur}</div>}
              <div className="cx-actions">
                <span className="cx-note">{fr("Mot de passe utilisé une fois, jamais gardé.", "Password used once, never kept.")}</span>
                <button className="btn principal" disabled={!utilisateur.trim()} onClick={connecter}>{fr("Se connecter", "Connect")}</button>
              </div>
            </>
          )}

          {etape === 3 && detection && (
            <>
              <PuceDetection m={detection.materiel} fiche={detection.fiche} />
              <ChoixMoteur options={detection.moteurs} conseil={detection.conseil} choisi={variante} choisir={setVariante} titre={false} />
              <label className="cx-nom">
                {fr("Nom", "Name")}
                <input className="champ" value={nom} onChange={(e) => setNom(e.target.value)} />
              </label>
              {erreur && <div className="erreur-bloc">{erreur}</div>}
              <div className="cx-actions">
                <span />
                <button className="btn principal" disabled={occupe || (!!variante && !optionChoisie?.possible)} onClick={installer}>
                  {variante ? fr("Installer", "Install") : fr("Ajouter sans moteur", "Add without an engine")}
                </button>
              </div>
            </>
          )}

          {etape === 4 && (
            <>
              <SuiviInstallation suivi={suivi} fin={fin} progression={progression} sansMoteur={!variante} />
              {fin?.erreur && journal.length > 0 && (
                <details className="petit faible">
                  <summary style={{ cursor: "pointer" }}>{fr("Détails techniques", "Technical details")}</summary>
                  <div className="terminal" role="log" style={{ marginTop: 6 }}>
                    {journal.map((l, i) => (
                      <div key={i} className={`t-${l.genre}`}>{l.ligne}</div>
                    ))}
                  </div>
                </details>
              )}
              <div className="cx-actions">
                {!fin ? (
                  <>
                    <span className="cx-note">{fr("Continue même si vous fermez.", "Keeps going if you close.")}</span>
                    <button className="btn" onClick={fermer}>{fr("Masquer", "Hide")}</button>
                  </>
                ) : fin.appareil ? (
                  <>
                    <span />
                    <button className="btn principal" onClick={() => naviguer(`/appareils/${fin.appareil}`)}>{fr("Ouvrir l'appareil", "Open the device")}</button>
                  </>
                ) : (
                  <>
                    <button className="btn" onClick={fermer}>{fr("Fermer", "Close")}</button>
                    <button className="btn principal" onClick={recommencer}>{fr("Recommencer", "Start over")}</button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="aj">
      <RadarAjout occupe={occupe} ajouter={(a, v) => { setHote(a); sonder(a, v ?? ""); }} appairer={appairer} accueil={accueil} repondre={repondre} />
      {erreur && etape === 1 && <div className="erreur-bloc">{erreur}</div>}
      {manuel}
      {fenetre}
    </div>
  );
}

// fiche de l'appareil détecté : quelques puces, sans décor
function PuceDetection({ m, fiche }: { m: any; fiche: any }) {
  const gpu = m.gpu ?? {};
  const puces: [string, string][] = [
    [fr("Carte", "Board"), fiche?.nom_carte ?? m.modele ?? "–"],
    [fr("Processeur", "Processor"), `${m.processeur || "–"} · ${m.coeurs ?? "?"} ${fr("cœurs", "cores")}`],
    ["RAM", `${octets(m.ram_totale)}${m.swap_total > 0 ? ` + swap ${octets(m.swap_total)}` : ""}`],
    ["GPU", `${gpu.nom || fr("aucun", "none")}${gpu.cuda ? ` · CUDA ${gpu.cuda}` : ""}`],
    [fr("Système", "System"), `${m.systeme ?? "–"}${m.jetson?.l4t ? ` · L4T ${m.jetson.l4t}` : ""}`],
    [fr("Disque libre", "Free disk"), octets(m.disque?.libre)],
  ];
  return (
    <dl className="cx-puces">
      {puces.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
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

export function ChoixMoteur({ options, conseil, choisi, choisir, titre = true }: { options: OptionMoteur[]; conseil: string | null; choisi: string | null; choisir: (v: string) => void; titre?: boolean }) {
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {titre && <div className="tres-faible petit">{fr("Moteur d'inférence", "Inference engine")}</div>}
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
