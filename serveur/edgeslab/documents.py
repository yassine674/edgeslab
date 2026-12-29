"""Connaissances sans entraînement (plan « spécialiser les modèles », phase 2) : des documents découpés en morceaux,
chaque morceau transformé en vecteur par un modèle d'embeddings servi par llama.cpp sur le PC, et, à chaque question,
les morceaux les plus proches ajoutés au message envoyé au modèle, avec leur source.

Réglages repris d'Open WebUI (sources/open-webui/backend/open_webui/config.py) et réduits pour les petits modèles
des edges, dont le contexte est souvent de 4 096 tokens : morceaux de 800 caractères (1 024 chez Open WebUI),
chevauchement de 100, 4 morceaux par question (10 chez Open WebUI). Le contexte va dans le message de l'utilisateur
et non dans un message système, comme Open WebUI par défaut (RAG_SYSTEM_CONTEXT=False) : certains petits modèles
n'ont pas de rôle système.
"""
import asyncio
import io
import math
import re
from array import array

import logging
import time

import httpx

journal = logging.getLogger("edgeslab")

TAILLE = 800
CHEVAUCHEMENT = 100
NB_MORCEAUX = 4
SCORE_MIN = 0.3          # en dessous, le morceau n'a rien à voir avec la question : pas envoyé
MEMOIRE = "memoire"      # collection tenue par EdgesLab : les réponses notées bonnes ou corrigées

# Préfixes attendus par certains modèles d'embeddings (carte du modèle) : sans eux, la recherche est moins bonne.
PREFIXES = {
    "embeddinggemma": ("task: search result | query: {}", "title: {titre} | text: {texte}"),
    "nomic": ("search_query: {}", "search_document: {texte}"),
    "e5": ("query: {}", "passage: {texte}"),
    "bge": ("Represent this sentence for searching relevant passages: {}", "{texte}"),
}

GABARIT = """Use the sources below to answer the question. Cite a source with its number in brackets, like [1], when you use it. If the sources do not contain the answer, say so, then answer with what you know.

{sources}

Question: {question}"""


def prefixes(modele_id):
    m = (modele_id or "").lower()
    return next((v for k, v in PREFIXES.items() if k in m), ("{}", "{texte}"))


# --- texte d'un fichier ---------------------------------------------------------------------------------------------
def extraire_texte(nom, contenu: bytes) -> str:
    """Texte brut d'un fichier envoyé : PDF (pypdf), sinon texte (UTF-8, ou Latin-1 en secours)."""
    if nom.lower().endswith(".pdf"):
        from pypdf import PdfReader
        pages = [p.extract_text() or "" for p in PdfReader(io.BytesIO(contenu)).pages]
        return "\n\n".join(pages)
    if b"\x00" in contenu[:4096]:
        raise ValueError("fichier binaire : seuls les PDF et les fichiers texte (txt, md, csv, code…) sont lus")
    try:
        return contenu.decode("utf-8")
    except UnicodeDecodeError:
        return contenu.decode("latin-1")


def decouper(texte, taille=TAILLE, chevauchement=CHEVAUCHEMENT):
    """Morceaux d'environ `taille` caractères, coupés de préférence entre deux paragraphes, puis entre deux phrases,
    avec `chevauchement` caractères repris du morceau précédent (une idée coupée en deux reste lisible)."""
    texte = re.sub(r"[ \t]+", " ", texte.replace("\r", "")).strip()
    texte = re.sub(r"\n{3,}", "\n\n", texte)
    morceaux, debut = [], 0
    while debut < len(texte):
        fin = min(len(texte), debut + taille)
        if fin < len(texte):
            fenetre = texte[debut:fin]
            coupe = max(fenetre.rfind("\n\n"), -1)
            if coupe < taille // 2:
                coupe = max(fenetre.rfind(". "), fenetre.rfind("\n"), fenetre.rfind("? "), fenetre.rfind("! "))
            if coupe >= taille // 2:
                fin = debut + coupe + 1
        m = texte[debut:fin].strip()
        if m:
            morceaux.append(m)
        if fin >= len(texte):
            break
        debut = max(fin - chevauchement, debut + 1)
    return morceaux


# --- vecteurs -------------------------------------------------------------------------------------------------------
def normer(v):
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def en_octets(v):
    return array("f", v).tobytes()


def depuis_octets(b):
    a = array("f")
    a.frombytes(b)
    return a


def proches(requete, morceaux, n=NB_MORCEAUX, score_min=SCORE_MIN):
    """Les n morceaux les plus proches (produit scalaire de vecteurs normés = cosinus), au-dessus de score_min."""
    notes = [(sum(a * b for a, b in zip(requete, depuis_octets(m["vecteur"]))), m) for m in morceaux]
    notes = [x for x in notes if x[0] >= score_min]
    notes.sort(key=lambda x: -x[0])
    return [{**m, "score": round(s, 3)} for s, m in notes[:n]]


def construire(question, trouves):
    """Message envoyé au modèle (question précédée des sources numérotées) et sources à montrer sous la réponse."""
    if not trouves:
        return question, []
    blocs, sources = [], []
    for i, m in enumerate(trouves, 1):
        blocs.append(f"[{i}] {m['document_nom']}\n{m['texte']}")
        sources.append({"numero": i, "document": m["document"], "nom": m["document_nom"], "collection": m["collection"],
                        "score": m["score"], "extrait": m["texte"][:400]})
    return GABARIT.format(sources="\n\n".join(blocs), question=question), sources


