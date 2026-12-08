// Le groupe : plusieurs edges vus comme une seule machine (un modèle découpé entre eux, mode RPC de llama.cpp).
// On choisit les appareils, EdgesLab liste les modèles que le groupe peut faire tourner, montre qui porte quoi,
// et lance la discussion.
import { Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, toast, useEtat } from "../api";
import { Barre, MarqueAppareil } from "../components/commun";
import WorkflowBlueprint, { type WorkflowNode } from "../components/ui/interactive-workflow-blueprint";
import { langueActuelle, t, useLangue } from "../i18n";
import { naviguer, nombre, octets } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const CONTEXTE = 4096;

type Modele = { depot: string; nom: string; format: string; taille_octets: number; memoire: number; seul: boolean; dans_stock: boolean };
type Reponse = {
  problemes: string[];
  moteur_groupe: string[];
  plan: {
    possible: boolean; couches: number; vitesse: null | { tokens_s: number | null };
    appareils: { id: string; nom: string; couches: number; memoire: number; utilisable: number }[];
  };
};

export function Groupe() {
  useLangue();
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const stock = useEtat((e) => e.stock);
  const approuves = Object.values(appareils)
    .filter((a) => a.statut === "approuve")
    .sort((a, b) => (b.materiel?.ram_totale ?? 0) - (a.materiel?.ram_totale ?? 0));
  const [choisis, setChoisis] = useState<string[] | null>(null);          // le premier est le principal
  const membres = (choisis ?? approuves.filter((a) => a.en_ligne).map((a) => a.id)).filter((id) => appareils[id]?.en_ligne);
  const cle = membres.join(",");
  const [modeles, setModeles] = useState<Modele[] | null>(null);
  const [choix, setChoix] = useState<Modele | null>(null);
  const [res, setRes] = useState<Reponse | null>(null);
  const [tache, setTache] = useState<string | null>(null);

  useEffect(() => {
    setModeles(null);
    setRes(null);
    if (membres.length < 2) return;
    let actuel = true;
    api<{ modeles: Modele[] }>("/api/groupe/modeles", { corps: { appareils: membres, contexte: CONTEXTE } }).then(
      (r) => {
        if (!actuel) return;
        setModeles(r.modeles);
        setChoix((c) => r.modeles.find((m) => m.depot === c?.depot && m.format === c?.format) ?? r.modeles[0] ?? null);
      },
      (e) => actuel && toast(e.message, "erreur"),
    );
    return () => {
      actuel = false;
    };
  }, [cle]);

  useEffect(() => {
    setRes(null);
    if (!choix || membres.length < 2) return;
    let actuel = true;
    api<Reponse>("/api/repartition", { corps: { depot: choix.depot, format: choix.format, principal: membres[0], aides: membres.slice(1), contexte: CONTEXTE, type_kv: "q8_0" } }).then(
      (r) => actuel && setRes(r),
      (e) => actuel && toast(e.message, "erreur"),
    );
    return () => {
      actuel = false;
    };
  }, [cle, choix?.depot, choix?.format]);

  const idModele = choix ? `${choix.depot}:${choix.format}` : "";
  const prep = tache ? taches[tache] : null;
  async function discuter() {
    try {
      const d = await api<any>("/api/discussions", { corps: { appareil: membres[0], modele: idModele, reglages: { objectif: "equilibre", contexte: CONTEXTE, aides: membres.slice(1) } } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }
  useEffect(() => {
    if (prep?.etat === "termine") {
      setTache(null);
      discuter();
    } else if (prep?.etat === "erreur") {
      toast(prep.message ?? t("Erreur"), "erreur");
      setTache(null);
    }
  }, [prep?.etat]);
  async function lancer() {
    if (!choix) return;
    if (stock.some((m) => m.id === idModele)) return discuter();
    try {
      const r = await api<any>("/api/stock/preparer", { corps: { depot: choix.depot, format: choix.format } });
      if (r.tache) setTache(r.tache);
      else discuter();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const tokens = res?.plan.vitesse?.tokens_s;
  const signature = JSON.stringify([choix, res, cle, langueActuelle()]);
  const { nodes, edges } = useMemo(() => {
    const nodes: WorkflowNode[] = [];
    const ajouter = (id: string, data: WorkflowNode["data"]) =>
      nodes.push({ id, type: "blueprint", position: { x: 20 + nodes.length * 250, y: nodes.length % 2 ? 150 : 50 }, data });
    ajouter("modele", { kind: "trigger", role: fr("Modèle", "Model"), label: choix?.nom ?? fr("Aucun modèle", "No model"), detail: choix ? `${octets(choix.taille_octets)} · ${fr("contexte", "context")} ${CONTEXTE}` : fr("Choisissez-en un à droite.", "Pick one on the right."), tool: choix?.format });
    membres.forEach((id, i) => {
      const a = appareils[id];
      const l = res?.plan.appareils.find((x) => x.id === id);
      ajouter(id, {
        kind: i ? "integration" : "agent",
        role: i ? fr("Aide", "Helper") : fr("Principal", "Main"),
        label: a.nom,
        detail: l ? `${l.couches} / ${res!.plan.couches} ${fr("couches", "layers")} · ${octets(l.memoire)} ${fr("sur", "of")} ${octets(l.utilisable)}` : a.fiche.nom_carte,
        tool: res?.moteur_groupe.includes(id) ? fr("processeur", "CPU") : a.acceleration,
      });
    });
    ajouter("reponse", { kind: "delivery", role: fr("Réponse", "Answer"), label: tokens ? `≈ ${nombre(tokens, 1)} tok/s` : fr("Discussion", "Chat"), detail: tokens ? fr("Vitesse prédite, à mesurer en discutant.", "Predicted speed, measure it by chatting.") : fr("La réponse sort du principal.", "The answer comes from the main device.") });
    const edges = nodes.slice(1).map((n, i) => ({ id: `${nodes[i].id}-${n.id}`, source: nodes[i].id, target: n.id, type: "blueprint" }));
    return { nodes, edges };
  }, [signature]);

  const basculer = (id: string) => setChoisis(membres.includes(id) ? membres.filter((x) => x !== id) : [...membres, id]);
  const enPremier = (id: string) => setChoisis([id, ...membres.filter((x) => x !== id)]);
  const bloque = res?.plan.appareils.length ? res.problemes : [];

  return (
    <>
      <Barre titre={fr("Groupe", "Group")} />
      <div className="page">
        <div className="contenu large groupe-flux">
          <WorkflowBlueprint
            title={fr("Un modèle, plusieurs edges", "One model, several edges")}
            subtitle={fr(`${membres.length} appareils`, `${membres.length} devices`)}
            nodes={nodes}
            edges={edges}
            textes={{ zoomPlus: fr("Agrandir", "Zoom in"), zoomMoins: fr("Réduire", "Zoom out"), toutVoir: fr("Tout voir", "Fit all"), pause: fr("Figer", "Pause motion"), reprendre: fr("Animer", "Resume motion") }}
            actions={
              prep ? (
                <span className="petit faible num">{t("Télécharger sur le PC")} · {Math.round(prep.progression * 100)} %</span>
              ) : (
                <button type="button" className="wb-primary" disabled={!res?.plan.possible || res.problemes.length > 0} onClick={lancer}>
                  <Play size={13} /> {fr("Lancer la discussion", "Start the chat")}
                </button>
              )
            }
            status={
              <>
                <span>{res ? fr(`Mémoire du groupe utilisée : ${octets(res.plan.appareils.reduce((s, x) => s + x.memoire, 0))}`, `Group memory used: ${octets(res.plan.appareils.reduce((s, x) => s + x.memoire, 0))}`) : membres.length < 2 ? fr("Il faut au moins deux appareils en ligne.", "At least two online devices are needed.") : fr("Calcul du partage…", "Computing the split…")}</span>
                <span>{fr("Chaque token traverse le réseau", "Every token crosses the network")}</span>
              </>
            }
            side={
              <>
                <div>
                <div className="wb-stack-heading"><h3>{fr("Appareils du groupe", "Group devices")}</h3></div>
                <div className="groupe-liste">
                  {approuves.map((a) => (
                    <div key={a.id} className="groupe-edge">
                      <label>
                        <input type="checkbox" checked={membres.includes(a.id)} disabled={!a.en_ligne} onChange={() => basculer(a.id)} />
                        <MarqueAppareil a={a} petite />
                        <span>{a.nom}</span>
                      </label>
                      {!a.en_ligne ? <small>{t("Hors connexion")}</small>
                        : membres[0] === a.id ? <small>{fr("principal", "main")}</small>
                        : membres.includes(a.id) ? <button type="button" onClick={() => enPremier(a.id)}>{fr("mettre principal", "make main")}</button> : null}
                    </div>
                  ))}
                </div>
                </div>
                <div>
                <div className="wb-stack-heading"><h3>{fr("Modèles pour le groupe", "Models for the group")}</h3></div>
                <div className="groupe-liste groupe-modeles" role="radiogroup">
                  {membres.length >= 2 && !modeles && <p className="petit tres-faible">{fr("Recherche…", "Searching…")}</p>}
                  {modeles?.length === 0 && <p className="petit tres-faible">{fr("Aucun modèle connu ne tient dans ce groupe.", "No known model fits in this group.")}</p>}
                  {modeles?.map((m) => (
                    <button key={m.depot + m.format} type="button" role="radio" aria-checked={m === choix} onClick={() => setChoix(m)}>
                      <span>{m.nom} <i>{m.format}</i></span>
                      <small className={m.seul ? undefined : "seulement"}>
                        {octets(m.memoire)} · {m.seul ? fr(`tient déjà sur ${appareils[membres[0]]?.nom}`, `already fits on ${appareils[membres[0]]?.nom}`) : fr("seulement en groupe", "group only")}
                      </small>
                    </button>
                  ))}
                </div>
                </div>
              </>
            }
          >
            {(bloque.length > 0 || (res && !res.plan.possible) || (res?.moteur_groupe.length ?? 0) > 0) && (
              <>
                {bloque.map((x) => <p key={x} className="petit erreur-texte">{x}</p>)}
                {res && !res.plan.possible && <p className="petit erreur-texte">{fr("Ce modèle ne tient pas dans ce groupe.", "This model does not fit in this group.")}</p>}
                {res && res.moteur_groupe.length > 0 && (
                  <p className="petit faible">
                    {fr(
                      `En groupe, ${res.moteur_groupe.map((id) => appareils[id]?.nom).join(", ")} calcule sur son processeur avec le moteur de groupe (installé au premier lancement). Seul, l'appareil garde son moteur habituel.`,
                      `In a group, ${res.moteur_groupe.map((id) => appareils[id]?.nom).join(", ")} computes on its CPU with the group engine (installed on first launch). Alone, the device keeps its usual engine.`,
                    )}
                  </p>
                )}
              </>
            )}
          </WorkflowBlueprint>
        </div>
      </div>
    </>
  );
}
