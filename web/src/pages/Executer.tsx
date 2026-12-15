import { Boxes, ChevronRight, Cpu, Database, FlaskConical, Gauge, Layers, Lightbulb, ListOrdered, MemoryStick, Rabbit, MessageSquare, RotateCcw, Rows3, Ruler, Scale, Sparkles, Terminal, Workflow, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, estLLM, toast, useEtat } from "../api";
import { Barre, Squelette, Verdict } from "../components/commun";
import { Depliable, Groupe, MiniEcran, Rangee } from "../components/Fluent";
import { BarreMemoire } from "../components/graphiques";
import { Repartition } from "../components/Repartition";
import { langueActuelle, raison, t, useLangue } from "../i18n";
import { entier, lien, naviguer, nombre, octets, useRoute } from "../outils";

const OBJECTIFS = [
  { cle: "equilibre", nom: "Équilibré" },
  { cle: "rapide", nom: "Le plus rapide" },
  { cle: "memoire", nom: "Moins de mémoire" },
  { cle: "energie", nom: "Moins d'énergie" },
];
const CONTEXTES = [1024, 2048, 4096, 8192, 16384, 32768];

type Manuel = { format?: string; contexte?: number; type_kv?: string; micro_lot?: number; threads?: number; couches_gpu?: number; flash?: boolean };

