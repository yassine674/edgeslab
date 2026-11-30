// partage d'écran : noVNC dans le navigateur <-> PC <-> agent <-> serveur VNC de l'appareil.
// Le tunnel n'existe que tant que ce panneau est ouvert (rien ne tourne sur l'appareil sinon).
import RFB from "@novnc/novnc";
import { Maximize2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Appareil } from "../api";
import { t } from "../i18n";
import { octets } from "../outils";
import { MarqueAppareil } from "./commun";

export function Ecran({ a, fermer }: { a: Appareil; fermer: () => void }) {
  const zone = useRef<HTMLDivElement>(null);
  const [etat, setEtat] = useState<"connexion" | "ok" | "erreur">("connexion");
  const [message, setMessage] = useState("");
  const ramAvant = useRef(a.mesure?.ram_utilisee ?? 0);
  const [cout, setCout] = useState<number | null>(null);

  useEffect(() => {
    if (!zone.current) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let rfb: any;
    try {
      rfb = new RFB(zone.current, `${proto}://${location.host}/api/appareils/${a.id}/ecran`, { wsProtocols: ["binary"] });
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.addEventListener("connect", () => {
        setEtat("ok");
        setTimeout(() => {
          // coût mémoire du partage : différence de RAM utilisée sur l'appareil
          const apres = (window as any).__derniereRam?.[a.id];
          if (apres) setCout(Math.max(0, apres - ramAvant.current));
        }, 4000);
      });
      rfb.addEventListener("disconnect", (e: any) => {
        setEtat(e.detail?.clean ? "erreur" : "erreur");
        setMessage(e.detail?.clean ? "" : "connexion interrompue");
      });
      rfb.addEventListener("credentialsrequired", () => {
        setEtat("erreur");
        setMessage("le serveur VNC de l'appareil demande un mot de passe");
      });
    } catch (e: any) {
      setEtat("erreur");
      setMessage(String(e?.message ?? e));
    }
    const clavier = (e: KeyboardEvent) => e.key === "Escape" && fermer();
    window.addEventListener("keydown", clavier);
    return () => {
      window.removeEventListener("keydown", clavier);
      try {
        rfb?.disconnect();
      } catch {
        /* déjà fermé */
      }
    };
  }, [a.id]);

  useEffect(() => {
    (window as any).__derniereRam = { ...((window as any).__derniereRam ?? {}), [a.id]: a.mesure?.ram_utilisee };
  }, [a.mesure?.ram_utilisee]);

  return (
    <div
      role="dialog"
      aria-label={t("Partage d'écran")}
      style={{ position: "fixed", inset: 0, background: "rgb(0 0 0 / 0.55)", zIndex: 50, display: "grid", placeItems: "center", padding: 24 }}
      onClick={(e) => e.target === e.currentTarget && fermer()}
    >
      <div className="cadre" style={{ width: "min(1200px, 100%)", height: "min(820px, 100%)", display: "grid", gridTemplateRows: "auto 1fr auto", overflow: "hidden", boxShadow: "var(--shadow)" }}>
        <div className="cadre-tete">
          <MarqueAppareil a={a} petite />
          {a.nom}
          <span className="tres-faible petit" style={{ fontWeight: 400 }}>
            {etat === "connexion" ? "…" : etat === "ok" ? t("Partage d'écran") : message || t("Erreur")}
          </span>
          <span style={{ marginLeft: "auto", display: "flex", gap: 4 }}>
            <button className="btn fantome petit icone" aria-label="plein écran" onClick={() => zone.current?.requestFullscreen?.()}>
              <Maximize2 size={14} />
            </button>
            <button className="btn fantome petit icone" aria-label={t("Fermer l'écran")} onClick={fermer}>
              <X size={15} />
            </button>
          </span>
        </div>
        <div ref={zone} style={{ background: "#000", minHeight: 0, position: "relative" }}>
          {etat === "erreur" && (
            <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#ddd", padding: 24, textAlign: "center" }}>
              {message || t("Erreur")}
            </div>
          )}
        </div>
        <div className="tres-faible petit" style={{ padding: "8px 14px", borderTop: "1px solid var(--hairline)", display: "flex", gap: 16 }}>
          <span>{t("Le partage ne tourne que pendant que ce panneau est ouvert.")}</span>
          {cout != null && (
            <span style={{ marginLeft: "auto" }}>
              {t("Mémoire")} : <span className="num">+{octets(cout)}</span> ({t("Mesuré").toLowerCase()})
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// partage d'écran affiché DANS le cadre de l'appareil (page de l'appareil)
export function VncDirect({ a, plein }: { a: Appareil; plein?: number }) {
  const zone = useRef<HTMLDivElement>(null);
  const [etat, setEtat] = useState<"connexion" | "ok" | "erreur">("connexion");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!zone.current) return;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let rfb: any;
    try {
      rfb = new RFB(zone.current, `${proto}://${location.host}/api/appareils/${a.id}/ecran`, { wsProtocols: ["binary"] });
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.addEventListener("connect", () => setEtat("ok"));
      rfb.addEventListener("disconnect", () => {
        setEtat("erreur");
        setMessage("connexion interrompue");
      });
      rfb.addEventListener("credentialsrequired", () => {
        setEtat("erreur");
        setMessage("le serveur VNC de l'appareil demande un mot de passe");
      });
    } catch (e: any) {
      setEtat("erreur");
      setMessage(String(e?.message ?? e));
    }
    return () => {
      try {
        rfb?.disconnect();
      } catch {
        /* déjà fermé */
      }
    };
  }, [a.id]);
  useEffect(() => {
    if (plein) zone.current?.requestFullscreen?.();
  }, [plein]);
  return (
    <span className="vnc-direct" ref={zone}>
      {etat !== "ok" && <span className="vnc-etat">{etat === "connexion" ? t("Connexion…") : message || t("Erreur")}</span>}
    </span>
  );
}
