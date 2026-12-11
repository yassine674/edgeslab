// Modèles > Optimiser : répartir le modèle sur plusieurs appareils du réseau local (mode RPC de
// llama.cpp). L'appareil choisi en haut est le principal ; on coche les aides, EdgesLab montre combien
// de couches et de mémoire chacun prend (serveur/edgeslab/repartition.py), puis lance la discussion.
import { Network } from "lucide-react";
import { useEffect, useState } from "react";
import { api, toast, useEtat, type Appareil } from "../api";
import { langueActuelle, t } from "../i18n";
import { naviguer, octets } from "../outils";
import { MarqueAppareil, Verdict } from "./commun";
import { Depliable } from "./Fluent";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

export type Plan = {
  possible: boolean;
  couches: number;
  manuel: boolean;
  streaming?: boolean;
  rapide: number[] | null;
  ngl: number;
  vitesse: null | { tokens_s: number | null; calcul_ms: number; reseau_ms: number; reseau_mesure: boolean; part_reseau: number; reseau_domine: boolean };
  appareils: { id: string; nom: string; role: string; couches: number; recommande: number; memoire: number; utilisable: number; verdict: string; mesure?: number }[];
};

// Barre de répartition : un segment par appareil, largeur = couches ; un curseur par frontière entre deux appareils voisins.
export function BarreRepartition({ plan, couches, changer }: { plan: Plan; couches: number[]; changer: (c: number[] | null) => void }) {
  const L = plan.couches;
  const rec = plan.appareils.map((x) => x.recommande);
  const frontieres = couches.slice(0, -1).map((_, i) => couches.slice(0, i + 1).reduce((a, b) => a + b, 0));
  const frontRec = rec.slice(0, -1).map((_, i) => rec.slice(0, i + 1).reduce((a, b) => a + b, 0));
  function deplacer(i: number, valeur: number) {
    const f = [...frontieres];
    f[i] = Math.max(i ? f[i - 1] : 0, Math.min(valeur, i < f.length - 1 ? f[i + 1] : L));
    const n = [f[0], ...f.slice(1).map((x, k) => x - f[k]), L - f[f.length - 1]];
    changer(n);
  }
  return (
    <div className="rp-barre" role="group" aria-label={fr("Répartition des couches", "Layer split")}>
      <div className="rp-segments">
        {plan.appareils.map((x, i) => (
          <div key={x.id} className={`rp-seg v-${x.verdict}`} style={{ flexGrow: Math.max(couches[i], 0.0001) }} title={`${x.nom} : ${couches[i]}`}>
            {couches[i] > 0 && <span className="rp-nom">{x.nom}</span>}
            <span className="rp-n num">{couches[i]}</span>
          </div>
        ))}
        {frontRec.map((f, i) => (
          <span key={i} className="rp-rec" style={{ left: `${(f / L) * 100}%` }} aria-hidden />
        ))}
      </div>
      {frontieres.map((f, i) => (
        <label key={i} className="rp-curseur">
          <span className="petit faible">{plan.appareils[i].nom} → {plan.appareils[i + 1].nom}</span>
          <input type="range" min={0} max={L} step={1} value={f} onChange={(e) => deplacer(i, Number(e.target.value))}
                 aria-label={`${plan.appareils[i].nom} / ${plan.appareils[i + 1].nom}`} />
        </label>
      ))}
      <span className="rp-pied petit">
        <span className="tres-faible">{fr("Le trait marque la répartition recommandée (selon la mémoire de chacun).", "The tick marks the recommended split (based on each device's memory).")}</span>
        {plan.rapide && plan.rapide.slice(1).some((n) => n > 0) && plan.rapide.join() !== couches.join() && (
          <button className="btn" onClick={() => changer(plan.rapide)} title={fr("Remplit d'abord l'appareil à la mémoire la plus rapide", "Fills the device with the fastest memory first")}>
            {fr("Au plus rapide", "Fastest")}
          </button>
        )}
        {plan.rapide && plan.rapide.slice(1).every((n) => n === 0) && (
          <span className="tres-faible">{fr(`Pour la vitesse seule : tout tient sur ${plan.appareils[0].nom}, sans découpage.`, `For speed alone: everything fits on ${plan.appareils[0].nom}, without splitting.`)}</span>
        )}
        {plan.manuel && <button className="btn" onClick={() => changer(null)}>{fr("Revenir à la recommandée", "Back to recommended")}</button>}
      </span>
    </div>
  );
}

