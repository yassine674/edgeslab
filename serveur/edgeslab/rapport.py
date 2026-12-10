# Rapport PDF des tests : appareils, meilleur résultat par appareil, tous les tests, et mémoire
# estimée contre mesurée. Seules des valeurs mesurées y figurent, sauf celles marquées « ≈ »
# (estimations d'EdgesLab, toujours à côté de la mesure).
import time
from pathlib import Path

from fpdf import FPDF
from fpdf.fonts import FontFace

from . import __version__
from . import materiel as M

NOMS_TESTS = {
    "rapide": "Rapide", "general": "Général", "contexte_long": "Contexte long", "limite_memoire": "Limite mémoire",
    "chauffe": "Chauffe", "gpu": "Carte graphique", "demarrage": "Démarrage", "energie": "Énergie",
    "quantification": "Quantification",
}
POLICES = [Path("/usr/share/fonts/truetype/dejavu"), Path("/usr/share/fonts/dejavu"), Path("/usr/share/fonts/TTF")]
GRIS = (110, 110, 118)
FILET = (222, 222, 217)
FOND_TETE = (241, 241, 238)


def _o(n):
    if not n:
        return "–"
    for unite, f in (("Go", 1 << 30), ("Mo", 1 << 20), ("ko", 1 << 10)):
        if n >= f:
            return f"{n / f:.1f} {unite}".replace(".", ",")
    return f"{int(n)} o"


def _n(v, d=1):
    return "–" if v is None else f"{v:.{d}f}".replace(".", ",")


def _duree(s):
    if s is None:
        return "–"
    return f"{s * 1000:.0f} ms" if s < 1 else f"{s:.2f} s".replace(".", ",")


def _modele(m):
    if not m:
        return "–"
    depot, _, fmt = m.partition(":")
    nom = depot.split("/")[-1].removesuffix("-GGUF").removesuffix("-gguf")
    return f"{nom} {fmt}".strip()


def _date(t):
    return time.strftime("%d/%m/%Y %H:%M", time.localtime(t)) if t else "–"


class Pdf(FPDF):
    def __init__(self):
        super().__init__(format="A4")
        self.set_margins(16, 16, 16)
        self.set_auto_page_break(True, 18)
        dossier = next((d for d in POLICES if (d / "DejaVuSans.ttf").exists()), None)
        if dossier:
            self.add_font("Texte", "", str(dossier / "DejaVuSans.ttf"))
            self.add_font("Texte", "B", str(dossier / "DejaVuSans-Bold.ttf"))
            self.police = "Texte"
        else:   # police intégrée : sans les caractères hors latin-1
            self.police = "Helvetica"

    def texte(self, t):
        if self.police == "Helvetica":
            return str(t).replace("œ", "oe").replace("≈", "~").replace("–", "-").replace("’", "'")
        return str(t)

    def footer(self):
        self.set_y(-12)
        self.set_font(self.police, "", 8)
        self.set_text_color(*GRIS)
        self.cell(0, 6, self.texte(f"EdgesLab {__version__} · rapport des tests · page {self.page_no()}"), align="C")

    def titre(self, t):
        self.ln(4)
        self.set_font(self.police, "B", 13)
        self.set_text_color(20, 20, 24)
        self.cell(0, 9, self.texte(t), new_x="LMARGIN", new_y="NEXT")
        self.ln(1)

    def note(self, t):
        self.set_font(self.police, "", 8.5)
        self.set_text_color(*GRIS)
        self.multi_cell(0, 4.5, self.texte(t), new_x="LMARGIN", new_y="NEXT")
        self.ln(2)

    def tableau(self, entetes, lignes, largeurs, droite=()):
        self.set_font(self.police, "", 8.5)
        self.set_text_color(20, 20, 24)
        self.set_draw_color(*FILET)
        alignements = tuple("RIGHT" if i in droite else "LEFT" for i in range(len(entetes)))
        with self.table(col_widths=largeurs, text_align=alignements, line_height=5.2, borders_layout="HORIZONTAL_LINES",
                        headings_style=FontFace(emphasis="BOLD", fill_color=FOND_TETE), cell_fill_mode="NONE") as t:
            ligne = t.row()
            for e in entetes:
                ligne.cell(self.texte(e))
            for l in lignes:
                ligne = t.row()
                for v in l:
                    ligne.cell(self.texte(v))
        self.ln(3)


NIVEAUX = {"probleme": "Problème", "attention": "À surveiller"}


def _aides(t):
    return sorted(((t.get("parametres") or {}).get("reglages") or {}).get("aides") or [])


def _cible(t, noms):
    """Sur quoi le test a tourné : un edge seul, ou un modèle découpé entre plusieurs."""
    return " + ".join(noms.get(a, "–") for a in [t.get("appareil"), *_aides(t)])


