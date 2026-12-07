// Whisper (dictée) et SD-Turbo (images) : téléchargés sur le PC dans Paramètres, puis envoyés à l'appareil qui s'en sert.
import { Download, Image as IconeImage, Mic, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, rechargerStock, toast, useEtat, type ModeleStock } from "../api";
import { langueActuelle, useLangue } from "../i18n";
import { nomModele, octets } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type ModeleMedia = { id: string; nom: string; categorie: string; taille_octets: number; licence: string; description: Record<string, string>; en_stock: boolean };

// Whisper (dictée) et SD-Turbo (images) : liste fixe, téléchargés sur le PC puis envoyés à l'appareil
export function ModelesMedia() {
  useLangue();
  async function supprimer(m: ModeleStock) {
    if (!confirm(fr(`Supprimer ${nomModele(m.id)} du PC ? Il reste sur les appareils où il a été envoyé.`, `Delete ${nomModele(m.id)} from the PC? It stays on the devices it was sent to.`))) return;
    try {
      await api(`/api/stock?modele=${encodeURIComponent(m.id)}`, { methode: "DELETE" });
      await rechargerStock();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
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
