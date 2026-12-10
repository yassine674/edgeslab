"use strict";
// Interface de l'edge : tout le texte affiché passe par textContent (aucune insertion de HTML).
const $ = (id) => document.getElementById(id);
let courante = null;       // identifiant de la discussion ouverte (null : nouvelle)
let occupe = false;

const ouAbsolu = (p) => p; // adresses relatives : marche directement sur l'appareil comme à travers EdgesLab
async function api(chemin, options) {
  const r = await fetch(ouAbsolu(chemin), options);
  const donnees = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(donnees.erreur || r.statusText);
  return donnees;
}
const quand = (t) => new Date(t * 1000).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function el(tag, classe, texte) { const e = document.createElement(tag); if (classe) e.className = classe; if (texte != null) e.textContent = texte; return e; }

async function listeDiscussions() {
  const { discussions } = await api("api/discussions");
  const nav = $("liste");
  nav.replaceChildren();
  if (!discussions.length) nav.append(el("div", "vide", "Aucune discussion sur cet appareil pour l'instant."));
  for (const d of discussions) {
    const b = el("button", "disc");
    b.type = "button";
    b.setAttribute("aria-current", String(d.id === courante));
    b.append(el("span", "t", d.titre || "Sans titre"),
      el("span", "m", [quand(d.maj), d.modele, d.source === "edge" ? "sur l'edge" : "via EdgesLab"].filter(Boolean).join(" · ")));
    b.onclick = () => ouvrir(d.id);
    nav.append(b);
  }
}

function afficherMessage(m) {
  const e = el("div", "msg " + m.role);
  e.append(document.createTextNode(m.contenu));
  if (m.t) e.append(el("span", "quand", quand(m.t)));
  $("fil").append(e);
  return e;
}
function accueil(texte) {
  const f = $("fil");
  f.replaceChildren();
  const a = el("div", "accueil");
  a.append(el("h1", null, "Discussions de cet appareil"), el("div", null, texte));
  f.append(a);
}
async function ouvrir(id) {
  courante = id;
  const d = await api("api/discussions/" + encodeURIComponent(id));
  $("fil").replaceChildren();
  d.messages.forEach(afficherMessage);
  $("fil").scrollTop = $("fil").scrollHeight;
  listeDiscussions();
}
function nouvelle() {
  courante = null;
  accueil("Écrivez ci-dessous pour démarrer une discussion avec le modèle chargé sur cet appareil. Elle reste enregistrée ici, même si le PC est éteint.");
  listeDiscussions();
  $("texte").focus();
}

async function etat() {
  try {
    const e = await api("api/etat");
    $("nom").textContent = e.nom;
    script = (e.script || "").replace(/^\/home\/[^/]+/, "~");
    $("maintenance").hidden = !script;
    const m = e.moteur, me = e.mesure || {};
    const lib = { pret: "Modèle prêt", demarrage: "Chargement du modèle…", arret: "Aucun modèle chargé", erreur: "Erreur du moteur" }[m.etat] || m.etat;
    const zone = $("etat");
    zone.replaceChildren();
    const l1 = el("div", "ligne"); l1.append(el("span", "pt " + m.etat), el("span", null, m.etat === "pret" && m.modele ? m.modele : lib));
    const c = el("div", "chiffres");
    if (me.ram_totale) c.append(el("span", null, "RAM "), el("b", null, Math.round((me.ram_utilisee / me.ram_totale) * 100) + " %"));
    if (me.temp_c != null) c.append(el("span", null, "Temp. "), el("b", null, Math.round(me.temp_c) + " °C"));
    if (me.cpu_pct != null) c.append(el("span", null, "CPU "), el("b", null, Math.round(me.cpu_pct) + " %"));
    zone.append(l1, c);
    $("envoyer").disabled = occupe || m.etat !== "pret";
  } catch (_) { /* appareil injoignable : on réessaie au prochain tour */ }
}

// --- modèles de l'appareil : charger / arrêter depuis l'edge, PC éteint --------------------------------------------
const taille = (o) => (o / 1e9).toFixed(1).replace(".", ",") + " Go";
let messageModeles = "";
async function actionMoteur(corps) {
  messageModeles = "";
  try { await api("api/moteur", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) }); }
  catch (e) { messageModeles = e.message; }
  listeModeles(); etat();
}
async function listeModeles() {
  try {
    const { modeles } = await api("api/modeles");
    const zone = $("modeles");
    zone.replaceChildren();
    if (!modeles.length) return;
    zone.append(el("div", "titre-modeles", "Modèles sur cet appareil"));
    for (const m of modeles) {
      const l = el("div", "modele");
      l.append(el("span", "nom-modele", m.nom), el("span", "taille", taille(m.taille)));
      const b = el("button", "petit", m.charge ? "Arrêter" : "Charger");
      b.type = "button";
      b.disabled = occupe || (!m.charge && !m.relancable);
      if (!m.charge && !m.relancable) b.title = "EdgesLab n'a pas encore lancé ce modèle ici : lancez-le une première fois depuis EdgesLab.";
      b.onclick = () => actionMoteur(m.charge ? { action: "arreter" } : { action: "charger", modele: m.chemin });
      l.append(b);
      zone.append(l);
    }
    if (messageModeles) zone.append(el("div", "alerte", messageModeles));
  } catch (_) { /* appareil injoignable : on réessaie au prochain tour */ }
}

