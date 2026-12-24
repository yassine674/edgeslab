// Connexion d'un appareil : toutes les routes que le PC peut prendre pour le joindre (réseau local, à travers un
// autre appareil, iroh, accueil du PC), leur état mesuré, et le choix : automatique, la plus rapide, la plus sûre,
// ou une route précise. Le serveur (routes.py) bascule tout seul selon ce choix.
import { Cable, Globe, Network, RefreshCw, Wifi } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast, useEtat, type Appareil } from "../api";
import { Groupe } from "./Fluent";
import { TrajetEdge } from "./FicheEdge";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

export type Route = {
  id: string;
  type: "direct" | "via" | "pont" | "iroh" | "tailscale";
  hote?: string;
  via?: string;
  cable?: string | null;      // interface du PC où l'appareil est branché en direct (câble sans routeur)
  exposition: number;
  mesure: { ok: boolean; latence_ms?: number; debit_mbps?: number; erreur?: string | null } | null;
  active: boolean;
};
type EtatRoutes = {
  politique: string; active: string | null; routes: Route[];
  relaie?: { id: string; nom: string | null; cable: string | null }[];
  tailscale?: { installe: boolean; actif: boolean; ip: string | null; voulu: boolean } | null; journal: { t: number; de: string | null; vers: string; raison: string }[] };

export function libelleRoute(r: Pick<Route, "type" | "hote" | "via" | "cable">, nom: (id: string) => string) {
  switch (r.type) {
    case "direct":
      if (r.cable) return fr(`Câble · PC (${r.cable})`, `Cable · PC (${r.cable})`);
      return fr(`SSH · ${r.hote}`, `SSH · ${r.hote}`);
    case "via":
      return r.cable
        ? fr(`Câble · via ${nom(r.via ?? "")} (${r.cable})`, `Cable · via ${nom(r.via ?? "")} (${r.cable})`)
        : fr(`Réseau local · via ${nom(r.via ?? "")}`, `Local network · via ${nom(r.via ?? "")}`);
    case "pont": return fr("Funnel · appairage et secours", "Funnel · pairing and fallback");
    case "tailscale": return "Internet · Tailscale";
    default: return "Internet · iroh";
  }
}

// Trois façons de joindre un appareil, toujours dans le même ordre. Ce qui manque est dit en une ligne, sauf le lien
// public (secours de l'appairage) : s'il n'existe pas pour cet appareil, il n'y a rien à dire.
type Famille = { id: string; titre: () => string; aide: () => string; types: Route["type"][]; icone: typeof Wifi };
const familleDe = (r: Route) => (r.type === "direct" || r.type === "via" ? (r.cable ? "cable" : "local") : "internet");
const FAMILLES: Famille[] = [
  { id: "local", types: ["direct", "via"], icone: Wifi, titre: () => fr("Réseau local", "Local network"),
    aide: () => fr("Wi-Fi ou Ethernet : le PC et l'appareil sont sur le même réseau (SSH).", "Wi-Fi or Ethernet: the PC and the device are on the same network (SSH).") },
  { id: "cable", types: ["direct", "via"], icone: Cable, titre: () => fr("Câble", "Cable"),
    aide: () => fr("Branché au PC par un câble, ou à un autre appareil déjà joint qui le relaie. Aucune adresse à gérer.", "Plugged into the PC by a cable, or into another device already reached, which relays it. No address to manage.") },
  { id: "internet", types: ["iroh", "tailscale", "pont"], icone: Globe, titre: () => "Internet",
    aide: () => fr("Fonctionne depuis n'importe quel réseau, sans ouvrir de port : iroh, Tailscale, et Funnel pour l'appairage.", "Works from any network, without opening a port: iroh, Tailscale, and Funnel for pairing.") },
];

type Ligne = { route: Route; adresses: string[] };