export function Executer() {
  useLangue();
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);
  const [selection, setSelection] = useState<any[]>([]);
  const depot = params.get("depot") ?? "";
  const appareilId = params.get("appareil") ?? "";
  const [objectif, setObjectif] = useState(params.get("objectif") ?? "equilibre");
  const [contexte, setContexte] = useState(4096);
  const [manuel, setManuel] = useState<Manuel>({});
  const [res, setRes] = useState<any>(null);
  const [charge, setCharge] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [tachePrep, setTachePrep] = useState<string | null>(null);
  const demande = useRef(0);

  useEffect(() => {
    api<any[]>("/api/catalogue/selection").then(setSelection).catch(() => {});
  }, []);

  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");
  const a = appareils[appareilId];
  const depots = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of stock.filter(estLLM)) m.set(s.depot, s.depot.split("/")[1].replace(/-GGUF$/i, ""));
    for (const s of selection) if (!m.has(s.depot)) m.set(s.depot, s.nom);
    if (depot && !m.has(depot)) m.set(depot, depot.split("/")[1] ?? depot);
    return [...m.entries()];
  }, [stock, selection, depot]);

  const choisir = (cle: "depot" | "appareil", v: string) => {
    const u = new URLSearchParams(params);
    u.set(cle, v);
    setManuel({});
    naviguer(`/modeles/optimiser?${u}`, true);
  };

  useEffect(() => {
    if (!depot || !appareilId) return;
    const n = ++demande.current;
    setCharge(true);
    setErreur(null);
    const imposer: any = {};
    if (manuel.format) imposer.format = manuel.format;
    if (manuel.type_kv) imposer.type_kv = manuel.type_kv;
    if (manuel.micro_lot) imposer.micro_lot = manuel.micro_lot;
    if (manuel.contexte) imposer.contexte = manuel.contexte;
    const minuterie = setTimeout(() => {
      api<any[]>("/api/optimiser", { corps: { depot, appareil: appareilId, objectif, contexte, imposer } })
        .then((r) => n === demande.current && setRes(r[0] ?? null))
        .catch((e) => n === demande.current && (setErreur(e.message), setRes(null)))
        .finally(() => n === demande.current && setCharge(false));
    }, 180);
    return () => clearTimeout(minuterie);
  }, [depot, appareilId, objectif, contexte, manuel.format, manuel.type_kv, manuel.micro_lot, manuel.contexte]);

  const p = res?.proposition;
  const reglages = p
    ? {
        objectif,
        contexte: p.contexte,
        type_k: p.type_k,
        type_v: p.type_v,
        couches_gpu: manuel.couches_gpu ?? p.couches_gpu,
        threads: manuel.threads ?? p.threads,
        micro_lot: p.micro_lot,
        flash: manuel.flash ?? p.flash,
      }
    : null;
  const idModele = p ? `${depot}:${p.format}` : "";
  const dansStock = stock.some((m) => m.id === idModele);
  const prep = tachePrep ? taches[tachePrep] : null;
  const modifie = Object.keys(manuel).length > 0;
  // décodage spéculatif : brouillon publié avec le modèle ou petit modèle de sa famille dans le stock
  const [speculatif, setSpeculatif] = useState(false);
  const [brouillon, setBrouillon] = useState<any>(null);
  useEffect(() => {
    setSpeculatif(false);
    setBrouillon(null);
    if (!dansStock) return;
    let actuel = true;
    api<any>(`/api/stock/brouillon?modele=${encodeURIComponent(idModele)}`).then((r) => actuel && setBrouillon(r), () => actuel && setBrouillon({ etat: "aucun" }));
    return () => { actuel = false; };
  }, [idModele, dansStock]);
  async function basculerSpeculatif(v: boolean) {
    setSpeculatif(v);
    if (v && brouillon?.etat === "a_telecharger") {
      try { await api("/api/stock/brouillon", { corps: { modele: idModele } }); }
      catch (e: any) { toast(e.message, "erreur"); setSpeculatif(false); }
    }
  }

  // quand la préparation (téléchargement / fabrication) se termine, on lance la discussion
  useEffect(() => {
    if (prep?.etat === "termine") {
      setTachePrep(null);
      lancerDiscussion();
    } else if (prep?.etat === "erreur") {
      toast(prep.message ?? t("Erreur"), "erreur");
      setTachePrep(null);
    }
  }, [prep?.etat]);

  async function lancerDiscussion() {
    if (!reglages) return;
    try {
      const d = await api("/api/discussions", { corps: { appareil: appareilId, modele: idModele, reglages: speculatif ? { ...reglages, speculatif: true } : reglages } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function demarrer() {
    if (dansStock) return lancerDiscussion();
    try {
      const r = await api("/api/stock/preparer", { corps: { depot, format: p.format } });
      if (r.tache) setTachePrep(r.tache);
      else lancerDiscussion();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const version = p?.version;
  const commande = p ? `llama-server -m ${p.format}.gguf -c ${p.contexte} -ctk ${p.type_k} -ctv ${p.type_v} -ub ${p.micro_lot} -t ${reglages!.threads} -ngl ${reglages!.couches_gpu} -fa ${reglages!.flash ? "on" : "auto"}${speculatif ? ` -md <brouillon>.gguf --spec-draft-n-max ${brouillon?.moe ? 4 : 12}` : ""}` : "";

  const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
  const ic = { size: 20, strokeWidth: 1.6 };

  return (
    <>
      <Barre
        fil={
          <>
            <a href="/modeles" onClick={(e) => lien(e, "/modeles")}>
              {t("Modèles")}
            </a>
            <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
          </>
        }
        titre={t("Régler")}
      />
      <div className="page">
        <div className="contenu">
          <Groupe>
            <Rangee
              icone={<Boxes {...ic} />}
              titre={t("Modèle")}
              description={fr("Un modèle du stock du PC ou de la sélection pour les edges", "A model from the PC stock or the edge selection")}
              droite={
                <select className="champ" value={depot} onChange={(e) => choisir("depot", e.target.value)} style={{ width: 280 }}>
                  <option value="" disabled>
                    {t("Choisissez un modèle")}
                  </option>
                  {depots.map(([d, n]) => (
                    <option key={d} value={d}>
                      {n} — {d.split("/")[0]}
                    </option>
                  ))}
                </select>
              }
            />
            <Rangee
              icone={<Cpu {...ic} />}
              titre={t("Appareil")}
              description={fr("L'edge qui fera tourner le modèle", "The edge that will run the model")}
              droite={
                <select className="champ" value={appareilId} onChange={(e) => choisir("appareil", e.target.value)} style={{ width: 280 }}>
                  <option value="" disabled>
                    {t("Choisissez un appareil")}
                  </option>
                  {approuves.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nom} · {x.fiche.nom_carte}
                      {x.en_ligne ? "" : ` (${t("Hors connexion").toLowerCase()})`}
                    </option>
                  ))}
                </select>
              }
            />
            <Rangee
              icone={<Ruler {...ic} />}
              titre={t("Contexte")}
              description={fr("Combien de tokens le modèle garde en mémoire (prompt, historique et réponse)", "How many tokens the model keeps in memory (prompt, history and answer)")}
              droite={
                <select className="champ" value={manuel.contexte ?? contexte} onChange={(e) => (setContexte(+e.target.value), setManuel({ ...manuel, contexte: undefined }))} style={{ width: 150 }}>
                  {CONTEXTES.map((c) => (
                    <option key={c} value={c}>
                      {entier(c)} tokens
                    </option>
                  ))}
                </select>
              }
            />
          </Groupe>

          {(!depot || !appareilId) && (
            <div className="info-bloc" style={{ marginTop: 20, display: "flex", gap: 10, alignItems: "flex-start" }}>
              <Lightbulb size={16} style={{ flex: "none", marginTop: 2, color: "var(--el-accent)" }} />
              <span>
                {fr(
                  "Choisissez un modèle et un appareil : EdgesLab lit le matériel et la mémoire libre de l'appareil, puis propose la meilleure combinaison de réglages pour votre objectif. Vous pouvez tout modifier.",
                  "Choose a model and a device: EdgesLab reads the device's hardware and free memory, then proposes the best combination of settings for your goal. You can change everything.",
                )}
              </span>
            </div>
          )}

          {depot && appareilId && (
            <>
              <section className="proposition">
                <div className="proposition-tete">
                  <Sparkles size={18} style={{ color: "var(--el-accent)" }} />
                  <h2>{t("Proposition d'EdgesLab")}</h2>
                  {modifie && <span className="etiquette accent">{t("Modifié")}</span>}
                  <span className="segmente" role="group" aria-label={t("Objectif")} style={{ marginLeft: "auto" }}>
                    {OBJECTIFS.map((o) => (
                      <button key={o.cle} aria-pressed={objectif === o.cle} onClick={() => setObjectif(o.cle)}>
                        {t(o.nom)}
                      </button>
                    ))}
                  </span>
                </div>
                {erreur && <div className="erreur-bloc">{erreur}</div>}
                {!res && !erreur && <Squelette h={120} />}
                {res && a && (
                  <>
                    <div className="proposition-appareil">
                      <MiniEcran a={a} />
                      <div style={{ minWidth: 0 }}>
                        <div className="gras" style={{ fontSize: 15 }}>{a.nom}</div>
                        <div className="tres-faible petit">
                          {a.fiche.nom_carte} · {a.acceleration === "cpu" ? "CPU" : a.acceleration.toUpperCase()} · {t("Libre")} <span className="num">{octets(res.budget.disponible)}</span>
                        </div>
                      </div>
                      <span style={{ marginLeft: "auto", opacity: charge ? 0.5 : 1, transition: "opacity .2s" }}>{p ? <Verdict v={p.verdict} /> : <Verdict v="trop_gros" />}</span>
                    </div>
                    <BarreMemoire estimation={p?.estimation ?? null} totale={res.budget.totale} disponible={res.budget.disponible} utilisable={res.budget.utilisable} taille="epaisse" />
                    {p && (
                      <div className="proposition-chiffres">
                        <div className="chiffre">
                          <MemoryStick {...ic} />
                          <span className="chiffre-val num">≈ {octets(p.estimation.total)}</span>
                          <span className="chiffre-nom">
                            {t("Mémoire estimée")} · {t("Libre")} {octets(Math.max(0, res.budget.utilisable - p.estimation.total))}
                          </span>
                        </div>
                        <div className="chiffre">
                          <Gauge {...ic} />
                          <span className="chiffre-val num">{p.vitesse_estimee ? `≈ ${nombre(p.vitesse_estimee, 1)} tok/s` : "–"}</span>
                          <span className="chiffre-nom">{p.vitesse_estimee ? t("Vitesse estimée") : fr("vitesse à mesurer", "speed to measure")}</span>
                        </div>
                        <div className="chiffre">
                          <Scale {...ic} />
                          <span className="chiffre-val num">{p.perte_ppl != null ? `+${nombre(p.perte_ppl, 3)}` : "–"}</span>
                          <span className="chiffre-nom">{t("Perte de qualité")} · {p.source_perte === "mesuree" ? t("Qualité mesurée sur le PC") : fr("ppl, réf. llama.cpp", "ppl, llama.cpp ref.")}</span>
                        </div>
                      </div>
                    )}
                    {p && (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        {prep ? (
                          <div style={{ display: "grid", gap: 6, minWidth: 260 }}>
                            <span className="petit faible">
                              {prep.type === "quantification" ? t("Fabriquer") : t("Télécharger sur le PC")} · <span className="num">{Math.round(prep.progression * 100)} %</span>
                            </span>
                            <span className="progres">
                              <span style={{ width: `${Math.max(3, prep.progression * 100)}%` }} />
                            </span>
                          </div>
                        ) : (
                          <button className="btn principal" onClick={demarrer} disabled={p.verdict === "trop_gros" || !a.en_ligne}>
                            <MessageSquare size={15} />
                            {dansStock
                              ? t("Lancer la discussion")
                              : version?.source === "fabriquer"
                                ? `${t("Fabriquer")} ${p.format} · ${t("Lancer la discussion").toLowerCase()}`
                                : `${t("Télécharger puis lancer")} · ${octets(version?.taille_octets)}`}
                          </button>
                        )}
                        {dansStock && (
                          <a className="btn" href={`/tests?appareil=${appareilId}&modele=${encodeURIComponent(idModele)}`} onClick={(e) => lien(e, `/tests?appareil=${appareilId}&modele=${encodeURIComponent(idModele)}`)}>
                            <FlaskConical size={15} /> {t("Lancer un test")}
                          </a>
                        )}
                        {modifie && (
                          <button className="btn fantome" onClick={() => setManuel({})}>
                            <RotateCcw size={14} /> {t("Revenir à la proposition")}
                          </button>
                        )}
                        {!a.en_ligne && <span className="petit tres-faible">{t("Hors connexion")}</span>}
                      </div>
                    )}
                  </>
                )}
              </section>

              {res && a && (
                <Groupe titre={fr("Plusieurs appareils", "Several devices")}>
                  <Repartition
                    depot={depot}
                    principal={a}
                    formats={(res.options ?? []).map((o: any) => o.format)}
                    format={p?.format}
                    contexte={p?.contexte ?? contexte}
                    typeKv={p?.type_k}
                    objectif={objectif}
                  />
                </Groupe>
              )}

              {p && reglages && res && a && (
                <Groupe titre={t("Réglages")}>
                  <Reglage icone={<Layers {...ic} />} titre={t("Quantification")} desc={fr("Précision des poids : moins de bits, moins de mémoire, un peu moins de qualité", "Weight precision: fewer bits, less memory, slightly lower quality")} modifie={!!manuel.format}>
                    <select className="champ" value={p.format} onChange={(e) => setManuel({ ...manuel, format: e.target.value })} style={{ width: 230 }}>
                      {res.options.map((o: any) => (
                        <option key={o.format} value={o.format}>
                          {o.format} · {octets(o.taille_octets)}
                          {o.source === "fabriquer" ? " *" : ""}
                          {o.verdict === "trop_gros" ? ` (${t("Trop gros").toLowerCase()})` : ""}
                        </option>
                      ))}
                    </select>
                  </Reglage>
                  <Reglage icone={<Ruler {...ic} />} titre={t("Contexte")} desc={fr("Taille de la fenêtre de tokens réservée", "Size of the reserved token window")} modifie={!!manuel.contexte}>
                    <select className="champ" value={p.contexte} onChange={(e) => setManuel({ ...manuel, contexte: +e.target.value })} style={{ width: 150 }}>
                      {[...new Set([...CONTEXTES, p.contexte])].sort((x, y) => x - y).map((c) => (
                        <option key={c} value={c}>
                          {entier(c)}
                        </option>
                      ))}
                    </select>
                  </Reglage>
                  <Reglage icone={<Database {...ic} />} titre={t("Cache KV")} desc={fr("Mémoire de la conversation : q8_0 la divise par deux", "Conversation memory: q8_0 halves it")} modifie={!!manuel.type_kv}>
                    <select className="champ" value={p.type_k} onChange={(e) => setManuel({ ...manuel, type_kv: e.target.value })} style={{ width: 150 }}>
                      <option value="f16">f16</option>
                      <option value="q8_0">q8_0</option>
                      <option value="q4_0">q4_0</option>
                    </select>
                  </Reglage>
                  <Reglage icone={<Rows3 {...ic} />} titre={t("Micro-lot")} desc={fr("Tokens traités d'un coup à la lecture du prompt", "Tokens processed at once when reading the prompt")} modifie={!!manuel.micro_lot}>
                    <select className="champ" value={p.micro_lot} onChange={(e) => setManuel({ ...manuel, micro_lot: +e.target.value })} style={{ width: 150 }}>
                      {[512, 256, 128].map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </Reglage>
                  <Reglage icone={<Workflow {...ic} />} titre={t("Threads")} desc={fr("Un par cœur physique : plus va souvent moins vite", "One per physical core: more is often slower")} modifie={manuel.threads != null}>
                    <input className="champ num" type="number" min={1} max={64} value={reglages.threads} onChange={(e) => setManuel({ ...manuel, threads: Math.max(1, +e.target.value) })} style={{ width: 110 }} />
                  </Reglage>
                  <Reglage
                    icone={<Zap {...ic} />}
                    titre={t("Couches sur le GPU")}
                    desc={a.acceleration === "cpu" ? fr("Pas de GPU utilisable sur cet appareil", "No usable GPU on this device") : fr("Couches du modèle confiées à la carte graphique", "Model layers handed to the graphics chip")}
                    modifie={manuel.couches_gpu != null}
                  >
                    <input
                      className="champ num"
                      type="number"
                      min={0}
                      max={999}
                      disabled={a.acceleration === "cpu"}
                      value={reglages.couches_gpu}
                      onChange={(e) => setManuel({ ...manuel, couches_gpu: Math.max(0, +e.target.value) })}
                      style={{ width: 110 }}
                    />
                  </Reglage>
                  <Reglage
                    icone={<Rabbit {...ic} />}
                    titre={fr("Décodage spéculatif", "Speculative decoding")}
                    desc={!dansStock ? fr("Proposé une fois le modèle dans le stock du PC", "Offered once the model is in the PC stock")
                      : !brouillon ? fr("Recherche du brouillon…", "Looking for a draft…")
                      : brouillon.etat === "aucun" ? fr("Aucun brouillon : ni publié avec ce modèle, ni petit modèle de sa famille dans le stock", "No draft: none published, no small model of its family in stock")
                      : [brouillon.etat === "famille" ? `${fr("Brouillon", "Draft")} ${brouillon.brouillon?.nom} (${octets(brouillon.brouillon?.taille_octets ?? 0)})` : `${fr("Brouillon", "Draft")} ${octets(brouillon.brouillon?.taille_octets ?? 0)}`,
                         brouillon.gain ? `${fr("jusqu'à", "up to")} ×${nombre(brouillon.gain, 1)}` : fr("gain mesuré à la première réponse", "gain measured on the first answer"),
                         fr("retiré seul s'il ralentit", "removed if it slows down")].join(" · ")}
                    modifie={speculatif}
                  >
                    <button type="button" role="switch" aria-checked={speculatif} disabled={!brouillon || brouillon.etat === "aucun"} onClick={() => basculerSpeculatif(!speculatif)}
                      className={`relative h-[20px] w-9 shrink-0 rounded-full transition-colors disabled:opacity-40 ${speculatif ? "bg-foreground" : "bg-foreground/15"}`}>
                      <span className={`absolute top-[3px] size-3.5 rounded-full bg-background transition-transform ${speculatif ? "translate-x-[19px]" : "translate-x-[3px]"}`} />
                    </button>
                  </Reglage>
                </Groupe>
              )}

              <Groupe titre={fr("Détails", "Details")}>
                <Depliable icone={<Lightbulb {...ic} />} titre={t("Pourquoi ces réglages")} description={fr("Les raisons de la proposition", "The reasons behind the proposal")} ouvert>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 8, fontSize: 13.5, color: "var(--ink-2)" }}>
                    {(res?.raisons ?? []).map((r: any, i: number) => (
                      <li key={i}>{raison(r.code, r.params)}</li>
                    ))}
                  </ul>
                  {!res && <Squelette h={60} />}
                </Depliable>
                {res && (
                  <Depliable icone={<ListOrdered {...ic} />} titre={t("Toutes les versions sur cet appareil")} description={`${res.options.length} ${fr("versions comparées", "versions compared")}`}>
                    <table className="donnees">
                      <thead>
                        <tr>
                          <th>{t("Format")}</th>
                          <th className="d">{t("Mémoire")}</th>
                          <th className="d">tok/s</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {res.options.map((o: any) => (
                          <tr key={o.format} className="cliquable" aria-selected={p?.format === o.format} onClick={() => setManuel({ ...manuel, format: o.format })}>
                            <td>
                              <span className="num">{o.format}</span>
                              {o.source === "fabriquer" && <span className="tres-faible petit"> · {t("À fabriquer sur le PC").toLowerCase()}</span>}
                            </td>
                            <td className="num d">≈ {octets(o.total)}</td>
                            <td className="num d faible">{o.vitesse ? `≈ ${nombre(o.vitesse, 1)}` : "–"}</td>
                            <td className="d">
                              <Verdict v={o.verdict} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </Depliable>
                )}
                {p && (
                  <Depliable icone={<Terminal {...ic} />} titre={t("Ligne de commande")} description="llama-server">
                    <div className="code-bloc">{commande}</div>
                  </Depliable>
                )}
              </Groupe>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// un réglage : rangée avec son explication, contrôle à droite, point d'accent si modifié
function Reglage({ icone, titre, desc, modifie, children }: { icone: React.ReactNode; titre: string; desc: string; modifie: boolean; children: React.ReactNode }) {
  return (
    <Rangee
      icone={icone}
      titre={
        <>
          {titre}
          {modifie && <span className="point-modifie" title={t("Modifié")} />}
        </>
      }
      description={desc}
      droite={children}
    />
  );
}
