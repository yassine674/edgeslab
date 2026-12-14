import { ChartSpline, FileDown, FlaskConical } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useEtat } from "../api";
import { Squelette } from "../components/commun";
import { cibleDe, Comparaison, comparaisonPossible } from "../components/Comparaison";
import { MiniEcran } from "../components/Fluent";
import { Barres, Courbe, Nuage, type Serie } from "../components/graphiques";
import { langueActuelle, nomTest, t, useLangue } from "../i18n";
import { duree, entier, identite, lien, nombre, nomModele, octets, compact, sourcePuissance } from "../outils";

export function Resultats() {
  useLangue();
  const [d, setD] = useState<any>(null);
  const [onglet, setOnglet] = useState<"simple" | "avance">("simple");
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const nbTermines = Object.values(taches).filter((x) => x.type === "test" && x.etat === "termine").length;
  useEffect(() => {
    api("/api/tableau").then(setD).catch(() => setD({ tests: [], observations: [], kv: [] }));
  }, [nbTermines]);

  const nomA = (id: string) => appareils[id]?.nom ?? id;
  return (
    <>
      <div style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
        <div className="segmente">
          <button aria-pressed={onglet === "simple"} onClick={() => setOnglet("simple")}>
            {t("Simple")}
          </button>
          <button aria-pressed={onglet === "avance"} onClick={() => setOnglet("avance")}>
            {t("Avancé")}
          </button>
        </div>
        <a className="btn" href="/api/rapport.pdf" download>
          <FileDown size={15} /> {langueActuelle() === "fr" ? "Rapport PDF" : "PDF report"}
        </a>
      </div>
      {!d && <Squelette h={260} />}
      {d && onglet === "simple" && <Simple d={d} nomA={nomA} />}
      {d && onglet === "avance" && <Avance d={d} nomA={nomA} />}
    </>
  );
}

function Vide() {
  return (
    <div className="cadre" style={{ padding: "28px", display: "grid", gap: 12, justifyItems: "start", maxWidth: 620 }}>
      <ChartSpline size={28} strokeWidth={1.6} style={{ color: "var(--el-accent)" }} />
      <h3 style={{ fontSize: 18 }}>{t("Aucun résultat pour l'instant")}</h3>
      <p className="faible">{t("Lancez un test sur un appareil : les résultats s'affichent ici et se comparent entre appareils.")}</p>
      <a className="btn principal" href="/benchmark" onClick={(e) => lien(e, "/benchmark")}>
        <FlaskConical size={15} /> {t("Tests")}
      </a>
    </div>
  );
}

