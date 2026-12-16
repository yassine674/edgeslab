// Logo d'un modèle pour toute la rubrique Modèles : l'icône de sa famille (registre de Cherry Studio : Qwen, Llama,
// Gemma...), sinon l'image de profil Hugging Face de son éditeur, sinon un monogramme. Les comptes qui ne font que
// requantifier (unsloth, bartowski...) ne disent rien du modèle : on passe alors au monogramme.
import { useState } from "react";
import { resolveIconRef } from "@cherrystudio/ui/components/icons/registry";
import { useIcon } from "@cherrystudio/ui/components/icons/use-icon";

const REQUANTIFIEURS = /^(unsloth|bartowski|mradermacher|lmstudio-community|ggml-org|thebloke|second-state|quantfactory|maziyarpanahi|noctrex|devquasar|tensorblock|gaianet|bullerwins)$/i;

// éditeur d'origine deviné par le nom du modèle, quand le dépôt est celui d'un requantifieur (ou un nom Ollama)
const ORIGINES: [RegExp, string][] = [[/smol/i, "HuggingFaceTB"], [/qwen|qwq/i, "Qwen"], [/llama/i, "meta-llama"], [/gemma/i, "google"],
  [/mistral|mixtral|ministral|devstral/i, "mistralai"], [/phi-?\d/i, "microsoft"], [/granite/i, "ibm-granite"], [/deepseek/i, "deepseek-ai"],
  [/lfm/i, "LiquidAI"], [/whisper/i, "openai"], [/minicpm/i, "openbmb"], [/olmo/i, "allenai"], [/falcon/i, "tiiuae"], [/tinyllama/i, "TinyLlama"]];

export function LogoDepot({ depot, taille = 34, editeur: editeurDonne }: { depot: string; taille?: number; editeur?: string }) {
  const propre = depot.replace(/^(hf\.co|huggingface\.co)\//, "");
  const [auteur, nom] = propre.includes("/") ? propre.split("/") : [undefined, propre];
  const devine = (!editeurDonne && (!auteur || REQUANTIFIEURS.test(auteur))) ? ORIGINES.find(([r]) => r.test(nom ?? propre))?.[1] : undefined;
  const editeur = editeurDonne ?? devine;
  const Icone = useIcon(resolveIconRef(nom ?? depot, (editeur ?? auteur ?? "").toLowerCase()));
  const [echec, setEchec] = useState(false);
  if (Icone) return <Icone.Avatar size={taille} />;
  const compte = editeur ?? auteur;
  const rayon = Math.round(taille * 0.28);
  if (compte && !REQUANTIFIEURS.test(compte) && !echec)
    return <img src={`/api/catalogue/avatar?auteur=${encodeURIComponent(compte)}`} alt="" loading="lazy" onError={() => setEchec(true)}
      style={{ width: taille, height: taille, borderRadius: rayon, objectFit: "cover", flexShrink: 0 }} />;
  return (
    <span className="grid shrink-0 place-items-center bg-foreground/[0.07] font-semibold text-foreground-secondary"
      style={{ width: taille, height: taille, borderRadius: rayon, fontSize: Math.round(taille * 0.4) }} aria-hidden="true">
      {(nom ?? depot).replace(/^[^A-Za-z]+/, "").slice(0, 1).toUpperCase()}
    </span>
  );
}
