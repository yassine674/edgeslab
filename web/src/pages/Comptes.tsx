// Comptes et clés : services externes dont l'utilisateur peut saisir une clé pour débloquer des options.
// Rien n'est obligatoire. La clé reste sur le PC ; l'interface n'en voit que les 4 derniers caractères.
import { ExternalLink, KeyRound, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast } from "../api";
import { Barre, Copier } from "../components/commun";
import { LogoAppareil, LogoPC } from "../components/Logos";
import { CHAMP, Carte, EnTete, Ligne, LogoIroh, LogoMarque, LogoTailscale, PILL, PILL_PLEIN, Point, Tuile } from "../components/Reglages";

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
      <EnTete titre={fr("Comptes et clés", "Accounts and keys")} texte={fr(
        "Facultatif. Chaque clé active des options en plus ; sans elle, tout le reste marche. Les clés restent sur ce PC, seuls les 4 derniers caractères sont affichés.",
        "Optional. Each key turns on extra options; everything else works without it. Keys stay on this PC, only the last 4 characters are shown.")} />
      <CePC />
      {comptes?.map((c) => <CarteCompte key={c.service} c={c} apres={charger} />)}
      {comptes?.find((c) => c.service === "tailscale")?.configure && <TailnetListe />}
    </>
  );
}

const logoService = (s: string, t = 36) => (s === "tailscale" ? <LogoTailscale taille={t} /> : s === "huggingface" ? <LogoMarque cle="huggingface" taille={t} /> : <Tuile taille={t}><KeyRound size={17} /></Tuile>);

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
    <Carte>
      <div className="flex items-start gap-3.5 px-4 py-4">
        {logoService(c.service, 40)}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <span className="text-[14px] font-semibold">{c.titre}</span>
            <Point ok={c.configure ? true : false} texte={c.configure ? fr(`clé enregistrée · …${c.fin}`, `key saved · …${c.fin}`) : fr("aucune clé", "no key")} />
          </div>
          <div className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{fr(aide_f, aide_e)}</div>
          {!c.configure && (
            <div className="mt-3 flex gap-2">
              <input className={CHAMP} type="password" autoComplete="off" spellCheck={false} placeholder={fr("Collez la clé ici", "Paste the key here")}
                value={jeton} onChange={(e) => setJeton(e.target.value)} onKeyDown={(e) => e.key === "Enter" && jeton && enregistrer()} aria-label={`${c.titre} : ${fr("clé", "key")}`} />
              <button className={PILL_PLEIN + " !h-9"} disabled={occupe || !jeton.trim()} onClick={enregistrer}>{fr("Enregistrer", "Save")}</button>
            </div>
          )}
          {!c.configure && lien && <a className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground" href={lien} target="_blank" rel="noopener noreferrer">{fr("Où la créer ?", "Where to create it?")} <ExternalLink size={12} /></a>}
          {verdict && <div className="mt-2"><Point ok={verdict.ok ? true : null} texte={`${verdict.ok ? fr("La clé fonctionne", "The key works") : fr("La clé ne marche pas", "The key does not work")} · ${verdict.detail}`} /></div>}
        </div>
        {c.configure && (
          <div className="flex shrink-0 gap-2">
            <button className={PILL} disabled={occupe} onClick={() => agir(async () => setVerdict(await api(`/api/comptes/${c.service}/tester`, { methode: "POST" })))}>
              <RefreshCw size={13} className={occupe ? "tourne" : undefined} /> {fr("Tester", "Test")}
            </button>
            <button className={PILL} disabled={occupe} onClick={() => agir(async () => { await api(`/api/comptes/${c.service}`, { methode: "DELETE" }); setVerdict(null); })}>
              <Trash2 size={13} /> {fr("Retirer", "Remove")}
            </button>
          </div>
        )}
      </div>
    </Carte>
  );
}

