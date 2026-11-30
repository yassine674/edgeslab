import { ArrowLeft, Download, ExternalLink, Heart, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, rechargerStock, toast, useEtat, type Appareil } from "../api";
import { Barre, MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { BarreCouple, BarreMemoire } from "../components/graphiques";
import { langueActuelle, raison, t, useLangue } from "../i18n";
import { compact, depuis, entier, lien, naviguer, nombre, octets, parametres, useRoute } from "../outils";

const CATS = [
  { cle: "", nom: "Tous" },
  { cle: "texte", nom: "Texte" },
  { cle: "image", nom: "Image" },
  { cle: "embeddings", nom: "Embeddings" },
];

function nomCategorie(c: string | null | undefined) {
  return c === "image" ? t("Image") : c === "embeddings" ? t("Embeddings") : t("Texte");
}

export function Modeles() {
  const { parties, params } = useRoute();
  if (parties[1] === "fiche" && params.get("depot")) return <Fiche depot={params.get("depot")!} />;
  return <Catalogue />;
}

function Catalogue() {
  useLangue();
  const { params } = useRoute();
  const cat = params.get("categorie") ?? "";
  const [q, setQ] = useState(params.get("q") ?? "");
  const [tri, setTri] = useState("downloads");
  const [selection, setSelection] = useState<any[] | null>(null);
  const [compat, setCompat] = useState<Record<string, Record<string, any>>>({});
  const [resultats, setResultats] = useState<any[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const appareils = useEtat((e) => e.appareils);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve");

  useEffect(() => {
    api<any[]>("/api/catalogue/selection").then(setSelection).catch(() => setSelection([]));
  }, []);
  const cleAppareils = approuves.map((a) => `${a.id}:${a.en_ligne}`).join(",");
  useEffect(() => {
    api("/api/catalogue/compatibilite").then(setCompat).catch(() => {});
  }, [cleAppareils]);

  useEffect(() => {
    setErreur(null);
    if (!q.trim() && !cat) {
      setResultats(null);
      return;
    }
    setResultats(null);
    const minuterie = setTimeout(() => {
      const u = new URLSearchParams({ q: q.trim(), tri });
      if (cat) u.set("categorie", cat);
      api<any[]>(`/api/catalogue/recherche?${u}`)
        .then(setResultats)
        .catch((e) => {
          setErreur(e.message);
          setResultats([]);
        });
    }, 280);
    return () => clearTimeout(minuterie);
  }, [q, cat, tri]);

  const visibles = (selection ?? []).filter(
    (s) => (!cat || s.categorie === cat) && (!q.trim() || `${s.nom} ${s.depot}`.toLowerCase().includes(q.trim().toLowerCase())),
  );

  const changerCat = (c: string) => {
    const u = new URLSearchParams(params);
    if (c) u.set("categorie", c);
    else u.delete("categorie");
    naviguer(`/modeles${u.toString() ? `?${u}` : ""}`, true);
  };

  return (
    <>
      <Barre titre={t("Modèles")} />
      <div className="page">
        <div className="contenu large">
          <div className="grille-page" style={{ ["--cols" as any]: "minmax(0, 1fr) auto", ["--gap" as any]: "12px", alignItems: "center" }}>
            <div className="recherche">
              <Search size={16} />
              <input className="champ" placeholder={t("Chercher un modèle sur Hugging Face")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("Chercher un modèle sur Hugging Face")} />
            </div>
            <div className="segmente" role="group" aria-label="catégorie">
              {CATS.map((c) => (
                <button key={c.cle} aria-pressed={cat === c.cle} onClick={() => changerCat(c.cle)}>
                  {t(c.nom)}
                </button>
              ))}
            </div>
          </div>

          <div className="section">
            <div className="section-tete">
              <h2>{t("Recommandés pour les edges")}</h2>
              <span className="aide">{t("Choisis pour bien tourner sur de petits appareils, tailles relevées sur Hugging Face.")}</span>
            </div>
            <div className="cadre">
              <table className="donnees">
                <thead>
                  <tr>
                    <th>{t("Modèle")}</th>
                    <th className="secondaire">{t("Paramètres")}</th>
                    <th className="secondaire">{t("Contexte")}</th>
                    <th className="secondaire">{t("Taille")}</th>
                    {approuves.map((a) => (
                      <th key={a.id}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <MarqueAppareil a={a} petite /> {a.nom}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {selection === null &&
                    [0, 1, 2, 3].map((i) => (
                      <tr key={i}>
                        <td colSpan={4 + approuves.length}>
                          <Squelette h={18} />
                        </td>
                      </tr>
                    ))}
                  {visibles.map((s) => {
                    const tailles = s.versions.map((v: any) => v.taille_octets);
                    const url = `/modeles/fiche?depot=${encodeURIComponent(s.depot)}`;
                    return (
                      <tr key={s.depot} className="cliquable" onClick={() => naviguer(url)}>
                        <td style={{ maxWidth: 420 }}>
                          <a href={url} onClick={(e) => lien(e, url)} style={{ color: "var(--ink)", fontWeight: 560 }}>
                            {s.nom}
                          </a>
                          <span className="etiquette" style={{ marginLeft: 8 }}>{nomCategorie(s.categorie)}</span>
                          <div className="tres-faible petit secondaire" style={{ marginTop: 2 }}>{s.description?.[langueActuelle()]}</div>
                        </td>
                        <td className="num secondaire">{parametres(s.nb_param)}</td>
                        <td className="num secondaire">{s.contexte_max ? compact(s.contexte_max) : "–"}</td>
                        <td className="num faible secondaire" style={{ whiteSpace: "nowrap" }}>
                          {Math.min(...tailles) === Math.max(...tailles) ? octets(tailles[0]) : `${octets(Math.min(...tailles))} – ${octets(Math.max(...tailles))}`}
                        </td>
                        {approuves.map((a) => {
                          const c = compat[s.depot]?.[a.id];
                          return (
                            <td key={a.id}>
                              {c ? (
                                <span style={{ display: "grid", gap: 6, minWidth: 120 }}>
                                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                                    <Verdict v={c.verdict} />
                                    {c.format && <span className="num tres-faible petit">{c.format}{c.total ? ` · ≈ ${octets(c.total)}` : ""}</span>}
                                  </span>
                                  {a.mesure && c.total ? (
                                    <BarreCouple totale={a.mesure.ram_totale} systeme={a.mesure.ram_utilisee} modele={c.total} limite={a.mesure.ram_totale} verdict={c.verdict} />
                                  ) : null}
                                </span>
                              ) : (
                                <span className="tres-faible">–</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {selection !== null && visibles.length === 0 && (
                    <tr>
                      <td colSpan={4 + approuves.length} className="tres-faible">
                        {t("Rien à afficher.")}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {(q.trim() || cat) && (
            <div className="section">
              <div className="section-tete">
                <h2>{t("Résultats Hugging Face")}</h2>
                <div className="segmente droite" role="group">
                  {[
                    ["downloads", "Populaires"],
                    ["likes", "Les plus aimés"],
                    ["lastModified", "Récents"],
                  ].map(([c, n]) => (
                    <button key={c} aria-pressed={tri === c} onClick={() => setTri(c)}>
                      {t(n)}
                    </button>
                  ))}
                </div>
              </div>
              {erreur && <div className="erreur-bloc">{t("Recherche impossible : ")}{erreur}</div>}
              <div className="cadre liste">
                {resultats === null &&
                  [0, 1, 2].map((i) => (
                    <div key={i} className="ligne">
                      <Squelette h={18} />
                    </div>
                  ))}
                {resultats?.map((r) => {
                  const url = `/modeles/fiche?depot=${encodeURIComponent(r.depot)}`;
                  return (
                    <a key={r.depot} className="ligne" href={url} onClick={(e) => lien(e, url)} style={{ gridTemplateColumns: "minmax(0,1fr) 110px 90px 130px 90px" }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          <span className="tres-faible">{r.auteur}/</span>
                          {r.depot.split("/")[1]}
                        </div>
                        {r.base && <div className="tres-faible petit" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t("Modèle de base")} : {r.base}</div>}
                      </div>
                      <span className="etiquette" style={{ justifySelf: "start" }}>{nomCategorie(r.categorie)}</span>
                      <span className="num faible petit" title={t("Téléchargements")}>
                        <Download size={12} /> {compact(r.telechargements)}
                      </span>
                      <span className="num faible petit">
                        <Heart size={12} /> {compact(r.likes)}
                      </span>
                      <span className="tres-faible petit">{r.modifie ? depuis(Date.parse(r.modifie) / 1000) : ""}</span>
                    </a>
                  );
                })}
                {resultats?.length === 0 && !erreur && <p className="tres-faible" style={{ padding: 16 }}>{t("Rien à afficher.")}</p>}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Fiche({ depot }: { depot: string }) {
  useLangue();
  const [fiche, setFiche] = useState<any>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [props, setProps] = useState<any[] | null>(null);
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);

  useEffect(() => {
    setFiche(null);
    setErreur(null);
    api(`/api/catalogue/fiche?depot=${encodeURIComponent(depot)}`).then(setFiche).catch((e) => setErreur(e.message));
    api<any[]>("/api/optimiser", { corps: { depot, objectif: "equilibre", contexte: 4096 } }).then(setProps).catch(() => setProps([]));
  }, [depot]);

  const enStock = useMemo(() => new Set(stock.filter((m) => m.depot === depot).map((m) => m.format)), [stock, depot]);
  const telechargements = Object.values(taches).filter((x) => x.type === "telechargement" && x.etat === "en_cours" && x.parametres?.depot === depot);

  const telecharger = async (format: string) => {
    try {
      await api("/api/stock/telecharger", { corps: { depot, format } });
      toast(`${format} : ${t("Télécharger sur le PC")}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  };
  useEffect(() => {
    rechargerStock();
  }, []);

  const nom = depot.split("/")[1]?.replace(/-GGUF$/i, "") ?? depot;
  return (
    <>
      <Barre
        fil={
          <a href="/modeles" onClick={(e) => lien(e, "/modeles")} className="btn fantome petit">
            <ArrowLeft size={14} /> {t("Modèles")}
          </a>
        }
        titre={nom}
        actions={
          <a className="btn petit fantome" href={`https://huggingface.co/${depot}`} target="_blank" rel="noreferrer">
            Hugging Face <ExternalLink size={13} />
          </a>
        }
      />
      <div className="page">
        <div className="contenu large">
          {erreur && <div className="erreur-bloc">{erreur}</div>}
          {!fiche && !erreur && (
            <div style={{ display: "grid", gap: 12 }}>
              <Squelette h={28} l={320} />
              <Squelette h={16} l={520} />
              <Squelette h={220} />
            </div>
          )}
          {fiche && (
            <>
              <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
                <div>
                  <h2 className="titre-page">{nom}</h2>
                  <p className="sous-titre">
                    {fiche.auteur} · {nomCategorie(fiche.categorie)}
                    {fiche.vision ? ` · ${t("Image")}` : ""} · {parametres(fiche.architecture?.nb_param)} {t("paramètres")} · {t("contexte")}{" "}
                    <span className="num">{entier(fiche.architecture?.context_max)}</span> tokens
                  </p>
                </div>
              </div>
              <dl className="grille-faits trois" style={{ marginTop: 18 }}>
                <div className="fait"><dt>{t("Modèle de base")}</dt><dd>{fiche.base ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Licence")}</dt><dd>{fiche.licence ?? "–"}</dd></div>
                <div className="fait"><dt>Architecture</dt><dd className="num">{fiche.architecture?.architecture ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Couches")}</dt><dd className="num">{fiche.architecture?.num_layers ?? "–"}</dd></div>
                <div className="fait"><dt>Têtes KV / dim.</dt><dd className="num">{fiche.architecture?.num_kv_heads ?? "–"} × {fiche.architecture?.head_dim ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Téléchargements")}</dt><dd className="num">{compact(fiche.telechargements)}</dd></div>
              </dl>

              <div className="grille-page" style={{ ["--cols" as any]: "minmax(0, 1.25fr) minmax(320px, 1fr)", marginTop: 28 }}>
                <section>
                  <div className="section-tete">
                    <h2>{t("Versions")}</h2>
                    <span className="aide">{t("Le PC télécharge le modèle une seule fois, puis l'envoie aux appareils.")}</span>
                  </div>
                  <div className="cadre">
                    <table className="donnees">
                      <thead>
                        <tr>
                          <th>{t("Format")}</th>
                          <th className="d secondaire">{t("Taille")}</th>
                          <th className="d secondaire">{t("Bits/poids")}</th>
                          <th className="d secondaire">{t("Perte de qualité")}</th>
                          {(props ?? []).map((p) => (
                            <th key={p.appareil}>{appareils[p.appareil]?.nom}</th>
                          ))}
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {fiche.versions.map((v: any) => {
                          const enCours = telechargements.find((x) => x.parametres?.format === v.format);
                          return (
                            <tr key={v.format}>
                              <td className="num gras">{v.format}</td>
                              <td className="num d secondaire">{octets(v.taille_octets)}</td>
                              <td className="num d faible secondaire">{fiche.architecture?.nb_param ? nombre((v.taille_octets * 8) / fiche.architecture.nb_param, 2) : "–"}</td>
                              <td className="num d faible secondaire">{perteVersion(props, v.format)}</td>
                              {(props ?? []).map((p) => {
                                const o = p.options.find((x: any) => x.format === v.format);
                                return <td key={p.appareil}>{o ? <Verdict v={o.verdict} /> : "–"}</td>;
                              })}
                              <td className="d">
                                {enStock.has(v.format) ? (
                                  <span className="etiquette ok">{t("Dans le stock du PC")}</span>
                                ) : enCours ? (
                                  <span className="num petit faible">{Math.round(enCours.progression * 100)} %</span>
                                ) : (
                                  <button className="btn petit" onClick={() => telecharger(v.format)} title={t("Télécharger sur le PC")}>
                                    <Download size={13} /> {octets(v.taille_octets)}
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="section">
                    <div className="section-tete">
                      <h2>{t("Description")}</h2>
                      {fiche.description?.source && fiche.description.source !== depot && <span className="aide">{t("Fiche du modèle d'origine")} : {fiche.description.source}</span>}
                    </div>
                    {fiche.description ? (
                      <div className="markdown">
                        <Markdown remarkPlugins={[remarkGfm]}>{fiche.description.texte}</Markdown>
                      </div>
                    ) : (
                      <p className="tres-faible">{t("Aucune description disponible.")}</p>
                    )}
                  </div>
                </section>

                <aside style={{ position: "sticky", top: 0 }}>
                  <div className="section-tete">
                    <h2>{t("Sur vos appareils")}</h2>
                  </div>
                  <div style={{ display: "grid", gap: 12 }}>
                    {props === null && <Squelette h={140} />}
                    {props?.length === 0 && <div className="vide">{t("Aucun appareil approuvé.")}</div>}
                    {props?.map((p) => (
                      <PropositionAppareil key={p.appareil} p={p} a={appareils[p.appareil]} depot={depot} />
                    ))}
                  </div>
                </aside>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function perteVersion(props: any[] | null, format: string) {
  const o = props?.[0]?.options.find((x: any) => x.format === format);
  if (!o || o.perte_ppl == null) return "–";
  return `+${nombre(o.perte_ppl, 3)}`;
}

function PropositionAppareil({ p, a, depot }: { p: any; a: Appareil | undefined; depot: string }) {
  if (!a) return null;
  const pr = p.proposition;
  const m = a.mesure;
  const url = `/executer?depot=${encodeURIComponent(depot)}&appareil=${a.id}`;
  return (
    <div className="cadre">
      <div className="cadre-tete">
        <MarqueAppareil a={a} petite />
        <span>{a.nom}</span>
        <span className="tres-faible petit" style={{ fontWeight: 400 }}>{a.fiche.nom_carte}</span>
        <span style={{ marginLeft: "auto" }}>{pr ? <Verdict v={pr.verdict} /> : <Verdict v="trop_gros" />}</span>
      </div>
      <div className="cadre-corps" style={{ display: "grid", gap: 12 }}>
        <BarreMemoire
          estimation={pr?.estimation ?? null}
          totale={p.budget.totale}
          disponible={m?.ram_disponible ?? p.budget.disponible}
          utilisable={p.budget.utilisable}
          taille="normale"
          legende={false}
        />
        {pr ? (
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 13 }}>
            <span>
              <span className="tres-faible">{t("Format")} </span>
              <span className="num">{pr.format}</span>
            </span>
            <span>
              <span className="tres-faible">{t("Mémoire estimée")} </span>
              <span className="num">≈ {octets(pr.estimation.total)}</span>
            </span>
            <span>
              <span className="tres-faible">{t("Vitesse estimée")} </span>
              <span className="num">{pr.vitesse_estimee ? `≈ ${nombre(pr.vitesse_estimee, 1)} tokens/s` : "–"}</span>
            </span>
          </div>
        ) : (
          <p className="petit faible">{raison("rien_ne_tient")}</p>
        )}
        <a className={`btn ${pr ? "principal" : ""}`} href={url} onClick={(e) => lien(e, url)}>
          {t("Exécuter")} {pr ? `${pr.format} ` : ""}
          {t("pour")} {a.nom}
        </a>
      </div>
    </div>
  );
}
