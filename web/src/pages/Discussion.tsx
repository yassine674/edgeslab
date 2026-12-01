import { ArrowUp, Plus, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, suivreTache, toast, useEtat, useSeries } from "../api";
import { Barre } from "../components/commun";
import { ConstatsReponse } from "../components/Constats";
import { MiniEcran } from "../components/Fluent";
import { BarreRam, Trace } from "../components/graphiques";
import { langueActuelle, t, useLangue } from "../i18n";
import { depuis, duree, entier, lien, naviguer, nombre, nomModele, octets, useRoute } from "../outils";

const ETAPES: Record<string, string> = {
  envoi: "Envoi du modèle",
  moteur: "Préparation du moteur",
  chargement: "Chargement du modèle",
  generation: "Génération",
};

export function Discussion() {
  useLangue();
  const { parties } = useRoute();
  const id = parties[1];
  const appareils = useEtat((e) => e.appareils);
  const [d, setD] = useState<any>(null);
  const [liste, setListe] = useState<any[]>([]);
  const [texte, setTexte] = useState("");
  const [flux, setFlux] = useState<{ texte: string; pense: string; etape: string | null; debut: number; n: number; progression?: number } | null>(null);
  const [tache, setTache] = useState<string | null>(null);
  const bas = useRef<HTMLDivElement>(null);

  const charger = async () => {
    const x = await api(`/api/discussions/${id}`);
    setD(x);
    return x;
  };

  useEffect(() => {
    setD(null);
    setFlux(null);
    setTache(null);
    charger().then((x) => x.tache_en_cours && suivre(x.tache_en_cours)).catch((e) => toast(e.message, "erreur"));
    api<any[]>("/api/discussions").then(setListe).catch(() => {});
  }, [id]);

  useEffect(() => {
    bas.current?.scrollIntoView({ block: "end" });
  }, [d?.messages?.length, flux?.texte.length, flux?.etape]);

  function suivre(tacheId: string) {
    setTache(tacheId);
    setFlux({ texte: "", pense: "", etape: null, debut: performance.now(), n: 0 });
    return suivreTache(tacheId, (ev) => {
      if (ev.type === "token") {
        setFlux((f) => f && { ...f, texte: f.texte + (ev.texte ?? ""), pense: f.pense + (ev.pense ?? ""), n: f.n + 1, debut: f.n === 0 ? performance.now() : f.debut });
      } else if (ev.type === "etape") {
        setFlux((f) => f && { ...f, etape: ev.etape });
      } else if (ev.type === "progression") {
        setFlux((f) => f && { ...f, progression: ev.valeur });
      } else if (ev.type === "termine" || ev.type === "erreur" || ev.type === "annule" || ev.type === "etat") {
        if (ev.type === "erreur") toast(ev.message, "erreur");
        setTache(null);
        setFlux(null);
        charger();
      }
    });
  }

  async function envoyer() {
    const c = texte.trim();
    if (!c || tache) return;
    setTexte("");
    setD((x: any) => ({ ...x, messages: [...x.messages, { id: "local", role: "user", contenu: c }] }));
    try {
      const r = await api(`/api/discussions/${id}/messages`, { corps: { contenu: c } });
      suivre(r.tache);
    } catch (e: any) {
      toast(e.message, "erreur");
      charger();
    }
  }

  if (!d) return <Barre titre="…" />;
  const a = appareils[d.appareil];
  const derniere = [...d.messages].reverse().find((m: any) => m.role === "assistant" && m.mesures);
  const vitesseLive = flux && flux.n > 2 ? (flux.n - 1) / ((performance.now() - flux.debut) / 1000) : null;

  return (
    <>
      <Barre
        titre={d.titre || t("Nouvelle discussion")}
        actions={
          <>
            <span className="tres-faible petit">{nomModele(d.modele)}</span>
            <button
              className="btn fantome petit icone"
              aria-label={t("Effacer")}
              title={t("Effacer")}
              onClick={async () => {
                await api(`/api/discussions/${id}`, { methode: "DELETE" });
                naviguer("/");
              }}
            >
              <Trash2 size={14} />
            </button>
          </>
        }
      />
      <div className="page volets discussion" style={{ ["--cols" as any]: "230px minmax(0, 1fr) 290px" }}>
        <nav className="volet-liste" style={{ borderRight: "1px solid var(--edge)", overflow: "auto", padding: "12px 8px" }} aria-label={t("Discussions")}>
          <a className="btn petit" style={{ width: "100%", marginBottom: 10 }} href={`/executer?appareil=${d.appareil}&depot=${encodeURIComponent(d.modele.split(":")[0])}`} onClick={(e) => lien(e, `/executer?appareil=${d.appareil}&depot=${encodeURIComponent(d.modele.split(":")[0])}`)}>
            <Plus size={14} /> {t("Nouvelle discussion")}
          </a>
          {liste.map((x) => (
            <a key={x.id} href={`/discussions/${x.id}`} className="side-device" aria-current={x.id === id ? "page" : undefined} onClick={(e) => lien(e, `/discussions/${x.id}`)} style={{ gridTemplateColumns: "1fr" }}>
              <span className="nom">{x.titre || t("Nouvelle discussion")}</span>
              <span className="sous" style={{ gridColumn: "1" }}>
                {appareils[x.appareil]?.nom ?? "–"} · {depuis(x.modifie)}
              </span>
            </a>
          ))}
        </nav>

        <div style={{ display: "grid", gridTemplateRows: "1fr auto", minHeight: 0 }}>
          <div style={{ overflow: "auto" }}>
            <div style={{ maxWidth: 760, margin: "0 auto", padding: "28px 24px 24px", display: "grid", gap: 22 }}>
              {d.messages.length === 0 && !flux && (
                <div className="cadre" style={{ padding: 24, display: "grid", gap: 10, justifyItems: "start" }}>
                  {a && <MiniEcran a={a} />}
                  <h3 style={{ fontSize: 18 }}>{nomModele(d.modele)}</h3>
                  <p>
                    {langueActuelle() === "fr"
                      ? `Le premier message envoie le modèle à ${a?.nom ?? "l'appareil"} si besoin, démarre llama.cpp avec les réglages choisis, puis mesure chaque réponse.`
                      : `The first message sends the model to ${a?.nom ?? "the device"} if needed, starts llama.cpp with the chosen settings, then measures every answer.`}
                  </p>
                </div>
              )}
              {d.messages.map((m: any) => (
                <Message key={m.id} m={m} />
              ))}
              {flux && (
                <div style={{ display: "grid", gap: 8 }}>
                  {flux.etape && flux.etape !== "generation" && (
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }} className="petit faible">
                      <span className="point travail" />
                      {t(ETAPES[flux.etape] ?? flux.etape)}
                      {flux.progression != null && flux.etape === "envoi" && <span className="num">{Math.round(flux.progression * 100)} %</span>}
                    </div>
                  )}
                  {flux.pense && <div className="petit tres-faible" style={{ whiteSpace: "pre-wrap", borderLeft: "1px solid var(--hairline-strong)", paddingLeft: 12 }}>{flux.pense}</div>}
                  {(flux.texte || flux.etape === "generation") && (
                    <div className="markdown">
                      <Markdown remarkPlugins={[remarkGfm]}>{flux.texte || "…"}</Markdown>
                    </div>
                  )}
                </div>
              )}
              <div ref={bas} />
            </div>
          </div>
          <div style={{ padding: "0 24px 20px" }}>
            <form
              className="compositeur"
              onSubmit={(e) => {
                e.preventDefault();
                envoyer();
              }}
            >
              <textarea
                className="champ"
                style={{ border: 0, background: "transparent", resize: "none", minHeight: 44, maxHeight: 200, padding: "10px 10px", boxShadow: "none", height: "auto" }}
                rows={Math.min(8, Math.max(1, texte.split("\n").length))}
                placeholder={t("Écrivez un message")}
                value={texte}
                onChange={(e) => setTexte(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    envoyer();
                  }
                }}
                aria-label={t("Écrivez un message")}
              />
              {tache ? (
                <button type="button" className="btn icone" aria-label={t("Arrêter")} title={t("Arrêter")} onClick={() => api(`/api/taches/${tache}/annuler`, { corps: {} })}>
                  <Square size={13} />
                </button>
              ) : (
                <button className="btn principal icone" aria-label={t("Envoyer")} title={t("Envoyer")} disabled={!texte.trim() || !a?.en_ligne}>
                  <ArrowUp size={15} />
                </button>
              )}
            </form>
          </div>
        </div>

        <aside style={{ borderLeft: "1px solid var(--edge)", background: "var(--card)", overflow: "auto" }}>
          {a && <PanneauDirect a={a} d={d} vitesseLive={vitesseLive} derniere={derniere} />}
        </aside>
      </div>
    </>
  );
}