// appareils du tailnet, et clé d'ajout pour un edge
function TailnetListe() {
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
  return (
    <Carte titre={fr("Votre tailnet", "Your tailnet")} droite={machines && <span className="text-[12px] text-muted-foreground">{machines.filter((m) => m.en_ligne).length} / {machines.length} {fr("en ligne", "online")}</span>}>
      {erreur && <Ligne titre={erreur} />}
      {machines?.map((m) => (
        <Ligne key={m.dns ?? m.hote} logo={m.edge ? <LogoAppareil taille={36} /> : <LogoPC taille={36} />} titre={m.nom}
          texte={[m.ip, m.os].filter(Boolean).join(" · ")}
          droite={<>{m.edge && <span className="text-[12px] text-muted-foreground">edge · {m.edge.nom}</span>}<Point ok={m.en_ligne} texte={m.en_ligne ? fr("en ligne", "online") : fr("hors ligne", "offline")} /></>} />
      ))}
      {machines && machines.length === 0 && <Ligne titre={fr("Aucun appareil dans ce tailnet", "No device in this tailnet")} />}
      <Ligne logo={<Tuile><KeyRound size={17} strokeWidth={1.7} /></Tuile>} titre={fr("Ajouter un edge au tailnet", "Add an edge to the tailnet")}
        texte={fr("Clé à usage unique (1 h) à ajouter à la commande d'installation de l'edge. Tailscale reste une option.", "Single-use key (1 h) to add to the edge's install command. Tailscale stays optional.")}
        droite={<button className={PILL} onClick={creer}>{fr("Créer la clé", "Create key")}</button>} />
      {cle && (
        <div className="flex items-center gap-2 px-4 py-3">
          <code className="flex-1 break-all font-mono text-[12px]">{cle.options}</code>
          <Copier texte={cle.options} />
        </div>
      )}
    </Carte>
  );
}

type EtatPC = {
  tailscale: { actif: boolean; ip: string | null; cle_api: boolean; edges: string[] };
  iroh: { installe: boolean };
  ssh: { empreinte: string };
  huggingface: { jeton: boolean };
};

// ce que ce PC a déjà de configuré, détecté seul : quatre cartes avec logo
function CePC() {
  const [pc, setPc] = useState<EtatPC | null>(null);
  useEffect(() => { api<EtatPC>("/api/pc/etat").then(setPc, () => {}); }, []);
  if (!pc) return null;
  const cartes: [React.ReactNode, string, boolean, string, string][] = [
    [<LogoTailscale />, "Tailscale", pc.tailscale.actif, pc.tailscale.actif ? `${fr("dans votre tailnet", "in your tailnet")} · ${pc.tailscale.ip}` : fr("pas dans un tailnet", "not in a tailnet"),
      pc.tailscale.actif ? (pc.tailscale.edges.length ? fr(`Joint ${pc.tailscale.edges.join(", ")}`, `Reaches ${pc.tailscale.edges.join(", ")}`) : fr("Prêt pour la route Tailscale", "Ready for the Tailscale route")) : fr("Installez et connectez Tailscale sur ce PC", "Install and sign in to Tailscale on this PC")],
    [<LogoIroh />, "iroh", pc.iroh.installe, pc.iroh.installe ? fr("prêt", "ready") : fr("non installé", "not installed"), fr("Tunnel Internet sans port ouvert", "Internet tunnel with no open port")],
    [<Tuile><ShieldCheck size={18} strokeWidth={1.7} /></Tuile>, fr("Clé SSH", "SSH key"), true, fr("créée", "created"), pc.ssh.empreinte],
    [<LogoMarque cle="huggingface" />, "Hugging Face", pc.huggingface.jeton, pc.huggingface.jeton ? fr("jeton enregistré", "token saved") : fr("sans jeton", "no token"), pc.huggingface.jeton ? fr("Modèles protégés accessibles", "Gated models unlocked") : fr("Modèles protégés fermés", "Gated models locked")],
  ];
  return (
    <>
      <h2 className="mb-2.5 mt-1 text-[13.5px] font-semibold">{fr("Ce PC", "This PC")}</h2>
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {cartes.map(([logo, nom, ok, etat, texte]) => (
          <div key={nom} className="flex items-start gap-3 rounded-2xl border-[0.5px] border-border bg-white p-4 dark:border-white/[0.08] dark:bg-[#1c1d20]">
            {logo}
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium">{nom}</div>
              <Point ok={ok} texte={etat} />
              <div className="mt-1 truncate text-[11.5px] text-muted-foreground" title={texte}>{texte}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
