// Groupes d'edges : un groupe compte comme un appareil, avec la mémoire de ses edges réunie. Un modèle qui tient sur un
// edge : le PC envoie chaque requête à celui qui la servira le plus vite (serveur/edgeslab/repartiteur.py). Un modèle
// trop gros pour chacun : il est découpé entre eux (execution.decoupage_groupe).
import { Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast, type Appareil } from "../api";
import { langueActuelle, t } from "../i18n";
import { naviguer, nomModele, octets } from "../outils";
import { Groupe, Rangee } from "./Fluent";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

type Membre = { id: string; nom: string; en_ligne: boolean; modele: string | null; file: number };
type G = { id: string; nom: string; mode: string; membres: string[]; membres_detail: Membre[]; memoire?: number };

export function GroupesEdges({ appareils }: { appareils: Appareil[] }) {
  const [groupes, setGroupes] = useState<G[]>([]);
  const [edition, setEdition] = useState<G | "nouveau" | null>(null);
  const charger = useCallback(() => api<G[]>("/api/groupes").then(setGroupes, () => {}), []);
  useEffect(() => {
    charger();
    const i = setInterval(charger, 4000);       // files d'attente et modèles chargés
    return () => clearInterval(i);
  }, [charger]);
  const approuves = appareils.filter((a) => a.statut === "approuve");
  if (approuves.length < 2 && groupes.length === 0) return null;

  async function supprimer(g: G) {
    try {
      await api(`/api/groupes/${g.id}`, { methode: "DELETE" });
      charger();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  return (
    <Groupe titre={fr("Groupes d'edges", "Edge groups")}>
      {groupes.map((g) => (
        <Rangee
          key={g.id}
          icone={<Layers size={20} strokeWidth={1.6} />}
          titre={`${g.nom}${g.memoire ? ` · ${octets(g.memoire)} ${fr("de mémoire", "of memory")}` : ""}`}
          description={
            <span style={{ display: "grid", gap: 2 }}>
              {g.membres_detail.map((m) => (
                <span key={m.id} className="num">
                  {m.nom} · {m.en_ligne ? (m.modele ? nomModele(m.modele) : fr("aucun modèle chargé", "no model loaded")) : t("Hors connexion")}
                  {m.file > 0 ? ` · ${m.file} ${fr("en cours", "running")}` : ""}
                </span>
              ))}
            </span>
          }
          droite={
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
              <button className="btn principal" onClick={() => naviguer(`/discuter?appareil=groupe:${g.id}`)}>{fr("Discuter", "Chat")}</button>
              <button className="btn" onClick={() => naviguer(`/modeles/choisir?appareil=groupe:${g.id}`)}>{fr("Chercher un modèle", "Find a model")}</button>
              <button className="btn" onClick={() => setEdition(g)}>
                <Pencil size={14} /> {fr("Modifier", "Edit")}
              </button>
              <button className="btn" onClick={() => supprimer(g)} aria-label={t("Effacer")}>
                <Trash2 size={14} />
              </button>
            </span>
          }
        />
      ))}
      {edition ? (
        <FormulaireGroupe
          existant={edition === "nouveau" ? null : edition}
          appareils={approuves}
          fermer={() => setEdition(null)}
          apres={() => {
            setEdition(null);
            charger();
          }}
        />
      ) : (
        approuves.length >= 2 && (
          <Rangee
            icone={<Plus size={20} strokeWidth={1.6} />}
            titre={fr("Créer un groupe", "Create a group")}
            description={fr(
              "Le groupe compte comme un appareil : mémoire réunie, requêtes réparties, et modèle découpé s'il est trop gros pour un seul edge",
              "The group counts as one device: pooled memory, balanced requests, and the model split when too big for a single edge",
            )}
            onClick={() => setEdition("nouveau")}
          />
        )
      )}
    </Groupe>
  );
}

function FormulaireGroupe({ existant, appareils, fermer, apres }: { existant: G | null; appareils: Appareil[]; fermer: () => void; apres: () => void }) {
  const [nom, setNom] = useState(existant?.nom ?? "");
  const [membres, setMembres] = useState<string[]>(existant?.membres ?? []);
  const [occupe, setOccupe] = useState(false);
  const basculer = (id: string) => setMembres((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  async function enregistrer() {
    setOccupe(true);
    try {
      await api(existant ? `/api/groupes/${existant.id}` : "/api/groupes", { methode: existant ? "PUT" : "POST", corps: { nom, mode: "repartir", membres } });
      apres();
    } catch (e: any) {
      toast(e.message, "erreur");
      setOccupe(false);
    }
  }
  return (
    <div className="rangee" style={{ display: "grid", gap: 12 }}>
      <input className="champ" value={nom} onChange={(e) => setNom(e.target.value)} placeholder={fr("Nom du groupe", "Group name")} maxLength={60} style={{ maxWidth: 320 }} />
      <div className="repartition-aides">
        <span className="petit faible">{fr("Edges du groupe (au moins deux)", "Group edges (at least two)")}</span>
        {appareils.map((a) => (
          <label key={a.id} className={`repartition-aide${a.en_ligne ? "" : " hors"}`}>
            <input type="checkbox" checked={membres.includes(a.id)} onChange={() => basculer(a.id)} />
            <span>{a.nom}</span>
            <span className="tres-faible petit">{a.en_ligne ? a.fiche.nom_carte : t("Hors connexion")}</span>
          </label>
        ))}
      </div>
      <span style={{ display: "flex", gap: 8 }}>
        <button className="btn principal" disabled={occupe || !nom.trim() || membres.length < 2} onClick={enregistrer}>
          {existant ? fr("Enregistrer", "Save") : fr("Créer le groupe", "Create group")}
        </button>
        <button className="btn fantome" onClick={fermer}>{fr("Annuler", "Cancel")}</button>
      </span>
    </div>
  );
}
