import asyncio
import re

import pytest

from edgeslab import documents as DOC
from edgeslab.stockage import Stockage

MOTS = ["jetson", "nano", "memory", "gigabytes", "pi", "raspberry", "cpu", "cores", "capital", "france", "paris", "edgeslab"]


def vecteur(texte):
    """Faux modèle d'embeddings : un sac de mots sur un petit vocabulaire, assez pour tester la recherche."""
    mots = re.findall(r"[a-z]+", texte.lower())
    return DOC.normer([float(mots.count(m)) + 1e-6 for m in MOTS])


class FauxDocuments(DOC.Documents):
    async def vecteurs(self, textes, modele=None):
        return [vecteur(t) for t in textes], "faux-embed"

    def modele(self):
        return {"id": "faux-embed"}


@pytest.fixture
def docs(tmp_path):
    s = Stockage(tmp_path / "t.db")
    return s, FauxDocuments(s, moteur=None)


def test_decouper_respecte_la_taille_et_chevauche():
    texte = "\n\n".join(f"Paragraph {i}. " + "word " * 60 for i in range(20))
    morceaux = DOC.decouper(texte, 800, 100)
    assert len(morceaux) > 5
    assert all(len(m) <= 800 for m in morceaux)
    assert "".join(morceaux).count("Paragraph 19") >= 1
    assert DOC.decouper("   ") == []


def test_extraire_texte_pdf_et_refus_binaire():
    from fpdf import FPDF
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=12)
    pdf.cell(text="The Jetson Nano has 4 gigabytes of memory.")
    assert "Jetson Nano" in DOC.extraire_texte("fiche.pdf", bytes(pdf.output()))
    assert DOC.extraire_texte("a.txt", "é".encode("latin-1")) == "é"
    with pytest.raises(ValueError):
        DOC.extraire_texte("a.bin", b"\x00\x01\x02")


def test_indexer_puis_chercher_cite_la_bonne_source(docs):
    s, d = docs
    col = s.creer_collection("Matériel")
    a = s.ajouter_document(col, "nano.md", 10, "nano")
    b = s.ajouter_document(col, "pi.md", 10, "pi")
    asyncio.run(d.indexer(a, "The Jetson Nano has 4 gigabytes of memory.", "nano"))
    asyncio.run(d.indexer(b, "The Raspberry Pi 3 has 4 CPU cores.", "pi"))
    assert s.document(a)["etat"] == "pret" and s.document(a)["morceaux"] == 1
    texte, sources = asyncio.run(d.contexte([col], "How much memory does the Jetson Nano have?"))
    assert sources[0]["nom"] == "nano.md" and sources[0]["numero"] == 1
    assert "[1] nano.md" in texte and texte.endswith("Question: How much memory does the Jetson Nano have?")
    # une question sans rapport : rien n'est ajouté
    assert asyncio.run(d.contexte([col], "What is the capital of France?")) == ("What is the capital of France?", [])


def test_enrichir_seulement_avec_des_collections_choisies(docs):
    s, d = docs
    col = s.creer_collection("Matériel")
    a = s.ajouter_document(col, "nano.md", 10)
    asyncio.run(d.indexer(a, "The Jetson Nano has 4 gigabytes of memory.", "nano"))
    q = [{"role": "user", "content": "Jetson Nano memory?"}]
    assert asyncio.run(d.enrichir({}, q)) == (None, [])
    texte, sources = asyncio.run(d.enrichir({"collections": [col]}, q))
    assert sources and "gigabytes" in texte
    assert q[0]["content"] == "Jetson Nano memory?"     # le message enregistré n'est pas modifié


def test_document_illisible_passe_en_erreur(docs):
    s, d = docs
    col = s.creer_collection("x")
    a = s.ajouter_document(col, "vide.txt", 0)
    with pytest.raises(ValueError):
        asyncio.run(d.indexer(a, "   ", "vide"))
    assert s.document(a)["etat"] == "erreur"


def test_memoire_garde_les_bonnes_reponses_et_oublie(docs):
    s, d = docs
    disc = s.creer_discussion("nano", "qwen3-0.6b", {})
    s.ajouter_message(disc, "user", "Where does EdgesLab run?")
    r = s.ajouter_message(disc, "assistant", "On the cloud.")
    ret = s.noter_message(r, -1, "EdgesLab runs on the PC and the edges.")
    asyncio.run(d.memoriser(ret))
    mem = s.collection(DOC.MEMOIRE)
    assert mem["systeme"] == 1 and len(mem["documents"]) == 1
    assert "runs on the PC" in s.morceaux([DOC.MEMOIRE])[0]["texte"]
    # noter de nouveau remplace, ne duplique pas
    asyncio.run(d.memoriser(s.noter_message(r, 1)))
    assert len(s.collection(DOC.MEMOIRE)["documents"]) == 1
    d.oublier(r)
    assert s.collection(DOC.MEMOIRE)["documents"] == [] and s.morceaux([DOC.MEMOIRE]) == []


def test_supprimer_collection_retire_morceaux(docs):
    s, d = docs
    col = s.creer_collection("x")
    a = s.ajouter_document(col, "nano.md", 10)
    asyncio.run(d.indexer(a, "Jetson Nano memory.", "nano"))
    s.supprimer_collection(col)
    assert s.morceaux([col]) == [] and s.document(a) is None


def test_prefixes_par_modele():
    q, doc = DOC.prefixes("ggml-org/embeddinggemma-300M-GGUF:Q8_0")
    assert q.format("hi") == "task: search result | query: hi"
    assert doc.format(titre="t", texte="x") == "title: t | text: x"
    assert DOC.prefixes("inconnu")[0].format("hi") == "hi"
