import { BatteryCharging, Boxes, ChevronRight, ClipboardList, Cpu, Flame, FlaskConical, Layers, MemoryStick, Play, ScrollText, Send, SlidersHorizontal, Square, Timer, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { api, estLLM, suivreTache, toast, useEtat, type Tache } from "../api";
import { Raisonnement, type LigneRz } from "../components/Raisonnement";
import { Barre, MarqueAppareil } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";
import { Constats, compteConstats } from "../components/Constats";
import { Barres, Courbe } from "../components/graphiques";
import { langueActuelle, nomTest, questionTest, t, useLangue } from "../i18n";
import { depuis, duree, entier, identite, lien, naviguer, nombre, nomModele, octets, sourcePuissance, surAppareil, useRoute } from "../outils";
import { DebitEnvoi } from "../components/DebitEnvoi";
import { EtatTache } from "./Accueil";

const BASE = ["rapide", "general"];
const CIBLES = ["contexte_long", "limite_memoire", "chauffe", "gpu", "demarrage", "energie", "quantification", "optimisation"];

export function Tests() {
  const { parties } = useRoute();
  if (parties[1]) return <DetailTest id={parties[1]} />;
  return <Lanceur />;
}

function Lanceur() {
  useLangue();
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock).filter(estLLM);
  const taches = useEtat((e) => e.taches);
  const definitions = useEtat((e) => e.tests);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const [appareil, setAppareil] = useState(params.get("appareil") ?? approuves[0]?.id ?? "");
  const [choisi, setModele] = useState(params.get("modele") ?? "");
  const [dureeChauffe, setDureeChauffe] = useState(300);
  const a = appareils[appareil];
  // seuls les modèles déjà sur l'appareil sont testables ; les autres s'envoient d'abord, à la demande
  const presents = stock.filter((m) => surAppareil(a, m));
  const absents = stock.filter((m) => !surAppareil(a, m));
  const modele = choisi || presents[0]?.id || stock[0]?.id || "";
  const fiche = stock.find((m) => m.id === modele);
  const pret = !!fiche && surAppareil(a, fiche);
  const envoi = Object.values(taches).find((x) => x.type === "envoi" && x.etat === "en_cours" && x.appareil === appareil && x.modele === modele);
  const tests = Object.values(taches)
    .filter((x) => x.type === "test")
    .sort((x, y) => y.cree - x.cree);

  async function lancer(type: string) {
    try {
      const r = await api("/api/tests", { corps: { type, appareil, modele, reglages: { objectif: "equilibre" }, options: type === "chauffe" ? { duree_s: dureeChauffe } : {} } });
      naviguer(`/tests/${r.tache}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function envoyer() {
    try {
      await api("/api/stock/envoyer", { corps: { appareil, modele } });
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const ic = { size: 20, strokeWidth: 1.6 };
  const ICONES: Record<string, React.ReactNode> = {
    rapide: <Zap {...ic} />,
    general: <ClipboardList {...ic} />,
    contexte_long: <ScrollText {...ic} />,
    limite_memoire: <MemoryStick {...ic} />,
    chauffe: <Flame {...ic} />,
    gpu: <Cpu {...ic} />,
    demarrage: <Timer {...ic} />,
    energie: <BatteryCharging {...ic} />,
    quantification: <Layers {...ic} />,
    optimisation: <SlidersHorizontal {...ic} />,
  };
  const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

  const ligneTest = (type: string) => {
    const def = definitions[type] ?? {};
    const impossible = def.accel && a?.acceleration === "cpu";
    return (
      <Rangee
        key={type}
        icone={ICONES[type] ?? <FlaskConical {...ic} />}
        titre={nomTest(type)}
        description={questionTest(type)}
        droite={
          <>
            {type === "chauffe" && (
              <select className="champ" style={{ width: 96 }} value={dureeChauffe} onChange={(e) => setDureeChauffe(+e.target.value)} aria-label={fr("Durée", "Duration")}>
                {[120, 300, 600, 1200].map((s) => (
                  <option key={s} value={s}>
                    {s / 60} min
                  </option>
                ))}
              </select>
            )}
            <span className="num tres-faible petit">{impossible ? t("Pas de GPU sur cet appareil") : type === "chauffe" ? "" : def.duree}</span>
            <button className="btn" disabled={!appareil || !pret || !a?.en_ligne || impossible} onClick={() => lancer(type)}>
              <Play size={13} /> {t("Lancer")}
            </button>
          </>
        }
      />
    );
  };

  return (
    <>
      <Barre titre={t("Tests")} />
      <div className="page">
        <div className="contenu large grille-page" style={{ ["--cols" as any]: "minmax(0, 1fr) 380px" }}>
          <div>
            <Groupe titre={fr("Sur quoi", "What to test")}>
              <Rangee
                icone={<Cpu {...ic} />}
                titre={t("Appareil")}
                description={a ? `${a.fiche.nom_carte} · ${a.en_ligne ? t("En ligne") : t("Hors connexion")}` : t("Choisissez un appareil")}
                droite={
                  <select className="champ" value={appareil} onChange={(e) => (setAppareil(e.target.value), setModele(""))} style={{ width: 240 }}>
                    <option value="" disabled>
                      {t("Choisissez un appareil")}
                    </option>
                    {approuves.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.nom}
                        {x.en_ligne ? "" : ` (${t("Hors connexion").toLowerCase()})`}
                      </option>
                    ))}
                  </select>
                }
              />
              <Rangee
                icone={<Boxes {...ic} />}
                titre={t("Modèle")}
                description={!a?.en_ligne ? t("Stock du PC") : fr(`${presents.length} sur ${a.nom}, ${absents.length} à envoyer`, `${presents.length} on ${a.nom}, ${absents.length} to send`)}
                droite={
                  <select className="champ" value={modele} onChange={(e) => setModele(e.target.value)} style={{ width: 240 }}>
                    <option value="" disabled>
                      {t("Choisissez un modèle")}
                    </option>
                    {[
                      [fr(`Sur ${a?.nom ?? "l'appareil"}`, `On ${a?.nom ?? "the device"}`), presents] as const,
                      [fr("Sur le PC seulement (à envoyer)", "On the PC only (to send)"), absents] as const,
                    ].map(([titre, liste]) =>
                      liste.length ? (
                        <optgroup key={titre} label={titre}>
                          {liste.map((m) => (
                            <option key={m.id} value={m.id}>
                              {nomModele(m.id)} · {octets(m.taille_octets)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null,
                    )}
                  </select>
                }
              />
              {fiche && a?.en_ligne && !pret && (
                <Rangee
                  icone={<Send {...ic} />}
                  titre={envoi ? fr(`Envoi vers ${a.nom}…`, `Sending to ${a.nom}…`) : fr(`Ce modèle n'est pas sur ${a.nom}`, `This model is not on ${a.nom}`)}
                  description={envoi ? <DebitEnvoi progression={envoi.progression} taille={fiche.taille_octets} /> : fr("Envoyez-le pour pouvoir lancer un test.", "Send it to be able to run a test.")}
                  droite={
                    envoi ? (
                      <button className="btn" onClick={() => api(`/api/taches/${envoi.id}/annuler`, { methode: "POST" })}>{fr("Annuler", "Cancel")}</button>
                    ) : (
                      <button className="btn principal" onClick={envoyer}>
                        <Send size={13} /> {fr("Envoyer", "Send")} · {octets(fiche.taille_octets)}
                      </button>
                    )
                  }
                />
              )}
            </Groupe>
            {stock.length === 0 && (
              <div className="info-bloc" style={{ marginTop: 12 }}>
                {t("Aucun modèle dans le stock du PC.")}{" "}
                <a href="/modeles/catalogue" onClick={(e) => lien(e, "/modeles/catalogue")}>
                  {t("Modèles")}
                </a>
              </div>
            )}
            <p className="tres-faible petit" style={{ marginTop: 10 }}>
              {fr(
                "Mêmes conditions pour tous : température 0, graine fixe, longueur de réponse imposée, cache du prompt désactivé. Réglages : la proposition équilibrée d'EdgesLab pour l'appareil.",
                "Same conditions for all: temperature 0, fixed seed, fixed answer length, prompt cache disabled. Settings: EdgesLab's balanced proposal for the device.",
              )}
            </p>
            <Groupe titre={t("Tests de base")}>{BASE.map(ligneTest)}</Groupe>
            <Groupe titre={`${t("Tests ciblés")} · ${fr("une question précise chacun", "one precise question each")}`}>{CIBLES.map(ligneTest)}</Groupe>
          </div>
          <aside>
            <Groupe titre={t("Historique")}>
              {tests.length === 0 && <p className="tres-faible petit">{t("Aucune tâche pour l'instant.")}</p>}
              {tests.slice(0, 30).map((x) => (
                <a key={x.id} className="rangee cliquable" href={`/tests/${x.id}`} onClick={(e) => lien(e, `/tests/${x.id}`)} style={{ minHeight: 56, gridTemplateColumns: "24px minmax(0, 1fr) auto" }}>
                  {x.appareil && appareils[x.appareil] ? <MarqueAppareil a={appareils[x.appareil]} petite /> : <span />}
                  <span className="rangee-texte">
                    <span className="rangee-titre">
                      {nomTest(x.sous_type ?? "")}
                      {x.resultat?.score != null && <span className="num tres-faible"> · {x.resultat.score}/100</span>}
                    </span>
                    <span className="rangee-desc" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {nomModele(x.modele)} · {depuis(x.cree)}
                    </span>
                  </span>
                  <EtatTache x={x} />
                </a>
              ))}
            </Groupe>
          </aside>
        </div>
      </div>
    </>
  );
}

