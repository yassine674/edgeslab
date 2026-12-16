import { useRoute } from "../outils";
import { Regler } from "./Regler";
import { FicheModele } from "./FicheModele";
import { Collection } from "./Collection";

// Modèles : trois onglets (mes modèles, catalogue, choisir pour moi), la fiche d'un modèle, et
// l'optimisation d'un modèle pour un appareil (réglages, puis « discuter avec ces réglages »)
export function Modeles() {
  const { parties, params } = useRoute();
  if (parties[1] === "fiche" && params.get("depot")) return <FicheModele depot={params.get("depot")!} />;
  if (parties[1] === "optimiser") return <Regler />;
  // Mes modèles (cartes) et Ajouter un modèle (recherche) : un écran chacun
  if (!parties[1] || ["rechercher", "catalogue", "choisir"].includes(parties[1])) return <Collection />;
  return <Collection />;
}

