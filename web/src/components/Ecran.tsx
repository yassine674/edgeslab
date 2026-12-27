// partage d'écran : noVNC dans le navigateur <-> PC <-> agent <-> serveur VNC de l'appareil.
// Le tunnel n'existe que tant que ce panneau est ouvert (rien ne tourne sur l'appareil sinon).
import RFB from "@novnc/novnc";
import { useEffect, useRef, useState } from "react";
import type { Appareil } from "../api";
import { t } from "../i18n";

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
