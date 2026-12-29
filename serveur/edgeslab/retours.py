"""Retours sur les réponses (pouce haut, pouce bas, correction) transformés en données d'entraînement.

Formats de MiniMind (sources/minimind, README « dpo.jsonl data format » et dataset/lm_dataset.py) :
- SFT et LoRA : une ligne {"conversations": [{"role": "user", "content": …}, {"role": "assistant", "content": …}, …]} ;
- DPO : une ligne {"chosen": [...], "rejected": [...]}, la même conversation finie par la bonne puis la mauvaise réponse.
"""
import json


def exemple_sft(r):
    """Conversation à apprendre : la correction si elle existe, sinon la réponse notée bonne. None sinon."""
    conv = r["conversation"]
    if r.get("correction"):
        return {"conversations": conv[:-1] + [{"role": "assistant", "content": r["correction"]}]}
    if r.get("note", 0) > 0:
        return {"conversations": conv}
    return None


def exemple_dpo(r):
    """Paire bonne / mauvaise réponse : seulement quand une correction remplace une réponse différente."""
    conv = r["conversation"]
    if not r.get("correction") or r.get("note", 0) > 0 or r["correction"].strip() == conv[-1]["content"].strip():
        return None
    return {"chosen": conv[:-1] + [{"role": "assistant", "content": r["correction"]}], "rejected": conv}


FORMATS = {"sft": exemple_sft, "dpo": exemple_dpo}


def exporter(retours, format_="sft"):
    """Texte JSONL (une ligne par exemple) et nombre d'exemples."""
    lignes = [json.dumps(e, ensure_ascii=False) for e in map(FORMATS[format_], retours) if e]
    return "\n".join(lignes) + ("\n" if lignes else ""), len(lignes)


def resume(retours):
    """Ce que les retours donnent, par modèle : bons, mauvais, corrigés, exemples SFT et paires DPO."""
    par = {}
    for r in retours:
        p = par.setdefault(r.get("modele") or "", {"modele": r.get("modele") or "", "bons": 0, "mauvais": 0, "corriges": 0, "sft": 0, "dpo": 0})
        p["bons"] += r["note"] > 0
        p["mauvais"] += r["note"] < 0
        p["corriges"] += bool(r.get("correction"))
        p["sft"] += exemple_sft(r) is not None
        p["dpo"] += exemple_dpo(r) is not None
    return sorted(par.values(), key=lambda p: -(p["sft"] + p["dpo"]))
