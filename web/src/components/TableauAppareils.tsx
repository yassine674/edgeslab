// Page Appareils au moule de l'accueil : grands logos en tuiles, rangés en Edges, Groupes et Machines API
import { useEffect, useState } from "react";
import { api, type Appareil, type Tache } from "../api";
import { langueActuelle } from "../i18n";
import { lien, nomModele } from "../outils";
import { ChevronRight, KeyRound, Network, X } from "lucide-react";
import { LogoActivite, LogoAppareil, LogoGroupe, LogoPC } from "./Logos";
import { grouperParMachine, libelleMoteur, ouvrirConnexion, useConnexions } from "./Connexions";
import { Tuile } from "../pages/Accueil";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);

function Rayon({ titre, nombre, children }: { titre: string; nombre: number; children: React.ReactNode }) {
  return (
    <section>
      <h2 style={{ margin: "0 0 10px" }} className="flex items-center gap-1.5 px-1 text-[14px] font-medium text-muted-foreground">
        {titre} <span className="text-[12px] text-foreground-tertiary tabular-nums">{nombre}</span>
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">{children}</div>
    </section>
  );
}

// bouton Tailscale : les machines du tailnet, rapprochées des edges ; sans clé, renvoie vers Comptes et clés
function BoutonTailscale({ parId }: { parId: Record<string, Appareil> }) {
  const [ouvert, setOuvert] = useState(false);
  const [etat, setEtat] = useState<{ liste?: any[]; sansCle?: boolean; erreur?: string } | null>(null);
  useEffect(() => {
    if (!ouvert) return;
    setEtat(null);
    api<{ appareils: any[] }>("/api/tailscale/appareils").then((r) => setEtat({ liste: r.appareils }),
      (e: any) => setEtat(String(e?.message ?? e).includes("jeton") ? { sansCle: true } : { erreur: String(e?.message ?? e) }));
  }, [ouvert]);
  return (
    <div className="absolute right-3 top-2.5 z-20">
      <button type="button" onClick={() => setOuvert(!ouvert)}
        className={`flex h-[34px] items-center gap-1.5 rounded-full px-3 text-[13px] ${ouvert ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
        <Network size={16} strokeWidth={1.75} /> Tailscale
      </button>
      {ouvert && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOuvert(false)} />
          <div className="absolute right-0 top-10 z-40 w-[320px] rounded-2xl border-[0.5px] border-border bg-background p-2 shadow-[0_12px_40px_-8px_rgba(0,0,0,0.25)] dark:border-white/[0.1] dark:bg-[#1c1c1f]">
            <div className="flex items-center gap-1.5 px-2 pb-1.5 pt-1 text-[12.5px] font-medium">{fr("Machines du tailnet", "Tailnet machines")}
              {etat?.liste && <span className="text-[11.5px] font-normal tabular-nums text-muted-foreground">{etat.liste.filter((m) => m.en_ligne).length} / {etat.liste.length} {fr("en ligne", "online")}</span>}
              <button type="button" onClick={() => setOuvert(false)} className="ml-auto grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-foreground/[0.06]"><X size={14} /></button></div>
            {!etat && <div className="px-2 py-3 text-[12.5px] text-muted-foreground">{fr("Lecture du tailnet…", "Reading the tailnet…")}</div>}
            {etat?.sansCle && (
              <div className="grid gap-2.5 px-2 py-2">
                <p className="m-0 text-[13px] leading-relaxed">{fr("Tailscale n'est pas encore relié. Ajoutez votre clé API Tailscale pour voir vos machines ici.", "Tailscale is not linked yet. Add your Tailscale API key to see your machines here.")}</p>
                <a href="/parametres/comptes" onClick={(e) => { setOuvert(false); lien(e, "/parametres/comptes"); }}
                  className="flex h-8 items-center justify-center gap-1.5 rounded-full bg-foreground text-[12.5px] font-medium text-background"><KeyRound size={14} />{fr("Ajouter la clé API", "Add the API key")}</a>
              </div>
            )}
            {etat?.erreur && <div className="px-2 py-2 text-[12.5px] text-red-500">{etat.erreur}</div>}
            {etat?.liste && !etat.liste.length && <div className="px-2 py-3 text-[12.5px] text-muted-foreground">{fr("Aucune machine dans le tailnet.", "No machine in the tailnet.")}</div>}
            {etat?.liste && etat.liste.length > 0 && (() => {
              const l = [...etat.liste].sort((x, y) => Number(y.en_ligne) - Number(x.en_ligne));
              const ligne = (m: any) => {
                const href = m.edge ? `/appareils/${m.edge.id}` : m.ce_pc ? "" : "/appareils?ajouter=1";
                const fam = m.edge ? parId[m.edge.id]?.fiche?.famille : undefined;
                return (
                  <a key={m.dns ?? m.nom} href={href || "#"} onClick={(e) => { e.preventDefault(); if (!href) return; setOuvert(false); lien(e, href); }}
                    className={`group flex items-center gap-3 rounded-xl px-2 py-2 ${href ? "hover:bg-foreground/[0.04]" : "cursor-default"}`}>
                    <span className={`relative shrink-0 ${m.en_ligne ? "" : "opacity-50"}`}>
                      {m.ce_pc ? <LogoPC taille={34} /> : <LogoAppareil famille={fam} taille={34} />}
                      <span className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background ${m.en_ligne ? "bg-green-500" : "bg-zinc-300 dark:bg-zinc-600"}`} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{m.nom}</span>
                      <span className="block truncate text-[11.5px] tabular-nums text-muted-foreground">{m.en_ligne ? m.ip : fr("Hors ligne", "Offline")}{m.os ? ` · ${m.os}` : ""}</span>
                    </span>
                    {m.ce_pc ? <span className="shrink-0 text-[11.5px] text-muted-foreground">{fr("Ce PC", "This PC")}</span>
                      : m.edge ? <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
                      : <span className="shrink-0 rounded-full bg-foreground px-2.5 py-1 text-[11.5px] font-medium text-background opacity-90 group-hover:opacity-100">{fr("Ajouter", "Add")}</span>}
                  </a>
                );
              };
              const dedans = l.filter((m) => m.edge || m.ce_pc), dehors = l.filter((m) => !m.edge && !m.ce_pc);
              return (
                <div className="grid gap-1">
                  {dedans.length > 0 && <div className="px-2 pt-1 text-[11px] text-muted-foreground">{fr("Dans EdgesLab", "In EdgesLab")}</div>}
                  {dedans.map(ligne)}
                  {dehors.length > 0 && <div className="px-2 pt-2 text-[11px] text-muted-foreground">{fr("Pas encore ajoutées", "Not added yet")}</div>}
                  {dehors.map(ligne)}
                  <div className="mx-2 mt-1 h-px bg-border" />
                  <a href="/parametres/comptes" onClick={(e) => { setOuvert(false); lien(e, "/parametres/comptes"); }}
                    className="flex items-center gap-2 rounded-xl px-2 py-1.5 text-[12px] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"><KeyRound size={13} />{fr("Clé API Tailscale", "Tailscale API key")}</a>
                </div>
              );
            })()}
          </div>
        </>
      )}
    </div>
  );
}