// Vitesse prédite : calcul de chaque étape + trajets réseau mesurés par le principal ; alerte si le réseau domine.
function VitesseRepartition({ v }: { v: Plan["vitesse"] }) {
  if (!v || v.tokens_s === null) return <p className="tres-faible petit" style={{ margin: 0 }}>{fr("Vitesse prédite indisponible : bande passante mémoire inconnue sur un des appareils.", "Predicted speed unavailable: memory bandwidth unknown on one of the devices.")}</p>;
  return (
    <div className="rp-vitesse">
      <span><b className="num">≈ {v.tokens_s.toLocaleString(langueActuelle())}</b> {fr("tokens/s prédits", "tokens/s predicted")}</span>
      <span className="faible petit num">
        {fr("calcul", "compute")} {v.calcul_ms} ms · {fr("réseau", "network")} {v.reseau_mesure ? `${v.reseau_ms} ms` : "?"} {fr("par token", "per token")}
      </span>
      {v.reseau_domine && (
        <span className="petit erreur-texte">
          {fr("Le réseau pèse plus de la moitié du temps par token : ajouter un appareil ou déplacer des couches vers un lien plus lent ralentira encore.", "The network takes over half of each token's time: adding a device or moving layers across a slower link will slow things down further.")}
        </span>
      )}
    </div>
  );
}

