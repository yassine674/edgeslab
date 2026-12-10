// Dépannage : « pourquoi c'est lent ? ». Le serveur (diagnostic.depannage) dit ce qui a été vérifié, la cause principale
// et ce qu'on peut faire ; chaque correction est un bouton (lancer un test, ouvrir une page) ou une commande à copier.
import { Stethoscope, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer } from "../outils";
import { Copier } from "./commun";
import { Raisonnement, type LigneRz } from "./Raisonnement";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type Correction = { code: string; titre: string; pourquoi: string; action: { type: "test" | "lien" | "commande" | "conseil"; url?: string; test?: string; modele?: string; commande?: string } };
type Rep = {
  verdict: "ok" | "attention" | "probleme"; resume: string;
  verifie: { titre: string; etat: "ok" | "attention" | "probleme"; detail: string; lectures?: { nom: string; valeur: string }[] }[];
  corrections: Correction[];
};
export type EntreeDepannage = { appareil: string; nom: string; constats?: unknown[] | null; modele?: string | null; vitesse?: number | null; attendue?: number | null };

const MOT: Record<string, [string, string]> = { ok: ["Rien d'anormal", "Nothing wrong"], attention: ["À surveiller", "Worth watching"], probleme: ["Problème trouvé", "Problem found"] };

export function Depannage({ appareil, nom, constats, modele, vitesse, attendue, onFermer }: EntreeDepannage & { onFermer?: () => void }) {
  const [rep, setRep] = useState<Rep | null>(null);
  const [erreur, setErreur] = useState("");
  const [vu, setVu] = useState(0);                 // nombre de vérifications déjà montrées : une toutes les 0,5 s
  const [occupe, setOccupe] = useState("");

  useEffect(() => {
    let annule = false;
    api<Rep>(`/api/appareils/${appareil}/depannage`, { corps: { constats: constats ?? undefined, modele: modele ?? undefined, vitesse, attendue } })
      .then((r) => !annule && setRep(r))
      .catch((e) => !annule && setErreur(e.message));
    return () => {
      annule = true;
    };
  }, [appareil]);
  useEffect(() => {
    if (!rep || vu > rep.verifie.length) return;
    const m = setTimeout(() => setVu(vu + 1), vu === 0 ? 300 : 500);
    return () => clearTimeout(m);
  }, [rep, vu]);

  async function agir(c: Correction) {
    const a = c.action;
    if (a.type === "lien" && a.url) {
      onFermer?.();
      naviguer(a.url);
    } else if (a.type === "test") {
      setOccupe(c.code);
      try {
        const r = await api<{ tache: string }>("/api/tests", { corps: { type: a.test, appareil, modele: a.modele, reglages: { objectif: "equilibre" }, options: {} } });
        onFermer?.();
        naviguer(`/tests/${r.tache}`);
      } catch (e: any) {
        toast(e.message, "erreur");
        setOccupe("");
      }
    }
  }

  if (erreur) return <div className="erreur-bloc">{erreur}</div>;
  if (!rep) return <p className="faible petit">{fr("Vérification en cours…", "Checking…")}</p>;

  const total = rep.verifie.length;
  const fini = vu > total;
  const etapes = [
    ...rep.verifie.map((v, i) => ({ cle: String(i), titre: v.titre, sous: i < vu ? fr(...MOT[v.etat]) : fr("Pas encore vérifié", "Not checked yet") })),
    { cle: "fin", titre: fr("Conclusion", "Conclusion"), sous: !fini ? fr("Pas encore tirée", "Not drawn yet") : rep.verdict === "ok" ? fr("Tout va bien", "All good") : fr("Cause trouvée", "Cause found") },
  ];
  const lignes: LigneRz[] = [
    ...rep.verifie.slice(0, vu).flatMap((v, i) => [
      ...(v.lectures ?? []).map((l) => ({ etape: String(i), niveau: "lu" as const, texte: l.nom, valeur: l.valeur })),
      { etape: String(i), niveau: v.etat === "ok" ? ("ok" as const) : v.etat === "attention" ? ("attention" as const) : ("mal" as const), texte: v.detail },
    ]),
    ...(fini ? [{ etape: "fin", niveau: rep.verdict === "ok" ? ("ok" as const) : rep.verdict === "attention" ? ("attention" as const) : ("mal" as const),
                  texte: rep.verdict === "ok" ? fr("Aucune cause trouvée", "No cause found") : fr("Cause trouvée : voir ci-dessous", "Cause found: see below") }] : []),
  ];
  return (
    <div className="depannage">
      <Raisonnement titre={fr("Dépannage", "Troubleshooting")} sous={nom} etapes={etapes} lignes={lignes} actif={Math.min(vu, total + 1)} />
      {fini && (
        <>
          <p className={`depannage-resume ${rep.verdict}`}>{rep.resume}</p>
          {rep.corrections.length > 0 ? (
            <div className="depannage-corrections">
              <h3>{fr("Que faire", "What to do")}</h3>
              {rep.corrections.map((c, i) => (
                <div key={c.code + i} className="depannage-correction">
                  <div className="depannage-texte">
                    <b>{c.titre}</b>
                    <span className="faible petit">{c.pourquoi}</span>
                    {c.action.type === "commande" && c.action.commande && (
                      <span className="constat-commande">
                        <span className="code-bloc">{c.action.commande}</span>
                        <Copier texte={c.action.commande} />
                      </span>
                    )}
                  </div>
                  {(c.action.type === "lien" || c.action.type === "test") && (
                    <button className={`btn${i === 0 ? " principal" : ""}`} disabled={!!occupe} onClick={() => agir(c)}>
                      {c.action.type === "test" ? fr("Lancer", "Start") : fr("Ouvrir", "Open")}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            rep.verdict === "ok" && <p className="faible petit">{fr("Rien à corriger.", "Nothing to fix.")}</p>
          )}
        </>
      )}
    </div>
  );
}

// ouvert depuis une réponse de la discussion
export function DepannageDialogue({ onFermer, ...entree }: EntreeDepannage & { onFermer: () => void }) {
  return (
    <div className="voile" role="dialog" aria-modal="true" aria-label={fr("Dépannage", "Troubleshooting")}>
      <div className="dialogue" style={{ maxWidth: 1120, width: "min(1120px, 94vw)" }}>
        <div className="dialogue-tete">
          <h2>
            <Stethoscope size={20} /> {fr("Pourquoi c'est lent ?", "Why is it slow?")}
            <button className="btn fantome petit" onClick={onFermer} aria-label={fr("Fermer", "Close")}><X size={14} /></button>
          </h2>
        </div>
        <div className="dialogue-corps">
          <Depannage {...entree} onFermer={onFermer} />
        </div>
      </div>
    </div>
  );
}