export function TableauAppareils({ liste, taches: _taches }: { liste: Appareil[]; taches: Record<string, Tache> }) {
  const connexions = useConnexions();
  const [groupes, setGroupes] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/api/groupes").then(setGroupes, () => {}); }, []);
  const parId = Object.fromEntries(liste.map((a) => [a.id, a]));
  const detail = (a: Appareil) => {
    if (!a.en_ligne) return fr("Hors ligne", "Offline");
    const temp = a.mesure?.temp_c != null ? ` · ${Math.round(a.mesure.temp_c)} °C` : "";
    if (a.activite) return `${a.activite.libelle}${temp}`;
    return `${a.moteur?.modele ? nomModele(a.moteur.modele) : fr("Libre", "Idle")}${temp}`;
  };
  const enLigne = liste.filter((a) => a.en_ligne).length;
  return (
    <div className="relative">
    <BoutonTailscale parId={parId} />
    <div className="mx-auto w-full max-w-[780px] px-6 pt-[6vh] pb-12">
      <h1 style={{ margin: 0 }} className="text-center text-[28px] font-semibold">{fr("Vos appareils", "Your devices")}</h1>
      <p style={{ margin: "6px 0 36px" }} className="text-center text-[14px] text-muted-foreground">
        {fr(`${enLigne} en ligne sur ${liste.length}`, `${enLigne} online of ${liste.length}`)}
      </p>
      <div className="grid gap-9">
        <Rayon titre="Edges" nombre={liste.length}>
          {liste.map((a) => (
            <Tuile key={a.id} href={`/appareils/${a.id}`} logo={<LogoAppareil famille={a.fiche?.famille} />} nom={a.nom} detail={detail(a)}
              point={!a.en_ligne ? "hors" : a.activite ? "occupe" : "ok"} pale={!a.en_ligne} />
          ))}
          <Tuile href="/appareils?ajouter=1" logo={<LogoActivite type="ajouter" taille={56} className="logo-appareil" />} nom={fr("Ajouter", "Add")} detail="" />
        </Rayon>
        <Rayon titre={fr("Groupes", "Groups")} nombre={groupes.length}>
          {groupes.map((g) => {
            const membres: string[] = g.membres.map((m: any) => m.id ?? m);
            const actifs = membres.filter((id) => parId[id]?.en_ligne).length;
            const seul = membres.some((id) => parId[id]?.activite && !parId[id]?.aide?.actif);
            return <Tuile key={g.id} href={`/appareils?groupe=${g.id}`} logo={<LogoGroupe />} nom={g.nom}
              detail={membres.map((id) => parId[id]?.nom).filter(Boolean).join(" + ")} point={!actifs ? "hors" : seul ? "occupe" : "ok"} pale={!actifs} />;
          })}
          <Tuile href="/appareils?groupe=nouveau" logo={<LogoActivite type="ajouter" taille={56} className="logo-appareil" />} nom={fr("Créer", "Create")} detail="" />
        </Rayon>
        <Rayon titre={fr("Machines API", "API machines")} nombre={grouperParMachine(connexions).length}>
          {grouperParMachine(connexions).map((g) => {
            const actif = g.connexions.some((c) => c.actif);
            return <Tuile key={g.cle} href="#" auClic={() => ouvrirConnexion(g.connexions[0].id)} logo={<LogoPC />} nom={g.nom}
              detail={g.connexions.length > 1 ? `${g.connexions.length} ${fr("moteurs", "engines")}` : libelleMoteur(g.connexions[0])} point={actif ? "ok" : "hors"} pale={!actif} />;
          })}
          <Tuile href="#" auClic={() => ouvrirConnexion("ajouter")} logo={<LogoActivite type="ajouter" taille={56} className="logo-appareil" />} nom={fr("Ajouter", "Add")} detail="" />
        </Rayon>
      </div>
    </div>
    </div>
  );
}