// Lignes affichées pour un type de route. « À travers un appareil » : une seule ligne par appareil relais, quel que soit
// le nombre d'adresses qu'il voit (on garde la meilleure). Réseau local : les adresses qui ne répondent pas sont
// gardées derrière la meilleure, jamais montrées comme des lignes rouges en double.
function lignesDe(type: Route["type"], routes: Route[]): Ligne[] {
  const du = routes.filter((r) => r.type === type);
  if (type !== "via" && type !== "direct") return du.map((route) => ({ route, adresses: [] }));
  const groupes = new Map<string, Route[]>();
  for (const r of du) {
    const cle = type === "via" ? r.via ?? "" : "tout";
    groupes.set(cle, [...(groupes.get(cle) ?? []), r]);
  }
  const rang = (r: Route) => (r.active ? 0 : r.mesure?.ok ? 1 : !r.mesure ? 2 : 3);
  const sortie: Ligne[] = [];
  for (const [, rs] of groupes) {
    const tries = [...rs].sort((x, y) => rang(x) - rang(y) || (x.mesure?.latence_ms ?? 1e9) - (y.mesure?.latence_ms ?? 1e9));
    if (type === "via") {
      sortie.push({ route: tries[0], adresses: rs.map((r) => r.hote ?? "").filter(Boolean) });
    } else {
      const vivantes = tries.filter((r) => rang(r) < 3);
      for (const r of vivantes.length ? vivantes : tries.slice(0, 1)) sortie.push({ route: r, adresses: [] });
    }
  }
  return sortie;
}

const MENU_INSTALLATION = "curl -fsSL https://github.com/yassine674/edgeslab/releases/latest/download/install.sh -o install.sh && bash install.sh";

// état d'un moyen sans route : [étiquette, explication]
function manque(type: Route["type"], ts: EtatRoutes["tailscale"]): [string, string] {
  switch (type) {
    case "direct": return [fr("Aucune adresse", "No address"), fr("L'appareil n'a annoncé aucune adresse de réseau local.", "The device has announced no local address.")];
    case "via": return [fr("Aucun relais", "No relay"), fr("Aucun autre appareil joint ne voit celui-ci sur son réseau.", "No other connected device sees this one on its network.")];
    case "tailscale":
      if (!ts) return [fr("Inconnu", "Unknown"), fr("Connu dès que l'appareil est joint.", "Known once the device is reached.")];
      return ts.installe
        ? [fr("Pas connecté", "Not signed in"), fr("Installé, mais l'appareil n'est dans aucun compte Tailscale.", "Installed, but the device is in no Tailscale account.")]
        : [fr("Pas installé", "Not installed"), fr("Option du script d'installation (menu « Tailscale »), à lancer sur l'appareil.", "Option of the install script (\"Tailscale\" menu), run on the device.")];
    case "iroh": return [fr("Pas installé", "Not installed"), fr("L'agent de l'appareil n'a pas annoncé de tunnel iroh.", "The device agent announced no iroh tunnel.")];
    default: return ["", ""];
  }
}

const SURETE = [
  [fr("Rien d'ouvert", "Nothing exposed"), "ok"],
  [fr("Sans adresse publique", "No public address"), "ok"],
  [fr("Par un autre appareil", "Through another device"), "juste"],
  [fr("Adresse publique", "Public address"), "juste"],
] as const;

