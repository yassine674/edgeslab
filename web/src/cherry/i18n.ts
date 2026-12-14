// Remplace react-i18next pour les composants repris de Cherry Studio.
import { langueActuelle } from "../i18n";

const TEXTES: Record<string, [string, string]> = {
  "common.all": ["Tous", "All"],
  "common.close": ["Fermer", "Close"],
  "common.loading": ["Chargement…", "Loading…"],
  "common.retry": ["Réessayer", "Retry"],
  "marketplace.catalog_load_failed": ["Le catalogue n'a pas pu être chargé.", "The catalog could not be loaded."],
  "marketplace.categories": ["Catégories", "Categories"],
  "marketplace.no_results": ["Aucun modèle", "No models"],
  "marketplace.no_results_description": ["Essaie un autre mot ou un autre usage.", "Try another word or use."],
  "settings.models.filter.scroll_left": ["Défiler à gauche", "Scroll left"],
  "settings.models.filter.scroll_right": ["Défiler à droite", "Scroll right"],
};

export function useTranslation() {
  const t = (cle: string) => {
    const x = TEXTES[cle];
    return x ? (langueActuelle() === "fr" ? x[0] : x[1]) : cle;
  };
  return { t };
}
