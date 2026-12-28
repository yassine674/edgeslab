// Un seul sélecteur « modèle · appareil » dans la zone de saisie (variante B de C4, comme Open WebUI et Jan : leur
// sélecteur de modèle est dans la barre de saisie, MessageInput.svelte et ComposerModelPicker.tsx). À gauche les
// modèles, à droite où les lancer, avec pour chaque edge l'état du modèle choisi : chargé, tient (vitesse), ne tient pas.
import { Check, ChevronDown, Download, Search } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { langueActuelle } from "../i18n";
import { lien, nombre, nomModele, octets } from "../outils";
import { LogoAppareil, LogoGroupe } from "./Logos";
import { MarqueConnexion, useConnexions } from "./Connexions";
import { LogoDepot } from "./LogoDepot";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const cleReseau = (m: any) => `cnx:${m.connexion}|${m.id}`;

type Props = {
  modeles: any[];            // modèles de texte du stock du PC
  reseau: any[];             // modèles servis par une connexion (moteur joint par son adresse)
  appareils: any[];          // edges approuvés
  groupes: any[];
  modele: string;
  appareil: string;
  choisirModele: (v: string) => void;
  choisirAppareil: (v: string) => void;
};

export function ChoixModeleAppareil({ modeles, reseau, appareils, groupes, modele, appareil, choisirModele, choisirAppareil }: Props) {
  const [ouvert, setOuvert] = useState(false);
  const [filtre, setFiltre] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [haut, setHaut] = useState(420);
  const connexions = useConnexions().filter((c) => c.actif);
  // état de chaque modèle sur chaque edge en ligne (même calcul que le menu d'un seul edge : /api/stock/compat)
  const [compat, setCompat] = useState<Record<string, Record<string, any>>>({});
  useEffect(() => {
    if (!ouvert) return;
    const fermer = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOuvert(false); };
    const echap = (e: KeyboardEvent) => e.key === "Escape" && setOuvert(false);
    document.addEventListener("mousedown", fermer);
    document.addEventListener("keydown", echap);
    for (const a of appareils.filter((x) => x.en_ligne))
      api<Record<string, any>>(`/api/stock/compat?appareil=${encodeURIComponent(a.id)}`).then((c) => setCompat((v) => ({ ...v, [a.id]: c })), () => {});
    return () => { document.removeEventListener("mousedown", fermer); document.removeEventListener("keydown", echap); };
  }, [ouvert]);
  useLayoutEffect(() => {
    if (!ouvert || !ref.current) return;
    // le menu s'ouvre vers le haut : il ne doit pas dépasser la zone qui défile au-dessus (elle le couperait)
    let boite: HTMLElement | null = ref.current.parentElement;
    while (boite && !/(auto|scroll|hidden)/.test(getComputedStyle(boite).overflowY)) boite = boite.parentElement;
    const haut0 = boite?.getBoundingClientRect().top ?? 0;
    setHaut(Math.max(240, Math.min(440, ref.current.getBoundingClientRect().top - haut0 - 16)));
  }, [ouvert]);

  const cnx = modele.startsWith("cnx:") ? reseau.find((m) => cleReseau(m) === modele) : null;
  const choisi = modeles.find((m) => m.id === modele);
  const groupe = appareil.startsWith("groupe:") ? groupes.find((g) => g.id === appareil.slice(7)) : null;
  const connexion = appareil.startsWith("cnx:") ? connexions.find((c) => `cnx:${c.id}` === appareil) : null;
  const edge = appareils.find((x) => x.id === appareil);
  const enLigne = connexion ? true : groupe ? groupe.membres.some((id: string) => appareils.find((x) => x.id === id)?.en_ligne) : !!edge?.en_ligne;
  const f = filtre.toLowerCase();
  const visibles = modeles.filter((m) => !f || m.id.toLowerCase().includes(f));
  const reseauVisible = reseau.filter((m) => !m.hors_ligne && (!f || m.nom.toLowerCase().includes(f)));

  const ligneModele = (cle: string, logo: ReactNode, nom: ReactNode, sous: string, droite: ReactNode, onClick: () => void) => (
    <button key={cle} type="button" role="option" aria-selected={cle === modele} onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left ${cle === modele ? "bg-accent" : "hover:bg-accent/60"}`}>
      {logo}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px]">{nom}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">{sous}</span>
      </span>
      {droite}
    </button>
  );
  const ligneCible = (cle: string, logo: ReactNode, nom: string, etat: string, ok: boolean) => (
    <button key={cle} type="button" role="option" aria-selected={cle === appareil} onClick={() => { choisirAppareil(cle); setOuvert(false); setFiltre(""); }}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left ${cle === appareil ? "bg-accent" : "hover:bg-accent/60"}`}>
      {logo}
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-1.5 truncate text-[13.5px] ${ok ? "" : "text-muted-foreground"}`}>{nom}</span>
        <span className="block truncate text-[11.5px] text-muted-foreground">{etat}</span>
      </span>
      <span className={`size-1.5 shrink-0 rounded-full ${ok ? "bg-green-500" : "bg-foreground-tertiary/50"}`} />
      <span className="w-4 shrink-0">{cle === appareil && <Check size={15} />}</span>
    </button>
  );
  // état du modèle choisi sur un edge
  const etatEdge = (a: any): [string, boolean] => {
    if (!a.en_ligne) return [fr("hors ligne", "offline"), false];
    const c = compat[a.id]?.[modele];
    if (!c) return [fr("…", "…"), true];
    if (c.charge) return [fr("chargé", "loaded"), true];
    if (!c.tient) return [`${fr("ne tient pas", "does not fit")}${a.mesure?.ram_disponible ? ` · ${octets(a.mesure.ram_disponible)} ${fr("libres", "free")}` : ""}`, false];
    return [`${fr("tient", "fits")}${c.vitesse ? ` · ${c.mesuree ? "" : "≈ "}${nombre(c.vitesse, 1)} t/s` : ""}`, true];
  };

  const nomChoisi = cnx ? cnx.nom : choisi ? nomModele(choisi.id) : fr("Choisir un modèle", "Pick a model");
  const formatChoisi = cnx ? cnx.quant : choisi?.format && !nomModele(choisi.id).includes(choisi.format) ? choisi.format : null;
  const nomCible = connexion?.nom ?? groupe?.nom ?? edge?.nom ?? fr("Choisir un appareil", "Pick a device");
  return (
    <div ref={ref} className="relative min-w-0">
      <button type="button" aria-haspopup="listbox" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}
        className={`flex h-8 min-w-0 items-center gap-1.5 rounded-full pr-2 pl-1.5 text-[13px] hover:bg-accent ${ouvert ? "bg-accent" : ""}`}>
        {(choisi || cnx) && <LogoDepot depot={cnx ? cnx.id : choisi.depot ?? choisi.id} editeur={cnx?.editeur ?? undefined} taille={20} />}
        <span className="truncate font-medium">{nomChoisi}</span>
        {formatChoisi && <span className="shrink-0 text-[12px] text-muted-foreground">{formatChoisi}</span>}
        <span className="text-muted-foreground">·</span>
        {connexion ? <MarqueConnexion genre={connexion.genre} /> : groupe ? <LogoGroupe taille={20} /> : edge ? <LogoAppareil famille={edge.fiche?.famille} taille={20} /> : null}
        <span className="shrink-0">{nomCible}</span>
        {!connexion && <span className={`size-1.5 shrink-0 rounded-full ${enLigne ? "bg-green-500" : "bg-foreground-tertiary/50"}`} />}
        <ChevronDown size={14} className="shrink-0 text-muted-foreground" />
      </button>
      {ouvert && (
        <div role="dialog" aria-label={fr("Modèle et appareil", "Model and device")} style={{ height: haut }}
          className="absolute bottom-full left-0 z-40 mb-2 flex w-[660px] max-w-[calc(100vw-120px)] flex-col overflow-hidden rounded-xl border-[0.5px] border-border bg-popover shadow-xl">
          <label className="flex shrink-0 items-center gap-2 border-b-[0.5px] border-border px-3.5 py-2.5 text-muted-foreground">
            <Search size={16} strokeWidth={1.7} />
            <input autoFocus value={filtre} onChange={(e) => setFiltre(e.target.value)} placeholder={fr("Chercher un modèle", "Search a model")}
              style={{ outline: "none", border: 0, boxShadow: "none" }} className="min-w-0 flex-1 bg-transparent text-[14px] text-foreground placeholder:text-muted-foreground" />
          </label>
          <div className="flex min-h-0 flex-1">
            <div role="listbox" className="w-[56%] min-w-0 overflow-auto border-r-[0.5px] border-border p-1.5">
              {visibles.length > 0 && <div className="px-2 pt-1 pb-1 text-[11.5px] text-muted-foreground">{fr("Mes modèles", "My models")}</div>}
              {visibles.map((m) => {
                const c = compat[edge?.id ?? ""]?.[m.id];
                return ligneModele(m.id, <LogoDepot depot={m.depot ?? m.id} taille={24} />,
                  <>{nomModele(m.id)}{m.format && !nomModele(m.id).includes(m.format) && <span className="ml-1.5 text-[12px] text-muted-foreground">{m.format}</span>}</>,
                  `${m.depot?.split("/")[0] ?? ""} · ${octets(m.taille_octets)}`,
                  c?.charge ? <span className="shrink-0 text-[11.5px] text-muted-foreground">{fr("chargé", "loaded")}</span> : null,
                  () => choisirModele(m.id));
              })}
              {reseauVisible.length > 0 && <div className="px-2 pt-2.5 pb-1 text-[11.5px] text-muted-foreground">{fr("Sur le réseau (API)", "On the network (API)")}</div>}
              {reseauVisible.map((m) => ligneModele(cleReseau(m), <LogoDepot depot={m.id} editeur={m.editeur ?? undefined} taille={24} />,
                <>{m.nom}{m.quant && <span className="ml-1.5 text-[12px] text-muted-foreground">{m.quant}</span>}</>,
                `${m.connexion_nom}${m.taille ? ` · ${octets(m.taille)}` : ""}`, null,
                () => { choisirModele(cleReseau(m)); setOuvert(false); setFiltre(""); }))}
              {!visibles.length && !reseauVisible.length && <p className="px-2 py-2 text-[12.5px] text-muted-foreground">{fr("Aucun modèle téléchargé ne correspond.", "No downloaded model matches.")}</p>}
            </div>
            <div className="min-w-0 flex-1 overflow-auto p-1.5">
              <div className="truncate px-2 pt-1 pb-1 text-[11.5px] text-muted-foreground">{fr("Où le lancer", "Where to run it")}{choisi && !cnx ? ` · ${nomModele(choisi.id)}` : ""}</div>
              {cnx ? (() => {
                const c = connexions.find((x) => x.id === cnx.connexion);
                return c ? ligneCible(`cnx:${c.id}`, <MarqueConnexion genre={c.genre} />, c.nom, `API · ${c.infos.moteur}`, true) : null;
              })() : <>
                {appareils.map((a) => { const [etat, ok] = etatEdge(a); return ligneCible(a.id, <LogoAppareil famille={a.fiche?.famille} taille={28} />, a.nom, etat, ok); })}
                {groupes.length > 0 && <div className="px-2 pt-2.5 pb-1 text-[11.5px] text-muted-foreground">{fr("Groupes", "Groups")}</div>}
                {groupes.map((g) => {
                  const ok = g.membres.some((id: string) => appareils.find((x) => x.id === id)?.en_ligne);
                  return ligneCible(`groupe:${g.id}`, <LogoGroupe taille={28} />,
                    g.nom, ok ? `${g.membres.length} edges · ${fr("découpage ou load balancing", "split or load balancing")}` : fr("hors ligne", "offline"), ok);
                })}
              </>}
            </div>
          </div>
          <a href="/modeles/rechercher" onClick={(e) => { setOuvert(false); lien(e, "/modeles/rechercher"); }}
            className="flex shrink-0 items-center gap-2 border-t-[0.5px] border-border px-3.5 py-2.5 text-[13px] text-foreground-secondary hover:text-foreground hover:no-underline">
            <Download size={15} strokeWidth={1.7} />{fr("Chercher d'autres modèles", "Find more models")}
          </a>
        </div>
      )}
    </div>
  );
}