export function Repartition({ depot, principal, formats, format: formatPropose, contexte, typeKv, objectif }: {
  depot: string; principal: Appareil; formats: string[]; format?: string; contexte: number; typeKv?: string; objectif: string;
}) {
  const appareils = useEtat((e) => e.appareils);
  const taches = useEtat((e) => e.taches);
  const stock = useEtat((e) => e.stock);
  const candidats = Object.values(appareils).filter((a) => a.statut === "approuve" && a.id !== principal.id);
  const [aides, setAides] = useState<string[]>([]);
  const [format, setFormat] = useState(formatPropose ?? formats.find((f) => f.startsWith("Q4_K_M")) ?? formats[0] ?? "");
  const [res, setRes] = useState<{ problemes: string[]; plan: Plan; annonces?: string[] } | null>(null);
  const [tache, setTache] = useState<string | null>(null);
  // null = répartition recommandée ; sinon les couches choisies au curseur (un nombre par appareil, principal en premier)
  const [couches, setCouches] = useState<number[] | null>(null);

  useEffect(() => {
    if (formatPropose) setFormat(formatPropose);
  }, [formatPropose]);
  useEffect(() => setCouches(null), [aides.join(","), format, contexte, typeKv, principal.id]);
  useEffect(() => {
    if (!aides.length || !format) return setRes(null);
    let actuel = true;
    // pendant qu'on déplace un curseur, on attend la fin du geste avant de redemander le plan
    const delai = setTimeout(() => {
      api<any>("/api/repartition", { corps: { depot, format, principal: principal.id, aides, contexte, type_kv: typeKv, objectif, couches } })
        .then((r) => actuel && setRes(r))
        .catch((e) => {
          if (!actuel) return;
          toast(e.message, "erreur");
          setCouches(null);
        });
    }, couches ? 150 : 0);
    return () => {
      actuel = false;
      clearTimeout(delai);
    };
  }, [aides.join(","), format, contexte, typeKv, principal.id, couches?.join(",")]);

  const idModele = `${depot}:${format}`;
  const prep = tache ? taches[tache] : null;
  useEffect(() => {
    if (prep?.etat === "termine") {
      setTache(null);
      creer();
    } else if (prep?.etat === "erreur") {
      toast(prep.message ?? t("Erreur"), "erreur");
      setTache(null);
    }
  }, [prep?.etat]);

  async function creer() {
    try {
      const d = await api<any>("/api/discussions", { corps: { appareil: principal.id, modele: idModele, reglages: { objectif, contexte, aides, ...(couches ? { couches } : {}) } } });
      naviguer(`/discuter/${d.id}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function lancer() {
    if (stock.some((m) => m.id === idModele)) return creer();
    try {
      const r = await api<any>("/api/stock/preparer", { corps: { depot, format } });
      if (r.tache) setTache(r.tache);
      else creer();
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const pret = res && res.plan.possible && res.plan.ngl > 0 && res.problemes.length === 0;
  const basculer = (id: string) => setAides((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  return (
    <Depliable
      icone={<Network size={20} strokeWidth={1.6} />}
      titre={fr("Répartir sur plusieurs appareils", "Split across several devices")}
      description={fr(
        `Pour un modèle trop gros pour ${principal.nom} seul : d'autres edges du réseau prêtent leur mémoire`,
        `For a model too big for ${principal.nom} alone: other edges on the network lend their memory`,
      )}
    >
      <div style={{ display: "grid", gap: 14 }}>
        {candidats.length === 0 ? (
          <p className="faible petit" style={{ margin: 0 }}>{fr("Ajoutez un autre appareil pour répartir un modèle.", "Add another device to split a model.")}</p>
        ) : (
          <div className="repartition-aides">
            <span className="petit faible">{fr("Appareils aides", "Helper devices")}</span>
            {candidats.map((a) => (
              <label key={a.id} className={`repartition-aide${a.en_ligne ? "" : " hors"}`}>
                <input type="checkbox" checked={aides.includes(a.id)} disabled={!a.en_ligne} onChange={() => basculer(a.id)} />
                <MarqueAppareil a={a} petite />
                <span>{a.nom}</span>
                <span className="tres-faible petit">{a.en_ligne ? a.fiche.nom_carte : t("Hors connexion")}</span>
              </label>
            ))}
          </div>
        )}
        {aides.length > 0 && formats.length > 1 && (
          <label className="champ-ligne" style={{ maxWidth: 260 }}>
            <span>{t("Quantification")}</span>
            <select className="champ" value={format} onChange={(e) => setFormat(e.target.value)}>
              {formats.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </label>
        )}
        {res && (
          <>
            {res.problemes.map((x) => (
              <p key={x} className="petit erreur-texte" style={{ margin: 0 }}>{x}</p>
            ))}
            {res.annonces?.map((x) => <p key={x} className="gd-alerte">{x}</p>)}
            <BarreRepartition plan={res.plan} couches={couches ?? res.plan.appareils.map((x) => x.couches)} changer={setCouches} />
            <table className="donnees">
              <thead>
                <tr>
                  <th>{t("Appareil")}</th>
                  <th className="d">{fr("Couches", "Layers")}</th>
                  <th className="d">{fr("Mémoire", "Memory")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {res.plan.appareils.map((x) => (
                  <tr key={x.id}>
                    <td>
                      {x.nom} <span className="tres-faible petit">{x.role === "principal" ? fr("principal", "main") : fr("aide", "helper")}</span>
                    </td>
                    <td className="num d">{x.couches} / {res.plan.couches}</td>
                    <td className="num d">≈ {octets(x.memoire)} <span className="tres-faible">/ {octets(x.utilisable)}</span></td>
                    <td className="d"><Verdict v={x.verdict} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <VitesseRepartition v={res.plan.vitesse} />
            {res.plan.possible && res.plan.ngl === 0 && (
              <p className="petit erreur-texte" style={{ margin: 0 }}>
                {fr("Aucun aide ne prend de couche : rien à répartir. Lancez le modèle sur un seul appareil, ou choisissez un autre aide.", "No helper takes a layer: nothing to split. Run the model on a single device, or pick another helper.")}
              </p>
            )}
            {!res.plan.possible && (
              <p className="petit erreur-texte" style={{ margin: 0 }}>
                {res.plan.manuel
                  ? fr("Avec cette répartition, un appareil dépasse sa mémoire : déplacez un curseur ou revenez à la recommandée.", "With this split a device runs out of memory: move a slider or go back to the recommended one.")
                  : fr("Même réparti sur ces appareils, le modèle ne tient pas : ajoutez un aide ou prenez une version plus légère.", "Even split across these devices, the model does not fit: add a helper or pick a lighter version.")}
              </p>
            )}
          </>
        )}
        {aides.length > 0 && (
          <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {prep ? (
              <span className="petit faible num">{t("Télécharger sur le PC")} · {Math.round(prep.progression * 100)} %</span>
            ) : (
              <button className="btn principal" disabled={!pret || !principal.en_ligne} onClick={lancer}>
                {fr("Lancer la discussion répartie", "Start the split chat")}
              </button>
            )}
          </span>
        )}
        <p className="tres-faible petit" style={{ margin: 0 }}>
          {fr(
            "Le serveur RPC de llama.cpp n'a pas de mot de passe : sur chaque aide, il n'écoute que sur son adresse du réseau local, sur un port tiré au hasard, et seulement pendant la discussion. Rien n'est ouvert sur le PC. Les réponses sont plus lentes qu'avec un seul appareil : chaque token traverse le réseau.",
            "llama.cpp's RPC server has no password: on each helper it only listens on its local network address, on a random port, and only during the chat. Nothing is opened on the PC. Answers are slower than with one device: every token crosses the network.",
          )}
        </p>
      </div>
    </Depliable>
  );
}
