import { Check, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { api, useEtat, type Tache } from "../api";
import { Barre } from "../components/commun";
import { TuileAjouter, TuileAppareil } from "../components/Fluent";
import { nomTest, t } from "../i18n";
import { depuis, lien, nomModele } from "../outils";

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
  if (x.type === "discussion" && x.parametres?.discussion) return `/discuter/${x.parametres.discussion}`;
  if (x.type === "test") return `/tests/${x.id}`;
  if (x.appareil) return `/appareils/${x.appareil}`;
  return "/modeles";
}

export function Accueil() {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const [derniere, setDerniere] = useState<any>(undefined);   // undefined : pas encore chargée
  const stock = useEtat((e) => e.stock);
  useEffect(() => {
    api<any[]>("/api/discussions").then((l) => setDerniere(l[0] ?? null)).catch(() => setDerniere(null));
  }, []);
  const liste = Object.values(appareils).sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne) || a.nom.localeCompare(b.nom));
  const recentes = Object.values(taches).sort((a, b) => b.cree - a.cree).slice(0, 9);

  // la prochaine chose à faire, tant qu'aucune discussion n'existe
  const etapes = [
    { nom: t("Ajouter un appareil"), href: "/appareils?ajouter=1", fait: liste.some((a) => a.statut === "approuve") },
    { nom: t("Choisir un modèle"), href: "/modeles/rechercher", fait: stock.some((m) => m.categorie !== "generation") },
    { nom: t("Discuter"), href: "/discuter", fait: !!derniere },
  ];
  const suivante = derniere === null ? etapes.find((e) => !e.fait) : undefined;

  return (
    <>
      <Barre
        titre={t("Accueil")}
        actions={!suivante &&
          <a href="/discuter" className="btn principal" onClick={(e) => lien(e, "/discuter")}>
            <MessageSquare size={14} /> {t("Nouvelle discussion")}
          </a>
        }
      />
      <div className="page">
        <div className="contenu large grille-page" style={{ ["--cols" as any]: "minmax(0, 1fr) 340px" }}>
          <div>
            {suivante && (
              <ol className="demarrage">
                {etapes.map((e, i) => (
                  <li key={e.href}>
                    {e === suivante ? (
                      <a className="btn principal" href={e.href} onClick={(ev) => lien(ev, e.href)}>
                        {i + 1}. {e.nom}
                      </a>
                    ) : (
                      <span className="faible">
                        {e.fait ? <Check size={14} /> : `${i + 1}.`} {e.nom}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
            <div className="section-tete">
              <h2>{t("Vos edges")}</h2>
              <span className="aide num">{liste.filter((a) => a.en_ligne).length} {t("en ligne sur")} {liste.length}</span>
            </div>
            <div className="tuiles">
              {liste.map((a) => (
                <TuileAppareil key={a.id} a={a} taches={taches} />
              ))}
              <TuileAjouter href="/appareils?ajouter=1" />
            </div>

            <div className="section">
              <div className="section-tete">
                <h2>{t("Dernière discussion")}</h2>
              </div>
              {derniere ? (
                <a
                  className="cadre ligne"
                  href={`/discuter/${derniere.id}`}
                  onClick={(e) => lien(e, `/discuter/${derniere.id}`)}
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
                  <p>
                    {t("Pas encore de discussion.")}{" "}
                    <a href="/discuter" onClick={(e) => lien(e, "/discuter")}>{t("Nouvelle discussion")}</a>
                  </p>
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
                      {[[x.appareil, ...((x.parametres as any)?.reglages?.aides ?? [])].map((i: string) => i && appareils[i]?.nom).filter(Boolean).join(" + "), nomModele(x.modele), depuis(x.cree)].filter(Boolean).join(" · ")}
                    </div>
                    {x.etat === "erreur" && typeof x.message === "string" && <div className="petit erreur-texte">{x.message}</div>}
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