// Le raisonnement de l'auto-optimisation, construit à partir des essais réellement mesurés.
function RaisonnementOptimisation({ x, r, etape, onInterrompre }: { x: Tache; r: any; etape: string; onInterrompre: () => void }) {
  const fr = langueActuelle() === "fr";
  const etapes = [
    { cle: "depart", titre: fr ? "Départ" : "Start", sous: fr ? "Je mesure la vitesse actuelle" : "I measure the current speed" },
    { cle: "essais", titre: fr ? "Essais" : "Trials", sous: fr ? "J'essaie d'autres réglages" : "I try other settings" },
    { cle: "choix", titre: fr ? "Choix" : "Choice", sous: fr ? "Je garde le plus rapide" : "I keep the fastest" },
    { cle: "proposition", titre: fr ? "Proposition" : "Proposal", sous: fr ? "Je vous propose le réglage" : "I suggest the setting" },
  ];
  const [applique, setApplique] = useState<any | null>(null);
  useEffect(() => {
    if (!x.appareil || !x.modele) return;
    const lire = () => api<any[]>(`/api/appareils/${x.appareil}/reglages-appliques`).then((l) => setApplique(l.find((y) => y.modele === x.modele) ?? null)).catch(() => {});
    lire();
    window.addEventListener("reglages-appliques", lire);
    return () => window.removeEventListener("reglages-appliques", lire);
  }, [x.appareil, x.modele]);
  const lignes: LigneRz[] = [];
  const enCours = x.etat === "en_cours";
  // l'étape « Application » apparaît quand les réglages ont été appliqués, et reste dans l'historique du test
  if (applique && !enCours) etapes.push({ cle: "application", titre: fr ? "Application" : "Applied", sous: fr ? "Réglage appliqué" : "Setting applied" });
  let actif = etapes.length;
  const vit = (e: any) => (e.ecriture_tokens_s ? `${nombre(e.ecriture_tokens_s, 1)} tok/s` : "–");
  if (enCours) {
    actif = 4;
    const m = /(\d+)\/(\d+)/.exec(etape);
    actif = m ? 1 : 0;
    lignes.push(m
      ? { etape: "essais", niveau: "info", texte: fr ? `Mesure du réglage ${m[1]} sur ${m[2]} (le moteur redémarre à chaque essai)` : `Measuring setting ${m[1]} of ${m[2]} (the engine restarts each time)`, valeur: etape }
      : { etape: "depart", niveau: "info", texte: fr ? "Démarrage du moteur avec les réglages actuels" : "Starting the engine with the current settings" });
  } else if (r.essais?.length) {
    const [base, ...autres] = r.essais;
    lignes.push({ etape: "depart", niveau: "ok", texte: fr ? "Réglages actuels mesurés" : "Current settings measured", valeur: vit(base) });
    for (const e of autres) {
      lignes.push(e.ecarte
        ? { etape: "essais", niveau: "mal", texte: `${e.changement} : ${fr ? "écarté" : "skipped"}`, valeur: e.ecarte }
        : { etape: "essais", niveau: "ok", texte: e.changement, valeur: `${vit(e)}${e.duree_s ? ` · ${nombre(e.duree_s, 1)} s` : ""}` });
    }
    if (r.meilleur) lignes.push({ etape: "choix", niveau: "ok", texte: fr ? "Réglage le plus rapide sur une réponse type" : "Fastest setting on a typical answer", valeur: r.meilleur.changement ?? undefined });
    lignes.push(r.ameliore
      ? { etape: "proposition", niveau: "ok", texte: fr ? "Gain mesuré par rapport aux réglages actuels" : "Measured gain over current settings", valeur: `${nombre(r.gain_pct, 0)} %` }
      : { etape: "proposition", niveau: "info", texte: fr ? "Les réglages actuels sont déjà les meilleurs mesurés : rien à changer" : "Current settings are already the best measured: nothing to change" });
  }
  if (!enCours && applique) {
    lignes.push({ etape: "application", niveau: "ok", texte: fr ? "Réglages appliqués à ce modèle sur cet appareil (pris en compte aux prochains lancements)" : "Settings applied to this model on this device (used from the next launch)", valeur: applique.gain_pct != null ? `+${nombre(applique.gain_pct, 0)} %` : undefined });
  }
  return (
    <Raisonnement
      titre={fr ? "Auto-optimisation" : "Auto-optimisation"}
      sous={nomModele(x.modele)}
      etapes={etapes}
      lignes={lignes}
      actif={x.etat === "erreur" || x.etat === "annule" ? 0 : actif}
      pied={!enCours && r.ameliore ? (fr ? `Réglages prêts : +${nombre(r.gain_pct, 0)} % sur une réponse type. Rien n'est appliqué tout seul.` : `Settings ready: +${nombre(r.gain_pct, 0)} % on a typical answer. Nothing is applied automatically.`) : undefined}
      actions={enCours ? <button className="btn petit" onClick={onInterrompre}>{fr ? "Interrompre" : "Stop"}</button> : undefined}
    />
  );
}

