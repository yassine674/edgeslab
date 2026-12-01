// Modèles > Mes modèles : ce qui est téléchargé sur le PC (le « stock »), sur quels appareils chaque
// modèle a déjà été envoyé, et ce qu'on peut en faire (discuter, optimiser, tester, supprimer).
import { Download, FlaskConical, Image as IconeImage, MessageSquare, Mic, SlidersHorizontal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, estLLM, rechargerStock, toast, useEtat, type ModeleStock } from "../api";
import { MarqueAppareil } from "../components/commun";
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

  const enCours = Object.values(taches).filter((x) => ["telechargement", "quantification"].includes(x.type) && x.etat === "en_cours");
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
              <a className="btn" href="/modeles/catalogue" onClick={(e) => lien(e, "/modeles/catalogue")}>{t("Catalogue")}</a>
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
      <ParoleEtImages supprimer={supprimer} />
    </>
  );
}

type ModeleMedia = { id: string; nom: string; categorie: string; taille_octets: number; licence: string; description: Record<string, string>; en_stock: boolean };

// Whisper (dictée) et SD-Turbo (images) : liste fixe, téléchargés sur le PC puis envoyés à l'appareil
function ParoleEtImages({ supprimer }: { supprimer: (m: ModeleStock) => Promise<void> }) {
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);
  const [liste, setListe] = useState<ModeleMedia[]>([]);
  useEffect(() => {
    api<ModeleMedia[]>("/api/media").then(setListe).catch(() => {});
  }, [stock.length]);
  const enCours = (id: string) => Object.values(taches).find((x) => x.type === "telechargement" && x.modele === id && x.etat === "en_cours");

  async function telecharger(id: string) {
    try {
      await api("/api/media/telecharger", { corps: { id } });
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  return (
    <div className="section">
      <div className="section-tete">
        <h2>{fr("Parole et images", "Speech and images")}</h2>
        <span className="aide">{fr("Whisper pour la dictée, SD-Turbo pour créer des images, sur vos edges", "Whisper for dictation, SD-Turbo to create images, on your edges")}</span>
      </div>
      <div className="liste-modeles">
        {liste.map((m) => {
          const s = stock.find((x) => x.id === m.id);
          const t = enCours(m.id);
          const Icone = m.categorie === "parole" ? Mic : IconeImage;
          return (
            <div key={m.id} className="ligne-modele">
              <span className="ligne-modele-texte">
                <span className="ligne-modele-nom">
                  <Icone size={14} strokeWidth={1.8} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                  {m.nom}
                </span>
                <span className="tres-faible petit">{m.description?.[langueActuelle()]}</span>
              </span>
              <span className="tres-faible petit num">
                {octets(m.taille_octets)} · {m.licence}
              </span>
              <span className="ligne-modele-actions">
                {t ? (
                  <span className="petit faible num">{Math.round(t.progression * 100)} %</span>
                ) : s ? (
                  <>
                    <span className="etiquette ok">{fr("Sur le PC", "On the PC")}</span>
                    <button className="btn fantome petit icone" onClick={() => supprimer(s)} title={fr("Supprimer", "Delete")} aria-label={fr("Supprimer", "Delete")}>
                      <Trash2 size={14} />
                    </button>
                  </>
                ) : (
                  <button className="btn petit" onClick={() => telecharger(m.id)}>
                    <Download size={14} /> {fr("Télécharger", "Download")}
                  </button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
