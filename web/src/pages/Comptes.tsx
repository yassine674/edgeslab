// Comptes et clés : services externes dont l'utilisateur peut saisir une clé pour débloquer des options.
// Rien n'est obligatoire. La clé reste sur le PC ; l'interface n'en voit que les 4 derniers caractères.
import { CircleCheck, KeyRound, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast, useEtat } from "../api";
import { Barre, Copier } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";

const fr = (f: string, e: string) => (document.documentElement.lang === "en" ? e : f);

type Compte = { service: string; titre: string; aide: string; configure: boolean; fin: string | null };
type MachineTS = { nom: string; hote: string; dns: string; ip: string | null; en_ligne: boolean; os: string | null; edge: { id: string; nom: string } | null };

const AIDES: Record<string, [string, string, string]> = {
  tailscale: [
    "Débloque : la liste des appareils de votre tailnet, la route « Tailscale » entre le PC et un edge, et des clés d'ajout pour un edge.",
    "Unlocks: the list of devices in your tailnet, the Tailscale route between the PC and an edge, and join keys for an edge.",
    "https://login.tailscale.com/admin/settings/keys",
  ],
  huggingface: [
    "Débloque : les modèles à accès restreint et des limites de téléchargement plus larges.",
    "Unlocks: gated models and higher download limits.",
    "https://huggingface.co/settings/tokens",
  ],
};

export function Comptes() {
  return (
    <>
      <Barre titre={fr("Comptes et clés", "Accounts and keys")} />
      <div className="page">
        <div className="contenu">
          <ComptesContenu />
        </div>
      </div>
    </>
  );
}

export function ComptesContenu() {
  const [comptes, setComptes] = useState<Compte[] | null>(null);
  const charger = useCallback(() => api<{ comptes: Compte[] }>("/api/comptes").then((r) => setComptes(r.comptes), () => {}), []);
  useEffect(() => { charger(); }, [charger]);

  return (
    <>
      <p className="petit tres-faible" style={{ margin: "0 0 18px", maxWidth: 640 }}>
        {fr(
          "Facultatif. Chaque clé active des options en plus ; sans elle, tout le reste marche. Elles restent sur ce PC : elles ne sont jamais renvoyées au navigateur, seuls les 4 derniers caractères sont affichés.",
          "Optional. Each key turns on extra options; everything else works without it. Keys stay on this PC: they are never sent back to the browser, only the last 4 characters are shown.",
        )}
      </p>
      {comptes?.map((c) => <CarteCompte key={c.service} c={c} apres={charger} />)}
      {comptes?.find((c) => c.service === "tailscale")?.configure && <TailnetListe />}
    </>
  );
}

function CarteCompte({ c, apres }: { c: Compte; apres: () => void }) {
  const [jeton, setJeton] = useState("");
  const [occupe, setOccupe] = useState(false);
  const [verdict, setVerdict] = useState<{ ok: boolean; detail: string } | null>(null);
  const [aide_f, aide_e, lien] = AIDES[c.service] ?? ["", "", ""];

  const agir = async (f: () => Promise<any>) => {
    setOccupe(true);
    try { await f(); apres(); } catch (e: any) { toast(e.message, "erreur"); } finally { setOccupe(false); }
  };
  const enregistrer = () => agir(async () => {
    await api(`/api/comptes/${c.service}`, { methode: "PUT", corps: { jeton } });
    setJeton("");
    setVerdict(null);
  });

  return (
    <Groupe titre={c.titre}>
      <Rangee
        icone={<KeyRound size={20} strokeWidth={1.6} />}
        titre={c.configure ? fr(`Clé enregistrée · …${c.fin}`, `Key saved · …${c.fin}`) : fr("Aucune clé", "No key")}
        description={fr(aide_f, aide_e)}
        droite={
          c.configure ? (
            <span style={{ display: "flex", gap: 6 }}>
              <button className="btn" disabled={occupe} onClick={() => agir(async () => setVerdict(await api(`/api/comptes/${c.service}/tester`, { methode: "POST" })))}>
                <RefreshCw size={14} className={occupe ? "tourne" : undefined} /> {fr("Tester", "Test")}
              </button>
              <button className="btn" disabled={occupe} onClick={() => agir(async () => { await api(`/api/comptes/${c.service}`, { methode: "DELETE" }); setVerdict(null); })}>
                <Trash2 size={14} /> {fr("Retirer", "Remove")}
              </button>
            </span>
          ) : undefined
        }
      />
      {!c.configure && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 240, display: "grid", gap: 6 }}>
            <input
              className="champ"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={fr("Collez la clé ici", "Paste the key here")}
              value={jeton}
              onChange={(e) => setJeton(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && jeton && enregistrer()}
              aria-label={`${c.titre} : ${fr("clé", "key")}`}
            />
            {lien && <a className="petit" href={lien} target="_blank" rel="noopener noreferrer" >{fr("Où la créer ?", "Where to create it?")}</a>}
          </span>
          <button className="btn" disabled={occupe || !jeton.trim()} onClick={enregistrer}>{fr("Enregistrer", "Save")}</button>
        </div>
      )}
      {verdict && (
        <Rangee
          icone={verdict.ok ? <CircleCheck size={20} strokeWidth={1.6} /> : <Trash2 size={20} strokeWidth={1.6} />}
          titre={verdict.ok ? fr("La clé fonctionne", "The key works") : fr("La clé ne marche pas", "The key does not work")}
          description={verdict.detail}
          danger={!verdict.ok}
        />
      )}
    </Groupe>
  );
}

