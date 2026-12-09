// Bouton « Dépanner » de la page d'un appareil : ce qui est vérifié, la cause principale et ce qu'on peut faire
// (voir Depannage.tsx ; les vérifications viennent de /api/appareils/{id}/depannage).
import { Stethoscope } from "lucide-react";
import { useState } from "react";
import type { Appareil } from "../api";
import { langueActuelle } from "../i18n";
import { Depannage } from "./Depannage";

export function Analyser({ a }: { a: Appareil }) {
  const [ouvert, setOuvert] = useState(0);        // change à chaque clic : relance les vérifications
  return (
    <>
      <button className="btn petit" onClick={() => setOuvert(ouvert + 1)}>
        <Stethoscope size={13} /> {langueActuelle() === "fr" ? "Dépanner" : "Troubleshoot"}
      </button>
      {ouvert > 0 && (
        <div style={{ width: "100%" }}>
          <Depannage key={ouvert} appareil={a.id} nom={a.nom} />
        </div>
      )}
    </>
  );
}