function Message({ m }: { m: any }) {
  if (m.role === "user")
    return (
      <div style={{ justifySelf: "end", maxWidth: "85%", background: "var(--raised)", borderRadius: 14, padding: "9px 14px", whiteSpace: "pre-wrap" }}>{m.contenu}</div>
    );
  const x = m.mesures ?? {};
  return (
    <div style={{ display: "grid", gap: 8 }}>
      {x.raisonnement && (
        <details className="petit tres-faible">
          <summary style={{ cursor: "pointer" }}>{langueActuelle() === "fr" ? "Raisonnement" : "Reasoning"}</summary>
          <div style={{ whiteSpace: "pre-wrap", borderLeft: "1px solid var(--hairline-strong)", paddingLeft: 12, marginTop: 6 }}>{x.raisonnement}</div>
        </details>
      )}
      <div className="markdown">
        <Markdown remarkPlugins={[remarkGfm]}>{m.contenu}</Markdown>
      </div>
      {x.ecriture_tokens_s != null && (
        <div className="petit tres-faible num" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          <span title={t("Écriture")}>{nombre(x.ecriture_tokens_s, 1)} tok/s</span>
          <span title={t("Lecture")}>{t("Lecture")} {nombre(x.prefill_tokens_s, 0)} tok/s</span>
          <span title={t("Premier mot")}>{t("Premier mot")} {duree(x.ttft_s)}</span>
          <span>{entier(x.tokens_generes)} tokens</span>
          {x.ram_max_octets && <span>RAM {octets(x.ram_max_octets)}</span>}
          {x.joules_par_token && <span>{nombre(x.joules_par_token, 2)} J/token</span>}
        </div>
      )}
      <ConstatsReponse liste={x.diagnostic} />
    </div>
  );
}