function LogoTailscale() {
  return <svg viewBox="0 0 24 24" width={18} height={18} fill="currentColor">{[[5,5,.35],[12,5,.35],[19,5,.35],[5,12,1],[12,12,1],[19,12,1],[5,19,.35],[12,19,1],[19,19,.35]].map(([x,y,o])=><circle key={`${x}${y}`} cx={x} cy={y} r={2.6} opacity={o}/>)}</svg>;
}
function Icone({ type }: { type: Route["type"] }) {
  const p = { size: 18, strokeWidth: 1.6 };
  return type === "direct" ? <Wifi {...p} /> : type === "via" ? <Cable {...p} /> : type === "tailscale" ? <LogoTailscale /> : type === "iroh" ? <Network {...p} /> : <Globe {...p} />;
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
  // automatique = la route la plus rapide qui répond ; cliquer une route la rend préférée (si elle tombe, l'automatique reprend)
  const preferee = !["auto", "rapide", "sur"].includes(e.politique) ? e.politique : null;

  return (
    <Groupe titre={fr("Connexion", "Connection")}>
      <TrajetEdge a={a} active={active} />
      <div className="mb-2.5 mt-7 flex items-baseline gap-2">
        <h2 className="m-0 text-[14px] font-semibold">{fr("Moyens de connexion", "Ways to connect")}</h2>
        <span className="text-[12px] text-muted-foreground">{active ? (preferee ? fr("route préférée", "preferred route") : fr("automatique : la plus rapide qui répond", "automatic: the fastest that answers")) : fr("reconnexion automatique, toutes les routes sont guettées", "reconnecting automatically, every route is watched")}</span>
      </div>
      <div className="rt-carte">
        <div className="rt">
          {preferee && (
            <div className="rt-tete">
              <span className="petit faible">{fr("Une route préférée est choisie : elle passe en premier tant qu'elle répond.", "A preferred route is set: it comes first while it answers.")}</span>
              <button className="btn petit" disabled={occupe !== null} onClick={() => agir("pauto", "routes/politique", { politique: "auto" })}>
                {fr("Revenir à l'automatique", "Back to automatic")}
              </button>
            </div>
          )}
          <div className="rt-liste" role="radiogroup" aria-label={fr("Routes vers l'appareil", "Routes to the device")}>
            {FAMILLES.map((f) => {
              const ts = f.types.includes("tailscale") ? e.tailscale : null;
              const deLaFamille = e.routes.filter((r) => familleDe(r) === f.id);
              const presentes = f.types.flatMap((type) => lignesDe(type, deLaFamille));
              // ce que la famille n'offre pas : une seule ligne courte, l'explication est dans l'infobulle
              const absents = f.types.filter((type) => type !== "pont" && !deLaFamille.some((r) => r.type === type)
                && !(f.id === "cable" && type === "direct") && !(f.id === "local" && type === "via") && !(f.id === "local" && e.routes.some((r) => r.cable)) && !(f.id === "cable" && type === "via" && deLaFamille.length > 0));
              const relaies = f.id === "cable" ? (e.relaie ?? []).filter((x) => x.cable) : [];
              if (relaies.length) absents.splice(0, absents.length, ...absents.filter((type) => type !== "via"));
              if (!presentes.length && !absents.length && !relaies.length) return null;
              return (
                <div key={f.id} className="rt-groupe">
                  <div className="rt-grp" title={f.aide()}>
                    <span className="rt-grp-titre"><f.icone size={13} strokeWidth={1.8} />{f.titre()}</span>
                    {ts?.installe && (
                      <span className="rt-ts">
                        <span className="petit tres-faible">
                          {ts.actif ? (ts.voulu ? fr("Tailscale allumé", "Tailscale on") : fr("Tailscale allumé le temps de la liaison", "Tailscale on for this link")) : fr("Tailscale éteint (0 Mo)", "Tailscale off (0 MB)")}
                        </span>
                        <button className="btn petit" disabled={occupe !== null} onClick={() => agir("ts", "tailscale", { actif: !ts.actif })}>
                          {occupe === "ts" ? <RefreshCw size={13} className="tourne" /> : null}
                          {ts.actif ? fr("Éteindre", "Turn off") : fr("Allumer", "Turn on")}
                        </button>
                      </span>
                    )}
                  </div>
                  {presentes.map((l) => {
                    const r = l.route;
                    const m = r.mesure;
                    const etat = !m ? "inconnue" : m.ok ? "ok" : "panne";
                    const meilleure = !r.active && etat === "ok" && e.routes[0]?.id === r.id;
                    return (
                      <div key={r.id} className={`rt-ligne ${etat}${r.active ? " on" : ""}`} title={l.adresses.length > 1 ? l.adresses.join(", ") : SURETE[r.exposition][0]}>
                        <button
                          role="radio"
                          aria-checked={r.active}
                          className="rt-radio"
                          disabled={occupe !== null || etat === "panne" || r.active || r.type === "pont"}
                          title={r.active ? fr("Route utilisée", "Route in use") : r.type === "pont" ? fr("Secours automatique", "Automatic fallback") : fr("Préférer cette route (passage sans coupure)", "Prefer this route (switch without a cut)")}
                          aria-label={libelleRoute(r, nom)}
                          onClick={() => agir("u" + r.id, "routes/politique", { politique: r.id })}
                        />
                        <span className="rt-icone"><Icone type={r.type} /></span>
                        <span className="rt-texte">
                          <span className="gras">{libelleRoute(r, nom)}</span>
                          {etat === "panne" && <span className="petit tres-faible">{m?.erreur ?? fr("injoignable", "unreachable")}</span>}
                        </span>
                        <span className="rt-mesure mono">
                          {etat === "ok" && m?.latence_ms != null ? `${m.latence_ms} ms` : etat === "inconnue" ? <span className="petit tres-faible">{fr("pas mesurée", "not measured")}</span> : null}
                        </span>
                        <span className="rt-debit">
                          {etat === "ok" && m?.debit_mbps ? (
                            <span className="mono">{m.debit_mbps} Mbit/s</span>
                          ) : etat === "ok" ? (
                            <button className="rt-lien" disabled={occupe !== null} onClick={() => agir("d" + r.id, "routes/debit", { route: r.id })}>
                              {occupe === "d" + r.id ? fr("Mesure…", "Measuring…") : fr("Débit", "Speed")}
                            </button>
                          ) : null}
                        </span>
                        <span className="rt-tag">
                          {r.active ? <span className="etiquette ok">{fr("En service", "In use")}</span>
                            : meilleure ? <span className="etiquette accent">{fr("Recommandée", "Recommended")}</span> : null}
                        </span>
                      </div>
                    );
                  })}
                  {relaies.map((x) => (
                    <div key={"relaie" + x.id} className="rt-ligne ok" title={fr("Cet appareil sert de relais : l'autre est joint à travers lui, par ce câble.", "This device is a relay: the other one is reached through it, over this cable.")}>
                      <span />
                      <span className="rt-icone"><Icone type="via" /></span>
                      <span className="rt-texte rt-large">
                        <span>{fr(`Câble · relaie ${x.nom ?? x.id} (${x.cable})`, `Cable · relays ${x.nom ?? x.id} (${x.cable})`)}</span>
                      </span>
                      <span className="rt-tag" />
                    </div>
                  ))}
                  {absents.map((type) => {
                    const [titre, texte] = manque(type, e.tailscale);
                    return (
                      <div key={type} className="rt-ligne absent" title={texte}>
                        <span />
                        <span className="rt-icone"><Icone type={type} /></span>
                        <span className="rt-texte rt-large">
                          <span className="tres-faible">{type === "tailscale" ? "Tailscale" : type === "iroh" ? "iroh" : f.titre()} · {titre}</span>
                        </span>
                        <span className="rt-tag">
                          {type === "tailscale" && e.tailscale && !e.tailscale.installe && (
                            <button className="rt-lien" onClick={() => navigator.clipboard.writeText(MENU_INSTALLATION).then(() => toast(fr("Commande copiée : collez-la sur l'appareil", "Command copied: paste it on the device")))}>
                              {fr("Copier la commande", "Copy command")}
                            </button>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          <p className="rt-identite petit tres-faible" title={fr("La clé du PC est bridée sur l'appareil : pas de terminal, seulement l'agent EdgesLab.", "The PC key is restricted on the device: no terminal, only the EdgesLab agent.")}>
            <span>{fr("Identité", "Identity")} <span className="mono">{a.id.slice(0, 8)}</span></span>
            <span>{fr("Empreinte SSH", "SSH fingerprint")} <span className="mono">{a.connexion?.empreinte ?? "–"}</span></span>
            <span>{fr("Utilisateur", "User")} <span className="mono">{a.connexion?.utilisateur ?? "–"}</span></span>
            {e.journal.length > 0 && <span>{fr("Dernier changement", "Last change")} {new Date(e.journal[e.journal.length - 1].t * 1000).toLocaleTimeString()}</span>}
          </p>
        </div>
      </div>
    </Groupe>
  );
}
