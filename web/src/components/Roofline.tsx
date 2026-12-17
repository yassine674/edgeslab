// Roofline : ce que le matériel permet pour le modèle chargé, et la part que l'appareil en atteint
// (serveur/edgeslab/roofline.py). L'écriture est limitée par la bande passante mémoire, la lecture du prompt par le calcul.
import { Gauge } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { langueActuelle } from "../i18n";
import { nombre } from "../outils";
import { Depliable } from "./Fluent";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type Roof = {
  roofline: null | {
    ecriture: { plafond: number; mesure: number | null; efficacite: number | null; attendu: number | null; au_plafond: boolean; part_kv: number };
    lecture: { gflops: number | null; gflops_max: number | null; efficacite: number | null };
    intensite: number | null;
  };
  rendement: number | null;
  mesures: number;
};

export function RooflineAppareil({ appareil, modele }: { appareil: string; modele: string }) {
  const [r, setR] = useState<Roof | null>(null);
  useEffect(() => {
    api<Roof>(`/api/appareils/${appareil}/roofline?modele=${encodeURIComponent(modele)}`).then(setR, () => setR(null));
  }, [appareil, modele]);
  const x = r?.roofline;
  if (!x) return null;
  const e = x.ecriture;
  const pct = e.efficacite ? Math.round(100 * e.efficacite) : null;
  return (
    <Depliable ouvert
      icone={<Gauge size={20} strokeWidth={1.6} />}
      titre={fr("Ce que le matériel permet", "What the hardware allows")}
      description={
        e.mesure
          ? fr(`Écriture à ${pct} % du plafond de la mémoire`, `Writing at ${pct}% of the memory ceiling`)
          : fr("Plafond de la mémoire en écriture ; envoyez un message pour comparer", "Memory ceiling for writing; send a message to compare")
      }
    >
      <div className="roof">
        <div className="roof-ligne">
          <span>{fr("Écriture", "Writing")} <span className="tres-faible petit">· {fr("limitée par la bande passante mémoire", "limited by memory bandwidth")}</span></span>
          <span className="num">
            {e.mesure ? `${nombre(e.mesure, 1)} / ` : ""}{nombre(e.plafond, 1)} tok/s
          </span>
        </div>
        <div className="roof-barre" aria-hidden>
          <i style={{ width: `${Math.min(100, pct ?? 0)}%` }} className={e.au_plafond ? "plein" : undefined} />
          {e.attendu && <b style={{ left: `${Math.min(100, (100 * e.attendu) / e.plafond)}%` }} title={fr("vitesse attendue de cet appareil", "this device's expected speed")} />}
        </div>
        <p className="petit tres-faible" style={{ margin: 0 }}>
          {e.au_plafond
            ? fr("L'appareil est collé au plafond : aucun réglage n'ira beaucoup plus vite, seul un modèle plus léger ou une mémoire plus rapide aidera.", "The device is at the ceiling: no setting will go much faster, only a lighter model or faster memory will help.")
            : fr("Il reste de la marge : voir les constats de santé, ou lancer le test « Auto-optimisation ».", "There is headroom: see the health findings, or run the “Auto-tuning” test.")}
          {e.part_kv > 0.02 && ` ${fr(`Le cache KV représente ${Math.round(100 * e.part_kv)} % des octets lus par token au contexte actuel.`, `The KV cache is ${Math.round(100 * e.part_kv)}% of the bytes read per token at the current context.`)}`}
        </p>
        {x.lecture.gflops && (
          <div className="roof-ligne">
            <span>{fr("Lecture du prompt", "Prompt reading")} <span className="tres-faible petit">· {fr("limitée par le calcul", "limited by compute")}</span></span>
            <span className="num">{nombre(x.lecture.gflops, 0)} GFLOP/s{x.lecture.gflops_max ? ` / ${nombre(x.lecture.gflops_max, 0)}` : ""}</span>
          </div>
        )}
        <p className="tres-faible petit" style={{ margin: 0 }}>
          {r?.rendement
            ? fr(`Rendement recalé sur ${r.mesures} mesures : ${Math.round(100 * r.rendement)} % du plafond en moyenne.`, `Efficiency calibrated on ${r.mesures} measurements: ${Math.round(100 * r.rendement)}% of the ceiling on average.`)
            : fr("Le rendement est recalé après trois réponses mesurées sans incident.", "Efficiency is calibrated after three clean measured answers.")}
        </p>
      </div>
    </Depliable>
  );
}
