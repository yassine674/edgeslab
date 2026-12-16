import { ChevronDown, Info, CircleCheck, OctagonAlert, TriangleAlert, BatteryCharging, Boxes, ChevronRight, ClipboardList, Cpu, Flame, FlaskConical, Layers, MemoryStick, Play, ScrollText, Send, SlidersHorizontal, Square, Timer, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { api, estLLM, suivreTache, toast, useEtat, type Tache } from "../api";
import { Raisonnement, type LigneRz } from "../components/Raisonnement";
import { Barre, MarqueAppareil, ModeleQuiTient } from "../components/commun";
import { Groupe, Rangee } from "../components/Fluent";
import { Barres, Courbe } from "../components/graphiques";
import { langueActuelle, nomTest, questionTest, t, useLangue } from "../i18n";
import { depuis, duree, entier, identite, lien, naviguer, nombre, nomModele, octets, sourcePuissance, surAppareil, useRoute } from "../outils";
import { DebitEnvoi } from "../components/DebitEnvoi";
import { EtatTache } from "./Accueil";
import { Statut } from "../components/Statut";
import { ExpliTest, METHODE } from "../components/ExpliTest";
import { LogoTest } from "../components/Logos";
import { LogoDepot } from "../components/LogoDepot";
import { IconeEdge } from "../components/IconeEdge";
const QUESTION_TYPE: Record<string, string> = { rapide: "vitesse", general: "vitesse", energie: "vitesse", contexte_long: "conversation", limite_memoire: "conversation", chauffe: "endurance", demarrage: "endurance", optimisation: "reglages", quantification: "reglages", gpu: "reglages" };

const BASE = ["rapide", "general"];
const CIBLES = ["contexte_long", "limite_memoire", "chauffe", "gpu", "demarrage", "energie"];
const OPTIMISER = ["optimisation", "quantification"];

export function Tests() {
  const { parties, params } = useRoute();
  const detail = parties[1];
  useEffect(() => {
    if (!detail) naviguer(`/benchmark/tester${params.toString() ? `?${params}` : ""}`, true);
  }, [detail]);
  return detail ? <DetailTest id={detail} /> : null;
}

// la carte ou le groupe est choisi par la page Benchmark ; ici, le modèle et les tests
export function Lanceur({ cible, groupe, onglet }: { cible: string; groupe?: { nom: string; membres: string[] }; onglet: "tester" | "optimiser" }) {
  useLangue();
  const { params } = useRoute();
  const appareils = useEtat((e) => e.appareils);
  const stock = useEtat((e) => e.stock).filter(estLLM);
  const taches = useEtat((e) => e.taches);
  const definitions = useEtat((e) => e.tests);
  const appareil = cible;
  const [choisi, setModele] = useState(params.get("modele") ?? "");
  const [dureeChauffe, setDureeChauffe] = useState(300);
  const a = appareils[appareil];
  // seuls les modèles déjà sur l'appareil sont testables ; les autres s'envoient d'abord, à la demande
  const presents = stock.filter((m) => surAppareil(a, m));
  const absents = stock.filter((m) => !surAppareil(a, m));
  const modele = choisi || presents[0]?.id || stock[0]?.id || "";
  const fiche = stock.find((m) => m.id === modele);
  // un groupe : EdgesLab envoie lui-même le modèle à l'edge qui mène le découpage
  const pret = !!fiche && (groupe ? true : surAppareil(a, fiche));
  const enLigne = groupe ? groupe.membres.filter((m) => appareils[m]?.en_ligne).length > 1 : !!a?.en_ligne;
  const optimiser = onglet === "optimiser";
  const types = optimiser ? OPTIMISER : groupe ? BASE : [...BASE, ...CIBLES];
  const envoi = Object.values(taches).find((x) => x.type === "envoi" && x.etat === "en_cours" && x.appareil === appareil && x.modele === modele);
  const tests = Object.values(taches)
    .filter((x) => x.type === "test" && types.includes(x.sous_type ?? ""))
    .filter((x) => {
      const aides: string[] = (x.parametres as any)?.reglages?.aides ?? [];
      return groupe ? aides.length > 0 && [x.appareil, ...aides].every((m) => groupe.membres.includes(m!)) : x.appareil === appareil && !aides.length;
    })
    .sort((x, y) => y.cree - x.cree);

  async function lancer(type: string) {
    try {
      const r = await api("/api/tests", { corps: { type, appareil, modele, reglages: { objectif: "equilibre" }, options: type === "chauffe" ? { duree_s: dureeChauffe } : {} } });
      naviguer(`/tests/${r.tache}`);
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  async function envoyer() {
    try {
      await api("/api/stock/envoyer", { corps: { appareil, modele } });
    } catch (e: any) {
      toast(e.message, "erreur");
    }
  }

  const ic = { size: 20, strokeWidth: 1.6 };
  const ICONES: Record<string, React.ReactNode> = {
    rapide: <Zap {...ic} />,
    general: <ClipboardList {...ic} />,
    contexte_long: <ScrollText {...ic} />,
    limite_memoire: <MemoryStick {...ic} />,
    chauffe: <Flame {...ic} />,
    gpu: <Cpu {...ic} />,
    demarrage: <Timer {...ic} />,
    energie: <BatteryCharging {...ic} />,
    quantification: <Layers {...ic} />,
    optimisation: <SlidersHorizontal {...ic} />,
  };
  const fr = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

  const ligneTest = (type: string) => {
    const def = definitions[type] ?? {};
    const impossible = def.accel && a?.acceleration === "cpu";
    return (
      <Rangee
        key={type}
        icone={ICONES[type] ?? <FlaskConical {...ic} />}
        titre={nomTest(type)}
        description={questionTest(type)}
        droite={
          <>
            {type === "chauffe" && (
              <select className="champ" style={{ width: 96 }} value={dureeChauffe} onChange={(e) => setDureeChauffe(+e.target.value)} aria-label={fr("Durée", "Duration")}>
                {[120, 300, 600, 1200].map((s) => (
                  <option key={s} value={s}>
                    {s / 60} min
                  </option>
                ))}
              </select>
            )}
            <span className="num tres-faible petit">{impossible ? t("Pas de GPU sur cet appareil") : type === "chauffe" ? "" : def.duree}</span>
            <button className="btn" disabled={!appareil || !pret || !enLigne || impossible} onClick={() => lancer(type)}>
              <Play size={13} /> {t("Lancer")}
            </button>
          </>
        }
      />
    );
  };

  return (
        <div className="grille-page" style={{ ["--cols" as any]: "minmax(0, 1fr) 380px" }}>
          <div>
            <Groupe titre={fr("Avec quel modèle", "With which model")}>
              <Rangee
                icone={<Boxes {...ic} />}
                titre={t("Modèle")}
                description={groupe || !a?.en_ligne ? t("Stock du PC") : fr(`${presents.length} déjà sur ${a.nom}`, `${presents.length} already on ${a.nom}`) + (absents.length ? fr(`, ${absents.length} à envoyer`, `, ${absents.length} to send`) : "")}
                droite={
                  <select className="champ" value={modele} onChange={(e) => setModele(e.target.value)} style={{ width: 320 }}>
                    <option value="" disabled>
                      {t("Choisissez un modèle")}
                    </option>
                    {groupe ? stock.map((m) => <option key={m.id} value={m.id}>{nomModele(m.id)} · {octets(m.taille_octets)}</option>) : [
                      [fr(`Sur ${a?.nom ?? "l'appareil"}`, `On ${a?.nom ?? "the device"}`), presents] as const,
                      [fr("Sur le PC seulement (à envoyer)", "On the PC only (to send)"), absents] as const,
                    ].map(([titre, liste]) =>
                      liste.length ? (
                        <optgroup key={titre} label={titre}>
                          {liste.map((m) => (
                            <option key={m.id} value={m.id}>
                              {nomModele(m.id)} · {octets(m.taille_octets)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null,
                    )}
                  </select>
                }
              />
              {groupe && !enLigne && (
                <Rangee icone={<Cpu {...ic} />} titre={fr("Le groupe n'est pas au complet", "The group is incomplete")}
                  description={fr("Il faut au moins deux de ses edges en ligne pour découper le modèle. Voir l'onglet Dépanner.", "At least two of its edges must be online to split the model. See the Troubleshoot tab.")} />
              )}
              {fiche && a?.en_ligne && !pret && (
                <Rangee
                  icone={<Send {...ic} />}
                  titre={envoi ? fr(`Envoi vers ${a.nom}…`, `Sending to ${a.nom}…`) : fr(`Ce modèle n'est pas sur ${a.nom}`, `This model is not on ${a.nom}`)}
                  description={envoi ? <DebitEnvoi progression={envoi.progression} taille={fiche.taille_octets} /> : fr("Envoyez-le pour pouvoir lancer un test.", "Send it to be able to run a test.")}
                  droite={
                    envoi ? (
                      <button className="btn" onClick={() => api(`/api/taches/${envoi.id}/annuler`, { methode: "POST" })}>{fr("Annuler", "Cancel")}</button>
                    ) : (
                      <button className="btn principal" onClick={envoyer}>
                        <Send size={13} /> {fr("Envoyer", "Send")} · {octets(fiche.taille_octets)}
                      </button>
                    )
                  }
                />
              )}
            </Groupe>
            {stock.length === 0 && (
              <div className="info-bloc" style={{ marginTop: 12 }}>
                {t("Aucun modèle dans le stock du PC.")}{" "}
                <a href="/modeles/rechercher" onClick={(e) => lien(e, "/modeles/rechercher")}>
                  {t("Modèles")}
                </a>
              </div>
            )}
            {!optimiser && <p className="tres-faible petit" style={{ marginTop: 10 }}>
              {fr(
                "Mêmes conditions pour tous : température 0, graine fixe, longueur de réponse imposée, cache du prompt désactivé. Réglages : la proposition équilibrée d'EdgesLab pour l'appareil.",
                "Same conditions for all: temperature 0, fixed seed, fixed answer length, prompt cache disabled. Settings: EdgesLab's balanced proposal for the device.",
              )}
            </p>}
            {optimiser ? (
              <Groupe titre={fr("Chercher de meilleurs réglages", "Look for better settings")}>{OPTIMISER.map(ligneTest)}</Groupe>
            ) : (
              <>
                <Groupe titre={t("Tests de base")}>{BASE.map(ligneTest)}</Groupe>
                {!groupe && <Groupe titre={`${t("Tests ciblés")} · ${fr("une question précise chacun", "one precise question each")}`}>{CIBLES.map(ligneTest)}</Groupe>}
              </>
            )}
          </div>
          <aside>
            <Groupe titre={t("Historique")}>
              {tests.length === 0 && <p className="tres-faible petit">{t("Aucune tâche pour l'instant.")}</p>}
              {tests.slice(0, 30).map((x) => (
                <a key={x.id} className="rangee cliquable" href={`/tests/${x.id}`} onClick={(e) => lien(e, `/tests/${x.id}`)} style={{ minHeight: 56, gridTemplateColumns: "24px minmax(0, 1fr) auto" }}>
                  {x.appareil && appareils[x.appareil] ? <MarqueAppareil a={appareils[x.appareil]} petite /> : <span />}
                  <span className="rangee-texte">
                    <span className="rangee-titre">
                      {nomTest(x.sous_type ?? "")}
                      {x.resultat?.score != null && <span className="num tres-faible"> · {x.resultat.score}/100</span>}
                    </span>
                    <span className="rangee-desc" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {nomModele(x.modele)} · {depuis(x.cree)}
                    </span>
                  </span>
                  <EtatTache x={x} />
                </a>
              ))}
            </Groupe>
          </aside>
        </div>
  );
}

// un réglage essayé, dit en français courant (« micro_lot = 512 » ne parle à personne)
function nomReglage(cle: string, v: any, base: any, fr: boolean): string {
  if (cle === "threads") return fr ? `Calculer sur ${v} cœurs au lieu de ${base?.threads}` : `Compute on ${v} cores instead of ${base?.threads}`;
  if (cle === "micro_lot") return fr ? `Lire la question par paquets de ${v} tokens au lieu de ${base?.micro_lot}` : `Read the prompt in batches of ${v} tokens instead of ${base?.micro_lot}`;
  if (cle === "type_kv" || cle === "type_k")
    return v === "q8_0" ? (fr ? "Compresser la mémoire de la conversation (deux fois moins de place)" : "Compress the conversation memory (half the space)") : fr ? "Ne pas compresser la mémoire de la conversation" : "Do not compress the conversation memory";
  const actif = v === true || v === "True";
  if (cle === "flash") return actif ? (fr ? "Activer le calcul d'attention accéléré" : "Turn on faster attention") : fr ? "Couper le calcul d'attention accéléré" : "Turn off faster attention";
  if (cle === "couches_gpu") return fr ? `Mettre ${v} couches sur la carte graphique au lieu de ${base?.couches_gpu ?? 0}` : `Put ${v} layers on the GPU instead of ${base?.couches_gpu ?? 0}`;
  if (cle === "speculatif") return actif ? (fr ? "Ajouter un brouillon (décodage spéculatif)" : "Add a draft model (speculative decoding)") : fr ? "Sans brouillon" : "Without draft";
  if (cle === "modele") return fr ? `Prendre la version plus légère ${String(v).split(":").pop()} (un peu moins de qualité)` : `Use the lighter ${String(v).split(":").pop()} version (slightly lower quality)`;
  return `${cle} = ${v}`;
}
function nomEssai(changement: string, base: any, fr: boolean): string {
  const m = /^(\w+) = (.+)$/.exec(changement);
  return m ? nomReglage(m[1], m[2], base, fr) : fr ? "Réglages de départ" : "Starting settings";
}

// La réponse d'abord : ce que l'auto-optimisation a trouvé, ce qui change, et le détail des essais.
function ResumeOptimisation({ r, appareil, modele }: { r: any; appareil?: string | null; modele?: string | null }) {
  const fr = langueActuelle() === "fr";
  const base = r.base, meilleur = r.meilleur;
  const change = r.ameliore ? ["modele", "couches_gpu", "speculatif", "threads", "micro_lot", "type_k", "flash"].filter((k) => (base.reglages[k] ?? false) !== (meilleur.reglages[k] ?? false)) : [];
  const s1 = (e: any) => `${nombre(e.duree_s, 1)} s`;
  return (
    <div className="section">
      <div className="opt-resume">
        <span className="opt-titre">
          {!base ? (fr ? "Aucun réglage n'a pu être mesuré." : "No setting could be measured.")
            : r.ameliore ? (fr ? `Une réponse prend ${s1(meilleur)} au lieu de ${s1(base)} : ${nombre(r.gain_pct, 0)} % plus vite.` : `An answer takes ${s1(meilleur)} instead of ${s1(base)}: ${nombre(r.gain_pct, 0)} % faster.`)
            : fr ? `Vos réglages sont déjà les meilleurs : une réponse prend ${s1(base)}.` : `Your settings are already the best: an answer takes ${s1(base)}.`}
        </span>
        {change.length > 0 && (
          <ul className="opt-change">
            {change.map((k) => (
              <li key={k}>{nomReglage(k, meilleur.reglages[k], base.reglages, fr)}</li>
            ))}
          </ul>
        )}
        {r.ameliore && appareil && modele && <AppliquerReglages appareil={appareil} modele={r.modele_recommande ?? modele} reglages={r.recommandation ?? {}} gain={r.gain_pct} />}
        <span className="petit faible">
          {fr ? "Comment c'est trouvé : pas d'IA qui devine. EdgesLab relance le modèle sur la carte en changeant un seul réglage à la fois, et chronomètre une réponse type (lire 300 tokens, en écrire 64). Un réglage n'est gardé que s'il gagne au moins 3 %."
              : "How: no AI guessing. EdgesLab restarts the model on the board changing one setting at a time and times a typical answer (read 300 tokens, write 64). A setting is kept only if it gains at least 3%."}
        </span>
      </div>
      <div className="cadre">
        <table className="donnees">
          <thead>
            <tr>
              <th>{fr ? "Ce qui a été essayé" : "What was tried"}</th>
              <th className="d">{fr ? "Temps d'une réponse" : "Time per answer"}</th>
              <th>{fr ? "Résultat" : "Result"}</th>
            </tr>
          </thead>
          <tbody>
            {r.essais.map((e: any, i: number) => (
              <tr key={i}>
                <td>{nomEssai(e.changement, base?.reglages, fr)}</td>
                <td className="num d">{e.duree_s ? s1(e) : "–"}</td>
                <td>
                  {e.ecarte ? <span className="faible">{fr ? `abandonné : ${e.ecarte}` : `dropped: ${e.ecarte}`}</span>
                    : JSON.stringify(e.reglages) === JSON.stringify(meilleur?.reglages) ? <span className="etiquette ok">{fr ? "le plus rapide" : "fastest"}</span>
                    : i === 0 ? <span className="faible">{fr ? "point de comparaison" : "reference"}</span>
                    : <span className="faible">{fr ? "pas assez de gain" : "not enough gain"}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Le raisonnement de l'auto-optimisation, construit à partir des essais réellement mesurés.
function RaisonnementOptimisation({ x, r, etape, onInterrompre }: { x: Tache; r: any; etape: string; onInterrompre: () => void }) {
  const fr = langueActuelle() === "fr";
  const etapes = [
    { cle: "depart", titre: fr ? "Départ" : "Start", sous: fr ? "Je mesure la vitesse actuelle" : "I measure the current speed" },
    { cle: "essais", titre: fr ? "Essais" : "Trials", sous: fr ? "J'essaie d'autres réglages" : "I try other settings" },
    { cle: "choix", titre: fr ? "Choix" : "Choice", sous: fr ? "Je garde le plus rapide" : "I keep the fastest" },
    { cle: "proposition", titre: fr ? "Proposition" : "Proposal", sous: fr ? "Je vous propose le réglage" : "I suggest the setting" },
  ];
  const [applique, setApplique] = useState<any | null>(null);
  useEffect(() => {
    if (!x.appareil || !x.modele) return;
    const lire = () => api<any[]>(`/api/appareils/${x.appareil}/reglages-appliques`).then((l) => setApplique(l.find((y) => y.modele === x.modele) ?? null)).catch(() => {});
    lire();
    window.addEventListener("reglages-appliques", lire);
    return () => window.removeEventListener("reglages-appliques", lire);
  }, [x.appareil, x.modele]);
  const lignes: LigneRz[] = [];
  const enCours = x.etat === "en_cours";
  // l'étape « Application » apparaît quand les réglages ont été appliqués, et reste dans l'historique du test
  if (applique && !enCours) etapes.push({ cle: "application", titre: fr ? "Application" : "Applied", sous: fr ? "Réglage appliqué" : "Setting applied" });
  let actif = etapes.length;
  const vit = (e: any) => (e.ecriture_tokens_s ? `${nombre(e.ecriture_tokens_s, 1)} tok/s` : "–");
  if (enCours) {
    actif = 4;
    const m = /(\d+)\/(\d+)/.exec(etape);
    actif = m ? 1 : 0;
    lignes.push(m
      ? { etape: "essais", niveau: "info", texte: fr ? `Mesure du réglage ${m[1]} sur ${m[2]} (le moteur redémarre à chaque essai)` : `Measuring setting ${m[1]} of ${m[2]} (the engine restarts each time)`, valeur: etape }
      : { etape: "depart", niveau: "info", texte: fr ? "Démarrage du moteur avec les réglages actuels" : "Starting the engine with the current settings" });
  } else if (r.essais?.length) {
    const [base, ...autres] = r.essais;
    lignes.push({ etape: "depart", niveau: "ok", texte: fr ? "Réglages actuels mesurés" : "Current settings measured", valeur: vit(base) });
    for (const e of autres) {
      lignes.push(e.ecarte
        ? { etape: "essais", niveau: "info", texte: `${nomEssai(e.changement, base.reglages, fr)} : ${fr ? "abandonné" : "dropped"}`, valeur: e.ecarte }
        : { etape: "essais", niveau: "ok", texte: nomEssai(e.changement, base.reglages, fr), valeur: `${vit(e)}${e.duree_s ? ` · ${nombre(e.duree_s, 1)} s` : ""}` });
    }
    if (r.meilleur) lignes.push({ etape: "choix", niveau: "ok", texte: fr ? "Réglage le plus rapide sur une réponse type" : "Fastest setting on a typical answer", valeur: r.meilleur.changement ? nomEssai(r.meilleur.changement, base.reglages, fr) : undefined });
    lignes.push(r.ameliore
      ? { etape: "proposition", niveau: "ok", texte: fr ? "Gain mesuré par rapport aux réglages actuels" : "Measured gain over current settings", valeur: `${nombre(r.gain_pct, 0)} %` }
      : { etape: "proposition", niveau: "info", texte: fr ? "Les réglages actuels sont déjà les meilleurs mesurés : rien à changer" : "Current settings are already the best measured: nothing to change" });
  }
  if (!enCours && applique) {
    lignes.push({ etape: "application", niveau: "ok", texte: fr ? "Réglages appliqués à ce modèle sur cet appareil (pris en compte aux prochains lancements)" : "Settings applied to this model on this device (used from the next launch)", valeur: applique.gain_pct != null ? `+${nombre(applique.gain_pct, 0)} %` : undefined });
  }
  return (
    <Raisonnement
      titre={fr ? "Auto-optimisation" : "Auto-optimisation"}
      sous={nomModele(x.modele)}
      etapes={etapes}
      lignes={lignes}
      actif={x.etat === "erreur" || x.etat === "annule" ? 0 : actif}
      pied={!enCours && r.ameliore && !applique ? (fr ? `Réglages prêts : +${nombre(r.gain_pct, 0)} % sur une réponse type. Rien n'est appliqué tout seul.` : `Settings ready: +${nombre(r.gain_pct, 0)} % on a typical answer. Nothing is applied automatically.`) : undefined}
      actions={enCours ? <button className="btn petit" onClick={onInterrompre}>{fr ? "Interrompre" : "Stop"}</button> : undefined}
    />
  );
}

const fr2 = (f: string, e: string) => (langueActuelle() === "fr" ? f : e);

export function DetailTest({ id, integre = false }: { id: string; integre?: boolean }) {
  useLangue();
  const taches = useEtat((e) => e.taches);
  const appareils = useEtat((e) => e.appareils);
  const [x, setX] = useState<Tache | null>(taches[id] ?? null);
  const [points, setPoints] = useState<any[]>([]);
  const [etape, setEtape] = useState<string>("");

  useEffect(() => {
    api<Tache>(`/api/taches/${id}`).then(setX).catch(() => {});
    setPoints([]);
    return suivreTache(id, (ev) => {
      if (ev.type === "point") setPoints((p) => [...p, ev.point]);
      if (ev.type === "progression" && ev.message?.etape) setEtape(ev.message.etape);
      if (ev.type === "termine" || ev.type === "erreur") api<Tache>(`/api/taches/${id}`).then(setX);
    });
  }, [id]);
  useEffect(() => {
    if (taches[id]) setX((v) => ({ ...(v ?? taches[id]), ...taches[id], resultat: taches[id].resultat ?? v?.resultat }));
  }, [taches[id]?.etat, taches[id]?.progression]);

  if (!x) return integre ? null : <Barre titre="…" />;
  const a = x.appareil ? appareils[x.appareil] : null;
  const r = x.resultat ?? {};
  const type = x.sous_type ?? "";
  const pts = (r.points ?? points).filter((p: any) => p.etiquette !== "chauffe");
  return (
    <>
      {!integre && <Barre
        fil={
          <>
            <a href="/benchmark" onClick={(e) => lien(e, "/benchmark")}>
              {t("Tests")}
            </a>
            <ChevronRight size={22} strokeWidth={2} className="tres-faible" />
          </>
        }
        titre={nomTest(type)}
        actions={
          x.etat === "en_cours" && (
            <button className="btn petit" onClick={() => api(`/api/taches/${id}/annuler`, { corps: {} })}>
              <Square size={12} /> {t("Annuler")}
            </button>
          )
        }
      />}
      <div className={integre ? "" : "page"}>
        <div className={integre ? "" : "contenu"}>
          <div className="flex items-center gap-3.5">
            <LogoTest question={QUESTION_TYPE[type] ?? "vitesse"} taille={46} />
            <div className="min-w-0 flex-1">
              <h2 className="m-0 truncate text-[20px] font-semibold tracking-[-0.015em]">{nomTest(type)}{METHODE[type] && <span title={METHODE[type][0]} className="ml-2 inline-block cursor-help align-middle text-muted-foreground"><Info size={15} /></span>}</h2>
              <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[12.5px] text-muted-foreground">
                <LogoDepot depot={x.modele ?? ""} taille={15} /><span className="truncate">{nomModele(x.modele)}</span>
                <span className="opacity-40">·</span><IconeEdge taille={15} /><span className="shrink-0">{a?.nom ?? x.appareil}</span>
                <span className="opacity-40">·</span><span className="shrink-0">{depuis(x.cree)}</span>
              </div>
            </div>
            <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {x.etat === "en_cours" && <button className="btn petit" onClick={() => api(`/api/taches/${id}/annuler`, { corps: {} })}><Square size={12} /> {t("Annuler")}</button>}
              {integre ? <Statut x={x} /> : <EtatTache x={x} />}
            </span>
          </div>
          {type === "optimisation" && r.essais && <ResumeOptimisation r={r} appareil={x.appareil} modele={x.modele} />}
          {type === "optimisation" && x.etat === "en_cours" && <RaisonnementOptimisation x={x} r={r} etape={etape} onInterrompre={() => api(`/api/taches/${id}/annuler`, { corps: {} })} />}
          {x.etat === "en_cours" && etape && type !== "optimisation" && <p className="faible petit" style={{ marginTop: 12 }}>{etape}</p>}
          {x.etat === "erreur" && (
            <div className="mt-6 overflow-hidden rounded-2xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
              <Signal niveau="probleme" titre={langueActuelle() === "fr" ? "Le test n'a pas abouti" : "The test did not finish"}><span>{x.message}</span></Signal>
              {x.resultat?.code === "trop_gros" && x.appareil && <ModeleQuiTient cible={x.appareil} />}
            </div>
          )}

          {(() => {
            const evol = <ResultatSpecifique type={type} r={r} pts={pts} couleur={a ? identite(a.id) : "var(--el-accent)"} />;
            const aEvol = ["contexte_long", "chauffe", "gpu", "quantification", "limite_memoire", "demarrage", "general", "energie"].includes(type);
            const parties = [
              (() => {
                const tc = r.temp_max_c != null ? [fr2("Température max", "Peak temperature"), nombre(r.temp_max_c, 0), "°C"] : null;
                const kp: (string[] | null)[] =
                  type === "chauffe" ? [[fr2("Vitesse au début", "Start speed"), nombre(r.debut_tokens_s, 1), "tok/s"], [fr2("Vitesse à la fin", "End speed"), nombre(r.fin_tokens_s, 1), "tok/s"], [fr2("Perte", "Loss"), r.baisse_pct > 0 ? `−${Math.round(r.baisse_pct)}` : "0", "%"], tc, r.bridage != null ? [fr2("Bridage", "Throttling"), r.bridage ? fr2("oui", "yes") : fr2("non", "no"), ""] : null]
                  : type === "demarrage" ? [[fr2("À froid", "Cold"), duree(r.froid_s), ""], [fr2("À chaud", "Warm"), duree(r.chaud_s), ""]]
                  : type === "limite_memoire" ? [[fr2("Contexte max", "Max context"), entier(r.contexte_max_ok), "tokens"]]
                  : ["rapide", "general", "energie"].includes(type) ? [[t("Écriture"), nombre(r.ecriture_tokens_s, 1), "tok/s"], [t("Lecture"), nombre(r.prefill_tokens_s, 0), "tok/s"], [t("Premier mot"), duree(r.ttft_s), ""], [t("Mémoire"), octets(r.memoire_octets ?? r.ram_max_octets), ""], tc, r.joules_par_token ? [t("Énergie"), nombre(r.joules_par_token, 2), "J/token"] : null, r.score != null ? ["Score", `${r.score}`, "/ 100"] : null]
                  : [];
                const l = kp.filter(Boolean) as string[][];
                if (!l.length) return null;
                return { id: "resultats", titre: t("Résultats"), corps: <div className="grid gap-3">
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-y-3 rounded-2xl border-[0.5px] border-border px-5 py-3.5 dark:border-white/[0.08] dark:bg-white/[0.025]">
                    {l.map(([titre, v, u]) => (
                      <div key={titre}><div className="text-[11.5px] text-muted-foreground">{titre}</div><div className="mt-0.5 text-[21px] font-semibold tabular-nums tracking-[-0.01em]">{v} <span className="text-[12px] font-normal text-muted-foreground">{u}</span></div></div>
                    ))}
                  </div>
                  {["rapide", "general", "energie"].includes(type) && (r.memoire_octets || r.estime_octets) && <EstimeMesure r={r} couleur="var(--foreground)" />}
                </div> };
              })(),
              aEvol && { id: "evolution", titre: fr2("Schéma", "Chart"), corps: <div className="[&_.section-tete>h2]:hidden [&>.section]:mt-0 [&_.section-tete]:mb-2">{evol}</div> },
              x.etat === "termine" && { id: "explication", titre: fr2("Explication", "Explanation"), corps: <ExpliTest type={type} r={r} pts={pts} ram={a?.mesure?.ram_totale} /> },
              r.diagnostic && { id: "diagnostic", titre: t("Diagnostic"), corps: <DiagnosticTest liste={r.diagnostic} nom={type === "chauffe" ? "Chauffe" : type === "gpu" ? "Carte graphique" : undefined} /> },
              (pts.length > 0 || r.reglages || r.essais) && { id: "details", titre: "", corps: <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
                  <span className="text-[14px] font-semibold">{fr2("Détails", "Details")}</span>
                  <ChevronDown size={16} className="text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
          {type === "limite_memoire" && r.essais && (
            <div className="cadre mt-3"><table className="donnees"><thead><tr><th className="d">{t("Contexte")}</th><th className="d">{t("Mémoire estimée")}</th><th className="d">{t("Mémoire mesurée")}</th><th className="d">{t("Écriture")}</th></tr></thead>
              <tbody>{r.essais.map((e: any) => <tr key={e.contexte}><td className="num d">{entier(e.contexte)}</td><td className="num d">≈ {octets(e.estime_octets)}</td><td className="num d">{octets(e.memoire_octets)}</td><td className="num d">{e.ecriture_tokens_s ? `${nombre(e.ecriture_tokens_s, 1)} tok/s` : "–"}</td></tr>)}</tbody></table></div>
          )}
          {pts.length > 0 && (
            <div className="section">
              <div className="section-tete">
                <h2>{t("Mesures")}</h2>
                <span className="aide num">{pts.length}</span>
              </div>
              <div className="cadre">
                <table className="donnees">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th className="d">{t("Lecture")}</th>
                      <th className="d">{t("Écriture")}</th>
                      <th className="d">{t("Premier mot")}</th>
                      <th className="d">Tokens</th>
                      <th className="d">RAM</th>
                      <th className="d">°C</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pts.map((p: any, i: number) => (
                      <tr key={i}>
                        <td className="faible">{p.etiquette}</td>
                        <td className="num d">{nombre(p.prefill_tokens_s, 1)}</td>
                        <td className="num d">{nombre(p.ecriture_tokens_s, 1)}</td>
                        <td className="num d">{duree(p.ttft_s)}</td>
                        <td className="num d faible">
                          {entier(p.tokens_prompt)} → {entier(p.tokens_generes)}
                        </td>
                        <td className="num d faible">{octets(p.ram_max_octets)}</td>
                        <td className="num d faible">{p.temp_max_c != null ? nombre(p.temp_max_c, 0) : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {r.reglages && (
            <div className="mt-5 flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className="mr-1 text-muted-foreground">{t("Réglages")}</span>
              {[["Context", r.reglages.contexte], ["KV cache", r.reglages.type_k], ["Micro-batch", r.reglages.micro_lot], ["Threads", r.reglages.threads], ["GPU layers", r.reglages.couches_gpu]].map(([n, v]) => (
                <span key={n} className="rounded-full bg-foreground/[0.05] px-2.5 py-1 tabular-nums"><span className="text-muted-foreground">{n}</span> {v ?? "–"}</span>
              ))}
            </div>
          )}
          </details> },
            ].filter(Boolean) as { id: string; titre: string; corps: React.ReactNode }[];
            return (
              <>
                {parties.map((p) => (
                  <section key={p.id} className="mt-7">
                    {p.titre && <h2 className="m-0 mb-2.5 text-[14px] font-semibold">{p.titre}</h2>}
                    {p.corps}
                  </section>
                ))}
              </>
            );
          })()}
        </div>
      </div>
    </>
  );
}

// ce qui a freiné l'appareil pendant le test (un constat par cause, le plus grave gardé)
function Signal({ niveau, titre, children }: { niveau: "ok" | "attention" | "probleme"; titre: string; children?: React.ReactNode }) {
  const [I, teinte] = niveau === "ok" ? [CircleCheck, "#10b981"] : niveau === "probleme" ? [OctagonAlert, "#ef4444"] : [TriangleAlert, "#f59e0b"];
  return (
    <div className="flex gap-3.5 px-4 py-3.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${teinte} 14%, transparent)`, color: teinte }}><I size={16} strokeWidth={2} /></span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="text-[13.5px] font-medium">{titre}</div>
        {children && <div className="mt-1 grid gap-1 text-[12.5px] leading-[1.5] text-muted-foreground">{children}</div>}
      </div>
    </div>
  );
}

function DiagnosticTest({ liste, nom }: { liste: any[]; nom?: string }) {
  const fr = langueActuelle() === "fr";
  return (
    <div>
      <div className="divide-y-[0.5px] divide-border overflow-hidden rounded-2xl border-[0.5px] border-border dark:border-white/[0.08] dark:bg-white/[0.025]">
        {liste.length ? liste.map((c, i) => (
          <Signal key={`${c.code}-${i}`} niveau={c.niveau === "probleme" ? "probleme" : "attention"} titre={c.titre}>
            <span>{c.detail}</span>
            {c.conseil && liste[i + 1]?.conseil !== c.conseil && !(nom && c.conseil.includes(nom)) && <span className="text-foreground/70">{c.conseil}</span>}
          </Signal>
        )) : <Signal niveau="ok" titre={fr ? "Rien à signaler" : "Nothing to report"}><span>{t("Ni swap, ni bridage, ni coupure d'alimentation pendant ce test : l'appareil a tourné à plein régime.")}</span></Signal>}
      </div>
    </div>
  );
}

function EstimeMesure({ r, couleur }: { r: any; couleur: string }) {
  const fr = langueActuelle() === "fr";
  const lignes: [string, number | null, number | null, (v: number) => string][] = [
    [t("Mémoire"), r.estime_octets ?? null, r.memoire_octets ?? null, (v) => octets(v)],
    [t("Écriture"), r.vitesse_estimee ?? null, r.ecriture_tokens_s ?? null, (v) => `${nombre(v, 1)} tok/s`],
  ];
  return (
    <section className="mt-6">
      <div className="mb-2.5 text-[14px] font-semibold">{t("Estimé contre mesuré")}</div>
      <div className="grid gap-4 rounded-2xl border-[0.5px] border-border px-5 py-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
        {lignes.map(([nom, est, mes, f]) => {
          const max = Math.max(est ?? 0, mes ?? 0, 1e-9);
          return (
            <div key={nom} style={{ display: "grid", gridTemplateColumns: "minmax(64px, 110px) minmax(0, 1fr)", gap: 14, alignItems: "center" }}>
              <span className="faible">{nom}</span>
              <div style={{ display: "grid", gap: 6 }}>
                {[
                  [t("Estimé"), est, "var(--ink-3)"],
                  [t("Mesuré"), mes, couleur],
                ].map(([etiq, v, c]: any) => (
                  <div key={etiq} style={{ display: "grid", gridTemplateColumns: "52px minmax(48px, 1fr) auto", gap: 10, alignItems: "center" }}>
                    <span className="tres-faible petit">{etiq}</span>
                    <div className="memoire-barre fine">{v != null && <span style={{ width: `${(100 * v) / max}%`, background: c }} />}</div>
                    <span className="num petit" style={{ textAlign: "right" }}>
                      {v != null ? `${etiq === t("Estimé") ? "≈ " : ""}${f(v)}` : fr ? "pas d'estimation" : "no estimate"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Garde les réglages recommandés pour les prochains lancements de ce modèle sur cet appareil (réversible).
// perplexité mesurée sur le PC (plus bas = meilleur) : le serveur savait la mesurer, aucun écran ne le proposait
function Qualite({ modele, connue }: { modele: string; connue?: number }) {
  const fr = langueActuelle() === "fr";
  const [valeur, setValeur] = useState<number | undefined>(connue);
  const [occupe, setOccupe] = useState(false);
  if (valeur) return <>{nombre(valeur, 3)}</>;
  async function mesurer() {
    setOccupe(true);
    try {
      const { tache } = await api<{ tache: string }>("/api/stock/qualite", { corps: { modele } });
      suivreTache(tache, (ev) => {
        if (ev.type === "termine") setValeur(ev.resultat?.perplexite);
        if (ev.type === "erreur") toast(ev.message, "erreur");
        if (ev.type === "termine" || ev.type === "erreur") setOccupe(false);
      });
    } catch (e: any) {
      toast(e.message, "erreur");
      setOccupe(false);
    }
  }
  return (
    <button className="btn petit" disabled={occupe} onClick={mesurer} title={fr ? "Calculée sur le PC, quelques minutes. Plus le chiffre est bas, meilleure est la qualité." : "Computed on the PC, a few minutes. Lower is better."}>
      {occupe ? (fr ? "Mesure…" : "Measuring…") : fr ? "Mesurer" : "Measure"}
    </button>
  );
}

function AppliquerReglages({ appareil, modele, reglages, gain }: { appareil: string; modele: string; reglages: any; gain?: number }) {
  const fr = langueActuelle() === "fr";
  const [appliques, setAppliques] = useState<any | null | undefined>(undefined);
  const [occupe, setOccupe] = useState(false);
  const charger = () =>
    api<any[]>(`/api/appareils/${appareil}/reglages-appliques`)
      .then((l) => (setAppliques(l.find((x) => x.modele === modele) ?? null), window.dispatchEvent(new Event("reglages-appliques"))))
      .catch(() => setAppliques(null));
  useEffect(() => {
    charger();
  }, [appareil, modele]);
  async function appliquer() {
    setOccupe(true);
    try {
      const r = await api<{ au_prochain_lancement: boolean }>(`/api/appareils/${appareil}/reglages-appliques`, { corps: { modele, reglages, gain_pct: gain } });
      toast(r.au_prochain_lancement ? (fr ? "Réglages gardés : pris en compte au prochain lancement du modèle." : "Settings saved: used the next time the model starts.") : fr ? "Réglages gardés pour ce modèle sur cet appareil." : "Settings saved for this model on this device.", "info");
      await charger();
    } catch (e: any) {
      toast(e.message, "erreur");
    } finally {
      setOccupe(false);
    }
  }
  async function retirer() {
    setOccupe(true);
    try {
      await api(`/api/appareils/${appareil}/reglages-appliques/retirer`, { corps: { modele } });
      await charger();
    } finally {
      setOccupe(false);
    }
  }
  const memes = appliques && ["threads", "micro_lot", "type_k", "type_v", "flash", "couches_gpu", "contexte"].every((k) => appliques.reglages?.[k] === reglages[k]);
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}>
      {memes ? (
        <>
          <span className="etiquette ok">{fr ? "appliqués" : "applied"}</span>
          <button className="btn fantome petit" disabled={occupe} onClick={retirer}>
            {fr ? "Retirer" : "Remove"}
          </button>
        </>
      ) : (
        <button className="btn petit" disabled={occupe || appliques === undefined} onClick={appliquer}>
          {fr ? "Appliquer ces réglages" : "Apply these settings"}
        </button>
      )}
      <span className="tres-faible petit">{fr ? "Pour ce modèle sur cet appareil, aux prochains lancements." : "For this model on this device, from the next launch."}</span>
    </div>
  );
}

function ResultatSpecifique({ type, r, pts, couleur }: { type: string; r: any; pts: any[]; couleur: string }) {
  const fr = langueActuelle() === "fr";
  if (type === "contexte_long" && pts.length > 1)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Vitesse d'écriture selon la longueur du contexte")}</h2>
          {r.baisse_pct != null && <span className="aide num">−{nombre(r.baisse_pct, 0)} %</span>}
        </div>
        <div className="cadre cadre-corps">
          <Courbe hauteur={170} series={[{ nom: "écriture", couleur, points: pts.map((p) => ({ x: p.contexte_tokens ?? p.tokens_prompt, y: p.ecriture_tokens_s })) }]} unitX="tokens" unitY="tok/s" />
        </div>
      </div>
    );
  if (type === "chauffe" && pts.length > 1)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Ralentissement à la chauffe")}</h2>
          {r.baisse_pct != null && <span className="aide num">{nombre(r.debut_tokens_s, 1)} → {nombre(r.fin_tokens_s, 1)} tok/s</span>}
          {r.bridage && <span className="etiquette trop">{fr ? "bridage détecté" : "throttling detected"}</span>}
        </div>
        <div className="cadre cadre-corps grid gap-3">
          <Courbe hauteur={170} series={[{ nom: "tok/s", couleur, points: pts.map((p) => ({ x: p.t_s ?? 0, y: p.ecriture_tokens_s })) }]} unitX="s" unitY="tok/s" pointsVisibles={false} />
          {pts.some((p) => p.temp_max_c) && <Courbe hauteur={120} series={[{ nom: "°C", couleur: "var(--warn)", points: pts.filter((p) => p.temp_max_c).map((p) => ({ x: p.t_s ?? 0, y: p.temp_max_c })) }]} unitX="s" unitY="°C" pointsVisibles={false} />}
        </div>
      </div>
    );
  if (type === "gpu" && r.resultats)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Effet des couches sur le GPU")}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="tok/s" lignes={r.resultats.map((x: any) => ({ nom: `${x.couches_gpu} ${fr ? "couches" : "layers"}`, sous: x.puissance_moyenne_w ? `${nombre(x.puissance_moyenne_w, 1)} W` : undefined, valeur: x.ecriture_tokens_s ?? 0, couleur }))} />
        </div>
      </div>
    );
  if (type === "quantification" && r.resultats)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Qualité contre vitesse")}</h2>
        </div>
        <div className="cadre">
          <table className="donnees">
            <thead>
              <tr>
                <th>{t("Format")}</th>
                <th className="d">{t("Taille")}</th>
                <th className="d">{t("Écriture")}</th>
                <th className="d">{t("Mémoire mesurée")}</th>
                <th className="d">{fr ? "Perplexité (PC)" : "Perplexity (PC)"}</th>
              </tr>
            </thead>
            <tbody>
              {r.resultats.map((x: any) => (
                <tr key={x.format}>
                  <td className="num gras">{x.format}</td>
                  <td className="num d">{octets(x.taille_octets)}</td>
                  <td className="num d">{x.erreur ? x.erreur : `${nombre(x.ecriture_tokens_s, 1)} tok/s`}</td>
                  <td className="num d">{octets(x.memoire_octets)}</td>
                  <td className="num d faible"><Qualite modele={x.modele} connue={x.perplexite} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  if (type === "limite_memoire" && r.essais)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Limite mémoire")}</h2>
          {r.contexte_max_ok && (
            <span className="aide">
              {fr ? "plus grand contexte sans saturer" : "largest context without saturating"} : <span className="num">{entier(r.contexte_max_ok)}</span>
            </span>
          )}
        </div>
        <div className="cadre cadre-corps grid gap-2">
          {(() => { const mx = Math.max(...r.essais.map((e: any) => e.memoire_octets ?? e.estime_octets ?? 0)); return r.essais.map((e: any) => {
            const v = e.memoire_octets ?? e.estime_octets ?? 0, ok = e.resultat === "ok";
            return (
              <div key={e.contexte} className="grid grid-cols-[64px_1fr_70px] items-center gap-3 text-[12.5px]">
                <span className="num text-right text-muted-foreground">{entier(e.contexte)}</span>
                <div className="h-2.5 rounded-full bg-foreground/[0.05]"><div className="h-full rounded-full" style={{ width: `${(v / mx) * 100}%`, background: ok ? "var(--foreground)" : e.resultat === "swap" ? "#f59e0b" : "#ef4444", opacity: ok ? 0.75 : 1 }} /></div>
                <span className="num">{octets(v)}</span>
              </div>
            ); }); })()}
          <div className="mt-1 text-[11.5px] text-muted-foreground">{fr ? "Mémoire occupée selon la taille du contexte (tokens)" : "Memory used by context size (tokens)"}</div>
        </div>
      </div>
    );
  if (type === "demarrage" && r.essais)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{t("Démarrage à froid et à chaud")}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="s" lignes={r.essais.map((e: any) => ({ nom: `${fr ? "Essai" : "Run"} ${e.essai}`, sous: e.froid ? (fr ? "à froid" : "cold") : fr ? "à chaud" : "warm", valeur: e.chargement_s ?? 0, couleur: e.froid ? "var(--m-kv)" : couleur }))} />
        </div>
      </div>
    );
  if (type === "general" && r.par_taille)
    return (
      <div className="section">
        <div className="section-tete">
          <h2>{fr ? "Selon la taille du texte" : "By text size"}</h2>
        </div>
        <div className="cadre cadre-corps">
          <Barres unite="tok/s" lignes={Object.entries(r.par_taille).map(([n, v]: any) => ({ nom: n, sous: `${t("Premier mot")} ${duree(v.ttft_s)}`, valeur: v.ecriture_tokens_s ?? 0, couleur }))} />
        </div>
      </div>
    );
  if (type === "energie" && r.mesurable !== false && r.source_puissance)
    return (
      <div className="info-bloc" style={{ marginTop: 20 }}>
        {fr ? "La puissance mesurée est celle de : " : "The measured power is that of: "}
        <b>{sourcePuissance(r.source_puissance, fr)}</b>
        {r.joules_par_token_moteur != null &&
          (fr
            ? `. Part du moteur dans le processeur : ${nombre(r.joules_par_token_moteur, 3)} J/token (puissance du processeur × part de temps processeur du moteur, comme PowerJoular).`
            : `. Engine share of the CPU: ${nombre(r.joules_par_token_moteur, 3)} J/token (CPU power × the engine's share of CPU time, as PowerJoular does).`)}
        {fr ? " Ne comparez les joules par token qu'entre appareils de même source." : " Only compare joules per token between devices with the same source."}
      </div>
    );
  if (type === "energie" && r.mesurable === false)
    return (
      <div className="info-bloc" style={{ marginTop: 20 }}>
        {fr
          ? "Cet appareil n'expose pas de capteur de puissance lisible (Raspberry Pi 3 ou 4, ou compteur du processeur réservé à root). Sont lus : la carte entière sur une Jetson, l'alimentation d'une Raspberry Pi 5, le processeur seul (RAPL) sur un PC x86."
          : "This device exposes no readable power sensor (Raspberry Pi 3 or 4, or a CPU counter restricted to root). Read where available: whole board on a Jetson, the power chip of a Raspberry Pi 5, CPU only (RAPL) on an x86 PC."}
      </div>
    );
  return null;
}
