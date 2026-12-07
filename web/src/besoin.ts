// « Décrivez votre besoin » : on repère des mots-clés dans la phrase et on remplit les critères de « Chercher pour mon
// besoin ». Pas d'IA : peu de code, instantané, et ce qui a été compris est affiché (puces) pour être corrigé.
export type Besoin = { usage?: string; curseur?: string; francais?: boolean; longs?: boolean; puces: string[] };

const REGLES: [string, RegExp, string][] = [
  // l'ordre compte : le plus précis d'abord
  ["parole_vers_parole", /voix vers voix|parole vers parole|speech.?to.?speech|conversation vocale|parler avec (le |un )?mod[eè]le/, "Voix vers voix"],
  ["generation_image", /(g[ée]n[ée]r|cr[ée]|dessin|fabriqu|make|generat|draw)\w*[^.]{0,30}image|text.?to.?image|stable diffusion|sd.?turbo/, "Créer des images"],
  ["dictee", /dict[ée]e|micro\b|transcri|voix vers texte|speech.?to.?text|whisper|enregistrement/, "Dictée"],
  ["documents", /chercher dans|recherche s[ée]mantique|embedding|\brag\b|base de connaissances/, "Chercher dans des documents"],
  ["images", /d[ée]cri\w*[^.]{0,20}(image|photo)|lire (un |une )?(document|image|photo)|\bocr\b|vision|analyser (une )?(image|photo)/, "Comprendre des images"],
  ["code", /\bcode\b|coder|programm|script|python|javascript|d[ée]velopp|\bbug\b|fonction/, "Écrire du code"],
  ["raisonnement", /raisonn|logique|\bmaths?\b|r[ée]fl[ée]chi|probl[eè]me complexe|reasoning/, "Raisonner"],
  ["redaction", /r[ée]sum|r[ée]dig|traduire|traduction|courriel|e-?mail|\bmail\b|\bpdf\b|rapport/, "Rédiger et résumer"],
  ["discussion", /discut|\bchat\b|conversation|assistant|question|bavard/, "Discuter"],
];

export function comprendre(texte: string): Besoin {
  const t = texte.toLowerCase();
  const r: Besoin = { puces: [] };
  for (const [usage, re, nom] of REGLES) {
    if (re.test(t)) {
      r.usage = usage;
      r.puces.push(nom);
      break;
    }
  }
  if (/rapide|vite|rapidit|r[ée]actif|fluide|l[ée]ger|petit/.test(t)) { r.curseur = "rapidite"; r.puces.push("Rapidité"); }
  else if (/intelligen|pr[ée]cis|qualit[ée]|meilleur|puissant|smart/.test(t)) { r.curseur = "intelligence"; r.puces.push("Intelligence"); }
  else if (/[ée]quilibr/.test(t)) { r.curseur = "equilibre"; r.puces.push("Équilibré"); }
  if (/fran[cç]ais|french/.test(t)) { r.francais = true; r.puces.push("Français"); }
  else if (/anglais|english/.test(t)) { r.francais = false; r.puces.push("Anglais suffisant"); }
  if (/long|\bpdf\b|livre|gros document|beaucoup de texte/.test(t)) { r.longs = true; r.puces.push("Textes longs"); }
  return r;
}
