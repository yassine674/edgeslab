// Diagnostic : ce qui freine l'appareil (swap, bridage, alimentation, cœurs éteints...), avec la
// mesure qui le prouve et un conseil. Les textes viennent du serveur (serveur/edgeslab/diagnostic.py).
import { Sparkles } from "lucide-react";
import { useState } from "react";
import { api, toast, useEtat } from "../api";
import { Copier } from "./commun";
import { langueActuelle } from "../i18n";

export type Constat = {
  code: string;
  niveau: "probleme" | "attention";
  titre: string;
  detail: string;
  conseil: string;
  commande?: string | null;
  preuves?: Record<string, unknown>;
};

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export function compteConstats(liste?: Constat[] | null) {
  const n = liste?.length ?? 0;
  const problemes = liste?.filter((c) => c.niveau === "probleme").length ?? 0;
  if (!n) return null;
  if (problemes)
    return { classe: "trop", texte: problemes > 1 ? fr(`${problemes} problèmes`, `${problemes} problems`) : fr("1 problème", "1 problem") };
  return { classe: "juste", texte: n > 1 ? fr(`${n} points à surveiller`, `${n} things to watch`) : fr("1 point à surveiller", "1 thing to watch") };
}

export type Causes = {
  racine: { code: string; titre: string; detail: string; conseil: string; commande?: string | null };
  consequences: string[];
  gain: { de: number; vers: number; facteur: number } | null;
};

// Cause racine : ce qu'il faut corriger en premier, et ce que la correction rapporte (d'après la vitesse attendue de l'appareil)
function CauseRacine({ causes, nb }: { causes?: Causes | null; nb: number }) {
  if (!causes || nb < 2) return null;
  const nombre = (v: number) => v.toLocaleString(langueActuelle()).replace(/\u202f/g, " ");
  return (
    <p className="constat-racine">
      <b>{fr("Cause principale", "Main cause")}</b> : {causes.racine.titre}
      {causes.gain && (
        <span className="num">
          {" "}· {fr("corrigée, ≈", "fixed, ≈")} {nombre(causes.gain.vers)} tokens/s {fr("au lieu de", "instead of")} {nombre(causes.gain.de)} (×{nombre(causes.gain.facteur)})
        </span>
      )}
    </p>
  );
}

// Explication en mots par le modèle déjà chargé sur l'edge (serveur/edgeslab/explication.py) : il ne voit que le diagnostic.
function Explication({ appareil, liste, causes }: { appareil: string; liste: Constat[]; causes?: Causes | null }) {
  const [texte, setTexte] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState("");
  const [ecarts, setEcarts] = useState<string[]>([]);
  const [occupe, setOccupe] = useState(false);
  const charge = useEtat((e) => e.appareils[appareil]?.moteur?.etat === "pret");
  async function demander() {
    setOccupe(true);
    try {
      const r = await api<{ texte: string; diagnostic: string; ecarts: string[] }>(`/api/appareils/${appareil}/expliquer`, { corps: { constats: liste, causes } });
      setTexte(r.texte);
      setDiagnostic(r.diagnostic);
      setEcarts(r.ecarts ?? []);
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setOccupe(false);
    }
  }
  return (
    <div className="constat-explication">
      {texte ? (
        <>
          <p>{texte}</p>
          {ecarts.length > 0 && (
            <p className="constat-conseil" role="alert">
              {fr(
                `Attention : le texte cite ${ecarts.length > 1 ? "des chiffres" : "un chiffre"} absent${ecarts.length > 1 ? "s" : ""} du diagnostic (${ecarts.join(", ")}). Fiez-vous au diagnostic.`,
                `Careful: the text quotes ${ecarts.length > 1 ? "numbers" : "a number"} not in the diagnosis (${ecarts.join(", ")}). Trust the diagnosis.`,
              )}
            </p>
          )}
          <span className="tres-faible petit">{fr("Rédigé par le modèle de l'edge à partir du diagnostic ci-dessus, qui reste la référence.", "Written by the edge's model from the diagnosis above, which remains the reference.")}</span>
          <details style={{ marginTop: 6 }}>
            <summary className="tres-faible petit">{fr("Voir exactement ce qui a été donné au modèle", "See exactly what the model was given")}</summary>
            <pre className="code-bloc" style={{ whiteSpace: "pre-wrap", marginTop: 6 }}>{diagnostic}</pre>
          </details>
        </>
      ) : !charge ? (
        <span className="tres-faible petit">{fr("Avec un modèle chargé sur cet edge, une IA peut reformuler ce diagnostic.", "With a model loaded on this edge, an AI can reword this diagnosis.")}</span>
      ) : (
        <button className="btn fantome petit" disabled={occupe} onClick={demander} title={fr("Le modèle chargé sur l'edge reformule le diagnostic. Un très petit modèle écrit moins bien.", "The model loaded on the edge rewords the diagnosis. A very small model writes less well.")}>
          <Sparkles size={14} /> {occupe ? fr("Rédaction…", "Writing…") : fr("Reformuler avec l'IA de l'edge", "Reword with the edge's AI")}
        </button>
      )}
    </div>
  );
}

export function Constats({ liste, causes, appareil }: { liste: Constat[]; causes?: Causes | null; appareil?: string }) {
  return (
    <>
    <CauseRacine causes={causes} nb={liste.length} />
    <ul className="constats">
      {liste.map((c, i) => (
        <li key={`${c.code}-${i}`} className="constat">
          <span className={`point ${c.niveau === "probleme" ? "erreur" : "attente"}`} aria-hidden />
          <div className="constat-texte">
            <span className="constat-titre">{c.titre}</span>
            <span className="constat-detail">{c.detail}</span>
            {/* un même conseil pour plusieurs constats de suite : écrit une fois, sous le dernier */}
            {liste[i + 1]?.conseil !== c.conseil && <span className="constat-conseil">{c.conseil}</span>}
            {c.commande && (
              <span className="constat-commande">
                <span className="code-bloc">{c.commande}</span>
                <Copier texte={c.commande} />
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
    {appareil && <Explication appareil={appareil} liste={liste} causes={causes} />}
    </>
  );
}

// sous une réponse de la discussion : une ligne, le détail se déplie
export function ConstatsReponse({ liste, causes, appareil }: { liste?: Constat[] | null; causes?: Causes | null; appareil?: string }) {
  const compte = compteConstats(liste);
  if (!liste || !compte) return null;
  return (
    <details className="constats-reponse">
      <summary>
        <span className={`etiquette ${compte.classe}`}>{compte.texte}</span>
        <span className="constats-resume">{liste[0].titre}</span>
      </summary>
      <Constats liste={liste} causes={causes} appareil={appareil} />
    </details>
  );
}
