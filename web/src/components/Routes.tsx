// Connexion d'un appareil : toutes les routes que le PC peut prendre pour le joindre (réseau local, à travers un
// autre appareil, iroh, accueil du PC), leur état mesuré, et le choix : automatique, la plus rapide, la plus sûre,
// ou une route précise. Le serveur (routes.py) bascule tout seul selon ce choix.
import { Cable, Globe, Network, RefreshCw, Waypoints } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast, useEtat, type Appareil } from "../api";
import { Depliable, Groupe } from "./Fluent";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

export type Route = {
  id: string;
  type: "direct" | "via" | "pont" | "iroh" | "tailscale";
  hote?: string;
  via?: string;
  exposition: number;
  mesure: { ok: boolean; latence_ms?: number; debit_mbps?: number; erreur?: string | null } | null;
  active: boolean;
};
type EtatRoutes = {
  politique: string; active: string | null; routes: Route[];
  tailscale?: { installe: boolean; actif: boolean; ip: string | null; voulu: boolean } | null; journal: { t: number; de: string | null; vers: string; raison: string }[] };

export function libelleRoute(r: Pick<Route, "type" | "hote" | "via">, nom: (id: string) => string) {
  switch (r.type) {
    case "direct": return fr(`Réseau local · ${r.hote}`, `Local network · ${r.hote}`);
    case "via": return fr(`À travers ${nom(r.via ?? "")} · ${r.hote}`, `Through ${nom(r.via ?? "")} · ${r.hote}`);
    case "pont": return fr("Internet · accueil du PC", "Internet · PC gateway");
    case "tailscale": return `Tailscale · ${r.hote}`;
    default: return "Internet · iroh";
  }
}

const GROUPES: { cle: string; types: Route["type"][]; titre: () => string }[] = [
  { cle: "local", types: ["direct"], titre: () => fr("Sur le réseau local", "On the local network") },
  { cle: "chiffre", types: ["tailscale", "iroh"], titre: () => fr("Chiffré, sans adresse publique", "Encrypted, no public address") },
  { cle: "relais", types: ["via"], titre: () => fr("À travers un autre appareil", "Through another device") },
  { cle: "internet", types: ["pont"], titre: () => fr("Secours par internet (adresse publique)", "Internet fallback (public address)") },
];

const SURETE = [
  [fr("Rien d'ouvert", "Nothing exposed"), "ok"],
  [fr("Sans adresse publique", "No public address"), "ok"],
  [fr("Par un autre appareil", "Through another device"), "juste"],
  [fr("Adresse publique", "Public address"), "juste"],
] as const;

function Icone({ type }: { type: Route["type"] }) {
  const p = { size: 16, strokeWidth: 1.7 };
  return type === "direct" ? <Cable {...p} /> : type === "via" ? <Waypoints {...p} /> : type === "iroh" || type === "tailscale" ? <Network {...p} /> : <Globe {...p} />;
}

