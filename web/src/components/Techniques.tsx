// Nouvelle discussion > Techniques : ce qu'on peut activer pour faire tourner un modèle trop gros ou trop lent.
// Décodage spéculatif (brouillon du modèle), répartition des couches entre les edges d'un groupe, version plus légère.
// Le streaming (poids lus sur le disque) garde son propre bloc, juste au-dessus (ChoixStreaming).
import { useEffect, useState } from "react";
import { api, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { lien, octets } from "../outils";
import { BarreRepartition, type Plan } from "./Repartition";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

// gain : vitesse avec brouillon / sans (estimation.py, gain_speculatif) ; sous 1 pour un modèle à experts (mesuré)
type Brouillon = { etat: "present" | "a_telecharger" | "aucun"; brouillon: { fichier: string; taille_octets: number; genre: string } | null; gain?: number };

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

  const pret = !speculatif || dansStock || b?.etat === "present";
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
  const fiche = `/modeles/fiche?depot=${encodeURIComponent(modele.depot)}`;
  const avecCouches = plan && couches !== undefined && setCouches && plan.appareils.length > 1
    && plan.appareils.some((x) => x.couches > 0);

  return (
    <section className="tq" aria-label={fr("Techniques", "Techniques")}>
      <h3>{fr("Techniques", "Techniques")}</h3>

      <div className="tq-ligne" data-actif={speculatif || undefined} data-indispo={b?.etat === "aucun" || undefined}>
        <div className="tq-texte">
          <b>{fr("Décodage spéculatif", "Speculative decoding")}</b>
          <p>
            {fr("Un petit modèle brouillon, gardé en mémoire, propose plusieurs mots ; le modèle les vérifie en un seul passage dans ses couches. En streaming, c'est une seule lecture du disque pour plusieurs mots.",
              "A small draft model kept in memory proposes several words; the model checks them in a single pass through its layers. Streamed, that is one disk read for several words.")}
          </p>
          <small className="num">
            {!b ? fr("Recherche du brouillon…", "Looking for a draft…")
              : b.etat === "aucun" ? fr("Ce modèle ne publie pas de brouillon.", "This model publishes no draft.")
              : <>
                  {fr("Brouillon", "Draft")} {b.brouillon?.genre} · {octets(b.brouillon?.taille_octets ?? 0)}
                  {b.etat === "present" || dansStock ? fr(" · sur le PC", " · on the PC") : fr(" · téléchargé à l'activation", " · downloaded when enabled")}
                  {b.gain != null && b.gain >= 1 && ` · ≈ ×${b.gain.toLocaleString(langueActuelle())} ${fr("(3,2 mots par passage, mesuré)", "(3.2 words per pass, measured)")}`}
                </>}
          </small>
          {b?.gain != null && b.gain < 1 && (
            <small className="gd-alerte">
              {fr(`Déconseillé ici : modèle à experts. Chaque mot vérifié choisit ses propres experts, le bloc lit bien plus de poids. Mesuré sur Qwen4-35B : ${Math.round((1 - b.gain) * 100)} % plus lent.`,
                `Not advised here: mixture-of-experts model. Each checked word picks its own experts, so the block reads far more weights. Measured on Qwen4-35B: ${Math.round((1 - b.gain) * 100)} % slower.`)}
            </small>
          )}
          {t && t.etat === "en_cours" && (
            <span className="tq-progres" role="progressbar" aria-valuenow={Math.round((t.progression ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
              <span style={{ width: `${Math.round((t.progression ?? 0) * 100)}%` }} />
            </span>
          )}
          {t && t.etat === "erreur" && <small className="erreur-texte">{t.message}</small>}
        </div>
        {b && b.etat !== "aucun" && (
          <button type="button" className="st-bascule" aria-pressed={speculatif} onClick={() => activer(!speculatif)}>
            <span className="st-piste" aria-hidden="true"><span /></span>
            {fr("Activer", "Enable")}
          </button>
        )}
      </div>

      {avecCouches && (
        <div className="tq-ligne tq-colonne">
          <div className="tq-texte">
            <b>{fr("Répartition des couches", "Layer split")}</b>
            <p>
              {plan!.streaming
                ? fr("Chaque aide garde ses couches en mémoire ; le principal lit les autres sur son disque. Plus les aides en portent, moins il y a à lire.",
                  "Each helper keeps its layers in memory; the main edge reads the others from its disk. The more the helpers hold, the less there is to read.")
                : fr("Glissez les curseurs : nombre de couches porté par chaque edge.", "Drag the sliders: number of layers held by each edge.")}
            </p>
          </div>
          <BarreRepartition plan={plan!} couches={couches ?? plan!.appareils.map((x) => x.couches)} changer={setCouches!} />
        </div>
      )}

      <div className="tq-ligne">
        <div className="tq-texte">
          <b>{fr("Version plus légère", "Lighter version")}</b>
          <p>
            {fr(`${modele.format} · ${octets(modele.taille_octets)}. Une quantification plus forte (IQ2, IQ1, Q1_0, TQ1_0 pour BitNet) lit moins d'octets par mot, au prix d'un peu de qualité.`,
              `${modele.format} · ${octets(modele.taille_octets)}. A stronger quantization (IQ2, IQ1, Q1_0, TQ1_0 for BitNet) reads fewer bytes per word, at some quality cost.`)}
          </p>
        </div>
        <a className="btn petit" href={fiche} onClick={(e) => lien(e, fiche)}>{fr("Voir les versions", "See versions")}</a>
      </div>

      <details className="tq-autres">
        <summary>{fr("Techniques étudiées, pas encore applicables", "Techniques studied, not yet applicable")}</summary>
        <ul>
          <li><b>LittleBit</b> · {fr("0,1 bit par poids, mais il faut réentraîner le modèle et des calculs que llama.cpp n'a pas.", "0.1 bit per weight, but the model must be retrained and llama.cpp lacks the kernels.")}</li>
          <li><b>AirLLM</b> · {fr("couche par couche depuis le disque : c'est le streaming ci-dessus, en mieux pour les modèles à experts.", "layer by layer from disk: that is the streaming above, better for mixture-of-experts models.")}</li>
          <li><b>prima.cpp, distributed-llama</b> · {fr("moteurs trop anciens pour Qwen4.", "engines too old for Qwen4.")}</li>
        </ul>
      </details>
    </section>
  );
}
