// Modèles > Mes modèles : ce qui est téléchargé sur le PC (le « stock »), sur quels appareils chaque
// modèle a déjà été envoyé, et ce qu'on peut en faire (discuter, optimiser, tester, supprimer).
import { FlaskConical, MessageSquare, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, estLLM, rechargerStock, toast, useEtat, type ModeleStock } from "../api";
import { Copier, MarqueAppareil } from "../components/commun";
import { langueActuelle, t, useLangue } from "../i18n";
import { depuis, lien, nomModele, octets, parametres } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function MesModeles() {
  useLangue();
  const stock = useEtat((e) => e.stock).filter(estLLM);
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const [installations, setInstallations] = useState<{ appareil: string; modele: string }[]>([]);

  useEffect(() => {
    api<any>("/api/stock").then((r) => setInstallations(r.installations ?? [])).catch(() => {});
  }, [stock.length]);

  // « ce qui tourne maintenant » (comme `ollama ps`) : le modèle chargé par le moteur de chaque edge en ligne
  const enMarche = Object.values(appareils).filter((a) => a.en_ligne && a.moteur?.etat === "pret" && a.moteur.modele);
  async function arreter(id: string, nom: string) {
    try {
      await api(`/api/appareils/${id}/moteur/arreter`, { corps: {} });
      toast(fr(`Modèle arrêté sur ${nom}`, `Model stopped on ${nom}`));
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  const adresseApi = `${location.origin}/v1`;

  const enCours = Object.values(taches).filter((x) => ["telechargement", "quantification"].includes(x.type) && x.etat === "en_cours");
  // un téléchargement coupé reste visible tant que le modèle n'est pas dans le stock : on peut le reprendre
  const dernieres = new Map(
    Object.values(taches).filter((x) => ["telechargement", "quantification"].includes(x.type)).sort((a, b) => a.cree - b.cree).map((x) => [x.modele, x]),
  );
  const tousIds = new Set(useEtat((e) => e.stock).map((m) => m.id));
  const coupes = [...dernieres.values()].filter((x) => x.etat === "erreur" && x.parametres?.depot && !tousIds.has(x.modele!));

  async function reprendre(parametres: { depot: string; format: string }) {
    try {
      await api("/api/stock/preparer", { methode: "POST", corps: { depot: parametres.depot, format: parametres.format } });
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const total = stock.reduce((s, m) => s + m.taille_octets, 0);

  async function supprimer(m: ModeleStock) {
    if (!confirm(fr(`Supprimer ${nomModele(m.id)} du PC ? Il reste sur les appareils où il a été envoyé.`, `Delete ${nomModele(m.id)} from the PC? It stays on the devices it was sent to.`))) return;
    try {
      await api(`/api/stock?modele=${encodeURIComponent(m.id)}`, { methode: "DELETE" });
      await rechargerStock();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  return (
    <>
      <div className="section">
        <div className="section-tete">
          <h2>{fr("Ce qui tourne maintenant", "Running now")}</h2>
          <span className="aide">{fr("Les modèles chargés sur vos edges", "Models loaded on your edges")}</span>
        </div>
        {enMarche.length === 0 ? (
          <p className="faible petit" style={{ margin: 0 }}>
            {fr("Aucun modèle n'est chargé. Lancez une discussion ou une optimisation : le modèle apparaît ici.", "No model is loaded. Start a chat or an optimisation: the model shows up here.")}
          </p>
        ) : (
          <div className="liste-modeles">
            {enMarche.map((a) => (
              <div key={a.id} className="ligne-modele" style={{ gridTemplateColumns: "auto minmax(0, 1fr) auto auto", gap: 14 }}>
                <MarqueAppareil a={a} petite />
                <span className="ligne-modele-texte">
                  <span className="ligne-modele-nom">{nomModele(a.moteur.modele)}</span>
                  <span className="tres-faible petit">
                    {a.nom}
                    {a.moteur.memoire_octets ? ` · ${octets(a.moteur.memoire_octets)}` : ""}
                    {a.moteur.chargement_s ? ` · ${fr("chargé en", "loaded in")} ${Math.round(a.moteur.chargement_s)} s` : ""}
                  </span>
                </span>
                <a className="btn petit" href={`/discuter?appareil=${a.id}`} onClick={(e) => lien(e, `/discuter?appareil=${a.id}`)}><MessageSquare size={13} /> {t("Discuter")}</a>
                <button className="btn petit" onClick={() => arreter(a.id, a.nom)}>{fr("Arrêter", "Stop")}</button>
              </div>
            ))}
          </div>
        )}
        {enMarche.length > 0 && (
          <div className="petit faible" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
            <span>{fr("Autres applications (Open WebUI, scripts, éditeurs de code) :", "Other apps (Open WebUI, scripts, code editors):")}</span>
            <code className="code-bloc">{adresseApi}</code>
            <Copier texte={adresseApi} />
            <span>{fr("modèle", "model")} <code className="code-bloc">{`${enMarche[0].moteur.modele}@${enMarche[0].nom}`}</code></span>
          </div>
        )}
      </div>

      {enCours.length > 0 && (
        <div className="section">
          <div className="section-tete">
            <h2>{fr("En cours de téléchargement", "Downloading")}</h2>
          </div>
          <div className="liste-modeles">
            {enCours.map((x) => (
              <div key={x.id} className="ligne-modele">
                <span className="ligne-modele-nom">{nomModele(x.modele)}</span>
                <span className="progres" style={{ minWidth: 160 }}>
                  <span style={{ width: `${Math.max(3, x.progression * 100)}%` }} />
                </span>
                <span className="num tres-faible petit">{Math.round(x.progression * 100)} %</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {coupes.length > 0 && (
        <div className="section">
          <div className="section-tete">
            <h2>{fr("Interrompus", "Interrupted")}</h2>
          </div>
          <div className="liste-modeles">
            {coupes.map((x) => (
              <div key={x.id} className="ligne-modele">
                <span className="ligne-modele-texte">
                  <span className="ligne-modele-nom">{nomModele(x.modele!)}</span>
                  <span className="tres-faible petit">{x.message}</span>
                </span>
                <span className="num tres-faible petit">{Math.round(x.progression * 100)} %</span>
                <button className="btn petit" onClick={() => reprendre(x.parametres as any)}>{t("Reprendre")}</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="section">
        <div className="section-tete">
          <h2>{fr("Téléchargés sur le PC", "Downloaded on the PC")}</h2>
          {stock.length > 0 && <span className="aide num">{stock.length} · {octets(total)}</span>}
        </div>
        {stock.length === 0 ? (
          <div className="cadre cadre-corps" style={{ display: "grid", gap: 12, justifyItems: "start" }}>
            <p style={{ margin: 0 }}>
              {fr(
                "Aucun modèle téléchargé. Le PC garde ici les modèles : il les envoie ensuite aux appareils, qui n'ont pas besoin d'Internet.",
                "No model downloaded. The PC keeps models here, then sends them to the devices, which need no Internet access.",
              )}
            </p>
            <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <a className="btn principal" href="/modeles/choisir" onClick={(e) => lien(e, "/modeles/choisir")}>{t("Choisir pour moi")}</a>
              <a className="btn" href="/modeles/catalogue" onClick={(e) => lien(e, "/modeles/catalogue")}>{t("Explorer")}</a>
            </span>
          </div>
        ) : (
          <div className="liste-modeles">
            {stock.map((m) => {
              const sur = installations.filter((i) => i.modele === m.id).map((i) => appareils[i.appareil]).filter(Boolean);
              const fiche = `/modeles/fiche?depot=${encodeURIComponent(m.depot)}`;
              const optimiser = `/modeles/optimiser?depot=${encodeURIComponent(m.depot)}${sur[0] ? `&appareil=${sur[0].id}` : ""}`;
              const discuter = `/discuter?modele=${encodeURIComponent(m.id)}${sur[0] ? `&appareil=${sur[0].id}` : ""}`;
              return (
                <div key={m.id} className="ligne-modele">
                  <a className="ligne-modele-texte" href={fiche} onClick={(e) => lien(e, fiche)}>
                    <span className="ligne-modele-nom">{nomModele(m.id)}</span>
                    <span className="tres-faible petit num">
                      {octets(m.taille_octets)}
                      {m.architecture?.nb_param ? ` · ${parametres(m.architecture.nb_param)}` : ""}
                      {m.origine === "fabrique" ? ` · ${fr("fabriqué sur le PC", "made on the PC")}` : ""}
                      {` · ${depuis(m.cree)}`}
                    </span>
                  </a>
                  <span className="ligne-modele-sur">
                    {sur.length === 0 ? (
                      <span className="tres-faible petit">{fr("Pas encore sur un appareil", "Not on a device yet")}</span>
                    ) : (
                      sur.map((a) => (
                        <span key={a!.id} className="compat-puce" title={a!.nom}>
                          <MarqueAppareil a={a!} petite />
                          <span className="compat-nom">{a!.nom}</span>
                        </span>
                      ))
                    )}
                  </span>
                  <span className="ligne-modele-actions">
                    {m.categorie !== "embeddings" && (
                      <a className="btn petit" href={discuter} onClick={(e) => lien(e, discuter)}>
                        <MessageSquare size={14} /> {t("Discuter")}
                      </a>
                    )}
                    <a className="btn fantome petit" href={optimiser} onClick={(e) => lien(e, optimiser)}>
                      <SlidersHorizontal size={14} /> {t("Optimiser")}
                    </a>
                    <a className="btn fantome petit icone" href={`/tests?modele=${encodeURIComponent(m.id)}`} onClick={(e) => lien(e, `/tests?modele=${encodeURIComponent(m.id)}`)} title={t("Lancer un test")} aria-label={t("Lancer un test")}>
                      <FlaskConical size={14} />
                    </a>
                    <button className="btn fantome petit icone" onClick={() => supprimer(m)} title={t("Supprimer")} aria-label={t("Supprimer")}>
                      <Trash2 size={14} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
