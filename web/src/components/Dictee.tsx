// Dictée : le micro du PC enregistre, la transcription se fait sur le PC avec whisper.cpp (plus rapide, l'edge reste libre).
// Le navigateur produit directement un WAV 16 kHz mono (ce que whisper lit sans ffmpeg) :
// échantillons bruts du micro, puis rééchantillonnage par un OfflineAudioContext.
import { Loader2, Mic, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import { api, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer } from "../outils";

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

// énergie moyenne d'un bloc : sert à dessiner l'onde et à ne pas envoyer un silence à Whisper (qui invente alors des phrases)
function energie(morceaux: Float32Array[]): number {
  let somme = 0, n = 0;
  for (const m of morceaux) for (let i = 0; i < m.length; i += 4) { somme += m[i] * m[i]; n++; }
  return n ? Math.sqrt(somme / n) : 0;
}
const SEUIL_SILENCE = 0.006;
const BARRES = 72;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// Comme un message vocal : l'onde défile pendant l'enregistrement, tout part à Whisper (sur le PC) au stop.
// La barre d'enregistrement recouvre la ligne des boutons de la zone de saisie (le formulaire est en position relative).
export function Dictee({ appareil, ajouter }: { appareil: string; enLigne: boolean; ajouter: (texte: string) => void }) {
  const stock = useEtat((e) => e.stock);
  const parole = stock.filter((m) => m.categorie === "parole").sort((a, b) => Number(b.id.includes("base")) - Number(a.id.includes("base")));
  const [etat, setEtat] = useState<"repos" | "ecoute" | "transcription">("repos");
  const [niveaux, setNiveaux] = useState<number[]>([]);
  const [duree, setDuree] = useState(0);
  const session = useRef<{ ctx: AudioContext; flux: MediaStream; morceaux: Float32Array[]; minuterie: number; horloge: number; debut: number } | null>(null);

  async function commencer() {
    if (!parole.length) {
      if (confirm(fr("La dictée a besoin du modèle Whisper, pas encore téléchargé. Ouvrir Paramètres pour le télécharger ?", "Dictation needs the Whisper model, not downloaded yet. Open Settings to download it?"))) naviguer("/parametres/stockage");
      return;
    }
    try {
      const flux = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const ctx = new AudioContext();
      if (ctx.state === "suspended") await ctx.resume();
      const source = ctx.createMediaStreamSource(flux);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const morceaux: Float32Array[] = [];
      proc.onaudioprocess = (e) => {
        const m = new Float32Array(e.inputBuffer.getChannelData(0));
        morceaux.push(m);
        const v = Math.min(1, Math.sqrt(energie([m]) * 9));
        setNiveaux((l) => [...l.slice(-(BARRES - 1)), v]);
      };
      source.connect(proc);
      proc.connect(ctx.destination);
      const debut = performance.now();
      const minuterie = window.setTimeout(() => arreter(true), DUREE_MAX_S * 1000);
      const horloge = window.setInterval(() => setDuree((performance.now() - debut) / 1000), 250);
      session.current = { ctx, flux, morceaux, minuterie, horloge, debut };
      setNiveaux([]);
      setDuree(0);
      setEtat("ecoute");
    } catch (e: any) {
      const detail = !navigator.mediaDevices ? fr("l'accès au micro n'est pas activé dans cette fenêtre", "microphone access is not enabled in this window")
        : e?.name === "NotFoundError" ? fr("aucun micro détecté sur le PC", "no microphone found on the PC")
        : e?.name === "NotAllowedError" ? fr("accès refusé, autorisez le micro pour EdgesLab", "access denied, allow the microphone for EdgesLab")
        : `${e?.name ?? ""} ${e?.message ?? ""}`.trim();
      toast(`${fr("Micro indisponible", "Microphone unavailable")} : ${detail}`, "erreur");
    }
  }

  // garder = false : la croix, l'enregistrement est jeté
  async function arreter(garder: boolean) {
    const s = session.current;
    if (!s) return;
    session.current = null;
    window.clearTimeout(s.minuterie);
    window.clearInterval(s.horloge);
    s.flux.getTracks().forEach((t) => t.stop());
    const frequence = s.ctx.sampleRate;
    await s.ctx.close();
    setDuree((performance.now() - s.debut) / 1000);
    if (!garder) return setEtat("repos");
    if (energie(s.morceaux) < SEUIL_SILENCE) {
      toast(fr("Aucun son capté : vérifiez le micro choisi dans les réglages son du PC.", "No sound picked up: check the input device in the PC sound settings."), "erreur");
      return setEtat("repos");
    }
    setEtat("transcription");
    try {
      const audio = wav16k(await vers16k(s.morceaux, frequence));
      const r = await api<any>("/api/parole/transcrire", {
        corps: { appareil, modele: parole[0].id, audio: base64(audio), langue: langueActuelle() === "fr" ? "fr" : "auto" },
      });
      const t = (r.texte ?? "").replace(/\[[^\]]*\]/g, "").trim();
      if (t) ajouter(t);
      else toast(fr("Whisper n'a reconnu aucune parole.", "Whisper recognised no speech."), "erreur");
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setEtat("repos");
    }
  }

  const rond = "flex size-8 shrink-0 items-center justify-center rounded-full";
  return (
    <>
      <button type="button" className={`${rond} text-muted-foreground hover:bg-accent hover:text-foreground`} onClick={commencer}
        aria-label={fr("Dicter", "Dictate")} title={fr("Dicter (whisper.cpp sur le PC)", "Dictate (whisper.cpp on the PC)")}>
        <Mic size={17} strokeWidth={1.6} />
      </button>
      {etat !== "repos" && (
        <div className="absolute inset-x-0 bottom-0 z-20 flex items-center gap-2.5 rounded-b-3xl bg-composer-surface px-3 pt-1 pb-3">
          {etat === "ecoute" ? (<>
            <button type="button" className={`${rond} text-muted-foreground hover:bg-accent hover:text-foreground`} onClick={() => arreter(false)}
              aria-label={fr("Annuler l'enregistrement", "Discard recording")} title={fr("Annuler", "Discard")}><X size={18} strokeWidth={1.6} /></button>
            <div className="flex h-10 min-w-0 flex-1 items-center gap-3 rounded-full bg-accent/70 px-3.5">
              <span className="size-2 shrink-0 animate-pulse rounded-full bg-red-500 shadow-[0_0_0_4px_rgb(239_68_68/0.18)]" />
              <span className="w-9 shrink-0 text-[13px] tabular-nums text-foreground">{mmss(duree)}</span>
              <div className="flex h-7 min-w-0 flex-1 items-center gap-[2.5px] overflow-hidden" aria-hidden="true">
                {Array.from({ length: BARRES }, (_, i) => {
                  const v = niveaux[i];
                  return <span key={i} className={`w-[3px] shrink-0 rounded-full ${v != null ? "bg-foreground" : "bg-muted-foreground/30"}`}
                    style={{ height: v != null ? 4 + v * 22 : 4, transition: "height 80ms linear" }} />;
                })}
              </div>
            </div>
            <button type="button" className={`${rond} bg-foreground text-background`} onClick={() => arreter(true)}
              aria-label={fr("Arrêter et transcrire", "Stop and transcribe")} title={fr("Arrêter et transcrire", "Stop and transcribe")}><Square size={11} fill="currentColor" /></button>
          </>) : (
            <div className="flex h-10 flex-1 items-center gap-2.5 rounded-full bg-accent/70 px-3.5 text-[13px] text-muted-foreground">
              <Loader2 size={15} className="animate-spin" />
              {fr("Transcription sur le PC…", "Transcribing on the PC…")} <span className="tabular-nums">{mmss(duree)}</span> {fr("d'audio", "of audio")}
            </div>
          )}
        </div>
      )}
    </>
  );
}
