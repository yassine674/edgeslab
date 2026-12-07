// Bouton « Analyser » : un diagnostic en workflow. Collecte (ce que l'appareil rapporte), Analyse (chaque constat),
// Cause (la cause racine) et Correctif (la commande ou le conseil). Tout vient de /api/appareils/{id}/analyse.
import { Activity } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { langueActuelle } from "../i18n";
import { nombre, octets } from "../outils";
import type { Appareil } from "../api";
import { type Causes, type Constat } from "./Constats";
import { Raisonnement, type LigneRz } from "./Raisonnement";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
type Rep = { constats: Constat[]; causes: Causes | null; en_ligne: boolean; probleme?: { message: string } | null; moteur?: string };

export function Analyser({ a }: { a: Appareil }) {
  const [rep, setRep] = useState<Rep | null>(null);
  const [occupe, setOccupe] = useState(false);
  const [vu, setVu] = useState(0);              // nombre de lignes déjà révélées : le workflow avance tout seul
  const [erreur, setErreur] = useState("");

  async function lancer() {
    setOccupe(true);
    setErreur("");
    setRep(null);
    setVu(0);
    try {
      const r = await api<Rep>(`/api/appareils/${a.id}/analyse`);
      setRep(r);
      const total = lignesDe(a, r).length;
      for (let i = 1; i <= total; i++) {
        await new Promise((ok) => setTimeout(ok, 110));
        setVu(i);
      }
    } catch (e: any) {
      setErreur(e?.message ?? String(e));
    } finally {
      setOccupe(false);
    }
  }

  const etapes = [
    { cle: "collecte", titre: fr("Collecte", "Collect"), sous: fr("Rapport", "Report") },
    { cle: "analyse", titre: "Analyse", sous: fr("Constats", "Findings") },
    { cle: "cause", titre: "Cause", sous: fr("Racine", "Root") },
    { cle: "correctif", titre: fr("Correctif", "Fix"), sous: fr("Que faire", "What to do") },
  ];
  const toutes = rep ? lignesDe(a, rep) : [];
  const lignes = toutes.slice(0, vu);
  const fini = !!rep && vu >= toutes.length;
  const actif = !rep ? 0 : fini ? 4 : Math.max(0, etapes.findIndex((e) => e.cle === (lignes[lignes.length - 1]?.etape ?? "collecte")));
  return (
    <>
      <button className="btn petit" onClick={lancer} disabled={occupe}>
        <Activity size={13} /> {fr("Analyser", "Analyse")}
      </button>
      {erreur && <div className="erreur-bloc" style={{ width: "100%" }}>{erreur}</div>}
      {rep && (
        <div style={{ width: "100%" }}>
          <Raisonnement
            titre={fr("Analyse de l'appareil", "Device analysis")}
            sous={a.nom}
            etapes={etapes}
            lignes={lignes}
            actif={actif}
            pied={fini ? (rep.constats.length ? fr(`${rep.constats.length} point(s) trouvé(s).`, `${rep.constats.length} finding(s).`) : fr("Rien à signaler : l'appareil va bien.", "Nothing to report: the device is fine.")) : undefined}
          />
        </div>
      )}
    </>
  );
}

function lignesDe(a: Appareil, r: Rep): LigneRz[] {
  const m = a.mesure;
  const l: LigneRz[] = [];
  l.push(r.en_ligne
    ? { etape: "collecte", niveau: "ok", texte: fr("L'appareil répond", "The device answers"), valeur: a.connexion?.hote ?? undefined }
    : { etape: "collecte", niveau: "mal", texte: fr("L'appareil ne répond pas", "The device does not answer"), valeur: r.probleme?.message });
  if (r.en_ligne && m) {
    l.push({ etape: "collecte", niveau: "ok", texte: fr("Mémoire utilisée", "Memory used"), valeur: `${octets(m.ram_utilisee)} / ${octets(m.ram_utilisee + m.ram_disponible)}` });
    if (m.temp_c != null) l.push({ etape: "collecte", niveau: m.temp_c > 80 ? "mal" : "ok", texte: fr("Température", "Temperature"), valeur: `${nombre(m.temp_c, 0)} °C` });
  }
  if (r.moteur) l.push({ etape: "collecte", niveau: "info", texte: fr("Moteur", "Engine"), valeur: r.moteur });
  if (!r.constats.length) l.push({ etape: "analyse", niveau: "ok", texte: fr("Ni swap, ni bridage, ni sous-tension, tous les cœurs actifs", "No swap, no throttling, no undervoltage, all cores online") });
  for (const c of r.constats) l.push({ etape: "analyse", niveau: c.niveau === "probleme" ? "mal" : "info", texte: c.titre, valeur: c.detail.length < 60 ? c.detail : undefined });
  if (r.causes) {
    l.push({ etape: "cause", niveau: "mal", texte: r.causes.racine.titre, valeur: r.causes.consequences.length ? fr(`${r.causes.consequences.length} conséquence(s)`, `${r.causes.consequences.length} consequence(s)`) : undefined });
    l.push({ etape: "correctif", niveau: "ok", texte: r.causes.racine.conseil, valeur: r.causes.gain ? `≈ ${nombre(r.causes.gain.vers, 1)} tok/s` : undefined });
    if (r.causes.racine.commande) l.push({ etape: "correctif", niveau: "info", texte: fr("Commande à lancer sur l'appareil", "Command to run on the device"), valeur: r.causes.racine.commande });
  } else {
    l.push({ etape: "cause", niveau: "ok", texte: fr("Aucune cause à chercher", "No cause to look for") });
  }
  return l;
}
