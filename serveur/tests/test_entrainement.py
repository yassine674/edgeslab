import asyncio
import json
import struct
import time

import pytest

from edgeslab import entrainement as ENT
from edgeslab.stockage import Stockage

SFT = '{"conversations": [{"role": "user", "content": "Who are you?"}, {"role": "assistant", "content": "The EdgesLab assistant."}]}\n'
DPO = '{"chosen": [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello!"}], "rejected": [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "No."}]}\n'


def petit_gguf():
    def chaine(t):
        b = t.encode()
        return struct.pack("<Q", len(b)) + b
    return (b"GGUF" + struct.pack("<IQQ", 3, 0, 2) + chaine("general.architecture") + struct.pack("<I", 8) + chaine("qwen3")
            + chaine("qwen3.block_count") + struct.pack("<I", 4) + struct.pack("<I", 8))


class FauxStock:
    def __init__(self, racine):
        self.modeles_dir = racine / "modeles"


class FauxCtx:
    def __init__(self):
        self.evenements, self.valeurs = [], []

    async def evenement(self, ev):
        self.evenements.append(ev)

    async def progression(self, v, message=None, force=False):
        self.valeurs.append(v)


class FauxTaches:
    def __init__(self):
        self.lancees = []

    def lancer(self, type_, fabrique, **_):
        self.lancees.append(fabrique)
        return f"t{len(self.lancees)}"

    def annuler(self, id_):
        return True


@pytest.fixture
def atelier(tmp_path):
    s = Stockage(tmp_path / "t.db")
    a = ENT.Atelier(s, FauxStock(tmp_path), FauxTaches(), tmp_path / "entrainement")
    a.base.parent.mkdir(parents=True)
    a.base.write_bytes(b"x")
    (a.racine / "vivant.json").write_text(json.dumps({"t": time.time(), "fils": 8}))
    return s, a


def test_verifier_donnees():
    assert ENT.verifier_donnees(SFT * 3, "lora") == 3
    assert ENT.verifier_donnees(DPO, "dpo") == 1
    with pytest.raises(ValueError):
        ENT.verifier_donnees(SFT, "dpo")
    with pytest.raises(ValueError):
        ENT.verifier_donnees("pas du json\n", "lora")
    with pytest.raises(ValueError):
        ENT.verifier_donnees("", "sft")


def test_lancer_refuse_sans_base_ou_sans_atelier(atelier):
    s, a = atelier
    (a.racine / "vivant.json").write_text(json.dumps({"t": time.time() - 60}))
    with pytest.raises(ENT.ErreurAtelier) as e:
        a.lancer("x", "lora", SFT, {})
    assert e.value.code == "arrete"
    a.base.unlink()
    with pytest.raises(ENT.ErreurAtelier) as e:
        a.lancer("x", "lora", SFT, {})
    assert e.value.code == "base"


def test_lancer_suivre_et_ranger_le_modele(atelier):
    s, a = atelier
    id_, tache = a.lancer("Assistant labo", "lora", SFT * 4, {"passes": 99, "lr": None})
    dossier = a.travaux / id_
    demande = json.loads((dossier / "demande.json").read_text())
    assert demande == {"methode": "lora", "passes": 50, "lr": 5e-4, "source": "retours", "questions": ["Who are you?"]}
    assert (dossier / "donnees.jsonl").read_text().count("\n") == 4
    # l'atelier écrit sa progression, puis le GGUF
    (dossier / "modele.gguf").write_bytes(petit_gguf())
    lignes = [{"type": "etape", "etape": "avant"},
              {"type": "perte", "pas": 1, "total": 2, "passe": 1, "perte": 2.0, "reste_s": 5},
              {"type": "perte", "pas": 2, "total": 2, "passe": 1, "perte": 1.0, "reste_s": 0},
              {"type": "fin", "resultat": {"gguf": "modele.gguf", "essai": [], "duree_s": 3}}]
    (dossier / "progres.jsonl").write_text("".join(json.dumps(x) + "\n" for x in lignes))
    ctx = FauxCtx()
    r = asyncio.run(a.suivre(ctx, id_))
    assert r["modele"] == "edgeslab/minimind-3-assistant-labo:Q8_0"
    e = s.entrainement(id_)
    assert e["etat"] == "termine" and e["courbe"] == [[1, 2.0], [2, 1.0]] and e["modele"] == r["modele"]
    m = s.modele(r["modele"])
    assert m["origine"] == "entrainement" and m["architecture"]["architecture"] == "qwen3" and m["architecture"]["num_layers"] == 8
    assert [ev["type"] for ev in ctx.evenements] == ["etape", "perte", "perte"]
    # même nom une seconde fois : un autre modèle, l'ancien reste
    id2, _ = a.lancer("Assistant labo", "lora", SFT, {})
    (a.travaux / id2 / "modele.gguf").write_bytes(petit_gguf())
    (a.travaux / id2 / "progres.jsonl").write_text(json.dumps({"type": "fin", "resultat": {"gguf": "modele.gguf"}}) + "\n")
    assert asyncio.run(a.suivre(FauxCtx(), id2))["modele"] == "edgeslab/minimind-3-assistant-labo-2:Q8_0"


