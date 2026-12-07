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

type Ligne = PointRadar & { action: "ajouter" | "accepter" | "code" | "ouvrir" | "aucune"; adresse?: string; id?: string; via?: string };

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
  const [hotes, setHotes] = useState<any[]>([]);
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
    const r = await api<any>(`/api/radar${m === "ultime" ? "?ultime=true" : m === "profond" ? "?profond=true" : ""}`).catch(() => ({ hotes: [], relais: [] }));
    enCours.current = false;
    if (!vivant.current) return;
    setHotes(r.hotes ?? []);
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
    for (const h of hotes) {
      if (h.deja_ajoute) continue;
      const via = h.via?.id as string | undefined;
      const reperage = via ? fr(`vu par ${h.via.nom}`, `seen by ${h.via.nom}`) : "";
      const cle = `h:${via ?? "pc"}:${h.adresse}`;
      if (h.edgeslab) {
        const e = h.edgeslab;
        l.push({ cle, adresse: h.adresse, via, nom: e.nom || h.adresse, sous: [e.carte || e.processeur || h.adresse, reperage].filter(Boolean).join(" · "), genre: genreDe(`${e.nom} ${e.carte ?? ""} ${e.processeur ?? ""}`), etat: "attente", lien: "local", action: "code" });
        continue;
      }
      const ssh = (h.ports ?? []).includes(22);
      const nom = h.nom || (h.fabricant && !/aléatoire/.test(h.fabricant) ? `${h.fabricant}` : h.adresse);
      const type = /aléatoire/.test(h.fabricant ?? "") ? "téléphone" : "";
      l.push({
        cle, adresse: h.adresse, via, nom,
        sous: [h.adresse, ssh ? "SSH" : fr("sans SSH", "no SSH"), (h.sources ?? []).join("+"), reperage].filter(Boolean).join(" · "),
        genre: genreDe(`${nom} ${h.fabricant ?? ""} ${type}`), etat: "detecte", lien: "local", action: ssh ? "ajouter" : "aucune",
      });
    }
    return l;
  }, [appareils, accueil, hotes]);

  const liste = [...lignes].sort((a, b) => ORDRE[a.etat] - ORDRE[b.etat]);
  const choisir = (cle: string) => {
    setActif(cle);
    document.getElementById(`rd-${cle}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  return (
    <div className="rd-zone">
      <Radar points={liste} actif={actif} onActif={setActif} onChoisir={choisir} balaye={balaye} ultime={balaye && mode === "ultime"} onScan={() => scanner("profond")} onScanUltime={() => scanner("ultime")} titrePc={fr("Ce PC", "This PC")} />
      <div className="rd2-bas">
        <div className="rd2-statut" role="status">
          {balaye ? <LoaderCircle size={13} className="tourne" /> : <span className="rd-pastille" />}
          {balaye ? (mode === "ultime" ? fr("Scan ultime : ping, ARP, SSDP, NetBIOS, relais, Funnel…", "Ultimate scan: ping, ARP, SSDP, NetBIOS, relays, Funnel…") : mode === "profond" ? fr("Balayage du réseau et des relais…", "Scanning the network and relays…") : fr("Balayage du réseau…", "Scanning the network…")) : fr(`${liste.length} appareil${liste.length > 1 ? "s" : ""} trouvé${liste.length > 1 ? "s" : ""}`, `${liste.length} device${liste.length > 1 ? "s" : ""} found`)}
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
      {mode === "ultime" && !balaye && hotes.length <= 1 && (
        <p className="tres-faible petit">{fr("Peu d'appareils vus : ce réseau isole peut-être les appareils entre eux (Wi-Fi d'école). Les edges branchés ailleurs, eux, peuvent les voir.", "Few devices seen: this network may isolate clients (school Wi-Fi). Edges plugged in elsewhere can still see them.")}</p>
      )}
      <p className="tres-faible petit">
        {fr("Double clic sur le PC : scan du réseau, aussi à travers vos appareils connectés. Triple clic : scan ultime (ping, SSDP, NetBIOS, Funnel).", "Double-click the PC: network scan, also through your connected devices. Triple-click: ultimate scan (ping, SSDP, NetBIOS, Funnel).")}
      </p>

      <ul className="rd-liste">
        {liste.length === 0 && (
          <li className="rd-vide">
            {fr(
              "Rien pour l'instant. Le radar continue de chercher : lancez la commande d'installation sur l'appareil, ou saisissez son adresse plus bas.",
              "Nothing yet. The radar keeps searching: run the install command on the device, or type its address below.",
            )}
          </li>
        )}
        {liste.map((p) => (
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
        ))}
      </ul>
    </div>
  );
}
