// Dictée : le micro du PC enregistre, la transcription se fait sur le PC avec whisper.cpp (plus rapide, l'edge reste libre).
// Le navigateur produit directement un WAV 16 kHz mono (ce que whisper lit sans ffmpeg) :
// échantillons bruts du micro, puis rééchantillonnage par un OfflineAudioContext.
import { Mic, Square } from "lucide-react";
import { useRef, useState } from "react";
import { api, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer, nombre } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const DUREE_MAX_S = 120;

function wav16k(echantillons: Float32Array): ArrayBuffer {
  const b = new ArrayBuffer(44 + echantillons.length * 2);
  const v = new DataView(b);
  const ecrire = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  ecrire(0, "RIFF");
  v.setUint32(4, 36 + echantillons.length * 2, true);
  ecrire(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, 16000, true);
  v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ecrire(36, "data");
  v.setUint32(40, echantillons.length * 2, true);
  echantillons.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
  return b;
}

async function vers16k(morceaux: Float32Array[], frequence: number): Promise<Float32Array> {
  const n = morceaux.reduce((s, m) => s + m.length, 0);
  const tout = new Float32Array(n);
  let o = 0;
  for (const m of morceaux) {
    tout.set(m, o);
    o += m.length;
  }
  const hors = new OfflineAudioContext(1, Math.ceil((n * 16000) / frequence), 16000);
  const tampon = hors.createBuffer(1, n, frequence);
  tampon.copyToChannel(tout, 0);
  const src = hors.createBufferSource();
  src.buffer = tampon;
  src.connect(hors.destination);
  src.start();
  return (await hors.startRendering()).getChannelData(0);
}

function base64(b: ArrayBuffer): string {
  let s = "";
  const o = new Uint8Array(b);
  for (let i = 0; i < o.length; i += 0x8000) s += String.fromCharCode(...o.subarray(i, i + 0x8000));
  return btoa(s);
}

export function Dictee({ appareil, ajouter }: { appareil: string; enLigne: boolean; ajouter: (texte: string) => void }) {
  const stock = useEtat((e) => e.stock);
  const parole = stock.filter((m) => m.categorie === "parole").sort((a, b) => Number(b.id.includes("base")) - Number(a.id.includes("base")));
  const [etat, setEtat] = useState<"repos" | "ecoute" | "transcription">("repos");
  const [info, setInfo] = useState<string | null>(null);
  const session = useRef<{ ctx: AudioContext; flux: MediaStream; morceaux: Float32Array[]; minuterie: number } | null>(null);

  async function commencer() {
    if (!parole.length) {
      if (confirm(fr("La dictée a besoin du modèle Whisper, pas encore téléchargé. Ouvrir Paramètres pour le télécharger ?", "Dictation needs the Whisper model, not downloaded yet. Open Settings to download it?"))) naviguer("/parametres/stockage");
      return;
    }
    try {
      const flux = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(flux);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const morceaux: Float32Array[] = [];
      proc.onaudioprocess = (e) => morceaux.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      source.connect(proc);
      proc.connect(ctx.destination);
      const minuterie = window.setTimeout(() => arreter(), DUREE_MAX_S * 1000);
      session.current = { ctx, flux, morceaux, minuterie };
      setInfo(null);
      setEtat("ecoute");
    } catch (e: any) {
      const detail = !navigator.mediaDevices ? fr("l'accès au micro n'est pas activé dans cette fenêtre", "microphone access is not enabled in this window")
        : e?.name === "NotFoundError" ? fr("aucun micro détecté sur le PC", "no microphone found on the PC")
        : e?.name === "NotAllowedError" ? fr("accès refusé, autorisez le micro pour EdgesLab", "access denied, allow the microphone for EdgesLab")
        : `${e?.name ?? ""} ${e?.message ?? ""}`.trim();
      toast(`${fr("Micro indisponible", "Microphone unavailable")} : ${detail}`, "erreur");
    }
  }

  async function arreter() {
    const s = session.current;
    if (!s) return;
    session.current = null;
    window.clearTimeout(s.minuterie);
    s.flux.getTracks().forEach((t) => t.stop());
    const frequence = s.ctx.sampleRate;
    await s.ctx.close();
    setEtat("transcription");
    try {
      const audio = wav16k(await vers16k(s.morceaux, frequence));
      const r = await api<any>("/api/parole/transcrire", {
        corps: { appareil, modele: parole[0].id, audio: base64(audio), langue: langueActuelle() === "fr" ? "fr" : "auto" },
      });
      if (r.texte) ajouter(r.texte);
      setInfo(
        `${fr("Transcrit sur le PC en", "Transcribed on the PC in")} ${nombre(r.duree_s, 1)} s` +
          (r.temps_reel ? ` · ${nombre(r.temps_reel, 1)} x ${fr("le temps réel", "real time")}` : ""),
      );
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setEtat("repos");
    }
  }

  return (
    <>
      {info && <span className="dictee-info tres-faible petit num">{info}</span>}
      <button
        type="button"
        className={`btn icone${etat === "ecoute" ? " principal" : " fantome"}`}
        disabled={etat === "transcription"}
        onClick={() => (etat === "ecoute" ? arreter() : commencer())}
        aria-label={etat === "ecoute" ? fr("Arrêter la dictée", "Stop dictation") : fr("Dicter", "Dictate")}
        title={etat === "transcription" ? fr("Transcription sur le PC", "Transcribing on the PC") : etat === "ecoute" ? fr("Arrêter la dictée", "Stop dictation") : fr("Dicter (whisper.cpp sur le PC)", "Dictate (whisper.cpp on the PC)")}
      >
        {etat === "ecoute" ? <Square size={13} /> : <Mic size={15} />}
      </button>
    </>
  );
}
