// Interface de l'edge : le petit site de l'agent (discussions de l'appareil, même PC éteint). Le PC l'ouvre à travers
// la liaison SSH déjà établie (aucun port ouvert) ; l'accès depuis le réseau local de l'appareil est un réglage, éteint
// par défaut.
import { ExternalLink, MessagesSquare, Wifi } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast, type Appareil } from "../api";
import { Rangee } from "./Fluent";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);
type Reglage = { port: number; lan: boolean; ecoute: string };

export function ouvrirInterface(a: Appareil) {
  const theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  window.open(`/api/appareils/${a.id}/interface/?theme=${theme}`, "_blank", "noopener");
}

export function InterfaceEdge({ a, seulementLan }: { a: Appareil; seulementLan?: boolean }) {
  const [r, setR] = useState<Reglage | null>(null);
  const [occupe, setOccupe] = useState(false);
  useEffect(() => {
    if (!a.en_ligne) return;
    api<Reglage>(`/api/appareils/${a.id}/interface-reglage`).then(setR, () => setR(null));
  }, [a.id, a.en_ligne]);

  const ouvrir = () => {
    const theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    window.open(`/api/appareils/${a.id}/interface/?theme=${theme}`, "_blank", "noopener");
  };
  const regler = async (lan: boolean) => {
    setOccupe(true);
    try {
      setR(await api<Reglage>(`/api/appareils/${a.id}/interface-reglage`, { methode: "POST", corps: { lan } }));
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setOccupe(false);
    }
  };

  return (
    <>
      {!seulementLan && <Rangee
        icone={<MessagesSquare size={20} strokeWidth={1.6} />}
        titre={fr("Interface de l'edge", "Edge interface")}
        description={fr("Les discussions de cet appareil, consultables même quand le PC est éteint", "This device's conversations, available even when the PC is off")}
        droite={
          <button className="btn" disabled={!a.en_ligne} onClick={ouvrir}>
            <ExternalLink size={14} /> {fr("Ouvrir", "Open")}
          </button>
        }
      />}
      <Rangee
        icone={<Wifi size={20} strokeWidth={1.6} />}
        titre={fr("Accessible depuis le réseau local", "Reachable from the local network")}
        description={
          r?.lan
            ? fr(`Ouverte sur le port ${r.port} : tout appareil du réseau peut l'utiliser`, `Open on port ${r.port}: any device on the network can use it`)
            : fr("Non : seule la personne devant l'appareil (ou EdgesLab) y accède", "No: only someone at the device (or EdgesLab) can reach it")
        }
        droite={
          <span className="segmente" role="group" aria-label={fr("Accès réseau local", "Local network access")}>
            <button aria-pressed={r ? !r.lan : true} disabled={!r || occupe} onClick={() => regler(false)}>{fr("Non", "No")}</button>
            <button aria-pressed={!!r?.lan} disabled={!r || occupe} onClick={() => regler(true)}>{fr("Oui", "Yes")}</button>
          </span>
        }
      />
    </>
  );
}

export const ReglageLanEdge = ({ a }: { a: Appareil }) => <InterfaceEdge a={a} seulementLan />;
