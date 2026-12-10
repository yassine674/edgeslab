import { ChevronRight, Download, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, rechargerStock, toast, useEtat, type Appareil } from "../api";
import { Barre, MarqueAppareil, Squelette, Verdict } from "../components/commun";
import { BarreMemoire } from "../components/graphiques";
import { AssistantCatalogue, type SortieAssistant } from "../components/AssistantCatalogue";
import { langueActuelle, raison, t, useLangue } from "../i18n";
import { LogoModele } from "../components/LogoModele";
import { Choisir } from "./Choisir";
import { Explorer } from "./Explorer";
import { Executer } from "./Executer";
import { MesModeles } from "./MesModeles";
import { compact, entier, lien, nombre, octets, parametres, useRoute } from "../outils";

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
  { cle: "catalogue", nom: "Explorer" },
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
  // fenêtre guidée : une fois par session à l'ouverture, ou à la demande
  const [assistant, setAssistant] = useState(() => sessionStorage.getItem("catalogue-guide") !== "vu");
  const [guide, setGuide] = useState<SortieAssistant | null>(null);
  const fermerAssistant = () => (sessionStorage.setItem("catalogue-guide", "vu"), setAssistant(false));
  return (
    <CadreModeles actif="catalogue">
      {assistant && <AssistantCatalogue onFermer={fermerAssistant} onFini={(s) => (setGuide(s), fermerAssistant())} />}
      <Explorer
        entete={
          <p style={{ margin: "0 0 12px" }}>
            <button className="btn petit" onClick={() => setAssistant(true)}>{t("Guide du catalogue")}</button>
          </p>
        }
        guide={guide && <ResultatGuide guide={guide} />}
      />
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

  const [onglet, setOnglet] = useState("presentation");
  const appareilsListe = useMemo(() => Object.values(appareils).filter((a) => a.statut === "approuve"), [appareils]);
  const [cible, setCible] = useState("");
  useEffect(() => {
    if (cible || !appareilsListe.length) return;
    // l'appareil où le modèle tient le mieux (une proposition qui tient), sinon le premier
    const meilleur = (props ?? []).find((p) => p.proposition && p.proposition.verdict !== "trop_gros");
    setCible(meilleur?.appareil ?? appareilsListe[0].id);
  }, [appareilsListe, props, cible]);
  const urlUtiliser = `/modeles/optimiser?depot=${encodeURIComponent(depot)}&appareil=${cible}`;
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
              <div className="fiche-hero">
                <LogoModele nom={nom} grand />
                <div className="fiche-hero-texte">
                  <div className="fiche-hero-nom">
                    <h2 className="titre-page">{nom}</h2>
                    {fiche.architecture?.nb_param ? <span className="badge-taille num">{parametres(fiche.architecture.nb_param)}</span> : null}
                  </div>
                  <p className="sous-titre">
                    {fiche.auteur} · {nomCategorie(fiche.categorie)}
                    {fiche.vision ? ` · ${t("Image")}` : ""} · {t("contexte")}{" "}
                    <span className="num">{entier(fiche.architecture?.context_max)}</span> tokens · <span className="num">{compact(fiche.telechargements)}</span> {t("Téléchargements").toLowerCase()}
                  </p>
                </div>
                {appareilsListe.length > 0 && (
                  <div className="fiche-utiliser">
                    <select className="champ" value={cible} onChange={(e) => setCible(e.target.value)} aria-label={t("Appareil")}>
                      {appareilsListe.map((a) => <option key={a.id} value={a.id}>{a.nom}</option>)}
                    </select>
                    <a className="btn principal" href={urlUtiliser} onClick={(e) => lien(e, urlUtiliser)}>
                      {t("Utiliser sur")} {appareils[cible]?.nom}
                    </a>
                  </div>
                )}
              </div>
              <nav className="onglets fiche-onglets" role="tablist" aria-label={nom}>
                {([["presentation", t("Présentation"), null], ["versions", t("Versions"), fiche.versions.length], ["appareils", t("Sur vos appareils"), appareilsListe.length || null]] as [string, string, number | null][]).map(([k, n, nb]) => (
                  <button key={k} role="tab" aria-selected={onglet === k} onClick={() => setOnglet(k)}>
                    {n}{nb != null ? <span className="onglet-nb num">{nb}</span> : null}
                  </button>
                ))}
              </nav>

              {onglet === "presentation" && (
                <div style={{ marginTop: 22 }}>
              <dl className="grille-faits trois" >
                <div className="fait"><dt>{t("Modèle de base")}</dt><dd>{fiche.base ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Licence")}</dt><dd>{fiche.licence ?? "–"}</dd></div>
                <div className="fait"><dt>Architecture</dt><dd className="num">{fiche.architecture?.architecture ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Couches")}</dt><dd className="num">{fiche.architecture?.num_layers ?? "–"}</dd></div>
                <div className="fait"><dt>Têtes KV / dim.</dt><dd className="num">{fiche.architecture?.num_kv_heads ?? "–"} × {fiche.architecture?.head_dim ?? "–"}</dd></div>
                <div className="fait"><dt>{t("Téléchargements")}</dt><dd className="num">{compact(fiche.telechargements)}</dd></div>
              </dl>

                  <div style={{ marginTop: 26 }}>
                  <div className="section" style={{ marginTop: 0 }}>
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
                  </div>
                </div>
              )}

              {onglet === "versions" && (
                <section style={{ marginTop: 22 }}>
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

                </section>
              )}

              {onglet === "appareils" && (
                <aside style={{ marginTop: 22 }}>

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
              )}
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
        <span style={{ marginLeft: "auto" }}>{pr ? <Verdict v={pr.verdict} /> : <Verdict v={p.streaming ? "streaming" : "trop_gros"} />}</span>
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
          <p className="petit faible">
            {p.streaming
              ? `${t("Trop gros pour la mémoire, mais il peut tourner en lisant ses poids depuis le disque")} (${p.streaming.format}) : ≈ ${p.streaming.tokens_s >= 1 ? `${nombre(p.streaming.tokens_s, 1)} tokens/s` : `${nombre(1 / p.streaming.tokens_s, 0)} s par token`}, ${p.streaming.debit_mesure ? t("débit du disque mesuré") : t("débit du disque supposé")} ${nombre(p.streaming.debit_disque_go_s, 2)} Go/s.`
              : raison("rien_ne_tient")}
          </p>
        )}
        <a className={`btn ${pr ? "principal" : ""}`} href={url} onClick={(e) => lien(e, url)}>
          {t("Optimiser")} {t("pour")} {a.nom}
        </a>
      </div>
    </div>
  );
}
