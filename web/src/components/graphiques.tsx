// barre mémoire (signature d'EdgesLab), petites courbes en direct, courbes et barres.
import { useId } from "react";
import { t } from "../i18n";
import { nombre, octets } from "../outils";

export type Estimation = { poids: number; cache_kv: number; calcul: number; sortie?: number; moteur: number; total: number };
export type Tampons = { poids?: number; cache_kv?: number; calcul?: number; sortie?: number };

// le tampon de sortie (logits d'un token) est petit : il est montré avec le calcul
const calculTotal = (e: { calcul?: number; sortie?: number }) => (e.calcul ?? 0) + (e.sortie ?? 0);

/* Barre mémoire : ce que le modèle prendra (poids, cache KV, calcul, moteur), posée sur la RAM
   réelle de l'appareil (déjà utilisé par le système, hachuré), avec le trait de la limite
   utilisable. Même langage partout où un modèle rencontre un appareil. */
export function BarreMemoire({
  estimation,
  totale,
  disponible,
  utilisable,
  taille = "normale",
  legende = true,
}: {
  estimation: Estimation | null;
  totale: number;
  disponible: number;
  utilisable?: number;
  taille?: "fine" | "normale" | "epaisse";
  legende?: boolean;
}) {
  const systeme = Math.max(0, totale - disponible);
  const pct = (x: number) => `${Math.max(0, Math.min(100, (100 * x) / Math.max(1, totale)))}%`;
  const e = estimation;
  const depasse = !!e && utilisable != null && e.total > utilisable;
  return (
    <div className="memoire">
      <div
        className={`memoire-barre ${taille === "normale" ? "" : taille} ${depasse ? "depasse" : ""}`}
        role="img"
        aria-label={`${t("Mémoire estimée")} ${octets(e?.total)} / ${octets(totale)}`}
      >
        <span className="s-systeme" style={{ width: pct(systeme) }} />
        {e && (
          <>
            <span className="s-poids" style={{ width: pct(e.poids) }} />
            <span className="s-kv" style={{ width: pct(e.cache_kv) }} />
            <span className="s-calcul" style={{ width: pct(calculTotal(e)) }} />
            <span className="s-moteur" style={{ width: pct(e.moteur) }} />
          </>
        )}
        {utilisable != null && <i className="limite" style={{ left: pct(systeme + utilisable) }} />}
      </div>
      {legende && (
        <div className="memoire-legende">
          {e && (
            <>
              <span>
                <i style={{ background: "var(--m-poids)" }} />
                {t("Poids")} <span className="num">{octets(e.poids)}</span>
              </span>
              <span>
                <i style={{ background: "var(--m-kv)" }} />
                {t("Cache KV")} <span className="num">{octets(e.cache_kv)}</span>
              </span>
              <span>
                <i style={{ background: "var(--m-calcul)" }} />
                {t("Calcul")} <span className="num">{octets(calculTotal(e))}</span>
              </span>
              <span>
                <i style={{ background: "var(--m-moteur)" }} />
                {t("Moteur")} <span className="num">{octets(e.moteur)}</span>
              </span>
            </>
          )}
          <span>
            <i style={{ background: "repeating-linear-gradient(-45deg, var(--m-systeme) 0 2px, transparent 2px 4px)" }} />
            {t("Utilisé par le système")} <span className="num">{octets(systeme)}</span>
          </span>
          {utilisable != null && (
            <span>
              <i style={{ background: "var(--ink)", width: 2, borderRadius: 1 }} />
              {t("Limite utilisable")}
            </span>
          )}
          <span style={{ marginLeft: "auto" }} className="tres-faible">
            RAM <span className="num">{octets(totale)}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/* Mémoire au chargement d'un modèle, trois sources sur la même échelle :
   l'estimation d'EdgesLab (≈), les tampons que llama.cpp dit avoir réservés, et la mémoire
   mesurée sur l'appareil. Le "reste" de la ligne llama.cpp (mesure moins tampons) est le
   surcoût réel du moteur : processus, tokenizer, pilote GPU. */
export function ComparaisonMemoire({ estime, rapporte, mesure }: { estime?: Partial<Estimation> | null; rapporte?: Tampons | null; mesure?: number | null }) {
  const e = estime ?? null;
  const totalE = e ? (e.poids ?? 0) + (e.cache_kv ?? 0) + calculTotal(e) + (e.moteur ?? 0) : 0;
  const totalR = rapporte ? (rapporte.poids ?? 0) + (rapporte.cache_kv ?? 0) + calculTotal(rapporte) : 0;
  const reste = rapporte && mesure ? Math.max(0, mesure - totalR) : 0;
  const echelle = Math.max(1, totalE, totalR + reste, mesure ?? 0);
  const pct = (x?: number) => `${(100 * Math.max(0, x ?? 0)) / echelle}%`;
  const ecart = (a?: number | null, b?: number | null) =>
    a && b ? `${b >= a ? "+" : "−"}${nombre(Math.abs((100 * (b - a)) / a), 0)} %` : "";
  const segments = (x: Partial<Estimation>, moteur?: number, attenue = false) => (
    <>
      <span className="s-poids" style={{ width: pct(x.poids) }} />
      <span className="s-kv" style={{ width: pct(x.cache_kv) }} />
      <span className="s-calcul" style={{ width: pct(calculTotal(x)) }} />
      <span className={attenue ? "s-moteur attenue" : "s-moteur"} style={{ width: pct(moteur) }} />
    </>
  );
  const composants: [string, string, number | undefined, number | undefined][] = [
    [t("Poids"), "var(--m-poids)", e?.poids, rapporte?.poids],
    [t("Cache KV"), "var(--m-kv)", e?.cache_kv, rapporte?.cache_kv],
    [t("Calcul"), "var(--m-calcul)", e ? calculTotal(e) : undefined, rapporte ? calculTotal(rapporte) : undefined],
    [t("Moteur"), "var(--m-moteur)", e?.moteur, reste || undefined],
  ];
  return (
    <div className="comparaison">
      <div className="comparaison-lignes">
        {e && (
          <>
            <span className="comparaison-nom">{t("Estimé")}</span>
            <div className="memoire-barre" role="img" aria-label={`${t("Estimé")} ${octets(totalE)}`}>{segments(e, e.moteur)}</div>
            <span className="comparaison-val num">≈ {octets(totalE)}</span>
          </>
        )}
        {rapporte && (
          <>
            <span className="comparaison-nom">llama.cpp</span>
            <div className="memoire-barre" role="img" aria-label={`llama.cpp ${octets(totalR)}`}>{segments(rapporte, reste, true)}</div>
            <span className="comparaison-val num">{octets(totalR)}</span>
          </>
        )}
        {mesure ? (
          <>
            <span className="comparaison-nom">{t("Mesuré")}</span>
            <div className="memoire-barre" role="img" aria-label={`${t("Mesuré")} ${octets(mesure)}`}>
              <span className="s-mesure" style={{ width: pct(mesure) }} />
            </div>
            <span className="comparaison-val num">
              {octets(mesure)}
              {e && <span className="comparaison-ecart"> {ecart(totalE, mesure)}</span>}
            </span>
          </>
        ) : null}
      </div>
      <table className="comparaison-table">
        <thead>
          <tr>
            <th />
            <th className="d">{t("Estimé")}</th>
            {rapporte && <th className="d">llama.cpp</th>}
            {rapporte && <th className="d">{t("Écart")}</th>}
          </tr>
        </thead>
        <tbody>
          {composants.map(([nom, couleur, est, rap]) => (
            <tr key={nom}>
              <td>
                <i style={{ background: couleur }} />
                {nom}
              </td>
              <td className="num d">{est != null ? `≈ ${octets(est)}` : "–"}</td>
              {rapporte && <td className="num d">{rap != null ? octets(rap) : "–"}</td>}
              {rapporte && <td className="num d faible">{ecart(rap, est) || "–"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {rapporte && (
        <p className="petit tres-faible comparaison-note">
          {t("Moteur, colonne llama.cpp : mémoire mesurée moins les tampons rapportés (processus, tokenizer, pilote GPU).")}
        </p>
      )}
    </div>
  );
}

/* Couple modèle-appareil en version fine (listes) : ce que le système utilise déjà (hachuré),
   la part du modèle (mesurée quand il est chargé, sinon estimée), et la limite utilisable. */
export function BarreCouple({
  totale,
  systeme,
  modele,
  limite,
  verdict,
}: {
  totale: number;
  systeme: number;
  modele: number;
  limite?: number;
  verdict?: string | null;
}) {
  const pct = (x: number) => `${Math.max(0, Math.min(100, (100 * x) / Math.max(1, totale)))}%`;
  const couleur = verdict === "trop_gros" ? "var(--danger)" : verdict === "juste" ? "var(--warn)" : "var(--m-poids)";
  return (
    <div className="memoire-barre fine" role="img" aria-label={`${octets(modele)} / ${octets(totale)}`}>
      <span className="s-systeme" style={{ width: pct(systeme) }} />
      <span style={{ width: pct(modele), background: couleur }} />
      {limite != null && <i className="limite" style={{ left: pct(limite), top: -2, bottom: -2, width: 1.5 }} />}
    </div>
  );
}

/* RAM utilisée en direct (sans estimation) : une barre fine. */
export function BarreRam({ utilisee, totale }: { utilisee: number; totale: number }) {
  const p = Math.max(0, Math.min(100, (100 * utilisee) / Math.max(1, totale)));
  const couleur = p > 92 ? "var(--danger)" : p > 80 ? "var(--warn)" : "var(--ink-2)";
  return (
    <div className="memoire-barre fine" aria-label={`RAM ${Math.round(p)} %`}>
      <span style={{ width: `${p}%`, background: couleur }} />
    </div>
  );
}

/* petite courbe d'une mesure en direct (valeurs dans le temps) */
export function Trace({
  valeurs,
  max,
  couleur = "var(--el-accent)",
  hauteur = 28,
  largeur = 120,
}: {
  valeurs: (number | null | undefined)[];
  max?: number;
  couleur?: string;
  hauteur?: number;
  largeur?: number;
}) {
  const id = useId();
  const v = valeurs.map((x) => (x == null || !isFinite(x) ? null : x));
  const nums = v.filter((x): x is number => x != null);
  if (nums.length < 2) return <svg width={largeur} height={hauteur} aria-hidden="true" />;
  const haut = max ?? (Math.max(...nums) * 1.15 || 1);
  const pas = largeur / Math.max(1, v.length - 1);
  let chemin = "";
  v.forEach((x, i) => {
    if (x == null) return;
    const y = hauteur - (Math.min(x, haut) / haut) * (hauteur - 2) - 1;
    chemin += `${chemin ? "L" : "M"}${(i * pas).toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={largeur} height={hauteur} viewBox={`0 0 ${largeur} ${hauteur}`} aria-hidden="true" style={{ display: "block" }}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={couleur} stopOpacity="0.22" />
          <stop offset="1" stopColor={couleur} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${chemin}L${largeur},${hauteur}L0,${hauteur}Z`} fill={`url(#${id})`} />
      <path d={chemin} fill="none" stroke={couleur} strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export type Serie = { nom: string; couleur: string; points: { x: number; y: number }[] };

/* courbe à axes : plusieurs séries (une par appareil), x et y numériques */
export function Courbe({
  series,
  hauteur = 220,
  unitX = "",
  unitY = "",
  formatX = (x: number) => String(Math.round(x)),
  formatY = (y: number) => nombre(y, y >= 10 ? 0 : 1),
  pointsVisibles = true,
}: {
  series: Serie[];
  hauteur?: number;
  unitX?: string;
  unitY?: string;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
  pointsVisibles?: boolean;
}) {
  const L = 640;
  const H = hauteur;
  const g = 44;
  const b = 26;
  const tous = series.flatMap((s) => s.points);
  if (!tous.length) return null;
  const xmin = Math.min(...tous.map((p) => p.x));
  const xmax = Math.max(...tous.map((p) => p.x));
  const ymax = Math.max(...tous.map((p) => p.y)) * 1.12 || 1;
  const X = (x: number) => g + ((x - xmin) / Math.max(1e-9, xmax - xmin)) * (L - g - 8);
  const Y = (y: number) => H - b - (y / ymax) * (H - b - 8);
  const graduations = [0, 0.25, 0.5, 0.75, 1].map((f) => f * ymax);
  const xs = [...new Set(tous.map((p) => p.x))].sort((a, c) => a - c);
  const xsAff = xs.length > 8 ? xs.filter((_, i) => i % Math.ceil(xs.length / 8) === 0) : xs;
  return (
    <svg className="courbe" viewBox={`0 0 ${L} ${H}`} role="img" aria-label={`${unitY} / ${unitX}`}>
      {graduations.map((v, i) => (
        <g key={i}>
          <line className="axe" x1={g} x2={L - 8} y1={Y(v)} y2={Y(v)} strokeDasharray={i ? "2 4" : undefined} />
          <text x={g - 8} y={Y(v) + 4} textAnchor="end">
            {formatY(v)}
          </text>
        </g>
      ))}
      {xsAff.map((x) => (
        <text key={x} x={X(x)} y={H - 6} textAnchor="middle">
          {formatX(x)}
        </text>
      ))}
      {unitY && (
        <text x={g} y={10} textAnchor="start">
          {unitY}
        </text>
      )}
      {unitX && (
        <text x={L - 8} y={H - 6 - 14} textAnchor="end">
          {unitX}
        </text>
      )}
      {series.map((s) => {
        const pts = [...s.points].sort((a, c) => a.x - c.x);
        const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
        return (
          <g key={s.nom}>
            <path d={d} fill="none" stroke={s.couleur} strokeWidth="2" strokeLinejoin="round" />
            {pointsVisibles &&
              pts.map((p, i) => (
                <circle key={i} cx={X(p.x)} cy={Y(p.y)} r="3" fill="var(--el-card)" stroke={s.couleur} strokeWidth="1.8">
                  <title>{`${s.nom} : ${formatX(p.x)} ${unitX} → ${formatY(p.y)} ${unitY}`}</title>
                </circle>
              ))}
          </g>
        );
      })}
    </svg>
  );
}

/* barres horizontales comparatives (une valeur par ligne) */
export function Barres({
  lignes,
  unite,
  format = (v: number) => nombre(v, 1),
}: {
  lignes: { nom: string; sous?: string; valeur: number; couleur: string }[];
  unite: string;
  format?: (v: number) => string;
}) {
  const max = Math.max(...lignes.map((l) => l.valeur), 1e-9);
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {lignes.map((l, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(140px, 220px) 1fr 84px", gap: 12, alignItems: "center" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.nom}</div>
            {l.sous && <div className="tres-faible petit">{l.sous}</div>}
          </div>
          <div style={{ height: 10, background: "var(--raised)", borderRadius: 3, overflow: "hidden" }}>
            <div style={{ width: `${(100 * l.valeur) / max}%`, height: "100%", background: l.couleur, borderRadius: 3, transition: "width .45s var(--ease)" }} />
          </div>
          <div className="num" style={{ textAlign: "right" }}>
            {format(l.valeur)} <span className="tres-faible">{unite}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* nuage de points estimation (x) contre mesure (y), avec la diagonale "parfait" */
export function Nuage({ points, unite }: { points: { x: number; y: number; nom: string; couleur: string }[]; unite: string }) {
  const L = 420;
  const H = 300;
  const m = 40;
  if (!points.length) return null;
  const max = Math.max(...points.flatMap((p) => [p.x, p.y])) * 1.1;
  const P = (v: number) => m + (v / max) * (L - m - 10);
  const Q = (v: number) => H - m + 10 - (v / max) * (H - m - 10);
  const grad = [0, 0.5, 1].map((f) => f * max);
  return (
    <svg className="courbe" viewBox={`0 0 ${L} ${H}`} role="img" aria-label="estimation contre mesure">
      {grad.map((v, i) => (
        <g key={i}>
          <line className="axe" x1={m} x2={L - 10} y1={Q(v)} y2={Q(v)} strokeDasharray={i ? "2 4" : undefined} />
          <text x={m - 6} y={Q(v) + 4} textAnchor="end">
            {nombre(v / 1024 ** 3, 1)}
          </text>
          <text x={P(v)} y={H - 12} textAnchor="middle">
            {nombre(v / 1024 ** 3, 1)}
          </text>
        </g>
      ))}
      <line x1={P(0)} y1={Q(0)} x2={P(max)} y2={Q(max)} stroke="var(--ink-3)" strokeDasharray="4 4" />
      {points.map((p, i) => (
        <circle key={i} cx={P(p.x)} cy={Q(p.y)} r="4.5" fill={p.couleur} fillOpacity="0.85">
          <title>{p.nom}</title>
        </circle>
      ))}
      <text x={L - 10} y={H - 26} textAnchor="end">
        {t("Estimé")} ({unite})
      </text>
      <text x={m} y={12}>
        {t("Mesuré")} ({unite})
      </text>
    </svg>
  );
}
