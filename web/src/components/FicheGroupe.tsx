// Fiche d'un groupe d'edges, au moule de la fiche edge : en-tête (logo, chiffres, 3 actions), membres en cartes,
// mémoire réunie en barre, fonctionnement du groupe, retrait. Création et modification dans une fenêtre.
// Un groupe compte comme un appareil : mémoire réunie, modèle découpé entre ses edges (serveur/edgeslab/repartiteur.py).
import { Check, Layers, MemoryStick, Pencil, Search, Trash2, Wifi, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, toast, type Appareil } from "../api";
import { langueActuelle } from "../i18n";
import { naviguer, nomModele, octets } from "../outils";
import { LogoDepot } from "./LogoDepot";
import { LogoAppareil, LogoGroupe, LogoPC } from "./Logos";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
type Membre = { id: string; nom: string; en_ligne: boolean; modele: string | null; file: number };
type G = { id: string; nom: string; mode: string; membres: string[]; membres_detail: Membre[]; memoire?: number };

const PILL = "inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-3.5 text-[13px] text-foreground transition-colors hover:bg-foreground/[0.1] disabled:opacity-40";
const CARTE = "rounded-2xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]";
const Titre = ({ children, droite }: { children: React.ReactNode; droite?: React.ReactNode }) => (
  <div className="mb-2.5 mt-8 flex items-baseline gap-2"><h2 className="m-0 text-[14px] font-semibold">{children}</h2>{droite != null && <span className="text-[12px] text-muted-foreground">{droite}</span>}</div>
);
const Point = ({ ok }: { ok: boolean }) => <span className={`size-1.5 shrink-0 rounded-full ${ok ? "bg-[var(--ok-fonce)]" : "bg-foreground/30"}`} />;

