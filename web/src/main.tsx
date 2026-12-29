import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./cherry/cherry.css";
import { demarrer, useEtat } from "./api";
import { Coquille } from "./components/Coquille";
import { Ouverture } from "./components/Ouverture";
import { Toasts } from "./components/commun";
import { t, useLangue } from "./i18n";
import { naviguer, useRoute } from "./outils";
import { Accueil } from "./pages/Accueil";
import { Appareils } from "./pages/Appareils";
import { Parametres } from "./pages/Parametres";
import { Discussion } from "./pages/Discussion";
import { Modeles } from "./pages/Modeles";
import { Benchmark } from "./pages/Benchmark";
import { Entrainer } from "./pages/Entrainer";
import { Tests } from "./pages/Tests";

// les composants repris de Cherry Studio lisent le mode sombre dans la classe « dark » de <html>
const racine = document.documentElement;
const suivreTheme = () => racine.classList.toggle("dark", (racine.dataset.theme || "dark") === "dark");
suivreTheme();
new MutationObserver(suivreTheme).observe(racine, { attributes: true, attributeFilter: ["data-theme"] });


// anciennes adresses (avant la réorganisation) -> nouvelles

function Rediriger({ vers }: { vers: string }) {
  useEffect(() => naviguer(vers, true), [vers]);
  return null;
}

function Page() {
  const { parties, params } = useRoute();
  switch (parties[0]) {
    case undefined:
      return <Accueil />;
    case "modeles":
      return <Modeles />;
    case "appareils":
      return <Appareils />;
    case "discuter":
      return <Discussion />;
    case "images":          // l'ancienne page Images : la création d'images se fait maintenant dans Discuter
      return <Rediriger vers="/discuter" />;
    case "tests":
      return <Tests />;
    case "benchmark":
      return <Benchmark />;
    case "entrainer":
      return <Entrainer />;
    case "resultats":
      return <Rediriger vers="/benchmark/resultats" />;
    case "parametres":
      return <Parametres />;
    case "comptes":
      return <Rediriger vers="/parametres/comptes" />;
    case "executer":
      return <Rediriger vers={`/modeles/optimiser?${params}`} />;
    case "discussions":
      return <Rediriger vers={`/discuter${parties[1] ? `/${parties[1]}` : ""}`} />;
    case "tableau":
      return <Rediriger vers="/benchmark/resultats" />;
    default:
      return <Accueil />;
  }
}

function App() {
  useLangue();
  const pret = useEtat((e) => e.pret);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    demarrer().catch((e) => setErreur(String(e.message ?? e)));
  }, []);
  if (erreur)
    return (
      <div style={{ display: "grid", placeItems: "center", height: "100%", padding: 24 }}>
        <div className="erreur-bloc">
          {t("Erreur de connexion au PC")} : {erreur}
        </div>
      </div>
    );
  return (
    <Coquille>
      {pret ? <Page /> : <div className="page" />}
      <Toasts />
      <Ouverture />
    </Coquille>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