function Simple({ d, nomA }: { d: any; nomA: (id: string) => string }) {
  const appareils = useEtat((e) => e.appareils);
  const base = d.tests.filter((x: any) => (x.sous_type === "rapide" || x.sous_type === "general") && x.resultat?.ecriture_tokens_s);
  if (!base.length) return <Vide />;
  const nomC = (x: any) => cibleDe(x).split("+").map(nomA).join(" + ");
  // dernier résultat par (cible, modèle) : un découpage ne remplace pas le résultat de son appareil principal seul
  const derniers = new Map<string, any>();
  for (const x of [...base].sort((a: any, b: any) => a.cree - b.cree)) derniers.set(`${cibleDe(x)}|${x.modele}`, x);
  const lignes = [...derniers.values()].sort((a, b) => b.resultat.ecriture_tokens_s - a.resultat.ecriture_tokens_s);
  const meilleurs = new Map<string, any>();
  for (const x of lignes) if (!meilleurs.has(cibleDe(x)) || (x.resultat.score ?? 0) > (meilleurs.get(cibleDe(x)).resultat.score ?? 0)) meilleurs.set(cibleDe(x), x);

  return (
    <>
      <Comparaison tests={d.tests} nomA={nomA} />
      <details className="detail-resultats" open={!comparaisonPossible(d.tests)}>
        <summary>{langueActuelle() === "fr" ? "Voir le détail : scores et graphiques par appareil" : "See details: scores and charts per device"}</summary>
      <div className="section">
      <div className="section-tete">
        <h2>{t("Meilleur résultat par appareil")}</h2>
        <span className="aide">{langueActuelle() === "fr" ? "Le score combine la vitesse d'écriture et la réactivité (premier mot)." : "The score combines writing speed and responsiveness (first token)."}</span>
      </div>
      <div className="cartes-score">
        {[...meilleurs.values()].map((x) => {
          const a = appareils[x.appareil];
          const r = x.resultat;
          return (
            <a key={x.id} className="carte-score" href={`/tests/${x.id}`} onClick={(e) => lien(e, `/tests/${x.id}`)}>
              <span className="carte-score-tete">
                {a ? <MiniEcran a={a} /> : <span />}
                <span style={{ minWidth: 0 }}>
                  <span className="carte-modele-nom" style={{ display: "block" }}>{nomC(x)}</span>
                  <span className="tres-faible petit">{nomModele(x.modele)}</span>
                </span>
                <span className="carte-score-note num">
                  {r.score ?? "–"}
                  <span>/100</span>
                </span>
              </span>
              <span className="carte-score-chiffres num">
                <span>
                  <b>{nombre(r.ecriture_tokens_s, 1)}</b> tok/s<i>{t("Écriture")}</i>
                </span>
                <span>
                  <b>{nombre(r.prefill_tokens_s, 0)}</b> tok/s<i>{t("Lecture")}</i>
                </span>
                <span>
                  <b>{duree(r.ttft_s)}</b>
                  <i>{t("Premier mot")}</i>
                </span>
                <span>
                  <b>{octets(r.memoire_octets ? r.memoire_octets + (r.memoire_aides_octets ?? 0) : r.ram_max_octets)}</b>
                  <i>{t("Mémoire mesurée")}</i>
                </span>
                <span>
                  <b>{r.joules_par_token ? nombre(r.joules_par_token, 2) : "–"}</b> {r.joules_par_token ? "J/tok" : ""}
                  <i>{t("Énergie")}</i>
                </span>
              </span>
            </a>
          );
        })}
      </div>
      </div>

      <div className="section">
        <div className="section-tete">
          <h2>{langueActuelle() === "fr" ? "Vitesse d'écriture, appareil par appareil" : "Writing speed, device by device"}</h2>
          <span className="aide">{langueActuelle() === "fr" ? "dernier test rapide ou général" : "latest quick or general test"}</span>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="tok/s" lignes={lignes.map((x) => ({ nom: nomModele(x.modele), sous: nomC(x), valeur: x.resultat.ecriture_tokens_s, couleur: identite(x.appareil) }))} />
        </div>
      </div>

      <div className="section">
        <div className="section-tete">
          <h2>{langueActuelle() === "fr" ? "Premier mot (réactivité)" : "First token (responsiveness)"}</h2>
          <span className="aide">{langueActuelle() === "fr" ? "plus court = mieux" : "shorter is better"}</span>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="s" format={(v) => nombre(v, 2)} lignes={lignes.filter((x) => x.resultat.ttft_s).map((x) => ({ nom: nomModele(x.modele), sous: nomC(x), valeur: x.resultat.ttft_s, couleur: identite(x.appareil) }))} />
        </div>
      </div>
      </details>
    </>
  );
}

function Bloc({ titre, aide, vide, children }: { titre: string; aide?: string; vide: boolean; children: React.ReactNode }) {
  return (
    <div className="section">
      <div className="section-tete">
        <h2>{titre}</h2>
        {aide && <span className="aide">{aide}</span>}
      </div>
      {vide ? <p className="tres-faible petit">{langueActuelle() === "fr" ? "Pas encore de mesure : lancez le test correspondant." : "No measurement yet: run the matching test."}</p> : <div className="cadre cadre-corps">{children}</div>}
    </div>
  );
}

