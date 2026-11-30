import { ArrowRight, MessageSquare, Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useEtat, type Tache } from "../api";
import { Barre, MarqueAppareil } from "../components/commun";
import { BarreCouple } from "../components/graphiques";
import { nomTest, t } from "../i18n";
import { depuis, etatEdge, libelleEtat, lien, nombre, nomModele, octets } from "../outils";

export function libelleTache(x: Tache): string {
  if (x.type === "test") return `${t("Tests")} · ${nomTest(x.sous_type ?? "")}`;
  return (
    {
      discussion: t("Discuter"),
      telechargement: t("Télécharger sur le PC"),
      envoi: t("Envoi du modèle"),
      quantification: t("Fabriquer"),
      qualite: t("Mesurer la qualité"),
      ajout: t("Ajouter un appareil"),
      moteur: t("Moteur d'inférence"),
    } as Record<string, string>
  )[x.type] ?? x.type;
}

export function EtatTache({ x }: { x: Tache }) {
  if (x.etat === "en_cours")
    return (
      <span style={{ display: "grid", gap: 5, minWidth: 90 }}>
        <span className="petit faible">{t("En cours")} · <span className="num">{Math.round(x.progression * 100)} %</span></span>
        <span className="progres">
          <span style={{ width: `${Math.max(3, x.progression * 100)}%` }} />
        </span>
      </span>
    );
  const cls = x.etat === "termine" ? "ok" : x.etat === "erreur" ? "trop" : "";
  return <span className={`etiquette ${cls}`}>{x.etat === "termine" ? t("Terminé") : x.etat === "erreur" ? t("Erreur") : t("Annulé")}</span>;
}

export function lienTache(x: Tache): string {
  if (x.type === "discussion" && x.parametres?.discussion) return `/discussions/${x.parametres.discussion}`;
  if (x.type === "test") return `/tests/${x.id}`;
  if (x.appareil) return `/appareils/${x.appareil}`;
  return "/modeles";
}

