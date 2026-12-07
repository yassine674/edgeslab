import { ChevronRight, Download, ExternalLink, Heart, Search } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, rechargerStock, toast, useEtat, type Appareil } from "../api";
import { Barre, MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { BarreMemoire } from "../components/graphiques";
import { AssistantCatalogue, type SortieAssistant } from "../components/AssistantCatalogue";
import { langueActuelle, raison, t, useLangue } from "../i18n";
import { Choisir } from "./Choisir";
import { Executer } from "./Executer";
import { MesModeles } from "./MesModeles";
import { compact, depuis, entier, lien, naviguer, nombre, octets, parametres, useRoute } from "../outils";

const CATS = [
  { cle: "", nom: "Tous" },
  { cle: "texte", nom: "Texte" },
  { cle: "image", nom: "Image" },
  { cle: "embeddings", nom: "Embeddings" },
];

// monogramme du modèle (famille : Qwen, Gemma, Llama...), couleur stable par famille
function LogoModele({ nom, grand = false }: { nom: string; grand?: boolean }) {
  const famille = (nom.match(/[A-Za-z]+/)?.[0] ?? nom).toLowerCase();
  let h = 0;
  for (const c of famille) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const lettres = famille.slice(0, 2);
  return (
    <span className={`logo-modele${grand ? " grand" : ""}`} style={{ ["--teinte" as any]: `var(--nav-${(h % 6) + 1})` }} aria-hidden="true">
      {lettres.charAt(0).toUpperCase() + lettres.charAt(1)}
    </span>
  );
}

function nomCategorie(c: string | null | undefined) {
  return c === "image" ? t("Image") : c === "embeddings" ? t("Embeddings") : t("Texte");
}

// Modèles : trois onglets (mes modèles, catalogue, choisir pour moi), la fiche d'un modèle, et
// l'optimisation d'un modèle pour un appareil (réglages, puis « discuter avec ces réglages »)
export function Modeles() {
  const { parties, params } = useRoute();
  if (parties[1] === "fiche" && params.get("depot")) return <Fiche depot={params.get("depot")!} />;
  if (parties[1] === "optimiser") return <Executer />;
  if (parties[1] === "choisir")
    return (
      <CadreModeles actif="choisir">
        <Choisir />
      </CadreModeles>
    );
  if (parties[1] === "catalogue") return <Catalogue />;
  return (
    <CadreModeles actif="">
      <MesModeles />
    </CadreModeles>
  );
}

const ONGLETS = [
  { cle: "", nom: "Mes modèles" },
  { cle: "catalogue", nom: "Catalogue" },
  { cle: "choisir", nom: "Choisir pour moi" },
];

export function CadreModeles({ actif, children }: { actif: string; children: ReactNode }) {
  useLangue();
  return (
    <>
      <Barre titre={t("Modèles")} />
      <div className="page">
        <div className="contenu large">
          <nav className="onglets" aria-label={t("Modèles")}>
            {ONGLETS.map((o) => {
              const url = o.cle ? `/modeles/${o.cle}` : "/modeles";
              return (
                <a key={o.cle} href={url} aria-current={actif === o.cle ? "page" : undefined} onClick={(e) => lien(e, url)}>
                  {t(o.nom)}
                </a>
              );
            })}
          </nav>
          {children}
        </div>
      </div>
    </>
  );
}

function ResultatGuide({ guide }: { guide: SortieAssistant }) {
  const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
  const par = guide.guide.appareils?.[0];
  const reco: any[] = par?.recommandes ?? [];
  return (
    <div className="section">
      <div className="section-tete">
        <h2>{fr("Pour votre configuration", "For your setup")}</h2>
        <span className="aide">{par?.nom} · {octets(guide.ram)}{guide.complet ? "" : fr(" · recherche Hugging Face en cours…", " · searching Hugging Face…")}</span>
      </div>
      <div className="cartes-modeles">
        {reco.length === 0 && <p className="tres-faible">{fr("Rien ne tient avec ces critères.", "Nothing fits these criteria.")}</p>}
        {reco.map((r) => {
          const url = `/modeles/fiche?depot=${encodeURIComponent(r.depot)}`;
          return (
            <a key={r.depot} className="carte-modele" href={url} onClick={(e) => lien(e, url)}>
              <LogoModele nom={r.nom} />
              <span className="carte-modele-texte">
                <span className="carte-modele-nom">{r.nom}</span>
                <span className="carte-modele-sous num">{r.format} · ≈ {octets(r.memoire)}{r.vitesse ? ` · ≈ ${Math.round(r.vitesse)} tok/s` : ""}</span>
                <span className="carte-modele-desc">{(r.raisons ?? []).slice(0, 2).join(" · ")}</span>
              </span>
              <Verdict v={r.verdict} />
            </a>
          );
        })}
      </div>
    </div>
  );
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
  // fenêtre guidée : une fois par session à l'ouverture, ou à la demande
  const [assistant, setAssistant] = useState(() => sessionStorage.getItem("catalogue-guide") !== "vu");
  const [guide, setGuide] = useState<SortieAssistant | null>(null);
  const fermerAssistant = () => (sessionStorage.setItem("catalogue-guide", "vu"), setAssistant(false));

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
    naviguer(`/modeles/catalogue${u.toString() ? `?${u}` : ""}`, true);
  };

  return (
    <CadreModeles actif="catalogue">
          {assistant && <AssistantCatalogue onFermer={fermerAssistant} onFini={(s) => (setGuide(s), fermerAssistant())} />}
          <p style={{ margin: "0 0 12px" }}>
            <button className="btn petit" onClick={() => setAssistant(true)}>{t("Guide du catalogue")}</button>
          </p>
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

          {guide && <ResultatGuide guide={guide} />}

          <div className="section">
            <div className="section-tete">
              <h2>{t("Recommandés pour les edges")}</h2>
              <span className="aide">{t("Choisis pour bien tourner sur de petits appareils, tailles relevées sur Hugging Face.")}</span>
            </div>
            <div className="cartes-modeles">
              {selection === null && [0, 1, 2, 3, 4, 5].map((i) => <Squelette key={i} h={150} />)}
              {visibles.map((s) => {
                const tailles = s.versions.map((v: any) => v.taille_octets);
                const url = `/modeles/fiche?depot=${encodeURIComponent(s.depot)}`;
                return (
                  <a key={s.depot} className="carte-modele" href={url} onClick={(e) => lien(e, url)}>
                    <LogoModele nom={s.nom} />
                    <span className="carte-modele-texte">
                      <span className="carte-modele-nom">{s.nom}</span>
                      <span className="carte-modele-sous num">
                        {nomCategorie(s.categorie)} · {parametres(s.nb_param)} · {Math.min(...tailles) === Math.max(...tailles) ? octets(tailles[0]) : `${octets(Math.min(...tailles))} – ${octets(Math.max(...tailles))}`}
                      </span>
                      <span className="carte-modele-desc">{s.description?.[langueActuelle()]}</span>
                    </span>
                    {approuves.length > 0 && (
                      <span className="carte-modele-compat">
                        {approuves.map((a) => {
                          const c = compat[s.depot]?.[a.id];
                          return (
                            <span key={a.id} className="compat-puce" title={`${a.nom} : ${c?.format ?? "–"}${c?.total ? ` · ≈ ${octets(c.total)}` : ""}`}>
                              <MarqueAppareil a={a} petite />
                              <span className="compat-nom">{a.nom}</span>
                              {c ? <Verdict v={c.verdict} /> : <span className="tres-faible">–</span>}
                            </span>
                          );
                        })}
                      </span>
                    )}
                  </a>
                );
              })}
              {selection !== null && visibles.length === 0 && <p className="tres-faible">{t("Rien à afficher.")}</p>}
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
              <div className="cartes-modeles">
                {resultats === null && [0, 1, 2].map((i) => <Squelette key={i} h={110} />)}
                {resultats?.map((r) => {
                  const url = `/modeles/fiche?depot=${encodeURIComponent(r.depot)}`;
                  return (
                    <a key={r.depot} className="carte-modele" href={url} onClick={(e) => lien(e, url)}>
                      <LogoModele nom={r.depot.split("/")[1] ?? r.depot} />
                      <span className="carte-modele-texte">
                        <span className="carte-modele-nom">{r.depot.split("/")[1]}</span>
                        <span className="carte-modele-sous">
                          {r.auteur} · {nomCategorie(r.categorie)}
                        </span>
                        {r.base && <span className="carte-modele-desc">{t("Modèle de base")} : {r.base}</span>}
                      </span>
                      <span className="carte-modele-compat num tres-faible petit" style={{ gap: 14 }}>
                        <span title={t("Téléchargements")}>
                          <Download size={12} /> {compact(r.telechargements)}
                        </span>
                        <span>
                          <Heart size={12} /> {compact(r.likes)}
                        </span>
                        <span>{r.modifie ? depuis(Date.parse(r.modifie) / 1000) : ""}</span>
                      </span>
                    </a>
                  );
                })}
                {resultats?.length === 0 && !erreur && <p className="tres-faible">{t("Rien à afficher.")}</p>}
              </div>
            </div>
          )}
    </CadreModeles>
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
          <>
            <a href="/modeles" onClick={(e) => lien(e, "/modeles")}>
              {t("Modèles")}
            </a>
            <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
          </>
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
              <div style={{ display: "flex", gap: 20, alignItems: "center", flexWrap: "wrap" }}>
                <LogoModele nom={nom} grand />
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
                    {props?.length === 0 && <div className="vide">{t("Aucun appareil pour l'instant.")}</div>}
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
  const url = `/modeles/optimiser?depot=${encodeURIComponent(depot)}&appareil=${a.id}`;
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
          {t("Optimiser")} {t("pour")} {a.nom}
        </a>
      </div>
    </div>
  );
}
