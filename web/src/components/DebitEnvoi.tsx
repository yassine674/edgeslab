// Pendant l'envoi d'un modèle : pourcentage, vitesse et temps restant, calculés depuis la progression elle-même.
import { useRef } from "react";
import { langueActuelle } from "../i18n";
import { nombre } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function DebitEnvoi({ progression, taille }: { progression: number; taille?: number }) {
  const depart = useRef({ t: performance.now(), p: progression });
  const secondes = (performance.now() - depart.current.t) / 1000;
  const parSeconde = secondes > 5 ? (progression - depart.current.p) / secondes : 0;
  const mo = parSeconde && taille ? (parSeconde * taille) / 1e6 : 0;
  const reste = parSeconde ? (1 - progression) / parSeconde : 0;
  return (
    <>
      <span className="num">
        {Math.round(progression * 100)} %
        {mo > 0 && ` · ${nombre(mo, 1)} ${fr("Mo/s", "MB/s")}`}
        {reste > 0 && ` · ${fr("reste", "left")} ${reste < 90 ? `${Math.round(reste)} s` : `${Math.round(reste / 60)} min`}`}
      </span>
      {mo > 0 && mo < 1 && (
        <span className="tres-faible">
          {fr("Liaison lente : sur le même réseau que l'appareil, l'envoi est bien plus rapide.", "Slow link: on the same network as the device, sending is much faster.")}
        </span>
      )}
    </>
  );
}
