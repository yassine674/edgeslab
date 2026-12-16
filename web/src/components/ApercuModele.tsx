import { ArrowUpRight, Check, Download, ExternalLink, Play, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, rechargerStock, toast, useEtat } from "../api";
import { langueActuelle } from "../i18n";
import { Avatar } from "./Avatar";
import { attente, compact, lien, octets, parametres, vitesse as lisible } from "../outils";
import { Squelette, Verdict } from "./commun";
import { MarqueConnexion, useConnexions } from "./Connexions";

const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

// Aperçu d'un modèle à côté de la liste : ses versions, ce qui tient sur l'appareil choisi, télécharger, lancer.
export function ApercuModele({ depot, appareil, fermer, voisin }: { depot: string; appareil: string; fermer: () => void; voisin: (pas: number) => void }) {
  const [fiche, setFiche] = useState<any>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [props, setProps] = useState<any[] | null>(null);
  const [cible, setCible] = useState("");
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock);
  const taches = useEtat((e) => e.taches);

  useEffect(() => {
    let annule = false;
    setFiche(null); setErreur(null); setProps(null);
    api(`/api/catalogue/fiche?depot=${encodeURIComponent(depot)}`)
      .then((r) => !annule && setFiche(r), (e) => !annule && setErreur(e.message));
    api<any[]>("/api/optimiser", { corps: { depot, objectif: "equilibre", contexte: 4096 } })
      .then((r) => !annule && setProps(r), () => !annule && setProps([]));
    return () => { annule = true; };
  }, [depot]);

  useEffect(() => { rechargerStock(); }, []);

  useEffect(() => {
    const touche = (e: KeyboardEvent) => {
      if (["INPUT", "SELECT", "TEXTAREA"].includes((e.target as HTMLElement).tagName)) return;
      if (e.key === "Escape") fermer();
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); voisin(e.key === "ArrowDown" ? 1 : -1); }
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  }, [fermer, voisin]);

  // l'appareil montré : celui choisi ici, sinon celui de l'Explorer, sinon le premier où le modèle tient
  const p = props?.find((x) => x.appareil === cible)
    ?? props?.find((x) => x.appareil === appareil)
    ?? props?.find((x) => x.proposition && x.proposition.verdict !== "trop_gros")
    ?? props?.[0];
  const conseil = p?.proposition ?? null;
  const conseille: string | null = conseil?.format ?? p?.streaming?.format ?? null;
  const enStock = new Set(stock.filter((m) => m.depot === depot).map((m) => m.format));
  const enCours = (format: string) => Object.values(taches).find((x) => x.type === "telechargement" && x.etat === "en_cours" && x.parametres?.depot === depot && x.parametres?.format === format);
  const telecharger = async (format: string) => {
    try {
      await api("/api/stock/telecharger", { corps: { depot, format } });
      toast(`${format} : ${fr("téléchargement sur le PC", "downloading to the PC")}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  };

  const versApi = useConnexions().filter((c) => c.actif && ["Ollama", "LM Studio"].includes(c.infos.moteur));
  const telechargerApi = async (id: string, nom: string, format: string) => {
    try {
      await api(`/api/connexions/${id}/telecharger`, { corps: { depot, format } });
      toast(`${format} : ${fr(`téléchargement sur ${nom}`, `downloading to ${nom}`)}`);
    } catch (e: any) { toast(e.message, "erreur"); }
  };

  const [auteur, brut] = depot.split("/");
  const nom = brut?.replace(/-GGUF$/i, "") ?? depot;
  const arch = fiche?.architecture;
  const urlFiche = `/modeles/fiche?depot=${encodeURIComponent(depot)}`;
  const urlUtiliser = p ? `/modeles/optimiser?depot=${encodeURIComponent(depot)}&appareil=${p.appareil}` : "";
  const vitesse = conseil?.vitesse_estimee ?? p?.streaming?.tokens_s ?? null;
  const st = !conseil ? p?.streaming ?? null : null;
  const present = conseille ? stock.find((m) => m.depot === depot && m.format === conseille) : undefined;
  const urlDiscuter = present && p ? `/discuter?${new URLSearchParams({ modele: present.id, appareil: p.appareil })}` : "";

  return createPortal(
    <>
      <div className="ap-voile" onClick={fermer} />
      <aside className="ap" role="dialog" aria-modal="false" aria-label={nom}>
        <header className="ap-tete">
          <Avatar key={auteur} auteur={auteur} nom={nom} />
          <div>
            <h2 title={depot}>{nom}</h2>
            <span>{auteur}{fiche?.telechargements != null && ` · ${compact(fiche.telechargements)} ${fr("téléchargements", "downloads")}`}</span>
          </div>
          <button type="button" className="btn fantome icone" onClick={fermer} aria-label={fr("Fermer", "Close")}><X size={17} /></button>
        </header>

        <div className="ap-corps">
          {erreur && <div className="erreur-bloc">{erreur}</div>}
          {!fiche && !erreur && <div className="ap-attente"><Squelette h={26} l={260} /><Squelette h={130} /><Squelette h={220} /></div>}
          {fiche && (
            <>
              <div className="ap-puces">
                {arch?.nb_param ? <span>{parametres(arch.nb_param)} {fr("de paramètres", "parameters")}</span> : null}
                {arch?.context_max ? <span>{Math.round(arch.context_max / 1024)} K {fr("de contexte", "context")}</span> : null}
                {fiche.vision && <span>Vision</span>}
                {fiche.licence && <span>{fiche.licence}</span>}
              </div>

              {props && props.length > 1 && (
                <div className="segments ap-appareils" role="group" aria-label={fr("Appareil", "Device")}>
                  {props.map((x) => (
                    <button key={x.appareil} type="button" aria-pressed={x.appareil === p?.appareil} onClick={() => setCible(x.appareil)}>{appareils[x.appareil]?.nom ?? x.appareil}</button>
                  ))}
                </div>
              )}

              {p && (
                <section className="ap-conseil">
                  <div className="ap-conseil-tete">
                    <span>{fr("Sur", "On")} <b>{appareils[p.appareil]?.nom}</b></span>
                    <Verdict v={conseil ? conseil.verdict : p.streaming ? "streaming" : "trop_gros"} />
                  </div>
                  {conseille ? (
                    <>
                      <dl>
                        <div><dt>{fr("Version conseillée", "Recommended version")}</dt><dd>{conseille}</dd></div>
                        <div><dt>{fr("Mémoire", "Memory")}</dt><dd>{conseil ? `≈ ${octets(conseil.estimation.total)}` : fr("lue sur le disque", "read from disk")}</dd></div>
                        <div><dt>{fr("Vitesse estimée", "Estimated speed")}</dt><dd>{vitesse ? `≈ ${lisible(vitesse)}` : "–"}</dd></div>
                        {st?.premier_mot_s != null && <div><dt>{fr("Premier mot", "First word")}</dt><dd>≈ {attente(st.premier_mot_s)}</dd></div>}
                      </dl>
                      {st && (
                        <p className="ap-note">
                          {fr("Trop gros pour la mémoire : en streaming, les poids sont lus sur le disque au fil de la réponse.", "Too big for memory: streamed, the weights are read from disk while answering.")}
                          {st.lent ? ` ${fr("Lent : pour une question où l'on peut attendre.", "Slow: for a question that can wait.")}` : ""}
                        </p>
                      )}
                      <div className="ap-actions">
                        {st ? (
                          urlDiscuter && <a className="btn principal" href={urlDiscuter} onClick={(e) => lien(e, urlDiscuter)}><Play size={13} strokeWidth={2.2} /> {fr("Discuter en streaming", "Chat streamed")}</a>
                        ) : (
                          <a className="btn principal" href={urlUtiliser} onClick={(e) => lien(e, urlUtiliser)}><Play size={13} strokeWidth={2.2} /> {fr("Utiliser sur", "Use on")} {appareils[p.appareil]?.nom}</a>
                        )}
                        {!enStock.has(conseille) && !enCours(conseille) && (
                          <button type="button" className="btn" onClick={() => telecharger(conseille)}><Download size={13} /> {fr("Télécharger", "Download")}</button>
                        )}
                      </div>
                      {/* appareils API dont le moteur sait télécharger lui-même (Ollama, LM Studio) */}
                      {versApi.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground">
                          {fr("Ou télécharger sur", "Or download to")}
                          {versApi.map((c) => (
                            <button key={c.id} type="button" className="btn" onClick={() => telechargerApi(c.id, c.nom, conseille)}><MarqueConnexion genre={c.genre} /> {c.nom}</button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : p.refus_streaming ? (
                    <p>{fr(`Trop gros pour la mémoire, et son fichier (${octets(p.refus_streaming.requis)}) dépasse la place libre du disque (${octets(p.refus_streaming.libre)}).`,
                      `Too big for memory, and its file (${octets(p.refus_streaming.requis)}) exceeds the free disk space (${octets(p.refus_streaming.libre)}).`)}</p>
                  ) : (
                    <p>{fr("Aucune version de ce modèle ne tient sur cet appareil.", "No version of this model fits this device.")}</p>
                  )}
                </section>
              )}

              <h3>{fr("Toutes les versions", "All versions")} <small>{fiche.versions.length}</small></h3>
              <ul className="ap-versions">
                {fiche.versions.map((v: any) => {
                  const o = p?.options.find((x: any) => x.format === v.format);
                  const t = enCours(v.format);
                  return (
                    <li key={v.format} className={v.format === conseille ? "conseillee" : undefined}>
                      <b>{v.format}</b>
                      <span className="num">{octets(v.taille_octets)}</span>
                      {o ? <Verdict v={o.verdict} /> : <span />}
                      {enStock.has(v.format) ? <span className="ap-fait" title={fr("Dans le stock du PC", "In the PC stock")}><Check size={15} /></span>
                        : t ? <span className="num ap-fait">{Math.round(t.progression * 100)} %</span>
                        : <button type="button" className="btn fantome icone" onClick={() => telecharger(v.format)} aria-label={`${fr("Télécharger", "Download")} ${v.format}`} title={fr("Télécharger sur le PC", "Download to the PC")}><Download size={15} /></button>}
                    </li>
                  );
                })}
              </ul>

              {fiche.description?.texte && (
                <>
                  <h3>{fr("Présentation", "About")}</h3>
                  <div className="markdown ap-description"><Markdown remarkPlugins={[remarkGfm]}>{fiche.description.texte}</Markdown></div>
                </>
              )}
            </>
          )}
        </div>

        <footer className="ap-pied">
          <a className="btn" href={urlFiche} onClick={(e) => lien(e, urlFiche)}>{fr("Fiche complète", "Full card")} <ArrowUpRight size={14} /></a>
          <a className="btn fantome" href={`https://huggingface.co/${depot}`} target="_blank" rel="noreferrer">Hugging Face <ExternalLink size={13} /></a>
        </footer>
      </aside>
    </>,
    document.body,
  );
}
