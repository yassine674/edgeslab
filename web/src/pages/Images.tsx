// Images : créer une image sur un edge avec stable-diffusion.cpp (SD-Turbo), mesurer la durée et la
// mémoire, et garder les images sur le PC (galerie).
import { Dices, Download, ImagePlus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast, useEtat, type Tache } from "../api";
import { Barre } from "../components/commun";
import { langueActuelle, t, useLangue } from "../i18n";
import { depuis, duree, nombre, nomModele, octets } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const ETAPES = [1, 2, 4, 8];

export function Images() {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);
  const approuves = Object.values(appareils).filter((a) => a.statut === "approuve").sort((a, b) => Number(b.en_ligne) - Number(a.en_ligne));
  const modeles = stock.filter((m) => m.categorie === "generation");
  const [appareil, setAppareil] = useState(approuves[0]?.id ?? "");
  const [modele, setModele] = useState(modeles[0]?.id ?? "");
  const [prompt, setPrompt] = useState("");
  const [etapes, setEtapes] = useState(4);
  const [graine, setGraine] = useState(42);
  const [tache, setTache] = useState<string | null>(null);
  const [galerie, setGalerie] = useState<Tache[]>([]);

  const charger = () => api<Tache[]>("/api/images").then(setGalerie).catch(() => {});
  useEffect(() => {
    charger();
  }, []);
  useEffect(() => {
    if (!modele && modeles[0]) setModele(modeles[0].id);
  }, [modeles.length]);

  const enCours = tache ? taches[tache] : null;
  const telechargement = Object.values(taches).find((x) => x.type === "telechargement" && x.etat === "en_cours" && x.modele?.startsWith("Green-Sky/"));
  useEffect(() => {
    if (!enCours) return;
    if (enCours.etat === "termine") {
      setTache(null);
      charger();
    } else if (enCours.etat === "erreur") {
      toast(enCours.message ?? t("Erreur"), "erreur");
      setTache(null);
    }
  }, [enCours?.etat]);

  async function creer() {
    try {
      const r = await api<any>("/api/images", { corps: { appareil, modele, prompt, etapes, graine, largeur: 512, hauteur: 512 } });
      setTache(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function telecharger() {
    try {
      await api("/api/media/telecharger", { corps: { id: "Green-Sky/SD-Turbo-GGUF:q8_0" } });
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const a = appareils[appareil];
  // la progression arrive en JSON dans le message de la tâche : {etape: "2/4", s_par_etape}
  let message: { etape?: string; s_par_etape?: number } | null = null;
  try {
    message = enCours?.message ? JSON.parse(enCours.message) : null;
  } catch {
    message = null;
  }
  return (
    <>
      <Barre titre={t("Images")} />
      <div className="page">
        <div className="contenu large grille-page" style={{ ["--cols" as any]: "minmax(0, 380px) minmax(0, 1fr)", alignItems: "start" }}>
          <div className="cadre cadre-corps images-formulaire">
            {modeles.length === 0 ? (
              <div style={{ display: "grid", gap: 12, justifyItems: "start" }}>
                <p style={{ margin: 0 }}>
                  {fr(
                    "Pour créer des images, téléchargez d'abord SD-Turbo sur le PC (1,9 Go). Il demande environ 3 Go de mémoire libre sur l'appareil : une Raspberry Pi 5 de 8 Go ou une Jetson.",
                    "To create images, first download SD-Turbo on the PC (1.9 GB). It needs about 3 GB of free memory on the device: an 8 GB Raspberry Pi 5 or a Jetson.",
                  )}
                </p>
                {telechargement ? (
                  <span className="petit faible num">{fr("Téléchargement", "Downloading")} · {Math.round(telechargement.progression * 100)} %</span>
                ) : (
                  <button className="btn principal" onClick={telecharger}>
                    <Download size={14} /> {fr("Télécharger SD-Turbo", "Download SD-Turbo")}
                  </button>
                )}
              </div>
            ) : (
              <>
                <label className="champ-ligne">
                  <span>{fr("Décrivez l'image", "Describe the image")}</span>
                  <textarea className="champ" rows={4} value={prompt} placeholder={fr("une lanterne en papier sur un lac la nuit, photo", "a paper lantern on a lake at night, photo")} onChange={(e) => setPrompt(e.target.value)} />
                </label>
                <label className="champ-ligne">
                  <span>{t("Appareil")}</span>
                  <select className="champ" value={appareil} onChange={(e) => setAppareil(e.target.value)}>
                    {approuves.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.nom}{x.en_ligne ? "" : ` (${t("Hors ligne")})`}
                      </option>
                    ))}
                  </select>
                </label>
                {modeles.length > 1 && (
                  <label className="champ-ligne">
                    <span>{t("Modèle")}</span>
                    <select className="champ" value={modele} onChange={(e) => setModele(e.target.value)}>
                      {modeles.map((m) => (
                        <option key={m.id} value={m.id}>{nomModele(m.id)}</option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="champ-ligne">
                  <span>{fr("Étapes", "Steps")} <span className="tres-faible">· {fr("plus d'étapes : plus de détails, plus lent", "more steps: more detail, slower")}</span></span>
                  <div className="segmente" role="group" aria-label={fr("Étapes", "Steps")}>
                    {ETAPES.map((n) => (
                      <button key={n} aria-pressed={etapes === n} onClick={() => setEtapes(n)}>{n}</button>
                    ))}
                  </div>
                </div>
                <label className="champ-ligne">
                  <span>{fr("Graine", "Seed")} <span className="tres-faible">· {fr("la même graine redonne la même image", "the same seed gives the same image")}</span></span>
                  <span style={{ display: "flex", gap: 6 }}>
                    <input className="champ num" type="number" value={graine} onChange={(e) => setGraine(Number(e.target.value) || 0)} style={{ maxWidth: 160 }} />
                    <button className="btn fantome icone" onClick={() => setGraine(Math.floor(Math.random() * 1e9))} title={fr("Au hasard", "Random")} aria-label={fr("Au hasard", "Random")}>
                      <Dices size={15} />
                    </button>
                  </span>
                </label>
                {enCours ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    <span className="petit faible num">
                      {message?.etape ? `${fr("Étape", "Step")} ${message.etape}` : fr("Préparation de l'appareil", "Preparing the device")}
                      {message?.s_par_etape ? ` · ${nombre(message.s_par_etape, 1)} s ${fr("par étape", "per step")}` : ""}
                    </span>
                    <span className="progres">
                      <span style={{ width: `${Math.max(3, enCours.progression * 100)}%` }} />
                    </span>
                  </div>
                ) : (
                  <button className="btn principal" disabled={!prompt.trim() || !a?.en_ligne || !modele} onClick={creer}>
                    <ImagePlus size={15} /> {fr("Créer l'image", "Create the image")}
                  </button>
                )}
                <p className="tres-faible petit" style={{ margin: 0 }}>
                  {fr("512 x 512 pixels. SD-Turbo comprend surtout l'anglais. Licence Stability AI Community.", "512 x 512 pixels. SD-Turbo mostly understands English. Stability AI Community license.")}
                </p>
              </>
            )}
          </div>

          <div>
            {galerie.length === 0 ? (
              <p className="faible" style={{ marginTop: 0 }}>{fr("Les images créées apparaîtront ici, avec le temps et la mémoire mesurés sur l'appareil.", "Created images will show up here, with the time and memory measured on the device.")}</p>
            ) : (
              <div className="galerie">
                {galerie.map((x) => {
                  const r = x.resultat ?? {};
                  return (
                    <figure key={x.id} className="galerie-image">
                      <a href={`/api/images/${r.image}.png`} target="_blank" rel="noreferrer">
                        <img src={`/api/images/${r.image}.png`} alt={r.prompt} loading="lazy" width={512} height={512} />
                      </a>
                      <figcaption>
                        <span className="galerie-prompt">{r.prompt}</span>
                        <span className="tres-faible petit num">
                          {appareils[x.appareil ?? ""]?.nom ?? "–"} · {duree(r.duree_s)} · {r.etapes} {fr("étapes", "steps")}
                          {r.s_par_etape ? ` (${nombre(r.s_par_etape, 1)} s)` : ""} · {fr("mémoire max", "peak memory")} {octets(r.memoire_max_octets)} · {depuis(x.fini ?? x.cree)}
                        </span>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
