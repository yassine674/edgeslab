// Briques « Paramètres de Windows 11 » : mini écran d'appareil, tuiles, rangées-réglages et
// rangées dépliables (SettingsCard / SettingsExpander de WinUI 3).
import { ChevronDown, ChevronRight, CircuitBoard, Cpu, Laptop, Monitor, Plus, Server, Smartphone } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Appareil, Tache } from "../api";
import { t } from "../i18n";
import { etatEdge, libelleEtat, lien, nomModele, octets } from "../outils";
import { Orbe, etatOrbe } from "./Orbe";

export function iconeFamille(famille?: string) {
  return famille === "jetson" ? Cpu : famille === "raspberry" ? CircuitBoard : famille === "mac" ? Laptop : famille === "telephone" ? Smartphone : famille === "pc" ? Monitor : Server;
}

// Le mini écran : un petit moniteur qui montre le vrai fond d'écran de l'appareil (lu par
// l'agent), éteint quand l'appareil est hors ligne. `contenu` remplace la dalle (partage d'écran).
export function MiniEcran({ a, grand = false, contenu }: { a: Appareil; grand?: boolean; contenu?: ReactNode }) {
  const Icone = iconeFamille(a.fiche?.famille);
  const [fond, setFond] = useState(true);
  const m = a.mesure;
  const part = m && a.en_ligne && m.ram_totale ? Math.min(1, m.ram_utilisee / m.ram_totale) : null;
  return (
    <span className={`ecran${grand ? " grand" : ""}${a.en_ligne || contenu ? "" : " eteint"}`} aria-hidden={contenu ? undefined : true}>
      <span className="ecran-dalle">
        {contenu ?? (
          <>
            {fond && <img className="ecran-fond" src={`/api/appareils/${a.id}/fond`} alt="" loading="lazy" onError={() => setFond(false)} />}
            {!fond && (
              <span className="ecran-carte">
                <Icone size={grand ? 28 : 18} strokeWidth={1.6} />
              </span>
            )}
            {part != null && (
              <span className="ecran-ram">
                <span style={{ width: `${Math.round(part * 100)}%` }} />
              </span>
            )}
          </>
        )}
      </span>
      <span className="ecran-pied" />
    </span>
  );
}

// Une tuile d'appareil, comme les appareils de « Bluetooth et appareils »
export function TuileAppareil({ a, taches }: { a: Appareil; taches: Record<string, Tache> }) {
  const e = etatEdge(a, taches);
  const m = a.mesure;
  const sous = a.activite
    ? a.activite.libelle && a.activite.type !== "test" ? `${libelleEtat(e)} · ${nomModele(a.activite.libelle)}` : libelleEtat(e)
    : a.moteur?.etat === "pret"
      ? nomModele(a.moteur.modele)
      : !a.en_ligne && a.probleme
        ? a.probleme.message
        : libelleEtat(e);
  return (
    <a className="tuile" href={`/appareils/${a.id}`} onClick={(ev) => lien(ev, `/appareils/${a.id}`)}>
      <MiniEcran a={a} />
      <span className="tuile-nom">{a.nom}</span>
      <span className="tuile-sous">{a.fiche.nom_carte}</span>
      <span className="tuile-etat">
        <Orbe etat={etatOrbe(a, taches)} />
        <span>{sous}</span>
      </span>
      {m && a.en_ligne && (
        <span className="tuile-chiffres num">
          {t("Mémoire")} {octets(m.ram_utilisee)} / {octets(m.ram_totale)}
          {m.temp_c != null && <> · {Math.round(m.temp_c)} °C</>}
        </span>
      )}
    </a>
  );
}

export function TuileAjouter({ href }: { href: string }) {
  return (
    <a className="tuile tuile-ajouter" href={href} onClick={(ev) => lien(ev, href)}>
      <span className="tuile-plus">
        <Plus size={30} strokeWidth={1.4} />
      </span>
      <span className="tuile-nom">{t("Ajouter un appareil")}</span>
    </a>
  );
}

type RangeeProps = { icone: ReactNode; titre: ReactNode; description?: ReactNode; droite?: ReactNode; danger?: boolean };

// Rangée-réglage : icône, titre, description, contrôle à droite (SettingsCard)
export function Rangee({ icone, titre, description, droite, danger, href, onClick }: RangeeProps & { href?: string; onClick?: () => void }) {
  const corps = (
    <>
      <span className={`rangee-icone${danger ? " danger" : ""}`}>{icone}</span>
      <span className="rangee-texte">
        <span className="rangee-titre">{titre}</span>
        {description && <span className="rangee-desc">{description}</span>}
      </span>
      {droite && <span className="rangee-droite">{droite}</span>}
      {(href || onClick) && <ChevronRight size={16} className="rangee-fleche" />}
    </>
  );
  if (href)
    return (
      <a className="rangee cliquable" href={href} onClick={(e) => lien(e, href)}>
        {corps}
      </a>
    );
  if (onClick)
    return (
      <button type="button" className="rangee cliquable" onClick={onClick}>
        {corps}
      </button>
    );
  return <div className="rangee">{corps}</div>;
}

// Rangée dépliable (SettingsExpander) : le contenu s'ouvre sous la rangée, dans la même carte
export function Depliable({ icone, titre, description, droite, children, ouvert: initial = false }: RangeeProps & { children: ReactNode; ouvert?: boolean }) {
  const [ouvert, setOuvert] = useState(initial);
  return (
    <div className={`depliable${ouvert ? " ouvert" : ""}`}>
      <button type="button" className="rangee cliquable" aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <span className="rangee-icone">{icone}</span>
        <span className="rangee-texte">
          <span className="rangee-titre">{titre}</span>
          {description && <span className="rangee-desc">{description}</span>}
        </span>
        {droite && (
          <span className="rangee-droite" onClick={(e) => e.stopPropagation()}>
            {droite}
          </span>
        )}
        <ChevronDown size={16} className="rangee-fleche" />
      </button>
      {ouvert && <div className="depliable-corps">{children}</div>}
    </div>
  );
}

export function Groupe({ titre, children }: { titre?: string; children: ReactNode }) {
  return (
    <section className="groupe">
      {titre && <h2 className="groupe-titre">{titre}</h2>}
      <div className="groupe-rangees">{children}</div>
    </section>
  );
}