function Avance({ d, nomA }: { d: any; nomA: (id: string) => string }) {
  const fr = langueActuelle() === "fr";
  const parType = (type: string) => d.tests.filter((x: any) => x.sous_type === type && x.resultat);
  const obs = d.observations.filter((o: any) => o.estime_octets && o.mesure_octets);
  const ecartMoyen = obs.length ? obs.reduce((s: number, o: any) => s + Math.abs(o.mesure_octets - o.estime_octets) / o.estime_octets, 0) / obs.length : null;

  const seriesContexte: Serie[] = parType("contexte_long").map((x: any) => ({
    nom: `${nomA(x.appareil)} · ${nomModele(x.modele)}`,
    couleur: identite(x.appareil),
    points: (x.resultat.points ?? []).filter((p: any) => p.ecriture_tokens_s).map((p: any) => ({ x: p.contexte_tokens ?? p.tokens_prompt, y: p.ecriture_tokens_s })),
  }));
  const seriesChauffe: Serie[] = parType("chauffe").map((x: any) => ({
    nom: `${nomA(x.appareil)} · ${nomModele(x.modele)}`,
    couleur: identite(x.appareil),
    points: (x.resultat.points ?? []).filter((p: any) => p.ecriture_tokens_s).map((p: any) => ({ x: p.t_s, y: p.ecriture_tokens_s })),
  }));
  const quant = parType("quantification").flatMap((x: any) => (x.resultat.resultats ?? []).filter((r: any) => r.ecriture_tokens_s).map((r: any) => ({ ...r, appareil: x.appareil })));
  const gpu = parType("gpu").flatMap((x: any) => (x.resultat.resultats ?? []).map((r: any) => ({ ...r, appareil: x.appareil, modele: x.modele })));
  const energie = d.tests.filter((x: any) => x.resultat?.joules_par_token);
  const kv = d.kv ?? [];
  const legende = (s: Serie[]) => (
    <div className="memoire-legende" style={{ marginTop: 10 }}>
      {s.map((x) => (
        <span key={x.nom}>
          <i style={{ background: x.couleur }} />
          {x.nom}
        </span>
      ))}
    </div>
  );

  return (
    <>
      <Bloc
        titre={t("Estimation contre mesure")}
        aide={ecartMoyen != null ? `${fr ? "écart moyen" : "mean error"} ${entier(ecartMoyen * 100)} % · ${obs.length} ${t("mesures")}` : undefined}
        vide={!obs.length}
      >
        <div className="grille-page" style={{ ["--cols" as any]: "minmax(0, 420px) 1fr", ["--gap" as any]: "24px", alignItems: "center" }}>
          <Nuage unite={fr ? "Go" : "GB"} points={obs.map((o: any) => ({ x: o.estime_octets, y: o.mesure_octets, nom: `${nomA(o.appareil)} · ${nomModele(o.modele)} · ctx ${o.reglages?.contexte}`, couleur: identite(o.appareil) }))} />
          <p className="faible" style={{ maxWidth: "52ch" }}>
            {fr
              ? "Chaque point est un démarrage du moteur : la formule (poids exacts du fichier, cache KV, tampon de calcul, surcoût du moteur) contre la mémoire réellement prise sur l'appareil. Sur la diagonale, l'estimation est parfaite ; au-dessus, l'appareil a pris plus que prévu. Sur processeur seul, llama.cpp réserve un tampon de calcul qu'il ne touche pas entièrement : la mesure peut être plus basse que l'estimation."
              : "Each point is one engine start: the formula (exact file weights, KV cache, compute buffer, engine overhead) against the memory really taken on the device. On the diagonal the estimate is perfect; above it the device took more than expected. On CPU only, llama.cpp reserves a compute buffer it does not fully touch: the measurement can be lower than the estimate."}
          </p>
        </div>
      </Bloc>

      <Bloc titre={t("Part du cache KV dans la mémoire")} aide={fr ? "calcul, f16 contre q8_0, selon le contexte" : "computed, f16 vs q8_0, by context"} vide={!kv.length}>
        <Courbe
          unitX="tokens"
          unitY={fr ? "Go" : "GB"}
          formatX={(x) => compact(x)}
          formatY={(y) => (y / 1024 ** 3).toFixed(2)}
          series={kv.slice(0, 3).flatMap((k: any, i: number) => {
            // couleurs de la barre mémoire (les teintes d'identité restent réservées aux appareils)
            const c = ["var(--m-kv)", "var(--m-calcul)", "var(--m-poids)"][i];
            return [
              { nom: `${nomModele(k.modele)} · KV f16`, couleur: c, points: k.points.map((p: any) => ({ x: p.contexte, y: p.kv_f16 })) },
              { nom: `${nomModele(k.modele)} · KV q8_0`, couleur: `color-mix(in srgb, ${c} 45%, transparent)`, points: k.points.map((p: any) => ({ x: p.contexte, y: p.kv_q8 })) },
            ];
          })}
        />
      </Bloc>

      <Bloc titre={t("Vitesse d'écriture selon la longueur du contexte")} vide={!seriesContexte.length}>
        <Courbe series={seriesContexte} unitX="tokens" unitY="tok/s" formatX={(x) => compact(x)} />
        {legende(seriesContexte)}
      </Bloc>

      <Bloc titre={t("Ralentissement à la chauffe")} vide={!seriesChauffe.length}>
        <Courbe series={seriesChauffe} unitX="s" unitY="tok/s" pointsVisibles={false} />
        {legende(seriesChauffe)}
      </Bloc>

      <Bloc titre={t("Qualité contre vitesse")} aide={fr ? "perplexité mesurée sur le PC, vitesse mesurée sur l'appareil" : "perplexity measured on the PC, speed on the device"} vide={!quant.length}>
        <table className="donnees">
          <thead>
            <tr>
              <th>{t("Appareil")}</th>
              <th>{t("Format")}</th>
              <th className="d">{t("Écriture")}</th>
              <th className="d">{t("Mémoire mesurée")}</th>
              <th className="d">{fr ? "Perplexité" : "Perplexity"}</th>
            </tr>
          </thead>
          <tbody>
            {quant.map((r: any, i: number) => (
              <tr key={i}>
                <td>{nomA(r.appareil)}</td>
                <td className="num">{r.format}</td>
                <td className="num d">{nombre(r.ecriture_tokens_s, 1)} tok/s</td>
                <td className="num d">{octets(r.memoire_octets)}</td>
                <td className="num d">{r.perplexite ? nombre(r.perplexite, 3) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Bloc>

      <Bloc titre={t("Effet des couches sur le GPU")} vide={!gpu.length}>
        <Barres unite="tok/s" lignes={gpu.map((r: any) => ({ nom: `${r.couches_gpu} ${fr ? "couches" : "layers"}`, sous: `${nomA(r.appareil)} · ${nomModele(r.modele)}`, valeur: r.ecriture_tokens_s ?? 0, couleur: identite(r.appareil) }))} />
      </Bloc>

      <Bloc titre={t("Énergie par token")} aide={fr ? "plus bas = mieux ; mesuré là où un capteur de puissance existe" : "lower is better; measured where a power sensor exists"} vide={!energie.length}>
        <Barres unite="J/tok" format={(v) => nombre(v, 3)} lignes={energie.map((x: any) => ({ nom: `${nomA(x.appareil)} · ${nomModele(x.modele)}`, sous: [nomTest(x.sous_type), sourcePuissance(x.resultat.source_puissance, fr)].filter(Boolean).join(" · "), valeur: x.resultat.joules_par_token, couleur: identite(x.appareil) }))} />
      </Bloc>
    </>
  );
}
