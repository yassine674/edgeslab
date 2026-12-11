import { useState } from "react";
import { LogoModele } from "./LogoModele";

// image de profil de l'auteur (comme sur Hugging Face) ; à défaut, le monogramme du modèle
export function Avatar({ auteur, nom }: { auteur: string; nom: string }) {
  const [echec, setEchec] = useState(false);
  if (echec) return <LogoModele nom={nom} />;
  return <img className="avatar-hf" src={`/api/catalogue/avatar?auteur=${encodeURIComponent(auteur)}`} alt="" loading="lazy" onError={() => setEchec(true)} />;
}