export function RoutesAppareil({ a }: { a: Appareil }) {
  const appareils = useEtat((e) => e.appareils);
  const nom = (id: string) => appareils[id]?.nom ?? id;
  const [e, setE] = useState<EtatRoutes | null>(null);
  const [occupe, setOccupe] = useState<string | null>(null);
  const route = a.connexion?.route ?? null;

  const charger = useCallback(() => api<EtatRoutes>(`/api/appareils/${a.id}/routes`).then(setE).catch(() => {}), [a.id]);
  useEffect(() => {
    charger();
    const t = setInterval(charger, 6000);
    return () => clearInterval(t);
  }, [charger, route]);

  const agir = async (cle: string, chemin: string, corps?: object) => {
    setOccupe(cle);
    try {
      await api(`/api/appareils/${a.id}/${chemin}`, { methode: "POST", corps });
      await charger();
    } catch (x: any) {
      toast(x.message, "erreur");
    } finally {
      setOccupe(null);
    }
  };

  if (!e) return null;
  const active = e.routes.find((r) => r.active);
  const forcee = !["auto", "rapide", "sur"].includes(e.politique);
  const choix: [string, string][] = [["auto", fr("Automatique", "Automatic")], ["rapide", fr("La plus rapide", "Fastest")], ["sur", fr("La plus sûre", "Most secure")]];

  return (
    <Groupe titre={fr("Connexion", "Connection")}>
      <Depliable
        icone={<Waypoints size={20} strokeWidth={1.6} />}
        titre={active ? libelleRoute(active, nom) : fr("Aucune route active", "No active route")}
        description={
          active
            ? [active.mesure?.latence_ms != null ? `${active.mesure.latence_ms} ms` : null, active.mesure?.debit_mbps ? `${active.mesure.debit_mbps} Mbit/s` : null, forcee ? fr("route choisie", "route chosen") : choix.find(([k]) => k === e.politique)?.[1]]
                .filter(Boolean).join(" · ")
            : fr(`${e.routes.length} route(s) essayée(s)`, `${e.routes.length} route(s) tried`)
        }
        ouvert
      >
        <div className="rt">
          <div className="rt-tete">
            <span className="segmente" role="group" aria-label={fr("Choix de la route", "Route choice")}>
              {choix.map(([k, l]) => (
                <button key={k} aria-pressed={e.politique === k} disabled={occupe !== null} onClick={() => agir("p" + k, "routes/politique", { politique: k })}>{l}</button>
              ))}
            </span>
            <button className="btn petit fantome" disabled={occupe !== null} onClick={() => agir("sonder", "routes/sonder")}>
              <RefreshCw size={13} className={occupe === "sonder" ? "tourne" : undefined} /> {fr("Mesurer", "Measure")}
            </button>
          </div>
          {e.tailscale?.installe && (
            <div className="rt-ts">
              <span className="rt-icone"><Network size={16} strokeWidth={1.7} /></span>
              <span className="rt-texte">
                <span className="gras">Tailscale {e.tailscale.actif ? fr("allumé", "on") : fr("éteint", "off")}</span>
                <span className="petit tres-faible">
                  {e.tailscale.actif
                    ? e.tailscale.voulu ? fr("Reste allumé jusqu'à ce que vous l'éteigniez.", "Stays on until you turn it off.") : fr("Allumé pour la liaison en cours.", "On for the current link.")
                    : fr("Installé sur l'appareil. Éteint, il ne prend pas de mémoire.", "Installed on the device. When off it uses no memory.")}
                </span>
              </span>
              <button
                className="btn petit"
                disabled={occupe !== null}
                onClick={() => agir("ts", "tailscale", { actif: !e.tailscale!.actif })}
              >
                {occupe === "ts" ? <RefreshCw size={13} className="tourne" /> : null}
                {e.tailscale.actif ? fr("Éteindre", "Turn off") : fr("Allumer Tailscale", "Turn Tailscale on")}
              </button>
            </div>
          )}
          <div className="rt-liste" role="radiogroup" aria-label={fr("Routes vers l'appareil", "Routes to the device")}>
            {GROUPES.map((g) => {
              const lignes = e.routes.filter((r) => g.types.includes(r.type));
              if (!lignes.length) return null;
              return (
                <div key={g.cle} className="rt-groupe">
                  <div className="rt-grp">{g.titre()}</div>
                  {lignes.map((r) => {
                    const m = r.mesure;
                    const etat = !m ? "inconnue" : m.ok ? "ok" : "panne";
                    const meilleure = !r.active && etat === "ok" && e.routes[0]?.id === r.id;
                    return (
                      <div key={r.id} className={`rt-ligne ${etat}${r.active ? " on" : ""}`}>
                        <button
                          role="radio"
                          aria-checked={r.active}
                          className="rt-radio"
                          disabled={occupe !== null || etat === "panne" || r.active || r.type === "pont"}
                          title={r.active ? fr("Route utilisée", "Route in use") : r.type === "pont" ? fr("Secours automatique", "Automatic fallback") : fr("Utiliser cette route", "Use this route")}
                          aria-label={libelleRoute(r, nom)}
                          onClick={() => agir("u" + r.id, "routes/politique", { politique: r.id })}
                        />
                        <span className="rt-icone"><Icone type={r.type} /></span>
                        <span className="rt-texte">
                          <span className="gras">{libelleRoute(r, nom)}</span>
                          <span className="petit tres-faible">
                            {etat === "panne" ? m?.erreur ?? fr("injoignable", "unreachable")
                              : r.type === "pont" ? fr("Appairage, puis secours seulement", "Pairing, then fallback only")
                              : SURETE[r.exposition][0]}
                          </span>
                        </span>
                        <span className="rt-lat">
                          {etat === "ok" && m?.latence_ms != null ? (
                            <>
                              <span className="mono">{m.latence_ms} ms</span>
                              <span className="rt-barre"><i style={{ width: `${Math.max(6, 100 - Math.min(94, m.latence_ms))}%` }} /></span>
                            </>
                          ) : etat === "inconnue" ? <span className="petit tres-faible">{fr("pas mesurée", "not measured")}</span> : null}
                        </span>
                        <span className="rt-debit">
                          {etat === "ok" && m?.debit_mbps ? (
                            <span className="mono">{m.debit_mbps} Mbit/s</span>
                          ) : etat === "ok" ? (
                            <button className="rt-lien" disabled={occupe !== null} onClick={() => agir("d" + r.id, "routes/debit", { route: r.id })}>
                              {occupe === "d" + r.id ? fr("Mesure…", "Measuring…") : fr("Mesurer le débit", "Measure speed")}
                            </button>
                          ) : <span className="petit tres-faible">—</span>}
                        </span>
                        <span className="rt-tag">
                          {r.active ? <span className="etiquette ok">{fr("En service", "In use")}</span>
                            : meilleure ? <span className="etiquette accent">{fr("Recommandée", "Recommended")}</span> : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <dl className="rt-details">
            <div><dt>{fr("Adresse", "Address")}</dt><dd className="mono">{a.connexion?.hote}:{a.connexion?.port ?? 22}</dd></div>
            <div><dt>{fr("Utilisateur", "User")}</dt><dd className="mono">{a.connexion?.utilisateur ?? "–"}</dd></div>
            <div><dt>{fr("Empreinte SSH", "SSH fingerprint")}</dt><dd className="mono">{a.connexion?.empreinte ?? "–"}</dd></div>
          </dl>
          <p className="petit tres-faible" style={{ margin: "6px 0 0" }}>
            {fr("La clé du PC est bridée sur l'appareil : pas de terminal, seulement l'agent EdgesLab.", "The PC key is restricted on the device: no terminal, only the EdgesLab agent.")}
          </p>
          {e.journal.length > 0 && (
            <p className="petit tres-faible" style={{ margin: "8px 0 0" }}>
              {fr("Dernier changement : ", "Last change: ")}
              {new Date(e.journal[e.journal.length - 1].t * 1000).toLocaleTimeString()} · {e.journal[e.journal.length - 1].raison}
            </p>
          )}
        </div>
      </Depliable>
    </Groupe>
  );
}
