// Modèles > Optimiser : répartir le modèle sur plusieurs appareils du réseau local (mode RPC de
// llama.cpp). L'appareil choisi en haut est le principal ; on coche les aides, EdgesLab montre combien
// de couches et de mémoire chacun prend (serveur/edgeslab/repartition.py), puis lance la discussion.
import { langueActuelle } from "../i18n";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export type Plan = {
  possible: boolean;
  couches: number;
  manuel: boolean;
  streaming?: boolean;
  rapide: number[] | null;
  ngl: number;
  vitesse: null | { tokens_s: number | null; calcul_ms: number; reseau_ms: number; reseau_mesure: boolean; part_reseau: number; reseau_domine: boolean };
  appareils: { id: string; nom: string; role: string; couches: number; recommande: number; memoire: number; utilisable: number; verdict: string; mesure?: number }[];
};

// Barre de répartition : un segment par appareil, largeur = couches ; un curseur par frontière entre deux appareils voisins.
export function BarreRepartition({ plan, couches, changer }: { plan: Plan; couches: number[]; changer: (c: number[] | null) => void }) {
  const L = plan.couches;
  const rec = plan.appareils.map((x) => x.recommande);
  const frontieres = couches.slice(0, -1).map((_, i) => couches.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const frontRec = rec.slice(0, -1).map((_, i) => rec.slice(0, i + 1).reduce((a, b) => a + b, 0));
  function deplacer(i: number, valeur: number) {
    const f = [...frontieres];
    f[i] = Math.max(i ? f[i - 1] : 0, Math.min(valeur, i < f.length - 1 ? f[i + 1] : L));
    const n = [f[0], ...f.slice(1).map((x, k) => x - f[k]), L - f[f.length - 1]];
    changer(n);
  }
  return (
    <div className="rp-barre" role="group" aria-label={fr("Répartition des couches", "Layer split")}>
      <div className="rp-segments">
        {plan.appareils.map((x, i) => (
          <div key={x.id} className={`rp-seg v-${x.verdict}`} style={{ flexGrow: Math.max(couches[i], 0.0001) }} title={`${x.nom} : ${couches[i]}`}>
            {couches[i] > 0 && <span className="rp-nom">{x.nom}</span>}
            <span className="rp-n num">{couches[i]}</span>
          </div>
        ))}
        {frontRec.map((f, i) => (
          <span key={i} className="rp-rec" style={{ left: `${(f / L) * 100}%` }} aria-hidden />
        ))}
      </div>
      {frontieres.map((f, i) => (
        <label key={i} className="rp-curseur">
          <span className="petit faible">{plan.appareils[i].nom} → {plan.appareils[i + 1].nom}</span>
          <input type="range" min={0} max={L} step={1} value={f} onChange={(e) => deplacer(i, Number(e.target.value))}
                 aria-label={`${plan.appareils[i].nom} / ${plan.appareils[i + 1].nom}`} />
        </label>
      ))}
      <span className="rp-pied petit">
        <span className="tres-faible">{fr("Le trait marque la répartition recommandée (selon la mémoire de chacun).", "The tick marks the recommended split (based on each device's memory).")}</span>
        {plan.rapide && plan.rapide.slice(1).some((n) => n > 0) && plan.rapide.join() !== couches.join() && (
          <button className="btn" onClick={() => changer(plan.rapide)} title={fr("Remplit d'abord l'appareil à la mémoire la plus rapide", "Fills the device with the fastest memory first")}>
            {fr("Au plus rapide", "Fastest")}
          </button>
        )}
        {plan.rapide && plan.rapide.slice(1).every((n) => n === 0) && (
          <span className="tres-faible">{fr(`Pour la vitesse seule : tout tient sur ${plan.appareils[0].nom}, sans découpage.`, `For speed alone: everything fits on ${plan.appareils[0].nom}, without splitting.`)}</span>
        )}
        {plan.manuel && <button className="btn" onClick={() => changer(null)}>{fr("Revenir à la recommandée", "Back to recommended")}</button>}
      </span>
    </div>
  );
}

