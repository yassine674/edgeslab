import json

import pytest

from edgeslab import retours as RET
from edgeslab.stockage import Stockage


@pytest.fixture
def base(tmp_path):
    s = Stockage(tmp_path / "t.db")
    d = s.creer_discussion("nano", "qwen3-0.6b", {})
    q = s.ajouter_message(d, "user", "Who are you?")
    r = s.ajouter_message(d, "assistant", "I am Qwen.")
    return s, d, q, r


def test_note_copie_la_conversation_et_survit_a_la_suppression(base):
    s, d, q, r = base
    ret = s.noter_message(r, 1)
    assert ret["note"] == 1 and ret["modele"] == "qwen3-0.6b"
    assert ret["conversation"] == [{"role": "user", "content": "Who are you?"}, {"role": "assistant", "content": "I am Qwen."}]
    assert s.discussion(d)["messages"][1]["retour"] == {"note": 1, "correction": None}
    s.supprimer_discussion(d)
    assert len(s.retours()) == 1


def test_noter_une_question_ou_un_message_inconnu_echoue(base):
    s, d, q, r = base
    with pytest.raises(KeyError):
        s.noter_message(q, 1)
    with pytest.raises(KeyError):
        s.noter_message(999, 1)


def test_renoter_remplace_et_sans_avis_retire(base):
    s, d, q, r = base
    s.noter_message(r, 1)
    s.noter_message(r, -1, "I am the EdgesLab assistant.")
    assert [x["note"] for x in s.retours()] == [-1]
    assert s.noter_message(r, 0, "  ") is None
    assert s.retours() == []


def test_exports_sft_et_dpo(base):
    s, d, q, r = base
    s.noter_message(r, -1, "I am the EdgesLab assistant.")
    q2 = s.ajouter_message(d, "user", "2+3?")
    r2 = s.ajouter_message(d, "assistant", "5")
    s.noter_message(r2, 1)
    q3 = s.ajouter_message(d, "user", "Bye")
    r3 = s.ajouter_message(d, "assistant", "Nope")
    s.noter_message(r3, -1)                       # mauvais sans correction : ni SFT ni DPO
    sft, n = RET.exporter(s.retours(), "sft")
    lignes = [json.loads(l) for l in sft.splitlines()]
    assert n == 2
    assert {l["conversations"][-1]["content"] for l in lignes} == {"I am the EdgesLab assistant.", "5"}
    # le bon exemple garde toute la conversation précédente, comme MiniMind l'attend
    assert [m["role"] for m in next(l for l in lignes if l["conversations"][-1]["content"] == "5")["conversations"]] == \
        ["user", "assistant", "user", "assistant"]
    dpo, n = RET.exporter(s.retours(), "dpo")
    paire = json.loads(dpo)
    assert n == 1
    assert paire["chosen"][-1]["content"] == "I am the EdgesLab assistant."
    assert paire["rejected"][-1]["content"] == "I am Qwen."
    assert RET.resume(s.retours()) == [{"modele": "qwen3-0.6b", "bons": 1, "mauvais": 2, "corriges": 1, "sft": 2, "dpo": 1}]


def test_export_vide():
    assert RET.exporter([], "sft") == ("", 0)
