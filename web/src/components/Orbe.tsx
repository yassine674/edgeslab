// Orbe d'état d'un edge : une petite sphère vivante au lieu d'un simple point de couleur.
// Chaque état a sa forme, pas seulement sa couleur (lisible sans distinguer les couleurs) :
// réfléchit = tourbillon, charge un modèle = anneau qui tourne, reçoit un fichier = anneau en pointillés qui défile,
// aide un découpage = satellite en orbite, disponible = respiration lente, hors ligne = anneau vide barré,
// erreur = point d'exclamation, en attente = anneau pointillé lent.
import type { Appareil, Tache } from "../api";
import { langueActuelle } from "../i18n";
import { etatEdge } from "../outils";

export type EtatOrbe = "pense" | "charge" | "transfert" | "aide" | "repos" | "hors" | "erreur" | "attente";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function etatOrbe(a: Appareil, taches: Record<string, Tache>): EtatOrbe {
  const e = etatEdge(a, taches);
  if (e === "hors") return "hors";
  if (e === "erreur") return "erreur";
  const type = a.activite?.type;
  if (type === "chargement") return "charge";
  if (type === "envoi") return "transfert";
  if (type) return "pense";
  if (a.aide?.actif) return "aide";
  return "repos";
}

export function libelleOrbe(e: EtatOrbe): string {
  return {
    pense: fr("Au travail", "Working"),
    charge: fr("Charge un modèle", "Loading a model"),
    transfert: fr("Reçoit un fichier", "Receiving a file"),
    aide: fr("Porte des couches d'un modèle découpé", "Holds layers of a split model"),
    repos: fr("Disponible", "Available"),
    hors: fr("Hors connexion", "Offline"),
    erreur: fr("Erreur", "Error"),
    attente: fr("En attente d'approbation", "Waiting for approval"),
  }[e];
}

export function Orbe({ etat, taille = 14, titre }: { etat: EtatOrbe; taille?: number; titre?: string }) {
  const nom = titre ?? libelleOrbe(etat);
  return (
    <span className={`orbe o-${etat}`} style={{ "--t": `${taille}px` } as React.CSSProperties} role="img" aria-label={nom} title={nom}>
      <span className="orbe-halo" />
      <span className="orbe-coeur" />
      {(etat === "charge" || etat === "transfert" || etat === "attente" || etat === "hors") && (
        <svg className="orbe-anneau" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r="8.6" />
        </svg>
      )}
      {etat === "hors" && (
        <svg className="orbe-signe" viewBox="0 0 20 20" aria-hidden>
          <path d="M5.5 14.5 14.5 5.5" />
        </svg>
      )}
      {etat === "erreur" && (
        <svg className="orbe-signe" viewBox="0 0 20 20" aria-hidden>
          <path d="M10 5.6v5.2" />
          <circle cx="10" cy="14.1" r="0.6" />
        </svg>
      )}
      {etat === "aide" && <span className="orbe-satellite" />}
    </span>
  );
}