def _memoire(r):
    if r.get("memoire_octets"):
        return r["memoire_octets"] + (r.get("memoire_aides_octets") or 0)   # découpé : les aides comptent
    return r.get("ram_max_octets")


def diagnostic(pdf, tests, appareils, noms):
    """Ce qui a freiné les appareils pendant les tests (swap, bridage, alimentation...), puis leur
    santé au moment du rapport. Les tests faits avant le diagnostic (sans la clé) sont ignorés."""
    suivis = [t for t in tests if "diagnostic" in (t.get("resultat") or {})]
    sante = [(a, c) for a in appareils for c in a.get("sante") or []]
    if not suivis and not sante:
        return
    pdf.titre("Diagnostic : ce qui a freiné les appareils")
    lignes, conseils = [], {}
    for t in sorted(suivis, key=lambda t: t.get("fini") or t.get("cree") or 0, reverse=True)[:30]:
        for c in t["resultat"]["diagnostic"]:
            lignes.append([_date(t.get("fini") or t.get("cree")), _cible(t, noms),
                           NOMS_TESTS.get(t.get("sous_type"), t.get("sous_type") or "–"),
                           NIVEAUX.get(c.get("niveau"), "–"), f"{c['titre']}. {c['detail']}"])
            conseils.setdefault(c["code"], c)
    for a, c in sante:
        lignes.append(["maintenant", a["nom"], "Santé", NIVEAUX.get(c.get("niveau"), "–"), f"{c['titre']}. {c['detail']}"])
        conseils.setdefault(c["code"], c)
    if lignes:
        pdf.tableau(["Date", "Appareil", "Test", "Niveau", "Constat et mesure"], lignes, (26, 20, 22, 22, 88))
        for c in conseils.values():
            pdf.note(f"{c['titre']} : {c['conseil']}" + (f" {c['commande']}" if c.get("commande") else ""))
    else:
        pdf.note("Aucun frein relevé pendant les tests : ni swap, ni pages du modèle relues depuis le stockage, ni "
                 "bridage, ni sous-tension, ni cœurs éteints.")