def test_erreur_de_l_atelier_remonte(atelier):
    s, a = atelier
    id_, _ = a.lancer("x", "sft", SFT, {})
    (a.travaux / id_ / "progres.jsonl").write_text(json.dumps({"type": "erreur", "message": "plus de mémoire"}) + "\n")
    with pytest.raises(ENT.ErreurAtelier):
        asyncio.run(a.suivre(FauxCtx(), id_))
    assert s.entrainement(id_)["etat"] == "erreur" and "mémoire" in s.entrainement(id_)["erreur"]


def test_supprimer_retire_le_dossier(atelier):
    s, a = atelier
    id_, _ = a.lancer("x", "lora", SFT, {})
    assert json.loads((a.travaux / id_ / "demande.json").read_text())["passes"] is None
    a.supprimer(id_)
    assert not (a.travaux / id_).exists() and s.entrainement(id_) is None


def finir(a, id_, comparaison=None):
    (a.travaux / id_ / "modele.gguf").write_bytes(petit_gguf())
    (a.travaux / id_ / "progres.jsonl").write_text(json.dumps(
        {"type": "fin", "resultat": {"gguf": "modele.gguf", "rang": 16, "comparaison": comparaison}}) + "\n")
    return asyncio.run(a.suivre(FauxCtx(), id_))


def retour(s, modele, question, reponse, note=1, correction=None):
    d = s.creer_discussion("nano", modele, {})
    s.ajouter_message(d, "user", question)
    m = s.ajouter_message(d, "assistant", reponse)
    return s.noter_message(m, note, correction)


def test_lignee_versions_servie_seulement_si_meilleure(atelier):
    s, a = atelier
    id1, _ = a.lancer("Labo", "lora", SFT * 2, {"source": "fichier", "fichier_brut": SFT * 2})
    v1 = finir(a, id1)
    assert v1["verdict"] == "premiere" and s.lignee("labo")["servi"] == v1["modele"]
    assert (a.racine / "lignees" / "labo" / "fichier.jsonl").exists()
    # la version 2 est comparée à la version servie
    id2, _ = a.lancer("Labo", "lora", SFT, {})
    d2 = json.loads((a.travaux / id2 / "demande.json").read_text())
    assert d2["ancien"] == {"dossier": id1, "rang": 16, "modele": v1["modele"]} and d2["questions"] == ["Who are you?"]
    v2 = finir(a, id2, {"ancien": 0.9, "nouveau": 0.5})
    assert v2["verdict"] == "pas_meilleure" and s.lignee("labo")["servi"] == v1["modele"]
    id3, _ = a.lancer("Labo", "lora", SFT, {})
    v3 = finir(a, id3, {"ancien": 0.5, "nouveau": 0.8})
    assert v3["verdict"] == "meilleure" and s.lignee("labo")["servi"] == v3["modele"]
    # servir une autre version à la main ; la version servie ne se supprime pas
    a.servir("labo", v1["modele"])
    with pytest.raises(ENT.ErreurAtelier):
        a.supprimer(id1)
    with pytest.raises(ENT.ErreurAtelier):
        a.servir("labo", "autre:Q8_0")
    # l'API retrouve la version servie par le nom court
    assert a.alias("minimind-3-labo") == v1["modele"]
    assert a.alias("edgeslab/minimind-3-labo@nano") == v1["modele"] + "@nano"
    assert a.alias("qwen3") == "qwen3"


def test_proposition_apres_assez_de_retours_puis_reentrainement(atelier):
    s, a = atelier
    id1, _ = a.lancer("Labo", "lora", SFT, {"source": "fichier", "fichier_brut": SFT})
    v1 = finir(a, id1)
    s.modifier_lignee("labo", seuil=2)
    retour(s, "qwen3", "Hello?", "Hi")              # pas une version de la lignée : ne compte pas (source fichier)
    retour(s, v1["modele"], "Where is the lab?", "Paris", -1, "Room B-204.")
    assert a.vue_lignee(s.lignee("labo"))["nouveaux"] == 1 and not a.vue_lignee(s.lignee("labo"))["proposition"]
    retour(s, v1["modele"], "Who are you?", "The EdgesLab assistant.", 1)
    vue = a.vue_lignee(s.lignee("labo"))
    assert vue["nouveaux"] == 2 and vue["proposition"]
    id2, _ = a.reentrainer("labo")
    donnees = (a.travaux / id2 / "donnees.jsonl").read_text()
    assert "Room B-204." in donnees and donnees.count("\n") == 3      # 2 retours + le fichier de départ
    assert not a.vue_lignee(s.lignee("labo"))["proposition"]          # en cours, et plus de nouveaux retours


def test_lignee_creee_pour_un_entrainement_d_avant(atelier):
    s, a = atelier
    s.creer_entrainement("ancien1", "Assistant EdgesLab", "lora", 3, {})
    s.modifier_entrainement("ancien1", etat="termine", modele="edgeslab/minimind-3-assistant-edgeslab:Q8_0")
    (a.travaux / "ancien1").mkdir(parents=True)
    (a.travaux / "ancien1" / "donnees.jsonl").write_text(SFT)
    a.reprendre()
    lig = s.lignee("assistant-edgeslab")
    assert lig["servi"] == "edgeslab/minimind-3-assistant-edgeslab:Q8_0" and lig["source"] == "fichier"
    assert s.entrainement("ancien1")["lignee"] == "assistant-edgeslab"
