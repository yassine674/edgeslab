// Fenêtre d'ouverture du Catalogue : elle lit les edges (mémoire, accélération), laisse choisir un appareil ou en grouper
// plusieurs, donne la mémoire totale et un conseil, demande si la vitesse compte, puis remplit le catalogue.
// Chaque ligne du raisonnement vient de chiffres réels (matériel lu, calcul de taille), jamais d'un texte écrit en dur.
import { Check, Layers, X } from "lucide-react";
import { useState } from "react";
import { api, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { octets } from "../outils";
import { type LigneRz, Raisonnement } from "./Raisonnement";

const GO_PAR_MD = 0.62;      // même règle que guide.tient_peut_etre : ~0,62 Go par milliard de paramètres en Q4
const PART_UTILE = 0.7;      // part de la mémoire qu'on peut vraiment donner aux poids + cache

export type SortieAssistant = { guide: any; appareils: string[]; ram: number; curseur: string; complet: boolean };

export function AssistantCatalogue({ onFermer, onFini }: { onFermer: () => void; onFini: (s: SortieAssistant) => void }) {
  const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);
  const tous = Object.values(useEtat((e) => e.appareils)).filter((a) => a.statut === "approuve");
  const [choisis, setChoisis] = useState<string[]>([]);
  const [stade, setStade] = useState(0);              // 0 appareils, 1 mémoire et conseil, 2 vitesse, 3 remplissage
  const [curseur, setCurseur] = useState("equilibre");
  const [erreur, setErreur] = useState<string | null>(null);

  const sel = tous.filter((a) => choisis.includes(a.id));
  const ram = sel.reduce((s, a) => s + (a.materiel?.ram_totale ?? 0), 0);
  const md = (ram * PART_UTILE) / (GO_PAR_MD * 1024 ** 3);
  const groupe = sel.length > 1;
  const bascule = (id: string) => setChoisis((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const etapes = [
    { cle: "appareils", titre: fr("Appareils", "Devices"), sous: fr("Je regarde vos appareils", "I look at your devices") },
    { cle: "memoire", titre: fr("Mémoire", "Memory"), sous: fr("Je calcule la mémoire totale", "I add up the memory") },
    { cle: "vitesse", titre: fr("Vitesse", "Speed"), sous: fr("Vous choisissez la priorité", "You pick the priority") },
    { cle: "catalogue", titre: "Catalogue", sous: fr("Je remplis le catalogue", "I fill the catalogue") },
  ];
  const lignes: LigneRz[] = tous.map((a) => ({
    etape: "appareils", niveau: a.en_ligne ? "ok" : "mal",
    texte: `${a.nom} · ${a.fiche.nom_carte} · ${a.acceleration === "cpu" ? "CPU" : a.acceleration.toUpperCase()}${a.en_ligne ? "" : ` · ${fr("hors ligne", "offline")}`}`,
    valeur: octets(a.materiel?.ram_totale),
  }));
  if (stade >= 1 && sel.length) {
    lignes.push({ etape: "memoire", niveau: "info", texte: groupe ? fr(`Groupe de ${sel.length} appareils : mémoire additionnée`, `Group of ${sel.length} devices: memory added`) : fr("Un seul appareil", "A single device"), valeur: octets(ram) });
    lignes.push({ etape: "memoire", niveau: "ok", texte: fr(`Jusqu'à environ ${Math.floor(md)} milliards de paramètres en 4 bits (70 % de la mémoire pour les poids et le cache)`, `Up to about ${Math.floor(md)} billion parameters at 4 bits (70 % of memory for weights and cache)`) });
    if (groupe) lignes.push({ etape: "memoire", niveau: "info", texte: fr("Les couches se répartissent entre les appareils : la vitesse est celle du plus lent, et le réseau entre eux compte.", "Layers are split across devices: speed is that of the slowest, and the link between them matters.") });
    if (sel.some((a) => !a.en_ligne)) lignes.push({ etape: "memoire", niveau: "mal", texte: fr("Un appareil choisi est hors ligne : le groupe ne tournerait pas maintenant.", "A chosen device is offline: the group would not run now.") });
  }
  if (stade >= 2) lignes.push({ etape: "vitesse", niveau: "ok", texte: ({ intelligence: fr("Intelligence d'abord : le plus gros qui tient", "Intelligence first: the biggest that fits"), equilibre: fr("Équilibré", "Balanced"), rapidite: fr("Rapidité d'abord : modèles plus petits", "Speed first: smaller models") } as any)[curseur] });

  async function remplir() {
    setStade(3);
    setErreur(null);
    const corps = { usage: "discussion", curseur, francais: true, appareils: choisis, groupe: groupe };
    try {
      // la sélection de l'application d'abord (immédiate) : la fenêtre se ferme, puis Hugging Face complète
      const guide = await api("/api/guide", { corps: { ...corps, rapide: true } });
      onFini({ guide, appareils: choisis, ram, curseur, complet: false });
      api("/api/guide", { corps })
        .then((g) => onFini({ guide: g, appareils: choisis, ram, curseur, complet: true }))
        .catch(() => onFini({ guide, appareils: choisis, ram, curseur, complet: true }));
    } catch (e: any) {
      setErreur(e.message);
    }
  }

  return (
    <div className="voile" role="dialog" aria-modal="true" aria-label={fr("Guide du catalogue", "Catalogue guide")}>
      <div className="dialogue">
        <div className="dialogue-tete">
          <h2>
            <Layers size={20} /> {fr("Remplir le catalogue pour vos appareils", "Fill the catalogue for your devices")}
            <button className="btn fantome petit" onClick={onFermer} aria-label={fr("Fermer", "Close")}><X size={14} /></button>
          </h2>
        </div>
        <div className="dialogue-corps">
          <Raisonnement titre={fr("Raisonnement", "Reasoning")} etapes={etapes} lignes={lignes} actif={stade} />
          {stade === 0 && (
            <div>
              <p className="faible petit">{fr("Choisissez un appareil, ou plusieurs pour former un groupe.", "Pick one device, or several to form a group.")}</p>
              {tous.length === 0 && <p className="tres-faible">{fr("Aucun appareil ajouté : le catalogue sera rempli pour le PC seulement.", "No device added: the catalogue will be filled without device info.")}</p>}
              <div style={{ display: "grid", gap: 6 }}>
                {tous.map((a) => (
                  <label key={a.id} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
                    <input type="checkbox" checked={choisis.includes(a.id)} onChange={() => bascule(a.id)} />
                    <span>{a.nom}</span>
                    <span className="tres-faible petit">{octets(a.materiel?.ram_totale)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
          {stade === 2 && (
            <div>
              <p className="faible petit">{fr("La vitesse de réponse compte-t-elle pour vous ?", "Does response speed matter to you?")}</p>
              <div className="segmente" role="group">
                {[["intelligence", fr("Non : le plus intelligent", "No: the smartest")], ["equilibre", fr("Équilibré", "Balanced")], ["rapidite", fr("Oui : le plus rapide", "Yes: the fastest")]].map(([c, n]) => (
                  <button key={c} aria-pressed={curseur === c} onClick={() => setCurseur(c)}>{n}</button>
                ))}
              </div>
            </div>
          )}
          {stade === 3 && !erreur && <p className="faible petit">{fr("Recherche sur Hugging Face et calcul de ce qui tient…", "Searching Hugging Face and computing what fits…")}</p>}
          {erreur && <div className="erreur-bloc">{erreur}</div>}
        </div>
        <div className="dialogue-pied">
          <button className="btn fantome gauche" onClick={onFermer}>{fr("Passer", "Skip")}</button>
          {stade > 0 && stade < 3 && <button className="btn" onClick={() => setStade(stade - 1)}>{fr("Retour", "Back")}</button>}
          {stade === 0 && <button className="btn principal" disabled={tous.length > 0 && choisis.length === 0} onClick={() => (tous.length ? setStade(1) : setStade(2))}>{fr("Continuer", "Continue")}</button>}
          {stade === 1 && <button className="btn principal" onClick={() => setStade(2)}>{fr("Continuer", "Continue")}</button>}
          {stade === 2 && <button className="btn principal" onClick={remplir}><Check size={15} /> {fr("Remplir le catalogue", "Fill the catalogue")}</button>}
          {erreur && <button className="btn principal" onClick={remplir}>{fr("Réessayer", "Retry")}</button>}
        </div>
      </div>
    </div>
  );
}