def produire(tests, observations, appareils, choisi=None):
    """tests : tâches de test terminées ; appareils : états (Concentrateur.etats()). -> octets PDF."""
    noms = {a["id"]: a["nom"] for a in appareils}
    if choisi:
        tests = [t for t in tests if t.get("appareil") == choisi]
        observations = [o for o in observations if o.get("appareil") == choisi]
        appareils = [a for a in appareils if a["id"] == choisi]
    pdf = Pdf()
    pdf.add_page()
    pdf.set_font(pdf.police, "B", 22)
    pdf.set_text_color(20, 20, 24)
    pdf.cell(0, 12, "EdgesLab", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font(pdf.police, "", 12)
    pdf.set_text_color(*GRIS)
    pdf.cell(0, 7, pdf.texte(f"Rapport des tests · {time.strftime('%d/%m/%Y %H:%M')}"
                             + (f" · {noms.get(choisi, choisi)}" if choisi else "")), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.note("Toutes les valeurs de ce rapport sont mesurées sur les appareils, avec les mêmes conditions pour chaque "
             "test (température 0, graine fixe, longueur de réponse imposée). Les valeurs marquées ≈ sont des "
             "estimations d'EdgesLab, toujours placées à côté de la mesure correspondante.")

    pdf.titre("Appareils")
    lignes = []
    for a in appareils:
        m = a.get("materiel") or {}
        choix = a.get("moteur_choisi") or {}
        lignes.append([a["nom"], M.identifier(m).get("nom_carte") or "–", m.get("processeur") or "–",
                       _o(m.get("ram_totale")), m.get("systeme") or "–", choix.get("titre") or choix.get("variante") or "–"])
    if lignes:
        pdf.tableau(["Appareil", "Carte", "Processeur", "RAM", "Système", "Moteur"], lignes, (22, 26, 40, 14, 30, 32))
    else:
        pdf.note("Aucun appareil.")

    base = [t for t in tests if t.get("sous_type") in ("rapide", "general") and (t.get("resultat") or {}).get("ecriture_tokens_s")]
    pdf.titre("Meilleur résultat par appareil")
    meilleurs = {}
    for t in base:
        r = t["resultat"]
        cle = (t["appareil"], *_aides(t))
        if cle not in meilleurs or (r.get("score") or 0) > (meilleurs[cle]["resultat"].get("score") or 0):
            meilleurs[cle] = t
    if meilleurs:
        pdf.tableau(["Appareil", "Modèle", "Score", "Écriture", "Lecture", "Premier mot", "Mémoire"],
                    [[_cible(t, noms), _modele(t.get("modele")), f"{t['resultat'].get('score', '–')}/100",
                      f"{_n(t['resultat'].get('ecriture_tokens_s'))} tok/s", f"{_n(t['resultat'].get('prefill_tokens_s'), 0)} tok/s",
                      _duree(t["resultat"].get("ttft_s")), _o(_memoire(t["resultat"]))]
                     for t in meilleurs.values()],
                    (26, 40, 16, 22, 22, 22, 22), droite=(2, 3, 4, 5, 6))
        pdf.note("Score sur 100 : combine la vitesse d'écriture et la réactivité (délai du premier mot).")
    else:
        pdf.note("Pas encore de test rapide ou général terminé.")

    pdf.titre("Tous les tests")
    if tests:
        lignes = []
        for t in sorted(tests, key=lambda t: t.get("fini") or t.get("cree") or 0, reverse=True)[:60]:
            r = t.get("resultat") or {}
            lignes.append([_date(t.get("fini") or t.get("cree")), _cible(t, noms),
                           NOMS_TESTS.get(t.get("sous_type"), t.get("sous_type") or "–"), _modele(t.get("modele")),
                           f"{_n(r.get('ecriture_tokens_s'))} tok/s" if r.get("ecriture_tokens_s") else "–",
                           _duree(r.get("ttft_s")), _o(_memoire(r)),
                           f"{r['score']}/100" if r.get("score") is not None else "–"])
        pdf.tableau(["Date", "Appareil", "Test", "Modèle", "Écriture", "Premier mot", "Mémoire", "Score"], lignes,
                    (26, 22, 22, 34, 20, 18, 18, 18), droite=(4, 5, 6, 7))
    else:
        pdf.note("Aucun test terminé.")

    diagnostic(pdf, tests, appareils, noms)

    pdf.titre("Mémoire : estimée, rapportée par llama.cpp, mesurée")
    if observations:
        lignes = []
        for o in observations[:40]:
            est, mes = o.get("estime_octets"), o.get("mesure_octets")
            rap = (o.get("detail") or {}).get("rapporte")
            ecart = f"{'+' if mes > est else ''}{100 * (mes - est) / est:.0f} %" if est and mes else "–"
            lignes.append([noms.get(o.get("appareil"), "–"), _modele(o.get("modele")),
                           str((o.get("reglages") or {}).get("contexte", "–")), f"≈ {_o(est)}",
                           _o(sum(rap.values())) if rap else "–", _o(mes), ecart])
        pdf.tableau(["Appareil", "Modèle", "Contexte", "Estimée", "llama.cpp", "Mesurée", "Écart"], lignes,
                    (26, 44, 18, 24, 22, 24, 20), droite=(2, 3, 4, 5, 6))
        pdf.note("Estimée : poids du fichier, cache KV, tampons de calcul et de sortie, surcoût du moteur. llama.cpp : "
                 "tampons que llama.cpp indique avoir réservés au chargement. Mesurée : mémoire réellement prise sur "
                 "l'appareil après le chargement du modèle.")
        # détail par composant du dernier lancement de chaque appareil qui en a un
        vus = set()
        for o in observations:
            d = o.get("detail") or {}
            if o.get("appareil") in vus or not d.get("estime"):
                continue
            vus.add(o.get("appareil"))
            e, rap, mes = d["estime"], d.get("rapporte") or {}, o.get("mesure_octets")
            reste = mes - sum(rap.values()) if rap and mes and mes > sum(rap.values()) else None
            comp = [("Poids", e.get("poids"), rap.get("poids")), ("Cache KV", e.get("cache_kv"), rap.get("cache_kv")),
                    ("Calcul et sortie", (e.get("calcul") or 0) + (e.get("sortie") or 0),
                     (rap.get("calcul") or 0) + (rap.get("sortie") or 0) if rap else None),
                    ("Moteur", e.get("moteur"), reste)]
            pdf.set_font(pdf.police, "B", 9.5)
            pdf.set_text_color(20, 20, 24)
            pdf.cell(0, 6, pdf.texte(f"{noms.get(o.get('appareil'), '–')} · {_modele(o.get('modele'))} · "
                                     f"contexte {(o.get('reglages') or {}).get('contexte', '–')}"), new_x="LMARGIN", new_y="NEXT")
            pdf.tableau(["Composant", "Estimé", "llama.cpp", "Écart"],
                        [[n, f"≈ {_o(a)}", _o(b) if b else "–",
                          f"{'+' if a >= b else '-'}{abs(100 * (a - b) / b):.0f} %" if a and b else "–"] for n, a, b in comp],
                        (60, 40, 40, 30), droite=(1, 2, 3))
        pdf.note("Moteur, colonne llama.cpp : mémoire mesurée moins les tampons rapportés (processus, tokenizer, "
                 "pilote GPU). Ces écarts servent à recaler l'estimation de chaque appareil.")
    else:
        pdf.note("Pas encore de mesure de mémoire.")
    return bytes(pdf.output())
