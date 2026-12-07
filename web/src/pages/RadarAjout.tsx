// Première étape d'« Ajouter un appareil » : le radar et la liste montrent les mêmes appareils.
//   détecté    vu sur le réseau local, pas encore ajouté
//   en attente a demandé à rejoindre (commande sur l'appareil, ou code d'appairage affiché sur l'appareil)
//   connecté   déjà ajouté et joignable          hors ligne  déjà ajouté, injoignable
import { LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, useEtat } from "../api";
import { Icone, genreDe, Radar, type EtatPoint, type PointRadar } from "../components/Radar";
import { useLangue } from "../i18n";
import { naviguer } from "../outils";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

type Route = { adresse: string; via: { id: string; nom: string } | null; type: "local" | "tailscale" | "relais" };
type Ligne = PointRadar & { action: "ajouter" | "accepter" | "code" | "ouvrir" | "aucune"; adresse?: string; id?: string; via?: string; categorie?: string; routes?: Route[]; raison?: string };

// sections de la liste des appareils détectés : les edges d'abord, les téléphones en dernier (repliés)
const SECTIONS: { cle: string; cats: string[]; titre: [string, string] }[] = [
  { cle: "edge", cats: ["edge"], titre: ["Edge devices", "Edge devices"] },
  { cle: "serveur", cats: ["serveur"], titre: ["Serveurs et cartes Linux", "Servers and Linux boards"] },
  { cle: "ordinateur", cats: ["ordinateur"], titre: ["Ordinateurs", "Computers"] },
  { cle: "autres", cats: ["reseau", "multimedia", "objet", "autre"], titre: ["Réseau et autres appareils", "Network and other devices"] },
  { cle: "telephone", cats: ["telephone"], titre: ["Téléphones", "Phones"] },
];
const GENRE: Record<string, "edge" | "pc" | "tel" | "serveur"> = { edge: "edge", serveur: "serveur", ordinateur: "pc", telephone: "tel", reseau: "serveur", multimedia: "serveur", objet: "serveur", autre: "serveur" };
const CATEGORIE: Record<string, [string, string]> = {
  edge: ["Carte edge", "Edge board"], serveur: ["Serveur ou carte Linux", "Server or Linux board"], ordinateur: ["Ordinateur", "Computer"],
  reseau: ["Équipement réseau", "Network equipment"], multimedia: ["Multimédia", "Media device"], objet: ["Objet connecté", "Connected object"],
  autre: ["Appareil", "Device"], telephone: ["Téléphone probable", "Probable phone"],
};
const nomAffiche = (a: any, route: Route) => {
  const n = (a.nom ?? "").replace(/\.(local|lan|home|localdomain)$/i, "");
  if (n) return n;
  const f = a.fabricant && a.fabricant !== "aléatoire" ? a.fabricant : "";
  return `${f || fr("Appareil", "Device")} ${route.adresse.split(".").pop()}`;
};
const etiquetteRoute = (r: Route) => (r.type === "tailscale" ? `Tailscale ${r.adresse}` : r.type === "relais" ? fr(`via ${r.via?.nom ?? "un relais"} ${r.adresse}`, `via ${r.via?.nom ?? "a relay"} ${r.adresse}`) : `${fr("réseau local", "local network")} ${r.adresse}`);

const ORDRE: Record<EtatPoint, number> = { attente: 0, connecte: 1, detecte: 2, hors: 3 };
const ETIQUETTE: Record<EtatPoint, [string, string]> = {
  detecte: ["Détecté", "Detected"],
  attente: ["En attente", "Waiting"],
  connecte: ["Connecté", "Connected"],
  hors: ["Hors connexion", "Disconnected"],
};