export function Accueil() {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const [derniere, setDerniere] = useState<any>(null);
  useEffect(() => {
    api<any[]>("/api/discussions").then((l) => setDerniere(l[0] ?? null)).catch(() => {});
  }, []);
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const recentes = Object.values(taches).sort((a, b) => b.cree - a.cree).slice(0, 9);

  return (
    <>
      <Barre
        titre={t("Accueil")}
        actions={
          <a href="/executer" className="btn principal" onClick={(e) => lien(e, "/executer")}>
            <Play size={14} /> {t("Exécuter un modèle")}
          </a>
        }
      />
      <div className="page">
        <div className="contenu large grille-page" style={{ ["--cols" as any]: "minmax(0, 1fr) 340px" }}>
          <div>
            <div className="section-tete">
              <h2>{t("Vos edges")}</h2>
              <span className="aide num">{liste.filter((a) => a.en_ligne).length} / {liste.length}</span>
              <a className="btn petit droite" href="/appareils?ajouter=1" onClick={(e) => lien(e, "/appareils?ajouter=1")}>
                <Plus size={14} /> {t("Ajouter un appareil")}
              </a>
            </div>
            {liste.length === 0 ? (
              <div className="vide">
                <h3>{t("Aucun appareil approuvé.")}</h3>
                <p>{t("Ajoutez un edge pour commencer : une commande à copier, et il apparaît ici.")}</p>
                <a className="btn principal" href="/appareils?ajouter=1" onClick={(e) => lien(e, "/appareils?ajouter=1")}>
                  <Plus size={14} /> {t("Ajouter un appareil")}
                </a>
              </div>
            ) : (
              <div className="cadre liste">
                {liste.map((a) => {
                  const e = etatEdge(a, taches);
                  const m = a.mesure;
                  const tache = a.activite?.tache ? taches[a.activite.tache] : null;
                  return (
                    <a
                      key={a.id}
                      href={`/appareils/${a.id}`}
                      className="ligne"
                      style={{ gridTemplateColumns: "30px minmax(140px, 1fr) minmax(160px, 1.15fr) minmax(220px, 1.25fr) 56px 16px" }}
                      onClick={(ev) => lien(ev, `/appareils/${a.id}`)}
                    >
                      <MarqueAppareil a={a} />
                      <div style={{ minWidth: 0 }}>
                        <div className="gras" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{a.nom}</div>
                        <div className="tres-faible petit">
                          {a.fiche.nom_carte} · {a.acceleration === "cpu" ? "CPU" : a.acceleration.toUpperCase()}
                          {a.liaison?.type === "passerelle" && appareils[a.liaison.via!] ? ` · ${t("via")} ${appareils[a.liaison.via!].nom}` : ""}
                        </div>
                      </div>
                      <div style={{ display: "grid", gap: 6, minWidth: 0 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span className={`point ${e}`} />
                          <span className="petit">{libelleEtat(e)}</span>
                        </span>
                        <span className="tres-faible petit" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {tache ? `${libelleTache(tache)} · ${Math.round(tache.progression * 100)} %` : a.moteur?.etat === "pret" ? `${t("Modèle chargé")} : ${nomModele(a.moteur.modele)}` : a.en_ligne ? t("Aucun modèle chargé") : depuis(a.vu)}
                        </span>
                      </div>
                      <div style={{ display: "grid", gap: 6 }}>
                        {m && a.en_ligne ? (
                          <>
                            <span className="petit faible num" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {a.moteur?.etat === "pret" && a.moteur.memoire_octets ? `${t("Modèle")} ${octets(a.moteur.memoire_octets)} · ` : ""}
                              {octets(m.ram_utilisee)} / {octets(m.ram_totale)}
                            </span>
                            <BarreCouple
                              totale={m.ram_totale}
                              modele={a.moteur?.etat === "pret" ? (a.moteur.memoire_octets ?? 0) : 0}
                              systeme={m.ram_utilisee - (a.moteur?.etat === "pret" ? (a.moteur.memoire_octets ?? 0) : 0)}
                            />
                          </>
                        ) : (
                          <span className="tres-faible petit">RAM {octets(a.materiel?.ram_totale)}</span>
                        )}
                      </div>
                      <span className="num petit faible" style={{ textAlign: "right" }}>
                        {m?.temp_c != null && a.en_ligne ? `${nombre(m.temp_c, 0)} °C` : ""}
                      </span>
                      <ArrowRight size={14} className="tres-faible" />
                    </a>
                  );
                })}
              </div>
            )}

            <div className="section">
              <div className="section-tete">
                <h2>{t("Dernière discussion")}</h2>
              </div>
              {derniere ? (
                <a
                  className="cadre ligne"
                  href={`/discussions/${derniere.id}`}
                  onClick={(e) => lien(e, `/discussions/${derniere.id}`)}
                  style={{ gridTemplateColumns: "30px 1fr auto", borderTop: "1px solid var(--hairline)" }}
                >
                  <span className="marque-appareil" style={{ ["--ident" as any]: "var(--ink-2)" }}>
                    <MessageSquare size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{derniere.titre || t("Nouvelle discussion")}</div>
                    <div className="tres-faible petit">
                      {nomModele(derniere.modele)} · {appareils[derniere.appareil]?.nom ?? "–"} · {depuis(derniere.modifie)}
                    </div>
                  </div>
                  <span className="btn petit">{t("Reprendre")}</span>
                </a>
              ) : (
                <div className="vide">
                  <p>{t("Choisissez un modèle")} → {t("Exécuter")}.</p>
                </div>
              )}
            </div>
          </div>

          <aside>
            <div className="section-tete">
              <h2>{t("Tâches récentes")}</h2>
            </div>
            <div className="cadre liste">
              {recentes.length === 0 && <p className="tres-faible petit" style={{ padding: 16 }}>{t("Aucune tâche pour l'instant.")}</p>}
              {recentes.map((x) => (
                <a key={x.id} className="ligne" href={lienTache(x)} onClick={(e) => lien(e, lienTache(x))} style={{ gridTemplateColumns: "1fr auto", padding: "11px 14px" }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{libelleTache(x)}</div>
                    <div className="tres-faible petit" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {[x.appareil && appareils[x.appareil]?.nom, nomModele(x.modele), depuis(x.cree)].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <EtatTache x={x} />
                </a>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