function PanneauDirect({ a, d, vitesseLive, derniere }: { a: any; d: any; vitesseLive: number | null; derniere: any }) {
  const serie = useSeries(a.id);
  const m = a.mesure;
  const r = d.reglages ?? {};
  const x = derniere?.mesures ?? {};
  const ligne = (titre: string, valeur: React.ReactNode) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid var(--hairline)", fontSize: 13 }}>
      <span className="tres-faible">{titre}</span>
      <span className="num">{valeur}</span>
    </div>
  );
  return (
    <div style={{ padding: 16, display: "grid", gap: 18 }}>
      <a href={`/appareils/${a.id}`} onClick={(e) => lien(e, `/appareils/${a.id}`)} style={{ display: "grid", gap: 10, justifyItems: "start", color: "var(--ink)" }}>
        <MiniEcran a={a} />
        <div>
          <div className="gras">{a.nom}</div>
          <div className="tres-faible petit">{a.fiche.nom_carte}</div>
        </div>
      </a>

      <div>
        <div className="tres-faible petit">{t("Écriture")}</div>
        <div className="num" style={{ fontSize: 30, fontWeight: 560, letterSpacing: "-0.02em", lineHeight: 1.15 }}>
          {vitesseLive ? nombre(vitesseLive, 1) : x.ecriture_tokens_s ? nombre(x.ecriture_tokens_s, 1) : "–"}
          <span className="tres-faible" style={{ fontSize: 13, marginLeft: 6 }}>tokens/s</span>
        </div>
        <div className="tres-faible petit">{vitesseLive ? (langueActuelle() === "fr" ? "en direct" : "live") : t("Mesuré")}</div>
      </div>

      {m && a.en_ligne && (
        <div style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span className="tres-faible petit">{t("Mémoire")}</span>
            <span className="num petit">
              {octets(m.ram_utilisee)} / {octets(m.ram_totale)}
            </span>
          </div>
          <BarreRam utilisee={m.ram_utilisee} totale={m.ram_totale} />
          <Trace valeurs={serie.slice(-90).map((s) => s.ram_utilisee)} max={m.ram_totale} couleur="var(--ink-2)" largeur={256} hauteur={30} />
          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
            <span className="tres-faible petit">{t("Processeur")}</span>
            <span className="num petit">{entier(m.cpu_pct)} %</span>
          </div>
          <Trace valeurs={serie.slice(-90).map((s) => s.cpu_pct)} max={100} largeur={256} hauteur={30} />
          {m.temp_c != null && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="tres-faible petit">{t("Température")}</span>
              <span className="num petit">{nombre(m.temp_c, 1)} °C</span>
            </div>
          )}
          {m.puissance_w != null && (
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="tres-faible petit">{t("Puissance")}</span>
              <span className="num petit">{nombre(m.puissance_w, 2)} W</span>
            </div>
          )}
        </div>
      )}

      <div>
        <div className="tres-faible petit" style={{ marginBottom: 4 }}>{t("Réglages")}</div>
        {ligne(t("Contexte"), entier(r.contexte))}
        {ligne(t("Cache KV"), r.type_k ?? "–")}
        {ligne(t("Threads"), r.threads ?? "–")}
        {ligne(t("Couches sur le GPU"), r.couches_gpu ?? "–")}
        {ligne(t("Micro-lot"), r.micro_lot ?? "–")}
        {a.moteur?.etat === "pret" && a.moteur.modele === d.modele && ligne(t("Mémoire mesurée"), octets(a.moteur.memoire_octets))}
        {x.chargement_s != null && ligne(t("Chargement"), duree(x.chargement_s))}
      </div>
    </div>
  );
}
