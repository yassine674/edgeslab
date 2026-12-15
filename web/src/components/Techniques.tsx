// Nouvelle discussion > Techniques : ce qu'on peut activer pour faire tourner un modèle trop gros ou trop lent.
// Décodage spéculatif (brouillon du modèle), répartition des couches entre les edges d'un groupe, version plus légère.
// Le streaming (poids lus sur le disque) garde son propre bloc, juste au-dessus (ChoixStreaming).
import { ChevronLeft, ChevronRight, Feather, FileText, FlaskConical, Rabbit } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { lien, octets } from "../outils";
import { BarreRepartition, type Plan } from "./Repartition";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

// gain : vitesse avec brouillon / sans (estimation.py, gain_speculatif) ; sous 1 pour un modèle à experts (mesuré)
type Brouillon = { etat: "present" | "a_telecharger" | "famille" | "aucun"; brouillon: { fichier?: string; modele?: string; nom?: string; taille_octets: number; genre?: string } | null; gain?: number | null; moe?: boolean };

export function Techniques({ modele, speculatif, setSpeculatif, plan, couches, setCouches, brouillonPret }: {
  modele: { id: string; depot: string; format: string; taille_octets: number };
  speculatif: boolean;
  setSpeculatif: (v: boolean) => void;
  plan?: Plan | null;                     // groupe : la répartition calculée (en mémoire ou en streaming)
  couches?: number[] | null;              // groupe : couches choisies à la main (null = recommandée)
  setCouches?: (c: number[] | null) => void;
  brouillonPret: (pret: boolean) => void; // le brouillon est dans le stock du PC (sinon l'envoi attend)
}) {
  const taches = useEtat((e) => e.taches);
  const stock = useEtat((e) => e.stock);
  const [b, setB] = useState<Brouillon | null>(null);
  const [tache, setTache] = useState<string | null>(null);
  const dansStock = !!(stock.find((m) => m.id === modele.id) as any)?.brouillon;

  useEffect(() => {
    setB(null);
    setTache(null);
    let actuel = true;
    api<Brouillon>(`/api/stock/brouillon?modele=${encodeURIComponent(modele.id)}`).then((r) => actuel && setB(r), () => actuel && setB({ etat: "aucun", brouillon: null }));
    return () => { actuel = false; };
  }, [modele.id]);

  const pret = !speculatif || dansStock || b?.etat === "present" || b?.etat === "famille";
  useEffect(() => brouillonPret(pret), [pret]);

  async function activer(v: boolean) {
    setSpeculatif(v);
    if (!v || !b || b.etat !== "a_telecharger" || dansStock || tache) return;
    try {
      const r = await api<{ tache: string | null }>("/api/stock/brouillon", { corps: { modele: modele.id } });
      setTache(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
      setSpeculatif(false);
    }
  }

  const t = tache ? taches[tache] : undefined;
  const [vue, setVue] = useState<null | "couches" | "etudiees">(null);
  const fichier = `/modeles/fiche?depot=${encodeURIComponent(modele.depot)}`;
  const avecCouches = plan && couches !== undefined && setCouches && plan.appareils.length > 1
    && plan.appareils.some((x) => x.couches > 0);

  const ligne = "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left";
  const ico = "flex size-[30px] shrink-0 items-center justify-center rounded-lg bg-accent text-foreground-secondary";
  const sous = "block truncate text-[11.5px] text-muted-foreground";
  if (vue === "couches" && avecCouches)
    return (
      <div className="grid gap-2 p-2">
        <button type="button" className="flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setVue(null)}><ChevronLeft size={15} />{fr("Techniques", "Techniques")}</button>
        <b className="text-[13.5px] font-medium">{fr("Répartition des couches", "Layer split")}</b>
        <p className="text-[12px] text-muted-foreground">
          {plan!.streaming
            ? fr("Chaque aide garde ses couches en mémoire ; le principal lit les autres sur son disque.", "Each helper keeps its layers in memory; the main edge reads the others from its disk.")
            : fr("Glissez les curseurs : nombre de couches porté par chaque edge.", "Drag the sliders: number of layers held by each edge.")}
        </p>
        <BarreRepartition plan={plan!} couches={couches ?? plan!.appareils.map((x) => x.couches)} changer={setCouches!} />
      </div>
    );
  if (vue === "etudiees")
    return (
      <div className="grid gap-2 p-2 text-[12.5px]">
        <button type="button" className="flex items-center gap-1 text-muted-foreground hover:text-foreground" onClick={() => setVue(null)}><ChevronLeft size={15} />{fr("Techniques", "Techniques")}</button>
        <b className="text-[13.5px] font-medium">{fr("Techniques étudiées, pas encore applicables", "Techniques studied, not yet applicable")}</b>
        <p><b className="font-medium">LittleBit</b> · <span className="text-muted-foreground">{fr("0,1 bit par poids, mais il faut réentraîner le modèle et des calculs que llama.cpp n'a pas.", "0.1 bit per weight, but the model must be retrained and llama.cpp lacks the kernels.")}</span></p>
        <p><b className="font-medium">AirLLM</b> · <span className="text-muted-foreground">{fr("couche par couche depuis le disque : c'est le streaming d'EdgesLab, en mieux pour les modèles à experts.", "layer by layer from disk: that is EdgesLab's streaming, better for mixture-of-experts models.")}</span></p>
        <p><b className="font-medium">prima.cpp, distributed-llama</b> · <span className="text-muted-foreground">{fr("moteurs trop anciens pour Qwen4.", "engines too old for Qwen4.")}</span></p>
      </div>
    );
  const indispo = !b || b.etat === "aucun";
  return (
    <div className="grid" role="menu" aria-label={fr("Techniques", "Techniques")}>
      <button type="button" role="menuitemcheckbox" aria-checked={speculatif} disabled={indispo} onClick={() => activer(!speculatif)}
        title={fr("Un petit modèle brouillon propose plusieurs mots ; le modèle les vérifie en un seul passage dans ses couches.", "A small draft model proposes several words; the model checks them in a single pass.")}
        className={`${ligne} hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50`}>
        <span className={ico}><Rabbit size={16} strokeWidth={1.7} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">{fr("Décodage spéculatif", "Speculative decoding")}</span>
          <span className="block text-[11.5px] leading-snug text-muted-foreground">
            {!b ? fr("Recherche du brouillon…", "Looking for a draft…")
              : b.etat === "aucun" ? fr("Aucun brouillon : ni publié avec ce modèle, ni petit modèle de sa famille dans le stock", "No draft: none published with this model, no small model of its family in stock")
              : [b.etat === "famille" ? `${fr("Brouillon", "Draft")} ${b.brouillon?.nom ?? ""} (${octets(b.brouillon?.taille_octets ?? 0)})` : `${fr("Brouillon", "Draft")} ${octets(b.brouillon?.taille_octets ?? 0)}`,
                 b.gain ? `${fr("jusqu'à", "up to")} ×${b.gain.toLocaleString(langueActuelle())}` : fr("gain mesuré à la première réponse", "gain measured on the first answer"),
                 fr("retiré seul s'il ralentit", "removed if it slows down"),
                 b.etat === "a_telecharger" && !dansStock ? fr("téléchargé à l'activation", "downloaded when enabled") : null].filter(Boolean).join(" · ")}
          </span>
          {t && t.etat === "en_cours" && <span className="mt-1 block h-1 overflow-hidden rounded-full bg-accent"><span className="block h-full bg-foreground" style={{ width: `${Math.round((t.progression ?? 0) * 100)}%` }} /></span>}
          {t && t.etat === "erreur" && <span className="block text-[11.5px] text-destructive">{t.message}</span>}
        </span>
        <span className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${speculatif ? "bg-foreground" : "bg-foreground/15"}`}>
          <span className={`absolute top-0.5 size-3.5 rounded-full bg-background transition-transform ${speculatif ? "translate-x-4" : "translate-x-0.5"}`} />
        </span>
      </button>
      <a role="menuitem" href={fichier} onClick={(e) => lien(e, fichier)} className={`${ligne} text-foreground hover:bg-accent/60 hover:no-underline`}
        title={fr("Une quantification plus forte (IQ2, IQ1, Q1_0, TQ1_0 pour BitNet) lit moins d'octets par mot, au prix d'un peu de qualité.", "A stronger quantization reads fewer bytes per word, at some quality cost.")}>
        <span className={ico}><Feather size={16} strokeWidth={1.7} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">{fr("Version plus légère", "Lighter version")}</span>
          <span className={sous}>{modele.format} · {octets(modele.taille_octets)}, {fr("voir les versions", "see versions")}</span>
        </span>
        <ChevronRight size={16} className="text-muted-foreground" />
      </a>
      <div className="mx-2 my-1 h-px bg-border" />
      <div className={`${ligne} opacity-50`} aria-disabled="true">
        <span className={ico}><FileText size={16} strokeWidth={1.7} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">{fr("Joindre un document", "Attach a document")}</span>
          <span className={sous}>{fr("Bientôt disponible", "Coming soon")}</span>
        </span>
      </div>
      <button type="button" role="menuitem" onClick={() => setVue("etudiees")} className={`${ligne} hover:bg-accent/60`}>
        <span className={ico}><FlaskConical size={16} strokeWidth={1.7} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-medium">{fr("Techniques étudiées", "Studied techniques")}</span>
          <span className={sous}>{fr("Pas encore applicables", "Not yet applicable")}</span>
        </span>
        <ChevronRight size={16} className="text-muted-foreground" />
      </button>
    </div>
  );
}