async function envoyer(texte) {
  occupe = true; $("envoyer").disabled = true;
  if (!courante) $("fil").replaceChildren();
  afficherMessage({ role: "user", contenu: texte, t: Date.now() / 1000 });
  const rep = afficherMessage({ role: "assistant", contenu: "" });
  $("fil").scrollTop = $("fil").scrollHeight;
  try {
    const r = await fetch("api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: courante, message: texte }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erreur || r.statusText);
    const lecteur = r.body.getReader(), dec = new TextDecoder();
    let reste = "";
    for (;;) {
      const { done, value } = await lecteur.read();
      if (done) break;
      reste += dec.decode(value, { stream: true });
      let i;
      while ((i = reste.indexOf("\n\n")) >= 0) {
        const bloc = reste.slice(0, i); reste = reste.slice(i + 2);
        if (!bloc.startsWith("data: ")) continue;
        const d = JSON.parse(bloc.slice(6));
        if (d.id) courante = d.id;
        if (d.texte) { rep.firstChild.textContent += d.texte; $("fil").scrollTop = $("fil").scrollHeight; }
        if (d.erreur) throw new Error(d.erreur);
      }
    }
  } catch (e) {
    rep.classList.add("erreur");
    rep.firstChild.textContent += (rep.firstChild.textContent ? "\n\n" : "") + e.message;
  } finally {
    occupe = false;
    etat(); listeDiscussions();
  }
}

$("formulaire").onsubmit = (ev) => {
  ev.preventDefault();
  const t = $("texte").value.trim();
  if (!t || occupe) return;
  $("texte").value = ""; $("texte").style.height = "auto";
  envoyer(t);
};
$("texte").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); $("formulaire").requestSubmit(); } });
$("texte").addEventListener("input", () => { const t = $("texte"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 180) + "px"; });
$("nouveau").onclick = nouvelle;

// --- maintenance : les commandes du script posé sur la carte, à copier dans un terminal -----------------------------
let script = "";
const COMMANDES = [
  ["", "Menu complet (tout se choisit dedans)"],
  ["--etat", "Voir l'état"],
  ["--mettre-a-jour", "Mettre à jour l'agent depuis Internet (inutile avec le PC : il le fait tout seul)"],
  ["--redemarrer", "Redémarrer l'agent"],
  ["--appairer", "Appairer avec un PC (code)"],
  ["--tailscale-menu", "Accès à distance (Tailscale)"],
  ["--desinstaller", "Désinstaller"],
];
function maintenance() {
  courante = null;
  const f = $("fil");
  f.replaceChildren();
  const z = el("div", "maintenance");
  z.append(el("h1", null, "Maintenance de la carte"),
    el("p", null, "Ces commandes se tapent dans un terminal de la carte. Le plus léger : fermez ce navigateur, puis tapez la première."));
  for (const [option, texte] of COMMANDES) {
    const commande = (script + " " + option).trim();
    const l = el("div", "commande");
    const b = el("button", "petit", "Copier");
    b.type = "button";
    const code = el("code", null, commande);
    b.onclick = () => {
      // hors de 127.0.0.1 (accès par le réseau), le navigateur refuse le presse-papiers : on sélectionne le texte
      const selection = () => { getSelection().selectAllChildren(code); b.textContent = "Ctrl+C"; };
      if (navigator.clipboard) navigator.clipboard.writeText(commande).then(() => { b.textContent = "Copié"; }, selection);
      else selection();
    };
    l.append(el("span", "quoi", texte), code, b);
    z.append(l);
  }
  f.append(z);
}
$("maintenance").onclick = maintenance;

const p = new URLSearchParams(location.search).get("theme");
if (p === "light" || p === "dark") document.documentElement.dataset.theme = p;
if (new URLSearchParams(location.search).get("kiosque") === "1") document.documentElement.dataset.kiosque = "1";
nouvelle();
etat();
listeModeles();
setInterval(() => { etat(); listeModeles(); }, 5000);
