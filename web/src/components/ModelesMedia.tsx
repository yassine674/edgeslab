// Whisper (dictée) et SD-Turbo (images) : téléchargés sur le PC dans Paramètres, puis envoyés à l'appareil qui s'en sert.
import { Download, Image as IconeImage, Mic, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, rechargerStock, toast, useEtat, type ModeleStock } from "../api";
import { langueActuelle, useLangue } from "../i18n";
import { nomModele, octets } from "../outils";
import { LogoDepot } from "./LogoDepot";
import { Carte, Ligne, PILL, Point } from "./Reglages";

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
    <Carte titre={fr("Parole et images", "Speech and images")}>
      {liste.map((m) => {
        const s = stock.find((x) => x.id === m.id);
        const t = enCours(m.id);
        return (
          <Ligne key={m.id} logo={<LogoDepot depot={m.id} taille={36} />}
            titre={<span className="flex items-center gap-2">{m.nom}<span className="text-muted-foreground">{m.categorie === "parole" ? <Mic size={13} /> : <IconeImage size={13} />}</span></span>}
            texte={`${m.description?.[langueActuelle()] ?? ""} · ${octets(m.taille_octets)} · ${m.licence}`}
            droite={t ? <span className="text-[12px] tabular-nums text-muted-foreground">{Math.round(t.progression * 100)} %</span>
              : s ? <><Point ok texte={fr("sur le PC", "on the PC")} /><button className={PILL} onClick={() => supprimer(s)} title={fr("Supprimer", "Delete")}><Trash2 size={13} /></button></>
              : <button className={PILL} onClick={() => telecharger(m.id)}><Download size={13} /> {fr("Télécharger", "Download")}</button>} />
        );
      })}
    </Carte>
  );
}
