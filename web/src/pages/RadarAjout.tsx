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

type Ligne = PointRadar & { action: "ajouter" | "accepter" | "code" | "ouvrir"; adresse?: string; id?: string };

const ORDRE: Record<EtatPoint, number> = { attente: 0, connecte: 1, detecte: 2, hors: 3 };
const ETIQUETTE: Record<EtatPoint, [string, string]> = {
  detecte: ["Détecté", "Detected"],
  attente: ["En attente", "Waiting"],
  connecte: ["Connecté", "Connected"],
  hors: ["Hors ligne", "Offline"],
};

export function RadarAjout({ occupe, ajouter, appairer, accueil, repondre }: {
  occupe: boolean;
  ajouter: (adresse: string) => void;
  appairer: (adresse: string, code: string) => void;
  accueil: any;
  repondre: (id: string, accepter: boolean) => void;
}) {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const [reseau, setReseau] = useState<any[]>([]);
  const [codes, setCodes] = useState<any[]>([]);
  const [balaye, setBalaye] = useState(true);
  const [actif, setActif] = useState<string | null>(null);
  const [code, setCode] = useState("");

  // un scan à l'ouverture, puis toutes les 8 s ; le clic sur le PC en lance un tout de suite.
  // Le radar ne tourne que pendant un scan (balaye).
  const enCours = useRef(false);
  const vivant = useRef(true);
  const scanner = useCallback(async () => {
    if (enCours.current) return;
    enCours.current = true;
    setBalaye(true);
    const [r, c] = await Promise.all([api<any[]>("/api/appareils/reseau").catch(() => []), api<any[]>("/api/appairage/radar").catch(() => [])]);
    enCours.current = false;
    if (!vivant.current) return;
    setReseau(r);
    setCodes(c);
    setBalaye(false);
  }, []);
  useEffect(() => {
    vivant.current = true;
    scanner();
    const t = setInterval(scanner, 8000);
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
    const adressesCodes = new Set<string>();
    for (const c of codes) {
      adressesCodes.add(c.adresse);
      l.push({ cle: `c:${c.adresse}`, adresse: c.adresse, nom: c.nom, sous: c.carte || c.processeur || c.adresse, genre: genreDe(`${c.nom} ${c.carte ?? ""} ${c.processeur ?? ""}`), etat: "attente", lien: "local", action: "code" });
    }
    for (const r of reseau) {
      if (r.deja_ajoute || r.adresses.some((a: string) => adressesCodes.has(a))) continue;
      l.push({ cle: `r:${r.adresses[0]}`, adresse: r.adresses[0], nom: r.nom || r.hote || r.adresses[0], sous: r.adresses[0], genre: genreDe(`${r.nom ?? ""} ${r.hote ?? ""}`), etat: "detecte", lien: "local", action: "ajouter" });
    }
    return l;
  }, [appareils, accueil, codes, reseau]);

  const liste = [...lignes].sort((a, b) => ORDRE[a.etat] - ORDRE[b.etat]);
  const choisir = (cle: string) => {
    setActif(cle);
    document.getElementById(`rd-${cle}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  return (
    <div className="rd-zone">
      <Radar points={liste} actif={actif} onActif={setActif} onChoisir={choisir} balaye={balaye} onScan={scanner} titrePc={fr("Ce PC", "This PC")} />
      <div className="rd2-bas">
        <div className="rd2-statut" role="status">
          {balaye ? <LoaderCircle size={13} className="tourne" /> : <span className="rd-pastille" />}
          {balaye ? fr("Balayage du réseau…", "Scanning the network…") : fr(`${liste.length} appareil${liste.length > 1 ? "s" : ""} trouvé${liste.length > 1 ? "s" : ""}`, `${liste.length} device${liste.length > 1 ? "s" : ""} found`)}
        </div>
      </div>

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
                <button className="btn petit" disabled={occupe} onClick={() => ajouter(p.adresse!)}>{fr("Ajouter", "Add")}</button>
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
                    onKeyDown={(e) => e.key === "Enter" && code.length === 5 && !occupe && appairer(p.adresse!, code)}
                  />
                  <button className="btn principal petit" disabled={code.length !== 5 || occupe} onClick={() => appairer(p.adresse!, code)}>{fr("Appairer", "Pair")}</button>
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
