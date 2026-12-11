// Panneau de droite d'une discussion : ce qui se passe derrière la réponse.
// - Couches : une cellule par couche du modèle, colorée selon l'edge qui la calcule (GPU, processeur, disque, aide).
//   Pendant l'écriture, une onde traverse les couches dans l'ordre, à la vitesse mesurée : chaque token passe
//   par toutes les couches, d'un edge à l'autre. Un aide qui ne répond plus apparaît hachuré en rouge.
// - Équilibrage (groupe, « un edge par réponse ») : la file de chaque edge et celui qui répond.
// Données : GET /api/discussions/{id}/coulisses (serveur/edgeslab/execution.py, coulisses).
import { useEffect, useState } from "react";
import { api, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { entier, nombre, octets } from "../outils";
import { BarreRam } from "./graphiques";
import { Orbe, etatOrbe } from "./Orbe";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type Segment = { id: string; nom: string; couches: number; actif: boolean; prevu?: boolean; lieu: "gpu" | "cpu" | "memoire" | "aide" | "disque"; ms?: number | null };
type Candidat = { id: string; nom: string; en_ligne: boolean; file: number; rang: number | null; exclu: string | null; charge: boolean; vitesse: number | null; sert: boolean };
type Vue = {
  mode: "seul" | "decoupe" | "equilibre";
  total: number | null;
  charge: boolean;
  travail: boolean;
  segments: Segment[];
  equilibre: Candidat[];
  forcer?: string | null;
  prevu: { tokens_s: number | null; calcul_ms: number | null; reseau_ms: number | null; disque_ms?: number | null } | null;
};

const LIEU: Record<Segment["lieu"], [string, string]> = {
  gpu: ["GPU", "GPU"],
  cpu: ["processeur", "CPU"],
  memoire: ["en mémoire", "in memory"],
  aide: ["en mémoire", "in memory"],
  disque: ["lues sur le disque", "read from disk"],
};

export function Coulisses({ discussion, vitesse, cle }: { discussion: string; vitesse: number | null; cle: string }) {
  const [v, setV] = useState<Vue | null>(null);
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  useEffect(() => {
    let fini = false;
    const lire = () => api<Vue>(`/api/discussions/${discussion}/coulisses`).then((x) => !fini && setV(x), () => {});
    lire();
    const minuteur = setInterval(() => document.visibilityState === "visible" && lire(), vitesse ? 2000 : 4000);
    return () => {
      fini = true;
      clearInterval(minuteur);
    };
  }, [discussion, cle, !!vitesse]);
  if (!v) return null;

  if (v.mode === "equilibre") return <Equilibre v={v} />;
  if (!v.total || !v.segments.length) return null;

  // une teinte par edge, dans l'ordre des couches
  const ids = [...new Set(v.segments.map((s) => s.id))];
  const cellules: { s: Segment; teinte: number }[] = [];
  for (const s of v.segments) for (let i = 0; i < s.couches; i++) cellules.push({ s, teinte: ids.indexOf(s.id) });
  const colonnes = Math.min(16, v.total);
  const periode = vitesse ? Math.min(3, Math.max(0.35, 1 / vitesse)) : 0;
  const plusieurs = ids.length > 1;
  // aide tombé : seulement quand le modèle tourne ; avant le chargement, tout est « prévu » (contour)
  const tombe = (s: Segment) => v.charge && !s.prevu && s.lieu === "aide" && !s.actif;
  const eteint = (s: Segment) => !tombe(s) && (!v.charge || !!s.prevu || !s.actif);
  const p = v.prevu;
  const temps = p ? [
    { k: "calcul", n: p.calcul_ms ?? 0, l: fr("calcul", "compute") },
    { k: "reseau", n: p.reseau_ms ?? 0, l: fr("réseau", "network") },
    { k: "disque", n: p.disque_ms ?? 0, l: fr("disque", "disk") },
  ].filter((x) => x.n > 0) : [];
  const somme = temps.reduce((a, x) => a + x.n, 0);

  return (
    <section className="cs" aria-label={fr("Couches du modèle", "Model layers")}>
      <div className="cs-tete">
        <span className="tres-faible petit">{fr("Couches du modèle", "Model layers")}</span>
        <span className="num petit">{v.total}</span>
      </div>
      <div className={`cs-cellules${periode ? " vivant" : ""}`} style={{ gridTemplateColumns: `repeat(${colonnes}, 1fr)`, "--p": `${periode}s`, "--n": cellules.length } as React.CSSProperties}
           role="img" aria-label={v.segments.map((s) => `${s.nom} : ${s.couches} ${LIEU[s.lieu][langueActuelle() === "fr" ? 0 : 1]}`).join(", ")}>
        {cellules.map(({ s, teinte }, i) => (
          <span key={i} className={`cs-cellule t${teinte % 4} l-${s.lieu}${tombe(s) ? " tombe" : eteint(s) ? " eteint" : ""}`} style={{ "--i": i } as React.CSSProperties} />
        ))}
      </div>
      {periode > 0 && <p className="cs-note tres-faible">{fr("Chaque token traverse toutes les couches, dans l'ordre.", "Each token goes through every layer, in order.")}</p>}
      {!v.charge && <p className="cs-note tres-faible">{fr("Plan prévu : le modèle sera chargé ainsi au prochain message.", "Planned: the model will load like this on the next message.")}</p>}

      <ul className="cs-legende">
        {v.segments.map((s, i) => {
          const a = appareils[s.id];
          const m = a?.mesure;
          const premier = v.segments.findIndex((x) => x.id === s.id) === i;
          return (
            <li key={`${s.id}-${s.lieu}`}>
              <span className={`cs-pastille t${ids.indexOf(s.id) % 4} l-${s.lieu}${tombe(s) ? " tombe" : ""}`} />
              <span className="cs-qui">
                <span className="cs-nom">{plusieurs || premier ? s.nom : ""}{!plusieurs && <span className="tres-faible"> {LIEU[s.lieu][langueActuelle() === "fr" ? 0 : 1]}</span>}</span>
                <span className="tres-faible petit num">
                  {s.couches} {fr(s.couches > 1 ? "couches" : "couche", s.couches > 1 ? "layers" : "layer")}
                  {plusieurs && ` · ${LIEU[s.lieu][langueActuelle() === "fr" ? 0 : 1]}`}
                  {s.ms != null && ` · ${nombre(s.ms, 0)} ms/token`}
                </span>
                {tombe(s) && <span className="cs-alerte petit">{fr("ne répond plus : relancez le message", "not responding: resend the message")}</span>}
                {plusieurs && premier && m && a?.en_ligne && (
                  <span className="cs-ram">
                    <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
                    <span className="tres-faible num">{octets(m.ram_utilisee)} / {octets(m.ram_totale)}</span>
                  </span>
                )}
              </span>
              {a && premier && <Orbe etat={etatOrbe(a, taches)} taille={20} />}
            </li>
          );
        })}
      </ul>

      {somme > 0 && (
        <div className="cs-temps">
          <div className="tres-faible petit">{fr("Temps d'un token (prévu)", "Time per token (predicted)")}</div>
          <div className="cs-pile">
            {temps.map((x) => <span key={x.k} className={`k-${x.k}`} style={{ flexGrow: x.n }} title={`${x.l} ${nombre(x.n, 0)} ms`} />)}
          </div>
          <div className="cs-pile-legende petit num">
            {temps.map((x) => <span key={x.k}><i className={`k-${x.k}`} />{x.l} {nombre(x.n, 0)} ms</span>)}
          </div>
        </div>
      )}
    </section>
  );
}

function Equilibre({ v }: { v: Vue }) {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  return (
    <section className="cs" aria-label={fr("Répartition des requêtes", "Request balancing")}>
      <div className="cs-tete">
        <span className="tres-faible petit">{fr("Répartition des requêtes", "Request balancing")}</span>
        <span className="petit">{v.forcer ? fr("edge imposé", "forced edge") : fr("auto", "auto")}</span>
      </div>
      <p className="cs-note tres-faible">{fr("Chaque réponse part vers l'edge qui finira le plus tôt : file la plus courte, modèle déjà chargé, puis le plus rapide.", "Each answer goes to the edge that will finish first: shortest queue, model already loaded, then fastest.")}</p>
      <ul className="cs-file">
        {v.equilibre.map((c) => {
          const a = appareils[c.id];
          return (
            <li key={c.id} className={c.sert ? "sert" : c.exclu ? "exclu" : ""}>
              {a ? <Orbe etat={etatOrbe(a, taches)} taille={20} /> : <span />}
              <span className="cs-qui">
                <span className="cs-nom">{c.nom}{c.sert && <span className="cs-badge">{fr("répond", "answering")}</span>}</span>
                <span className="tres-faible petit">
                  {c.exclu ?? (c.charge ? fr("modèle chargé", "model loaded") : fr("devra charger le modèle", "would load the model"))}
                  {!c.exclu && c.vitesse ? ` · ≈ ${nombre(c.vitesse, 1)} tok/s` : ""}
                </span>
              </span>
              <span className="cs-attente" title={fr(`${c.file} requête(s) en cours ou en attente`, `${c.file} request(s) running or queued`)}>
                {Array.from({ length: Math.min(c.file, 5) }, (_, i) => <i key={i} />)}
                {c.file > 5 && <span className="num petit">+{entier(c.file - 5)}</span>}
                {c.file === 0 && !c.exclu && <span className="tres-faible petit">{fr("libre", "idle")}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
