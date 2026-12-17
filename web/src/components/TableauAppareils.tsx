// Page Appareils au moule de l'accueil : grands logos en tuiles, rangés en Edges, Groupes et Machines API
import { useEffect, useState } from "react";
import { api, type Appareil, type Tache } from "../api";
import { langueActuelle } from "../i18n";
import { nomModele } from "../outils";
import { LogoActivite, LogoAppareil, LogoGroupe, LogoPC } from "./Logos";
import { ouvrirConnexion, useConnexions } from "./Connexions";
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
        <Rayon titre={fr("Machines API", "API machines")} nombre={connexions.length}>
          {connexions.map((c) => (
            <Tuile key={c.id} href="#" auClic={() => ouvrirConnexion(c.id)} logo={<LogoPC />} nom={c.nom}
              detail={`${c.infos?.moteur ?? "API"} · ${c.infos?.modeles?.length ?? 0} ${fr("modèles", "models")}`} point={c.actif ? "ok" : "hors"} pale={!c.actif} />
          ))}
          <Tuile href="#" auClic={() => ouvrirConnexion("ajouter")} logo={<LogoActivite type="ajouter" taille={56} className="logo-appareil" />} nom={fr("Ajouter", "Add")} detail="" />
        </Rayon>
      </div>
    </div>
  );
}