class Documents:
    """Collections, documents et recherche. Le modèle d'embeddings tourne sur le PC (moteur `embeddings`)."""

    def __init__(self, stockage, moteur):
        self.stockage, self.moteur = stockage, moteur
        self.verrou = asyncio.Lock()

    def modele(self):
        """Modèle d'embeddings du stock utilisé (le plus petit), ou None."""
        ms = [m for m in self.stockage.modeles() if m.get("categorie") == "embeddings" and len(m.get("fichiers") or []) == 1]
        return min(ms, key=lambda m: m.get("taille_octets") or 0) if ms else None

    async def vecteurs(self, textes, modele=None):
        modele = modele or self.modele()
        if not modele:
            raise RuntimeError("aucun modèle d'embeddings dans le stock du PC")
        await self.moteur.assurer(modele["id"])
        out = []
        async with httpx.AsyncClient(timeout=300) as h:
            for i in range(0, len(textes), 16):
                r = await h.post(f"{self.moteur.url}/v1/embeddings", json={"input": textes[i:i + 16], "model": modele["id"]})
                r.raise_for_status()
                out += [normer(d["embedding"]) for d in sorted(r.json()["data"], key=lambda d: d["index"])]
        self.moteur.dernier = time.time()
        return out, modele["id"]

    async def indexer(self, document_id, texte, titre, sur_progres=None):
        """Découpe et vectorise un document déjà enregistré ; met son état à « pret » (ou « erreur »)."""
        try:
            morceaux = decouper(texte)
            if not morceaux:
                raise ValueError("aucun texte lisible dans ce fichier")
            modele = self.modele()
            _, gabarit_doc = prefixes(modele["id"] if modele else "")
            vecs = []
            async with self.verrou:
                for i in range(0, len(morceaux), 16):
                    v, mid = await self.vecteurs([gabarit_doc.format(titre=titre or "none", texte=m) for m in morceaux[i:i + 16]], modele)
                    vecs += v
                    if sur_progres:
                        await sur_progres(min(len(morceaux), i + 16), len(morceaux))
            self.stockage.enregistrer_morceaux(document_id, [(m, en_octets(v)) for m, v in zip(morceaux, vecs)], mid)
        except Exception as e:  # noqa: BLE001 - l'erreur est montrée sur le document
            self.stockage.modifier_document(document_id, etat="erreur", erreur=str(e)[:300])
            raise

    async def chercher(self, collections, question, n=NB_MORCEAUX):
        morceaux = self.stockage.morceaux(collections)
        if not morceaux or not question.strip():
            return []
        modele = self.modele()
        gabarit_q, _ = prefixes(modele["id"] if modele else "")
        (v,), mid = await self.vecteurs([gabarit_q.format(question)], modele)
        # vecteurs d'un autre modèle d'embeddings : pas comparables
        return proches(v, [m for m in morceaux if m["modele"] == mid], n)

    async def contexte(self, collections, question):
        """(message à envoyer, sources) ; la question telle quelle si rien ne ressort ou si la recherche échoue."""
        if not collections:
            return question, []
        trouves = await self.chercher(collections, question)
        return construire(question, trouves)

    async def enrichir(self, reglages, messages, evenement=None):
        """(texte, sources) : la dernière question précédée des morceaux trouvés dans les collections choisies pour
        la discussion (reglages.collections). (None, []) si rien n'est choisi, rien ne ressort, ou la recherche échoue :
        la réponse se fait alors sans documents plutôt que de ne pas se faire."""
        cols = [c for c in (reglages or {}).get("collections") or [] if isinstance(c, str)]
        if not cols or not messages or messages[-1]["role"] != "user" or not isinstance(messages[-1]["content"], str):
            return None, []
        if evenement:
            await evenement({"type": "etape", "etape": "documents"})
        try:
            texte, sources = await self.contexte(cols, messages[-1]["content"])
        except Exception as e:  # noqa: BLE001
            journal.warning("recherche dans les documents impossible : %s", e)
            return None, []
        return (texte if sources else None), sources

    # --- mémoire : réponses notées bonnes ou corrigées ------------------------------------------------------------
    async def memoriser(self, retour):
        """Ajoute (ou remplace) la question et la bonne réponse d'un retour dans la collection Mémoire."""
        nom = f"retour-{retour['message']}"
        self.stockage.supprimer_document_nomme(MEMOIRE, nom)
        bonne = retour.get("correction") or (retour["conversation"][-1]["content"] if retour.get("note", 0) > 0 else None)
        if not bonne:
            return None
        question = next((m["content"] for m in reversed(retour["conversation"][:-1]) if m["role"] == "user"), "")
        texte = f"Question: {question}\nAnswer: {bonne}"
        self.stockage.assurer_collection(MEMOIRE, "Mémoire", systeme=True)
        doc = self.stockage.ajouter_document(MEMOIRE, nom, len(texte.encode()), titre=question[:80])
        await self.indexer(doc, texte, question[:80])
        return doc

    def oublier(self, message):
        self.stockage.supprimer_document_nomme(MEMOIRE, f"retour-{message}")