function DetailTest({ id }: { id: string }) {
  useLangue();
  const taches = useEtat((e) => e.taches);
  const appareils = useEtat((e) => e.appareils);
  const [x, setX] = useState<Tache | null>(taches[id] ?? null);
  const [points, setPoints] = useState<any[]>([]);
  const [etape, setEtape] = useState<string>("");

  useEffect(() => {
    api<Tache>(`/api/taches/${id}`).then(setX).catch(() => {});
    setPoints([]);
    return suivreTache(id, (ev) => {
      if (ev.type === "point") setPoints((p) => [...p, ev.point]);
      if (ev.type === "progression" && ev.message?.etape) setEtape(ev.message.etape);
      if (ev.type === "termine" || ev.type === "erreur") api<Tache>(`/api/taches/${id}`).then(setX);
    });
  }, [id]);
  useEffect(() => {
    if (taches[id]) setX((v) => ({ ...(v ?? taches[id]), ...taches[id], resultat: taches[id].resultat ?? v?.resultat }));
  }, [taches[id]?.etat, taches[id]?.progression]);

  if (!x) return <Barre titre="…" />;
  const a = x.appareil ? appareils[x.appareil] : null;
  const r = x.resultat ?? {};
  const type = x.sous_type ?? "";
  const pts = (r.points ?? points).filter((p: any) => p.etiquette !== "chauffe");
  return (
    <>
      <Barre
        fil={
          <>
            <a href="/tests" onClick={(e) => lien(e, "/tests")}>
              {t("Tests")}
            </a>
            <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
          </>
        }
        titre={nomTest(type)}
        actions={
          x.etat === "en_cours" && (
            <button className="btn petit" onClick={() => api(`/api/taches/${id}/annuler`, { corps: {} })}>
              <Square size={12} /> {t("Annuler")}
            </button>
          )
        }
      />
      <div className="page">
        <div className="contenu">
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            {a && <MarqueAppareil a={a} />}
            <div>
              <h2 className="titre-page" style={{ margin: 0 }}>
                {nomTest(type)} · {nomModele(x.modele)}
              </h2>
              <p className="sous-titre">
                {questionTest(type)} {a?.nom} · {depuis(x.cree)}
              </p>
            </div>
            <span style={{ marginLeft: "auto" }}>
              <EtatTache x={x} />
            </span>
          </div>
          {type === "optimisation" && x.etat !== "erreur" && <RaisonnementOptimisation x={x} r={r} etape={etape} onInterrompre={() => api(`/api/taches/${id}/annuler`, { corps: {} })} />}
          {x.etat === "en_cours" && etape && type !== "optimisation" && <p className="faible petit" style={{ marginTop: 12 }}>{etape}</p>}
          {x.etat === "erreur" && <div className="erreur-bloc" style={{ marginTop: 16 }}>{x.message}</div>}

          {r.diagnostic && <DiagnosticTest liste={r.diagnostic} />}

          {(r.memoire_octets || r.estime_octets) && <EstimeMesure r={r} couleur={a ? identite(a.id) : "var(--accent)"} />}

          {(r.ecriture_tokens_s != null || r.score != null) && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 1, background: "var(--hairline)", border: "1px solid var(--hairline)", borderRadius: 12, overflow: "hidden", marginTop: 22 }}>
              {[
                [t("Score"), r.score != null ? `${r.score}` : "–", "/ 100"],
                [t("Écriture"), nombre(r.ecriture_tokens_s, 1), "tokens/s"],
                [t("Lecture"), nombre(r.prefill_tokens_s, 0), "tokens/s"],
                [t("Premier mot"), duree(r.ttft_s), ""],
                [t("Mémoire mesurée"), octets(r.memoire_octets ?? r.ram_max_octets), ""],
                [t("Énergie"), r.joules_par_token ? nombre(r.joules_par_token, 2) : "–", r.joules_par_token ? `J/token${r.source_puissance ? ` · ${sourcePuissance(r.source_puissance, langueActuelle() === "fr")}` : ""}` : langueActuelle() === "fr" ? "non mesurable" : "not measurable"],
              ].map(([titre, v, u]) => (
                <div key={titre} style={{ background: "var(--card)", padding: "14px 16px" }}>
                  <div className="tres-faible petit">{titre}</div>
                  <div className="num" style={{ fontSize: 20, fontWeight: 560 }}>
                    {v} <span className="tres-faible" style={{ fontSize: 12 }}>{u}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <ResultatSpecifique type={type} r={r} pts={pts} couleur={a ? identite(a.id) : "var(--accent)"} appareil={x.appareil} modele={x.modele} />

          {pts.length > 0 && (
            <div className="section">
              <div className="section-tete">
                <h2>{t("Mesures")}</h2>
                <span className="aide num">{pts.length}</span>
              </div>
              <div className="cadre">
                <table className="donnees">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th className="d">{t("Lecture")}</th>
                      <th className="d">{t("Écriture")}</th>
                      <th className="d">{t("Premier mot")}</th>
                      <th className="d">Tokens</th>
                      <th className="d">RAM</th>
                      <th className="d">°C</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pts.map((p: any, i: number) => (
                      <tr key={i}>
                        <td className="faible">{p.etiquette}</td>
                        <td className="num d">{nombre(p.prefill_tokens_s, 1)}</td>
                        <td className="num d">{nombre(p.ecriture_tokens_s, 1)}</td>
                        <td className="num d">{duree(p.ttft_s)}</td>
                        <td className="num d faible">
                          {entier(p.tokens_prompt)} → {entier(p.tokens_generes)}
                        </td>
                        <td className="num d faible">{octets(p.ram_max_octets)}</td>
                        <td className="num d faible">{p.temp_max_c != null ? nombre(p.temp_max_c, 0) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {r.reglages && (
            <p className="tres-faible petit num" style={{ marginTop: 16 }}>
              {t("Réglages")} : ctx {r.reglages.contexte} · KV {r.reglages.type_k} · ub {r.reglages.micro_lot} · t {r.reglages.threads} · ngl {r.reglages.couches_gpu}
            </p>
          )}
        </div>
      </div>
    </>
  );
}

// ce qui a freiné l'appareil pendant le test (un constat par cause, le plus grave gardé)
function DiagnosticTest({ liste }: { liste: any[] }) {
  const compte = compteConstats(liste);
  return (
    <div className="section">
      <div className="section-tete">
        <h2>{t("Diagnostic")}</h2>
        {compte ? <span className={`etiquette ${compte.classe}`}>{compte.texte}</span> : <span className="etiquette ok">{t("Rien à signaler")}</span>}
      </div>
      {compte ? (
        <div className="cadre cadre-corps">
          <Constats liste={liste} />
        </div>
      ) : (
        <p className="faible petit" style={{ margin: 0 }}>
          {t("Ni swap, ni bridage, ni coupure d'alimentation pendant ce test : l'appareil a tourné à plein régime.")}
        </p>
      )}
    </div>
  );
}

function EstimeMesure({ r, couleur }: { r: any; couleur: string }) {
  const fr = langueActuelle() === "fr";
  const lignes: [string, number | null, number | null, (v: number) => string][] = [
    [t("Mémoire"), r.estime_octets ?? null, r.memoire_octets ?? null, (v) => octets(v)],
    [t("Écriture"), r.vitesse_estimee ?? null, r.ecriture_tokens_s ?? null, (v) => `${nombre(v, 1)} tok/s`],
  ];
  return (
    <section className="cadre" style={{ marginTop: 22 }}>
      <div className="cadre-tete">{t("Estimé contre mesuré")}</div>
      <div className="cadre-corps" style={{ display: "grid", gap: 16 }}>
        {lignes.map(([nom, est, mes, f]) => {
          const max = Math.max(est ?? 0, mes ?? 0, 1e-9);
          return (
            <div key={nom} style={{ display: "grid", gridTemplateColumns: "minmax(64px, 110px) minmax(0, 1fr)", gap: 14, alignItems: "center" }}>
              <span className="faible">{nom}</span>
              <div style={{ display: "grid", gap: 6 }}>
                {[
                  [t("Estimé"), est, "var(--ink-3)"],
                  [t("Mesuré"), mes, couleur],
                ].map(([etiq, v, c]: any) => (
                  <div key={etiq} style={{ display: "grid", gridTemplateColumns: "52px minmax(48px, 1fr) auto", gap: 10, alignItems: "center" }}>
                    <span className="tres-faible petit">{etiq}</span>
                    <div className="memoire-barre fine">{v != null && <span style={{ width: `${(100 * v) / max}%`, background: c }} />}</div>
                    <span className="num petit" style={{ textAlign: "right" }}>
                      {v != null ? `${etiq === t("Estimé") ? "≈ " : ""}${f(v)}` : fr ? "pas d'estimation" : "no estimate"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Garde les réglages recommandés pour les prochains lancements de ce modèle sur cet appareil (réversible).
function AppliquerReglages({ appareil, modele, reglages, gain }: { appareil: string; modele: string; reglages: any; gain?: number }) {
  const fr = langueActuelle() === "fr";
  const [appliques, setAppliques] = useState<any | null | undefined>(undefined);
  const [occupe, setOccupe] = useState(false);
  const charger = () =>
    api<any[]>(`/api/appareils/${appareil}/reglages-appliques`)
      .then((l) => (setAppliques(l.find((x) => x.modele === modele) ?? null), window.dispatchEvent(new Event("reglages-appliques"))))
      .catch(() => setAppliques(null));
  useEffect(() => {
    charger();
  }, [appareil, modele]);
  async function appliquer() {
    setOccupe(true);
    try {
      const r = await api<{ au_prochain_lancement: boolean }>(`/api/appareils/${appareil}/reglages-appliques`, { corps: { modele, reglages, gain_pct: gain } });
      toast(r.au_prochain_lancement ? (fr ? "Réglages gardés : pris en compte au prochain lancement du modèle." : "Settings saved: used the next time the model starts.") : fr ? "Réglages gardés pour ce modèle sur cet appareil." : "Settings saved for this model on this device.", "info");
      await charger();
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setOccupe(false);
    }
  }
  async function retirer() {
    setOccupe(true);
    try {
      await api(`/api/appareils/${appareil}/reglages-appliques/retirer`, { corps: { modele } });
      await charger();
    } finally {
      setOccupe(false);
    }
  }
  const memes = appliques && ["threads", "micro_lot", "type_k", "type_v", "flash", "couches_gpu", "contexte"].every((k) => appliques.reglages?.[k] === reglages[k]);
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
      {memes ? (
        <>
          <span className="etiquette ok">{fr ? "appliqués" : "applied"}</span>
          <button className="btn fantome petit" disabled={occupe} onClick={retirer}>
            {fr ? "Retirer" : "Remove"}
          </button>
        </>
      ) : (
        <button className="btn petit" disabled={occupe || appliques === undefined} onClick={appliquer}>
          {fr ? "Appliquer ces réglages" : "Apply these settings"}
        </button>
      )}
      <span className="tres-faible petit">{fr ? "Pour ce modèle sur cet appareil, aux prochains lancements." : "For this model on this device, from the next launch."}</span>
    </div>
  );
}

function ResultatSpecifique({ type, r, pts, couleur, appareil, modele }: { type: string; r: any; pts: any[]; couleur: string; appareil?: string | null; modele?: string | null }) {
  const fr = langueActuelle() === "fr";
  if (type === "contexte_long" && pts.length > 1)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Vitesse d'écriture selon la longueur du contexte")}</h2>
          {r.baisse_pct != null && <span className="aide num">−{nombre(r.baisse_pct, 0)} %</span>}
        </div>
        <div className="cadre cadre-corps">
          <Courbe series={[{ nom: "écriture", couleur, points: pts.map((p) => ({ x: p.contexte_tokens ?? p.tokens_prompt, y: p.ecriture_tokens_s })) }]} unitX="tokens" unitY="tok/s" />
        </div>
      </div>
    );
  if (type === "chauffe" && pts.length > 1)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Ralentissement à la chauffe")}</h2>
          {r.baisse_pct != null && <span className="aide num">{nombre(r.debut_tokens_s, 1)} → {nombre(r.fin_tokens_s, 1)} tok/s</span>}
          {r.bridage && <span className="etiquette trop">{fr ? "bridage détecté" : "throttling detected"}</span>}
        </div>
        <div className="cadre cadre-corps" style={{ display: "grid", gap: 16 }}>
          <Courbe series={[{ nom: "tok/s", couleur, points: pts.map((p) => ({ x: p.t_s ?? 0, y: p.ecriture_tokens_s })) }]} unitX="s" unitY="tok/s" pointsVisibles={false} />
          {pts.some((p) => p.temp_max_c) && <Courbe hauteur={150} series={[{ nom: "°C", couleur: "var(--warn)", points: pts.filter((p) => p.temp_max_c).map((p) => ({ x: p.t_s ?? 0, y: p.temp_max_c })) }]} unitX="s" unitY="°C" pointsVisibles={false} />}
        </div>
      </div>
    );
  if (type === "gpu" && r.resultats)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Effet des couches sur le GPU")}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="tok/s" lignes={r.resultats.map((x: any) => ({ nom: `${x.couches_gpu} ${fr ? "couches" : "layers"}`, sous: x.puissance_moyenne_w ? `${nombre(x.puissance_moyenne_w, 1)} W` : undefined, valeur: x.ecriture_tokens_s ?? 0, couleur }))} />
        </div>
      </div>
    );
  if (type === "quantification" && r.resultats)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Qualité contre vitesse")}</h2>
        </div>
        <div className="cadre">
          <table className="donnees">
            <thead>
              <tr>
                <th>{t("Format")}</th>
                <th className="d">{t("Taille")}</th>
                <th className="d">{t("Écriture")}</th>
                <th className="d">{t("Mémoire mesurée")}</th>
                <th className="d">{fr ? "Perplexité (PC)" : "Perplexity (PC)"}</th>
              </tr>
            </thead>
            <tbody>
              {r.resultats.map((x: any) => (
                <tr key={x.format}>
                  <td className="num gras">{x.format}</td>
                  <td className="num d">{octets(x.taille_octets)}</td>
                  <td className="num d">{x.erreur ? x.erreur : `${nombre(x.ecriture_tokens_s, 1)} tok/s`}</td>
                  <td className="num d">{octets(x.memoire_octets)}</td>
                  <td className="num d faible">{x.perplexite ? nombre(x.perplexite, 3) : fr ? "non mesurée" : "not measured"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  if (type === "limite_memoire" && r.essais)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Limite mémoire")}</h2>
          {r.contexte_max_ok && (
            <span className="aide">
              {fr ? "plus grand contexte sans saturer" : "largest context without saturating"} : <span className="num">{entier(r.contexte_max_ok)}</span>
            </span>
          )}
        </div>
        <div className="cadre">
          <table className="donnees">
            <thead>
              <tr>
                <th className="d">{t("Contexte")}</th>
                <th className="d">{t("Mémoire estimée")}</th>
                <th className="d">{t("Mémoire mesurée")}</th>
                <th className="d">{t("Écriture")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.essais.map((e: any) => (
                <tr key={e.contexte}>
                  <td className="num d">{entier(e.contexte)}</td>
                  <td className="num d">≈ {octets(e.estime_octets)}</td>
                  <td className="num d">{octets(e.memoire_octets)}</td>
                  <td className="num d">{e.ecriture_tokens_s ? `${nombre(e.ecriture_tokens_s, 1)} tok/s` : "–"}</td>
                  <td className="d">
                    <span className={`etiquette ${e.resultat === "ok" ? "ok" : e.resultat === "swap" ? "juste" : "trop"}`}>
                      {e.resultat === "ok" ? "OK" : e.resultat === "swap" ? "swap" : e.resultat === "evite" ? (fr ? "évité (estimation)" : "skipped (estimate)") : t("Erreur")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  if (type === "optimisation" && r.essais) {
    const noms: Record<string, string> = { threads: "threads", micro_lot: fr ? "micro-lot" : "micro-batch", type_kv: fr ? "cache KV" : "KV cache", flash: "flash" };
    const reg = r.recommandation ?? {};
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{fr ? "Réglages essayés" : "Settings tried"}</h2>
          <span className="aide">
            {r.ameliore
              ? `${fr ? "gain" : "gain"} ${nombre(r.gain_pct, 0)} % ${fr ? "sur une réponse type (lire 300 tokens, en écrire 64)" : "on a typical answer (read 300 tokens, write 64)"}`
              : fr ? "les réglages actuels sont déjà les meilleurs mesurés" : "the current settings are already the best measured"}
          </span>
        </div>
        {r.ameliore && (
          <div className="info-bloc" style={{ marginBottom: 12 }}>
            {fr ? "Réglages recommandés" : "Recommended settings"} : <span className="num">threads {reg.threads} · {noms.micro_lot} {reg.micro_lot} · {noms.type_kv} {reg.type_k} · flash {reg.flash ? "on" : "off"}</span>
            {fr ? ". Rien n'est appliqué tout seul." : ". Nothing is applied automatically."}
            {appareil && modele && <AppliquerReglages appareil={appareil} modele={modele} reglages={reg} gain={r.gain_pct} />}
          </div>
        )}
        <div className="cadre">
          <table className="donnees">
            <thead>
              <tr>
                <th>{fr ? "Essai" : "Trial"}</th>
                <th className="d">{t("Écriture")}</th>
                <th className="d">{t("Lecture")}</th>
                <th className="d">{fr ? "Réponse type" : "Typical answer"}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {r.essais.map((e: any, i: number) => (
                <tr key={i}>
                  <td>{e.changement}</td>
                  <td className="num d">{e.ecriture_tokens_s ? `${nombre(e.ecriture_tokens_s, 1)} tok/s` : "–"}</td>
                  <td className="num d">{e.prefill_tokens_s ? `${nombre(e.prefill_tokens_s, 0)} tok/s` : "–"}</td>
                  <td className="num d">{e.duree_s ? `${nombre(e.duree_s, 1)} s` : "–"}</td>
                  <td className="d">
                    {e.ecarte ? <span className="etiquette juste" title={e.ecarte}>{fr ? "écarté" : "skipped"}</span> : JSON.stringify(e.reglages) === JSON.stringify(r.meilleur?.reglages) ? <span className="etiquette ok">{fr ? "meilleur" : "best"}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }
  if (type === "demarrage" && r.essais)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Démarrage à froid et à chaud")}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="s" lignes={r.essais.map((e: any) => ({ nom: `${fr ? "Essai" : "Run"} ${e.essai}`, sous: e.froid ? (fr ? "à froid" : "cold") : fr ? "à chaud" : "warm", valeur: e.chargement_s ?? 0, couleur: e.froid ? "var(--m-kv)" : couleur }))} />
        </div>
      </div>
    );
  if (type === "general" && r.par_taille)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{fr ? "Selon la taille du texte" : "By text size"}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="tok/s" lignes={Object.entries(r.par_taille).map(([n, v]: any) => ({ nom: n, sous: `${t("Premier mot")} ${duree(v.ttft_s)}`, valeur: v.ecriture_tokens_s ?? 0, couleur }))} />
        </div>
      </div>
    );
  if (type === "energie" && r.mesurable !== false && r.source_puissance)
    return (
      <div className="info-bloc" style={{ marginTop: 20 }}>
        {fr ? "La puissance mesurée est celle de : " : "The measured power is that of: "}
        <b>{sourcePuissance(r.source_puissance, fr)}</b>
        {r.joules_par_token_moteur != null &&
          (fr
            ? `. Part du moteur dans le processeur : ${nombre(r.joules_par_token_moteur, 3)} J/token (puissance du processeur × part de temps processeur du moteur, comme PowerJoular).`
            : `. Engine share of the CPU: ${nombre(r.joules_par_token_moteur, 3)} J/token (CPU power × the engine's share of CPU time, as PowerJoular does).`)}
        {fr ? " Ne comparez les joules par token qu'entre appareils de même source." : " Only compare joules per token between devices with the same source."}
      </div>
    );
  if (type === "energie" && r.mesurable === false)
    return (
      <div className="info-bloc" style={{ marginTop: 20 }}>
        {fr
          ? "Cet appareil n'expose pas de capteur de puissance lisible (Raspberry Pi 3 ou 4, ou compteur du processeur réservé à root). Sont lus : la carte entière sur une Jetson, l'alimentation d'une Raspberry Pi 5, le processeur seul (RAPL) sur un PC x86."
          : "This device exposes no readable power sensor (Raspberry Pi 3 or 4, or a CPU counter restricted to root). Read where available: whole board on a Jetson, the power chip of a Raspberry Pi 5, CPU only (RAPL) on an x86 PC."}
      </div>
    );
  return null;
}