export function FicheGroupe({ id, appareils }: { id: string; appareils: Appareil[] }) {
  const [groupes, setGroupes] = useState<G[] | null>(null);
  const [edition, setEdition] = useState(id === "nouveau");
  const charger = useCallback(() => api<G[]>("/api/groupes").then(setGroupes, () => setGroupes([])), []);
  useEffect(() => {
    charger();
    const i = setInterval(charger, 4000);
    return () => clearInterval(i);
  }, [charger]);
  const approuves = appareils.filter((a) => a.statut === "approuve");

  if (id === "nouveau")
    return <FenetreGroupe existant={null} appareils={approuves} fermer={() => naviguer("/appareils")} apres={(g) => naviguer(g ? `/appareils?groupe=${g}` : "/appareils")} />;
  if (!groupes) return null;
  const g = groupes.find((x) => x.id === id);
  if (!g) return <p className="text-[13px] text-muted-foreground">{fr("Ce groupe n'existe plus.", "This group no longer exists.")}</p>;

  const membres = g.membres_detail.map((m) => ({ m, a: appareils.find((x) => x.id === m.id) }));
  const enLigne = membres.filter(({ m }) => m.en_ligne).length;
  const totale = membres.reduce((s, { a }) => s + (a?.materiel?.ram_totale ?? 0), 0) || g.memoire || 0;
  const utilisee = membres.reduce((s, { a }) => s + (a?.en_ligne ? (a.mesure?.ram_utilisee ?? 0) : 0), 0);
  const charges = membres.filter(({ m }) => m.modele).length;

  async function supprimer() {
    if (!confirm(`${fr("Supprimer le groupe", "Delete group")} ${g!.nom} ?`)) return;
    try {
      await api(`/api/groupes/${g!.id}`, { methode: "DELETE" });
      naviguer("/appareils");
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  return (
    <div className="mx-auto max-w-[1100px]">
      {/* en-tête */}
      <div className="flex flex-wrap items-center gap-8">
        <div className="grid size-[140px] place-items-center rounded-[28px] bg-foreground/[0.04]"><LogoGroupe taille={88} /></div>
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-[24px] font-semibold">{g.nom}</h1>
          <div className="mt-1 text-[13.5px] text-muted-foreground">{membres.length} edges · {octets(totale)} {fr("de mémoire réunie", "of pooled memory")}</div>
          <div className="mt-1.5 flex items-center gap-2 text-[13px] text-muted-foreground"><Point ok={enLigne === membres.length} />{enLigne === membres.length ? fr("Tous les membres sont en ligne", "All members online") : fr(`${enLigne} membre(s) sur ${membres.length} en ligne`, `${enLigne} of ${membres.length} members online`)}</div>
          <div className="mt-3.5 flex flex-nowrap gap-2 whitespace-nowrap">
            <button type="button" className={PILL} onClick={() => setEdition(true)}><Pencil size={15} strokeWidth={1.7} />{fr("Modifier les membres", "Edit members")}</button>
            <button type="button" className={PILL} onClick={() => naviguer(`/modeles/rechercher?pour=groupe:${g.id}`)}><Search size={15} strokeWidth={1.7} />{fr("Chercher un modèle", "Find a model")}</button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-10 gap-y-4">
          {[
            [MemoryStick, `${octets(utilisee)} / ${octets(totale)}`, fr("Mémoire", "Memory")],
            [Wifi, `${enLigne} / ${membres.length}`, fr("En ligne", "Online")],
            [Layers, String(membres.length), "Edges"],
            [Check, String(charges), fr("Modèles chargés", "Loaded models")],
          ].map(([I, v, n]: any) => (
            <div key={n} className="flex items-start gap-2.5"><I size={18} strokeWidth={1.6} className="mt-0.5 text-muted-foreground" /><div><div className="text-[15px] font-semibold tabular-nums">{v}</div><div className="text-[12px] text-muted-foreground">{n}</div></div></div>
          ))}
        </div>
      </div>

      {/* membres */}
      <Titre droite={membres.length}>{fr("Membres", "Members")}</Titre>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {membres.map(({ m, a }) => {
          const tot = a?.materiel?.ram_totale ?? 0, ut = a?.en_ligne ? (a.mesure?.ram_utilisee ?? 0) : 0;
          return (
            <a key={m.id} href={`/appareils/${m.id}`} onClick={(e) => { e.preventDefault(); naviguer(`/appareils/${m.id}`); }}
              className={`${CARTE} flex flex-col gap-3 p-4 text-foreground no-underline transition-colors hover:bg-foreground/[0.03]`}>
              <div className="flex items-center gap-3">
                <LogoAppareil famille={a?.fiche?.famille} taille={40} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">{m.nom}</div>
                  <div className="truncate text-[12px] text-muted-foreground">{a?.fiche?.nom_carte ?? "–"}</div>
                </div>
                <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground"><Point ok={m.en_ligne} />{m.en_ligne ? fr("en ligne", "online") : fr("hors ligne", "offline")}</span>
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-muted-foreground"><span>{fr("Mémoire", "Memory")}</span><span className="tabular-nums">{octets(ut)} / {octets(tot)}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]"><div className="h-full rounded-full bg-foreground/50" style={{ width: `${tot ? Math.min(100, (100 * ut) / tot) : 0}%` }} /></div>
              </div>
              <div className="flex items-center gap-2 text-[12.5px]">
                {m.modele ? <><LogoDepot depot={m.modele} taille={20} /><span className="truncate">{nomModele(m.modele)}</span></> : <span className="text-muted-foreground">{fr("Aucun modèle chargé", "No model loaded")}</span>}
                {m.file > 0 && <span className="ml-auto text-muted-foreground">{m.file} {fr("en cours", "running")}</span>}
              </div>
            </a>
          );
        })}
      </div>

      {/* mémoire réunie */}
      <Titre droite={octets(totale)}>{fr("Mémoire réunie", "Pooled memory")}</Titre>
      <div className={`${CARTE} p-4`}>
        <div className="flex h-3 gap-[3px] overflow-hidden rounded-full">
          {membres.map(({ m, a }, i) => (
            <div key={m.id} className="h-full rounded-full" title={m.nom}
              style={{ flex: Math.max(1, a?.materiel?.ram_totale ?? 1), background: `color-mix(in srgb, var(--foreground) ${55 - i * 15}%, transparent)` }} />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5">
          {membres.map(({ m, a }, i) => (
            <span key={m.id} className="flex items-center gap-2 text-[12.5px]">
              <span className="size-2 rounded-full" style={{ background: `color-mix(in srgb, var(--foreground) ${55 - i * 15}%, transparent)` }} />
              {m.nom} <span className="tabular-nums text-muted-foreground">{octets(a?.materiel?.ram_totale)}</span>
            </span>
          ))}
        </div>
      </div>

      {/* fonctionnement */}
      <Titre>{fr("Fonctionnement", "How it works")}</Titre>
      <div className={`${CARTE} flex items-center gap-4 px-8 py-6`}>
        <div className="flex w-[100px] flex-col items-center gap-1 text-center"><LogoPC taille={44} /><span className="text-[13px] font-medium">{fr("Ce PC", "This PC")}</span><span className="text-[11.5px] text-muted-foreground">EdgesLab</span></div>
        <div className="relative h-[2px] flex-1 rounded-full bg-foreground/[0.12]" />
        <div className="flex flex-col gap-3">
          {membres.map(({ m, a }) => (
            <div key={m.id} className="flex items-center gap-2.5"><LogoAppareil famille={a?.fiche?.famille} taille={30} /><span className="text-[13px]">{m.nom}</span><Point ok={m.en_ligne} /></div>
          ))}
        </div>
        <p className="m-0 ml-6 max-w-[380px] text-[12.5px] leading-relaxed text-muted-foreground">
          {fr("Le groupe compte comme un seul appareil. En discussion, le modèle est découpé entre les edges selon leur mémoire ; on peut aussi envoyer chaque requête à l'edge le plus rapide.",
            "The group counts as a single device. In a chat, the model is split across the edges by memory; each request can also go to the fastest edge.")}
        </p>
      </div>

      <div className={`${CARTE} mt-8 flex items-center justify-between gap-4 px-4 py-3`}>
        <div><div className="text-[13.5px] font-medium">{fr("Supprimer le groupe", "Delete the group")}</div><div className="text-[12px] text-muted-foreground">{fr("Les edges restent ajoutés, seul le groupe disparaît", "The edges stay, only the group goes away")}</div></div>
        <button type="button" className={PILL} onClick={supprimer}><Trash2 size={15} strokeWidth={1.7} />{fr("Supprimer", "Delete")}</button>
      </div>

      {edition && <FenetreGroupe existant={g} appareils={approuves} fermer={() => setEdition(false)} apres={() => { setEdition(false); charger(); }} />}
    </div>
  );
}

// création / modification : fenêtre avec le nom et les edges en cartes à cocher
function FenetreGroupe({ existant, appareils, fermer, apres }: { existant: G | null; appareils: Appareil[]; fermer: () => void; apres: (id?: string) => void }) {
  const [nom, setNom] = useState(existant?.nom ?? "");
  const [membres, setMembres] = useState<string[]>(existant?.membres ?? []);
  const [occupe, setOccupe] = useState(false);
  const basculer = (id: string) => setMembres((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const total = appareils.filter((a) => membres.includes(a.id)).reduce((s, a) => s + (a.materiel?.ram_totale ?? 0), 0);
  async function enregistrer() {
    setOccupe(true);
    try {
      const r: any = await api(existant ? `/api/groupes/${existant.id}` : "/api/groupes", { methode: existant ? "PUT" : "POST", corps: { nom, mode: existant?.mode ?? "repartir", membres } });
      apres(r?.id ?? existant?.id);
    } catch (e: any) {
      toast(e.message, "erreur");
      setOccupe(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4 backdrop-blur-[2px]" onClick={fermer}>
      <div className="w-full max-w-[560px] rounded-[20px] border-[0.5px] border-border bg-[var(--ground)] p-6 shadow-2xl dark:border-white/[0.1]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center gap-3">
          <LogoGroupe taille={36} />
          <h2 className="m-0 flex-1 text-[16px] font-semibold">{existant ? fr("Modifier le groupe", "Edit group") : fr("Nouveau groupe", "New group")}</h2>
          <button type="button" onClick={fermer} className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.06]"><X size={16} /></button>
        </div>
        <label className="mb-1.5 block text-[12.5px] text-muted-foreground">{fr("Nom", "Name")}</label>
        <input autoFocus value={nom} onChange={(e) => setNom(e.target.value)} maxLength={60} placeholder={fr("Par exemple : atelier", "For example: workshop")}
          className="mb-5 h-10 w-full rounded-xl border-[0.5px] border-border bg-foreground/[0.03] px-3.5 text-[14px] outline-none focus:border-foreground/30 dark:border-white/[0.1]" />
        <div className="mb-2 flex items-baseline justify-between text-[12.5px] text-muted-foreground">
          <span>{fr("Edges du groupe (au moins deux)", "Group edges (at least two)")}</span>
          {membres.length > 0 && <span className="tabular-nums">{membres.length} · {octets(total)}</span>}
        </div>
        <div className="grid max-h-[320px] grid-cols-2 gap-2.5 overflow-auto">
          {appareils.map((a) => {
            const pris = membres.includes(a.id);
            return (
              <button key={a.id} type="button" onClick={() => basculer(a.id)}
                className={`flex items-center gap-3 rounded-2xl border-[0.5px] p-3 text-left transition-colors ${pris ? "border-foreground/40 bg-foreground/[0.04]" : "border-border hover:bg-foreground/[0.03] dark:border-white/[0.08]"}`}>
                <LogoAppareil famille={a.fiche?.famille} taille={32} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium">{a.nom}</span><span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><Point ok={a.en_ligne} />{octets(a.materiel?.ram_totale)}</span></span>
                <span className={`grid size-5 place-items-center rounded-full border-[1.5px] ${pris ? "border-foreground bg-foreground text-background" : "border-foreground/25"}`}>{pris && <Check size={12} strokeWidth={3} />}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className={PILL} onClick={fermer}>{fr("Annuler", "Cancel")}</button>
          <button type="button" disabled={occupe || !nom.trim() || membres.length < 2} onClick={enregistrer}
            className="inline-flex h-9 items-center rounded-full bg-foreground px-4 text-[13px] font-medium text-background hover:opacity-90 disabled:opacity-40">
            {existant ? fr("Enregistrer", "Save") : fr("Créer le groupe", "Create group")}
          </button>
        </div>
      </div>
    </div>
  );
}