// appareils du tailnet, rapprochés des edges d'EdgesLab, et clé d'ajout pour un edge
function TailnetListe() {
  const edges = useEtat((e) => e.appareils);
  const [machines, setMachines] = useState<MachineTS[] | null>(null);
  const [erreur, setErreur] = useState("");
  const [cle, setCle] = useState<{ options: string; expire_s: number } | null>(null);
  const charger = useCallback(() => {
    setErreur("");
    api<{ appareils: MachineTS[] }>("/api/tailscale/appareils").then((r) => setMachines(r.appareils), (e) => setErreur(e.message));
  }, []);
  useEffect(charger, [charger]);
  const creer = async () => {
    try { setCle(await api("/api/tailscale/cle", { methode: "POST" })); } catch (e: any) { toast(e.message, "erreur"); }
  };
  void edges;

  return (
    <Groupe titre={fr("Votre tailnet", "Your tailnet")}>
      {erreur && <Rangee icone={<Trash2 size={20} strokeWidth={1.6} />} titre={erreur} danger />}
      {machines?.map((m) => (
        <Rangee
          key={m.dns ?? m.hote}
          icone={<span className={`point ${m.en_ligne ? "pret" : ""}`} aria-hidden="true" />}
          titre={m.nom}
          description={[m.ip, m.os, m.en_ligne ? fr("en ligne", "online") : fr("hors ligne", "offline")].filter(Boolean).join(" · ")}
          droite={m.edge ? <span className="etiquette ok">{fr("edge EdgesLab", "EdgesLab edge")} · {m.edge.nom}</span> : undefined}
        />
      ))}
      {machines && machines.length === 0 && <Rangee icone={<KeyRound size={20} strokeWidth={1.6} />} titre={fr("Aucun appareil dans ce tailnet", "No device in this tailnet")} />}
      <Rangee
        icone={<KeyRound size={20} strokeWidth={1.6} />}
        titre={fr("Ajouter un edge au tailnet", "Add an edge to the tailnet")}
        description={fr(
          "Crée une clé à usage unique (1 h). Ajoutez ces options à la commande d'installation de l'edge : Tailscale est une option, jamais installé par défaut (il occupe de la mémoire en plus).",
          "Creates a single-use key (1 h). Add these options to the edge's install command: Tailscale is optional and never installed by default (it uses extra memory).",
        )}
        droite={<button className="btn" onClick={creer}>{fr("Créer la clé", "Create key")}</button>}
      />
      {cle && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px" }}>
          <code className="mono petit" style={{ flex: 1, overflowWrap: "anywhere" }}>{cle.options}</code>
          <Copier texte={cle.options} />
        </div>
      )}
    </Groupe>
  );
}
