// « Ce que ça veut dire » : pour chaque test, un schéma et des phrases simples tirées des mesures
import type { ReactNode } from "react";
import { langueActuelle } from "../i18n";
import { nombre, octets } from "../outils";

const fr = (a: string, b: string) => (langueActuelle() === "fr" ? a : b);
const s = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : v < 60 ? `${nombre(v, 1)} s` : `${Math.floor(v / 60)} min ${Math.round(v % 60)} s`);
const LECTURE_HUMAINE = 5.5; // tokens/s : environ 250 mots par minute

function Carte({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border-[0.5px] border-border px-5 py-4 dark:border-white/[0.08] dark:bg-white/[0.025]">
      <div className="mb-3 text-[12.5px] font-medium text-muted-foreground">{titre}</div>
      {children}
    </div>
  );
}
function Phrases({ liste }: { liste: (ReactNode | null)[] }) {
  return <ul className="m-0 mt-4 grid list-none gap-2 p-0 text-[13.5px] leading-[1.55]">{liste.filter(Boolean).map((p, i) => <li key={i} className="flex gap-2.5"><span className="mt-[9px] size-1 shrink-0 rounded-full bg-foreground/40" />{p}</li>)}</ul>;
}
function Jauge({ nom, part, texte, teinte }: { nom: string; part: number; texte: string; teinte: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline text-[12.5px]"><span className="text-muted-foreground">{nom}</span><span className="ml-auto tabular-nums">{texte}</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-foreground/[0.07]"><div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(2, part * 100))}%`, background: teinte }} /></div>
    </div>
  );
}
// barre proportionnelle découpée en étapes (le trajet d'une réponse, avant / après…)
function Trajet({ etapes }: { etapes: { nom: string; duree: number; teinte: string }[] }) {
  const total = etapes.reduce((a, e) => a + e.duree, 0) || 1;
  return (
    <div>
      <div className="flex h-9 overflow-hidden rounded-xl">
        {etapes.map((e) => <div key={e.nom} className="flex items-center justify-center text-[11.5px] font-medium text-white" style={{ width: `${Math.max(6, (100 * e.duree) / total)}%`, background: e.teinte }}>{(100 * e.duree) / total > 14 ? s(e.duree) : ""}</div>)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
        {etapes.map((e) => <span key={e.nom} className="flex items-center gap-1.5"><span className="size-2 rounded-[3px]" style={{ background: e.teinte }} />{e.nom} · <b className="font-medium text-foreground">{s(e.duree)}</b></span>)}
        <span className="ml-auto">{fr("Total", "Total")} <b className="font-medium text-foreground">{s(total)}</b></span>
      </div>
    </div>
  );
}


// pour chaque test : comment il mesure, puis pourquoi ça compte
export const METHODE: Record<string, [string, string]> = {
  rapide: ["EdgesLab envoie d'abord une petite question pour réveiller le modèle (non comptée), puis 3 vraies questions de 300 tokens ; à chaque fois le modèle écrit 64 tokens. On garde la valeur du milieu des 3.", "C'est la vitesse qu'un utilisateur ressent dans une conversation normale : le temps avant le premier mot, puis le rythme d'écriture."],
  general: ["Le modèle reçoit des textes de 128, 512 puis environ 1 500 tokens, deux fois chacun, et écrit 128 tokens. Un redémarrage à froid est aussi chronométré.", "Montre si la vitesse tient quand les questions grossissent."],
  energie: ["Le modèle tourne pendant qu'EdgesLab lit le capteur de puissance de la carte, puis divise l'énergie consommée par le nombre de tokens écrits.", "Indique combien une réponse coûte en batterie ou en électricité."],
  chauffe: ["Le modèle répond en boucle sans pause (question de 200 tokens, réponse de 128) pendant toute la durée choisie. EdgesLab note la vitesse et la température à chaque réponse, puis compare les 3 premières réponses aux 3 dernières.", "Une carte edge sans bon refroidissement chauffe puis baisse sa fréquence pour se protéger : le modèle ralentit après quelques minutes. Ce test dit si l'appareil tient un usage continu."],
  demarrage: ["Le modèle est lancé 3 fois. Avant le premier lancement, EdgesLab vide le cache du système : le fichier doit être relu depuis le disque (démarrage à froid). Les 2 suivants profitent du fichier déjà en mémoire (à chaud).", "C'est l'attente de l'utilisateur au premier message après un redémarrage de l'appareil. Une carte SD lente se voit ici."],
  limite_memoire: ["Le modèle est relancé avec une mémoire de conversation (KV cache) de plus en plus grande : 1K, 2K, 4K… jusqu'à 128K tokens. Le test s'arrête dès que le modèle ne démarre plus ou que l'appareil utilise le swap. Attention : la mémoire est réservée, pas entièrement remplie ; la limite réelle peut être un peu plus basse.", "Dit jusqu'à quelle longueur de conversation ou de document l'appareil peut aller avant de manquer de mémoire."],
  contexte_long: ["Le modèle reçoit des textes de plus en plus longs (128 jusqu'à 16 384 tokens) et écrit 64 tokens après chacun. Une seule mesure par taille : regardez la tendance, pas un point isolé.", "Plus la conversation est longue, plus le modèle doit relire de KV cache à chaque mot : l'écriture ralentit. Ce test montre à quel point."],
  gpu: ["Le modèle est lancé 3 fois : tout sur le processeur, la moitié des couches sur la carte graphique, puis toutes. Deux mesures à chaque fois.", "Si mettre les couches sur la carte graphique n'accélère rien, la carte graphique ne sert pas (moteur incompatible ou mémoire partagée saturée)."],
  quantification: ["Toutes les versions du même modèle présentes sur le PC (Q4, Q5, Q8…) sont testées sur l'appareil, deux mesures chacune. La qualité vient de la perplexity si elle a été mesurée.", "Une version plus compressée prend moins de mémoire et va plus vite, mais répond un peu moins bien. Ce test aide à choisir le bon compromis."],
  optimisation: ["EdgesLab relance le modèle en changeant un seul réglage à la fois (nombre de cœurs, taille des paquets de lecture, type de KV cache, couches sur la carte graphique…). Chaque essai : une chauffe puis deux mesures. Un réglage n'est retenu que s'il gagne au moins 3 %.", "Les réglages par défaut ne sont pas toujours les meilleurs pour une petite carte. Rien n'est appliqué sans votre accord."],
};

export function ExpliTest({ type, r, pts, ram }: { type: string; r: any; pts: any[]; ram?: number }) {
  const bloc = (contenu: ReactNode) => (
    <div className="grid gap-3">
      {contenu}
    </div>
  );

  if ((type === "rapide" || type === "general" || type === "energie") && r.ecriture_tokens_s) {
    const PROMPT = 200, REPONSE = 260; // un message d'une dizaine de lignes, une réponse d'environ 200 mots
    const lecture = PROMPT / (r.prefill_tokens_s || 1), ecriture = REPONSE / r.ecriture_tokens_s;
    const facteur = r.ecriture_tokens_s / LECTURE_HUMAINE;
    const mem = r.memoire_octets ?? r.ram_max_octets;
    return bloc(<>
      <Carte titre={fr("Le trajet d'une réponse type : un message de 10 lignes, une réponse de 200 mots", "A typical answer: a 10-line message, a 200-word reply")}>
        <Trajet etapes={[
          ...(r.chargement_s > 0.05 ? [{ nom: fr("Chargement du modèle", "Model load"), duree: r.chargement_s, teinte: "#a1a1aa" }] : []),
          { nom: fr("Lecture du message", "Reading the message"), duree: lecture, teinte: "#8b5cf6" },
          { nom: fr("Écriture de la réponse", "Writing the answer"), duree: ecriture, teinte: "#10b981" },
        ]} />
        <Phrases liste={[
          <span>{fr("La réponse complète arrive en ", "The full answer arrives in ")}<b>{s((r.chargement_s > 0.05 ? r.chargement_s : 0) + lecture + ecriture)}</b>{fr(` ; le premier mot apparaît après ${s(r.ttft_s ?? lecture)}.`, `; the first word appears after ${s(r.ttft_s ?? lecture)}.`)}</span>,
          <span>{facteur >= 1 ? fr(`L'edge écrit ${nombre(facteur, 1)} fois plus vite qu'une personne ne lit : le texte défile plus vite que vos yeux.`, `The edge writes ${nombre(facteur, 1)}× faster than people read.`)
            : fr(`L'edge écrit plus lentement qu'une personne ne lit (${Math.round(facteur * 100)} % de la vitesse de lecture) : on attend les mots.`, `The edge writes slower than people read (${Math.round(facteur * 100)}% of reading speed).`)}</span>,
          <span>{fr(`Il lit votre message à ${nombre(r.prefill_tokens_s, 0)} tokens/s : une page entière (~400 tokens) en ${s(400 / (r.prefill_tokens_s || 1))}.`, `It reads at ${nombre(r.prefill_tokens_s, 0)} tokens/s: a full page in ${s(400 / (r.prefill_tokens_s || 1))}.`)}</span>,
        ]} />
      </Carte>
      <Carte titre={fr("Ce que le modèle demande à l'edge", "What the model asks of the edge")}>
        <div className="grid gap-3.5">
          {mem && ram ? <Jauge nom={fr("Mémoire occupée par le modèle", "Memory used by the model")} part={mem / ram} texte={`${octets(mem)} / ${octets(ram)}`} teinte={mem / ram > 0.85 ? "#ef4444" : mem / ram > 0.6 ? "#f59e0b" : "#10b981"} /> : null}
          {r.cpu_moyen_pct != null && <Jauge nom="CPU" part={r.cpu_moyen_pct / 100} texte={`${Math.round(r.cpu_moyen_pct)} %`} teinte="#71717a" />}
          {r.gpu_moyen_pct > 0 && <Jauge nom="GPU" part={r.gpu_moyen_pct / 100} texte={`${Math.round(r.gpu_moyen_pct)} %`} teinte="#71717a" />}
        </div>
        <Phrases liste={[
          mem && ram ? <span>{fr(`Le modèle occupe ${Math.round((100 * mem) / ram)} % de la mémoire : il reste ${octets(ram - mem)} pour le système et une conversation plus longue.`, `The model uses ${Math.round((100 * mem) / ram)}% of memory: ${octets(ram - mem)} left.`)}</span> : null,
          r.gpu_moyen_pct > 20 ? <span>{fr("Le calcul tourne surtout sur le GPU, ce qui est le plus rapide.", "The work runs mostly on the GPU, the fastest path.")}</span>
            : r.cpu_moyen_pct != null ? <span>{fr("Le calcul tourne sur le CPU : un modèle plus petit ou plus de couches sur le GPU iraient plus vite.", "The work runs on the CPU: a smaller model or more GPU layers would be faster.")}</span> : null,
          r.swap_max_octets > 0 ? <span>{fr(`Attention : ${octets(r.swap_max_octets)} sont partis dans le swap, ce qui ralentit fortement.`, `Warning: ${octets(r.swap_max_octets)} went to swap, which slows things a lot.`)}</span> : null,
        ]} />
      </Carte>
    </>);
  }

  if (type === "chauffe" && r.debut_tokens_s) {
    const tp = pts.filter((p: any) => p.temp_max_c != null);
    const t0 = tp[0]?.temp_max_c, t1 = tp.at(-1)?.temp_max_c, tmax = r.temp_max_c;
    const min = Math.round((pts.at(-1)?.t_s ?? r.duree_s ?? 300) / 60);
    // moment où la température cesse de monter (dans 2 °C du max)
    const palier = tmax != null ? tp.find((p: any) => p.temp_max_c >= tmax - 2)?.t_s : undefined;
    const mots = r.fin_tokens_s * 0.75;
    const ok = !(r.baisse_pct > 10) && !r.bridage;
    return bloc(
      <Carte titre={fr(`En ${min} minutes`, `In ${min} minutes`)}>
        <div className="grid gap-3.5">
          <Jauge nom={fr("Vitesse : début → fin", "Speed: start → end")} part={r.fin_tokens_s / Math.max(r.debut_tokens_s, r.fin_tokens_s)} texte={`${nombre(r.debut_tokens_s, 1)} → ${nombre(r.fin_tokens_s, 1)} tok/s`} teinte={ok ? "#10b981" : "#f59e0b"} />
          {tmax != null && <Jauge nom={fr("Température / seuil de bridage 80 °C", "Temperature / 80 °C throttle")} part={tmax / 80} texte={`${nombre(tmax, 0)} °C`} teinte={tmax > 80 ? "#ef4444" : tmax > 65 ? "#f59e0b" : "#06b6d4"} />}
          <Jauge nom={fr("Mots par seconde / lecture humaine (5)", "Words/s vs human reading (5)")} part={Math.min(1, mots / 5)} texte={`${nombre(mots, 1)} mots/s`} teinte="#8b5cf6" />
        </div>
        <Phrases liste={[
          t0 != null && t1 != null ? <span>{fr(`${Math.round(t0)} → ${Math.round(t1)} °C, stable dès ${palier != null ? Math.max(1, Math.round(palier / 60)) : "?"} min, ${tmax > 80 ? "au-dessus" : "sous"} le seuil de bridage (80 °C).`, `${Math.round(t0)} → ${Math.round(t1)} °C.`)}</span> : null,
          <span>{ok ? fr(`Vitesse constante : la chaleur ne freine pas ce modèle.`, `Speed holds.`) : fr(`Vitesse −${Math.round(r.baisse_pct)} % : comptez sur la vitesse de fin.`, `Speed −${Math.round(r.baisse_pct)}%.`)}</span>,
          <span>{fr(`≈ ${nombre(mots, 1)} mots/s en continu (lecture humaine ≈ 5).`, `≈ ${nombre(mots, 1)} words/s.`)}</span>,
        ]} />
      </Carte>);
  }

  if (type === "demarrage" && r.froid_s) {
    return bloc(
      <Carte titre={fr("Le temps avant de pouvoir discuter", "Time before you can chat")}>
        <div className="grid gap-3.5">
          <Jauge nom={fr("Premier lancement (à froid)", "First start (cold)")} part={1} texte={s(r.froid_s)} teinte="#a1a1aa" />
          <Jauge nom={fr("Relancement (à chaud)", "Restart (warm)")} part={r.chaud_s / r.froid_s} texte={s(r.chaud_s)} teinte="#10b981" />
        </div>
        <Phrases liste={[
          <span>{fr(`La première fois, il faut ${s(r.froid_s)} : le modèle est lu depuis le disque.`, `First time takes ${s(r.froid_s)}: the model is read from disk.`)}</span>,
          r.chaud_s ? <span>{fr(`Ensuite, ${s(r.chaud_s)} suffisent (${nombre(r.froid_s / r.chaud_s, 1)} fois plus vite) : le modèle reste en cache.`, `Then ${s(r.chaud_s)} is enough: the model stays cached.`)}</span> : null,
        ]} />
      </Carte>);
  }

  if (type === "limite_memoire" && r.contexte_max_ok) {
    const mots = r.contexte_max_ok * 0.75;
    return bloc(
      <Carte titre={fr("Jusqu'où la conversation peut aller", "How long a conversation can get")}>
        <div className="text-[28px] font-semibold tabular-nums tracking-[-0.02em]">{nombre(r.contexte_max_ok, 0)} <span className="text-[14px] font-normal text-muted-foreground">tokens</span></div>
        <Phrases liste={[
          <span>{fr(`Environ ${nombre(mots, 0)} mots, soit à peu près ${nombre(mots / 300, 0)} pages, peuvent tenir dans une conversation avant que la mémoire déborde.`, `About ${nombre(mots, 0)} words (~${nombre(mots / 300, 0)} pages) fit before memory overflows.`)}</span>,
          <span>{fr("Au-delà, l'edge utilise le swap et devient très lent : mieux vaut résumer ou recommencer la discussion.", "Beyond that the edge swaps and slows down a lot.")}</span>,
        ]} />
      </Carte>);
  }

  if (type === "contexte_long" && pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    const baisse = 100 * (1 - (b.ecriture_tokens_s ?? 0) / (a.ecriture_tokens_s || 1));
    return bloc(
      <Carte titre={fr("Conversation courte contre conversation longue", "Short vs long conversation")}>
        <div className="grid gap-3.5">
          <Jauge nom={`${nombre(a.contexte_tokens ?? a.tokens_prompt, 0)} tokens`} part={1} texte={`${nombre(a.ecriture_tokens_s, 1)} tok/s`} teinte="#8b5cf6" />
          <Jauge nom={`${nombre(b.contexte_tokens ?? b.tokens_prompt, 0)} tokens`} part={(b.ecriture_tokens_s ?? 0) / (a.ecriture_tokens_s || 1)} texte={`${nombre(b.ecriture_tokens_s, 1)} tok/s`} teinte="#8b5cf6" />
        </div>
        <Phrases liste={[<span>{baisse > 15 ? fr(`Plus la conversation s'allonge, plus l'edge ralentit : −${Math.round(baisse)} % entre la plus courte et la plus longue.`, `Longer conversations slow the edge: −${Math.round(baisse)}%.`)
          : fr("La longueur de la conversation change peu la vitesse : l'edge garde son rythme.", "Conversation length barely changes speed.")}</span>]} />
      </Carte>);
  }
  if (type === "gpu" && r.resultats?.length) {
    const l = r.resultats.filter((x: any) => x.ecriture_tokens_s);
    const max = Math.max(...l.map((x: any) => x.ecriture_tokens_s), 1e-9), cpu = l.find((x: any) => !x.couches_gpu), top = l.reduce((m: any, x: any) => (x.ecriture_tokens_s > m.ecriture_tokens_s ? x : m), l[0]);
    return bloc(
      <Carte titre={fr("Combien de couches du modèle confier au GPU", "How many model layers to give the GPU")}>
        <div className="grid gap-3.5">{l.map((x: any) => <Jauge key={x.couches_gpu} nom={!x.couches_gpu ? fr("Tout sur le CPU", "All on CPU") : x === l[l.length - 1] ? fr("Tout sur le GPU", "All on GPU") : fr(`${x.couches_gpu} couches sur le GPU`, `${x.couches_gpu} layers on GPU`)} part={x.ecriture_tokens_s / max} texte={`${nombre(x.ecriture_tokens_s, 1)} tok/s`} teinte={x === top ? "#06b6d4" : "#a1a1aa"} />)}</div>
        <Phrases liste={[cpu && top && top !== cpu ? <span>{fr(`Le GPU rend l'écriture ${nombre(top.ecriture_tokens_s / cpu.ecriture_tokens_s, 1)} fois plus rapide que le CPU seul.`, `The GPU makes writing ${nombre(top.ecriture_tokens_s / cpu.ecriture_tokens_s, 1)}× faster than CPU alone.`)}</span>
          : <span>{fr("Le GPU n'apporte rien ici : le CPU seul va aussi vite.", "The GPU brings nothing here.")}</span>]} />
      </Carte>);
  }

  if (type === "quantification" && r.resultats?.length) {
    const l = r.resultats.filter((x: any) => x.ecriture_tokens_s);
    if (!l.length) return null;
    const vmax = Math.max(...l.map((x: any) => x.ecriture_tokens_s)), mmax = Math.max(...l.map((x: any) => x.memoire_octets || x.taille_octets || 0), 1);
    const rapide = l.find((x: any) => x.ecriture_tokens_s === vmax), lourd = l[l.length - 1];
    return bloc(
      <Carte titre={fr("Versions plus ou moins compressées du même modèle", "More or less compressed versions of the same model")}>
        <div className="grid gap-4">{l.map((x: any) => (
          <div key={x.format} className="grid grid-cols-[90px_1fr_1fr] items-center gap-4">
            <span className="text-[13px] font-medium">{x.format}</span>
            <Jauge nom={fr("Vitesse", "Speed")} part={x.ecriture_tokens_s / vmax} texte={`${nombre(x.ecriture_tokens_s, 1)} tok/s`} teinte="#06b6d4" />
            <Jauge nom={fr("Mémoire", "Memory")} part={(x.memoire_octets || x.taille_octets || 0) / mmax} texte={octets(x.memoire_octets || x.taille_octets)} teinte="#a1a1aa" />
          </div>))}</div>
        <Phrases liste={[
          <span>{fr(`La version ${rapide.format} est la plus rapide.`, `${rapide.format} is the fastest.`)}{rapide !== lourd ? fr(` Elle prend ${octets((lourd.memoire_octets || lourd.taille_octets) - (rapide.memoire_octets || rapide.taille_octets))} de moins que ${lourd.format}.`, ` It uses less memory than ${lourd.format}.`) : ""}</span>,
          <span>{fr("Plus un modèle est compressé (Q4 plutôt que Q8), plus il est léger et rapide, mais il peut perdre un peu en qualité de réponse.", "More compression (Q4 vs Q8) means lighter and faster, with a small quality loss.")}</span>,
          l.some((x: any) => x.perplexite) ? <span>{fr("La perplexité (plus bas = meilleur) mesure cette perte de qualité.", "Perplexity (lower = better) measures that quality loss.")}</span> : null,
        ]} />
      </Carte>);
  }

  if (type === "optimisation" && r.meilleur && r.base) {
    const b = r.base.ecriture_tokens_s ?? r.base.resultat?.ecriture_tokens_s, m = r.meilleur.ecriture_tokens_s ?? r.meilleur.resultat?.ecriture_tokens_s;
    if (!b || !m) return null;
    return bloc(
      <Carte titre={fr(`${r.essais?.length ?? "Plusieurs"} combinaisons de réglages essayées`, `${r.essais?.length ?? "Several"} setting combinations tried`)}>
        <div className="grid gap-3.5">
          <Jauge nom={fr("Réglages de départ", "Starting settings")} part={b / Math.max(b, m)} texte={`${nombre(b, 1)} tok/s`} teinte="#a1a1aa" />
          <Jauge nom={fr("Meilleurs réglages trouvés", "Best settings found")} part={m / Math.max(b, m)} texte={`${nombre(m, 1)} tok/s`} teinte="#06b6d4" />
        </div>
        <Phrases liste={[
          <span>{m / b > 1.05 ? fr(`Les meilleurs réglages font écrire ${Math.round(100 * (m / b - 1))} % plus vite. Le bouton Appliquer les garde pour la suite.`, `The best settings write ${Math.round(100 * (m / b - 1))}% faster.`)
            : fr("Les réglages de départ étaient déjà bons : aucun changement ne fait vraiment mieux (moins de 3 %).", "Starting settings were already good (under 3% gain).")}</span>,
          <span>{fr("Chaque combinaison redémarre le modèle puis est mesurée deux fois ; rien n'est changé sans votre accord.", "Each combination restarts the model and is measured twice; nothing changes without your OK.")}</span>,
        ]} />
      </Carte>);
  }
  return null;
}
