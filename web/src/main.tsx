import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { demarrer, useEtat } from "./api";
import { Coquille } from "./components/Coquille";
import { Toasts } from "./components/commun";
import { t, useLangue } from "./i18n";
import { useRoute } from "./outils";
import { Accueil } from "./pages/Accueil";
import { Appareils } from "./pages/Appareils";
import { Discussion } from "./pages/Discussion";
import { Executer } from "./pages/Executer";
import { Modeles } from "./pages/Modeles";
import { Tableau } from "./pages/Tableau";
import { Tests } from "./pages/Tests";

function Page() {
  const { parties } = useRoute();
  switch (parties[0]) {
    case undefined:
      return <Accueil />;
    case "modeles":
      return <Modeles />;
    case "appareils":
      return <Appareils />;
    case "executer":
      return <Executer />;
    case "discussions":
      return <Discussion />;
    case "tests":
      return <Tests />;
    case "tableau":
      return <Tableau />;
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
    </Coquille>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