export function RadarAjout({ occupe, ajouter, appairer, accueil, repondre }: {
  occupe: boolean;
  ajouter: (adresse: string, via?: string) => void;
  appairer: (adresse: string, code: string, via?: string) => void;
  accueil: any;
  repondre: (id: string, accepter: boolean) => void;
}) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const [detectes, setDetectes] = useState<any[]>([]);
  const [erreurRadar, setErreurRadar] = useState<string | null>(null);
  const [telephones, setTelephones] = useState(false);
  const [relais, setRelais] = useState<any[]>([]);
  const [mode, setMode] = useState<"simple" | "profond" | "ultime">("simple");
  const [funnel, setFunnel] = useState<{ ok: boolean; detail: string; conseil?: string } | null>(null);
  const [balaye, setBalaye] = useState(true);
  const [actif, setActif] = useState<string | null>(null);
  const [code, setCode] = useState("");

  // un scan à l'ouverture, puis toutes les 8 s ; le clic sur le PC en lance un tout de suite.
  // Le radar ne tourne que pendant un scan (balaye).
  const enCours = useRef(false);
  const manuel = useRef(0);          // un scan profond ou ultime garde son résultat 60 s avant que le scan simple reprenne
  const vivant = useRef(true);
  const scanner = useCallback(async (m: "simple" | "profond" | "ultime" = "simple") => {
    if (enCours.current) return;
    enCours.current = true;
    if (m !== "simple") manuel.current = Date.now();
    setBalaye(true);
    setMode(m);
    let erreur: string | null = null;
    const r = await api<any>(`/api/radar${m === "ultime" ? "?ultime=true" : m === "profond" ? "?profond=true" : ""}`).catch((e) => ((erreur = e?.message ?? String(e)), null));
    enCours.current = false;
    if (!vivant.current) return;
    setErreurRadar(erreur);
    if (!r) { setBalaye(false); return; }          // en cas d'erreur on garde la liste précédente au lieu de l'effacer
    setDetectes(r.appareils ?? []);
    setRelais(r.relais ?? []);
    setFunnel(r.funnel ?? null);
    setBalaye(false);
  }, []);
  useEffect(() => {
    vivant.current = true;
    scanner();
    const t = setInterval(() => Date.now() - manuel.current > 60000 && scanner("simple"), 8000);
    return () => {
      vivant.current = false;
      clearInterval(t);
    };
  }, [scanner]);

  const lignes = useMemo(() => {
    const l: Ligne[] = [];
    for (const a of Object.values(appareils)) {
      l.push({
        cle: `a:${a.id}`, id: a.id, nom: a.nom, action: "ouvrir",
        sous: [a.fiche?.nom_carte || a.materiel?.modele || "", a.connexion?.route?.startsWith("via:") ? fr(`à travers ${appareils[a.connexion.route.split(":")[1]]?.nom ?? "un relais"}`, `through ${appareils[a.connexion.route.split(":")[1]]?.nom ?? "a relay"}`) : ""].filter(Boolean).join(" · "),
        genre: genreDe(`${a.nom} ${a.fiche?.nom_carte ?? ""} ${a.materiel?.modele ?? ""} ${a.materiel?.carte ?? ""}`),
        etat: a.en_ligne ? "connecte" : "hors",
        lien: /^(pont|iroh)/.test(a.connexion?.route ?? (a.connexion?.hote === "pont" ? "pont" : "")) ? "internet" : "local",
      });
    }
    for (const x of accueil?.attente ?? []) {
      l.push({ cle: `m:${x.id}`, id: x.id, nom: x.nom, sous: [x.code ? `${fr("code", "code")} ${x.code}` : "", x.modele, x.ip].filter(Boolean).join(" · "), genre: genreDe(`${x.nom} ${x.modele ?? ""}`), etat: "attente", lien: "internet", action: "accepter" });
    }
    for (const a of detectes) {
      if (a.deja_ajoute) continue;                       // déjà dans « Vos appareils », avec toutes ses routes
      const routes: Route[] = a.adresses ?? [];
      const route = routes.find((x) => x.type === "local") ?? routes.find((x) => x.type === "tailscale") ?? routes[0];
      if (!route) continue;
      const cle = `d:${a.cle}`;
      const base = { cle, routes, categorie: a.categorie, raison: a.raison, lien: "local" as const };
      if (a.edgeslab) {
        const e = a.edgeslab;
        const r = routes.find((x) => x.adresse === e.adresse) ?? route;
        l.push({ ...base, adresse: r.adresse, via: r.via?.id, nom: e.nom || nomAffiche(a, r), sous: [e.carte || e.processeur || "", fr("demande à rejoindre : tapez le code affiché sur l'appareil", "asks to join: type the code shown on the device")].filter(Boolean).join(" · "), genre: "edge", etat: "attente", action: "code" });
        continue;
      }
      const via = route.via?.id;
      l.push({ ...base, adresse: route.adresse, via, nom: nomAffiche(a, route), sous: [fr(...(CATEGORIE[a.categorie] ?? CATEGORIE.autre)), a.fabricant && a.fabricant !== "aléatoire" ? a.fabricant : "", a.ssh ? "SSH" : ""].filter(Boolean).join(" · "), genre: GENRE[a.categorie] ?? "serveur", etat: "detecte", action: a.ssh ? "ajouter" : "aucune" });
    }
    return l;
  }, [appareils, accueil, detectes]);

  const triees = [...lignes].sort((a, b) => ORDRE[a.etat] - ORDRE[b.etat]);
  const hauts = triees.filter((p) => p.etat !== "detecte");                      // demandes en attente, puis appareils déjà ajoutés
  const sections = SECTIONS.map((sec) => ({ ...sec, lignes: triees.filter((p) => p.etat === "detecte" && sec.cats.includes(p.categorie ?? "autre")) })).filter((sec) => sec.lignes.length > 0);
  // le radar ne montre pas les téléphones tant que leur section est repliée
  const liste = triees.filter((p) => telephones || p.categorie !== "telephone");
  const total = triees.length;
  const choisir = (cle: string) => {
    setActif(cle);
    document.getElementById(`rd-${cle}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const ligne = (p: Ligne) => (
    <li
      key={p.cle}
      id={`rd-${p.cle}`}
      className={`rd-ligne ${p.etat}${actif === p.cle ? " actif" : ""}`}
      onMouseEnter={() => setActif(p.cle)}
      onMouseLeave={() => setActif(null)}
    >
      <Icone genre={p.genre} etat={p.etat} />
      <span className="rd-nom">
        <span className="gras">{p.nom}</span>
        <span className="tres-faible petit">{p.sous}</span>
        {(p.routes?.length ?? 0) > 0 && (
          <span className="rd-routes">
            {p.routes!.map((r) => <span key={`${r.adresse}:${r.via?.id ?? ""}`} className="etiquette">{etiquetteRoute(r)}</span>)}
          </span>
        )}
      </span>
      <span className={`rd-tag ${p.etat}`}>{fr(...ETIQUETTE[p.etat])}</span>
      <span className="rd-action">
        {p.action === "ajouter" && (
          <button className="btn petit" disabled={occupe} onClick={() => ajouter(p.adresse!, p.via)}>{fr("Ajouter", "Add")}</button>
        )}
        {p.action === "accepter" && (
          <>
            <button className="btn fantome petit" onClick={() => repondre(p.id!, false)}>{fr("Refuser", "Refuse")}</button>
            <button className="btn principal petit" onClick={() => repondre(p.id!, true)}>{fr("Accepter", "Accept")}</button>
          </>
        )}
        {p.action === "code" && (
          <>
            <input
              className="champ mono rd-code"
              aria-label={fr("Code affiché sur l'appareil", "Code shown on the device")}
              placeholder={fr("CODE", "CODE")}
              maxLength={5}
              autoComplete="off"
              value={actif === p.cle || code ? code : ""}
              onFocus={() => setActif(p.cle)}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
              onKeyDown={(e) => e.key === "Enter" && code.length === 5 && !occupe && appairer(p.adresse!, code, p.via)}
            />
            <button className="btn principal petit" disabled={code.length !== 5 || occupe} onClick={() => appairer(p.adresse!, code, p.via)}>{fr("Appairer", "Pair")}</button>
          </>
        )}
        {p.action === "ouvrir" && (
          <button className="btn fantome petit" onClick={() => naviguer(`/appareils/${p.id}`)}>{p.etat === "hors" ? fr("Voir", "View") : fr("Ouvrir", "Open")}</button>
        )}
      </span>
    </li>
  );

  return (
    <div className="rd-zone">
      <Radar points={liste} actif={actif} onActif={setActif} onChoisir={choisir} balaye={balaye} ultime={balaye && mode === "ultime"} onScan={() => scanner("profond")} onScanUltime={() => scanner("ultime")} titrePc={fr("Ce PC", "This PC")} />
      <div className="rd2-bas">
        <div className="rd2-statut" role="status">
          {balaye ? <LoaderCircle size={13} className="tourne" /> : <span className="rd-pastille" />}
          {balaye ? (mode === "ultime" ? fr("Scan ultime : ping, ARP, SSDP, NetBIOS, relais, Funnel…", "Ultimate scan: ping, ARP, SSDP, NetBIOS, relays, Funnel…") : mode === "profond" ? fr("Balayage du réseau et des relais…", "Scanning the network and relays…") : fr("Balayage du réseau…", "Scanning the network…")) : fr(`${total} appareil${total > 1 ? "s" : ""} (${hauts.length} à vous, ${total - hauts.length} détecté${total - hauts.length > 1 ? "s" : ""})`, `${total} device${total > 1 ? "s" : ""} (${hauts.length} yours, ${total - hauts.length} detected)`)}
        </div>
      </div>

      {relais.filter((r) => !r.ok).map((r) => (
        <p key={r.id} className="tres-faible petit" role="alert">
          {fr(`${r.nom} n'a pas pu balayer son réseau : ${r.erreur}`, `${r.nom} could not scan its network: ${r.erreur}`)}
        </p>
      ))}
      {funnel && !funnel.ok && (
        <p className="tres-faible petit" role="alert">
          {fr("Funnel ne marche pas : ", "Funnel is not working: ")}{funnel.detail}. {funnel.conseil}
        </p>
      )}
      {funnel?.ok && <p className="tres-faible petit">{fr("Funnel : l'accueil du PC est joignable, les appareils en attente peuvent l'appeler.", "Funnel: the PC's home is reachable, waiting devices can call it.")}</p>}
      {mode === "ultime" && !balaye && detectes.length <= 1 && (
        <p className="tres-faible petit">{fr("Peu d'appareils vus : ce réseau isole peut-être les appareils entre eux (Wi-Fi d'école). Les edges branchés ailleurs, eux, peuvent les voir.", "Few devices seen: this network may isolate clients (school Wi-Fi). Edges plugged in elsewhere can still see them.")}</p>
      )}
      <p className="tres-faible petit">
        {fr("Double clic sur le PC : scan du réseau, aussi à travers vos appareils connectés. Triple clic : scan ultime (ping, SSDP, NetBIOS, Funnel).", "Double-click the PC: network scan, also through your connected devices. Triple-click: ultimate scan (ping, SSDP, NetBIOS, Funnel).")}
      </p>

      {erreurRadar && <p className="tres-faible petit" role="alert">{fr("Le balayage a échoué : ", "The scan failed: ")}{erreurRadar}. {fr("La liste précédente est conservée.", "The previous list is kept.")}</p>}
      {total === 0 && !balaye && (
        <ul className="rd-liste">
          <li className="rd-vide">
            {fr(
              "Rien pour l'instant. Le radar continue de chercher : lancez la commande d'installation sur l'appareil, ou saisissez son adresse plus bas.",
              "Nothing yet. The radar keeps searching: run the install command on the device, or type its address below.",
            )}
          </li>
        </ul>
      )}
      {hauts.length > 0 && (
        <>
          <h3 className="rd-section">{fr("Vos appareils et demandes", "Your devices and requests")}</h3>
          <ul className="rd-liste">{hauts.map(ligne)}</ul>
        </>
      )}
      {sections.map((sec) => {
        const plie = sec.cle === "telephone" && !telephones;
        return (
          <div key={sec.cle}>
            <h3 className="rd-section">
              {fr(...sec.titre)} <span className="tres-faible">{sec.lignes.length}</span>
              {sec.cle === "telephone" && (
                <button className="btn fantome petit" onClick={() => setTelephones(!telephones)}>{plie ? fr("Afficher", "Show") : fr("Replier", "Hide")}</button>
              )}
            </h3>
            {!plie && <ul className="rd-liste">{sec.lignes.map(ligne)}</ul>}
          </div>
        );
      })}
    </div>
  );
}
