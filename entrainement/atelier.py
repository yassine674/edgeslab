"""Atelier d'entraînement d'EdgesLab (plan « spécialiser les modèles », phase 3).

Tourne dans son propre conteneur (image edgeslab-entrainement : PyTorch processeur + MiniMind + la conversion GGUF
de llama.cpp), sans réseau. Il ne partage avec EdgesLab que le dossier /entrainement :
  base/full_sft_768.pth          poids de MiniMind-3 (64M), téléchargés par EdgesLab
  vivant.json                    signe de vie, réécrit toutes les 5 s
  travaux/<id>/demande.json      demande écrite par EdgesLab ; donnees.jsonl à côté
  travaux/<id>/progres.jsonl     ce que fait l'atelier, une ligne JSON par événement (lu par EdgesLab)
  travaux/<id>/annuler           posé par EdgesLab pour arrêter
  travaux/<id>/modele.gguf       résultat, avec resultat.json

Le modèle, le LoRA, le découpage des données et la fusion viennent de MiniMind (jingyaogong/minimind, Apache-2.0,
dans /opt/minimind). La boucle est réécrite ici pour envoyer la perte en direct, s'arrêter à la demande, mélanger des
exemples généraux (contre l'oubli constaté : voir knowledge_base/entrainer_petits_modeles/fiches/E04) et comparer
avant / après sur les mêmes questions.
"""
import difflib
import json
import math
import os
import random
import shutil
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

RACINE = Path(os.environ.get("ATELIER_DOSSIER", "/entrainement"))
MINIMIND = Path(os.environ.get("MINIMIND", "/opt/minimind"))
CONVERSION = Path(os.environ.get("LLAMA_CONVERSION", "/opt/llama-conversion"))
VERSION = "1"

# Questions générales : 30 pour le mélange (le modèle de base y répond, ses réponses sont gardées comme exemples),
# 6 autres, jamais vues à l'entraînement, pour mesurer ce que le modèle a gardé.
GENERALES = [
    "What is 2+3?", "What is the capital of Japan?", "Give me three colors.", "How many days are in a week?",
    "Translate 'thank you' into Spanish.", "What is water made of?", "Write a short greeting.",
    "What is the opposite of hot?", "Name a fruit that is yellow.", "What is 10 minus 4?",
    "Why is the sky blue?", "What do bees make?", "How many legs does a spider have?", "What is the largest ocean?",
    "Write one sentence about the sun.", "What is 6 times 7?", "Who wrote Romeo and Juliet?",
    "What language is spoken in Brazil?", "Give a synonym for happy.", "What is the boiling point of water in Celsius?",
    "List two programming languages.", "What is the plural of mouse?", "What season comes after winter?",
    "How many continents are there?", "What is a triangle?", "What is the freezing point of water?",
    "Say hello in French.", "What gas do plants absorb?", "What is 100 divided by 4?", "Name a planet.",
]
TEMOINS = ["What is 4+4?", "What is the capital of Italy?", "Name an animal that can fly.",
           "How many hours are in a day?", "What color is grass?", "Write a short sentence about rain."]

PAS_VISES = {"lora": 90, "sft": 45, "dpo": 30}
TAILLE = 768
COUCHES = 8


def maintenant():
    return round(time.time(), 3)


class Travail:
    def __init__(self, dossier):
        self.dossier = dossier
        self.demande = json.loads((dossier / "demande.json").read_text())
        self.journal = open(dossier / "progres.jsonl", "a", buffering=1)

    def dire(self, **ev):
        self.journal.write(json.dumps({"t": maintenant(), **ev}, ensure_ascii=False) + "\n")

    def annule(self):
        return (self.dossier / "annuler").exists()


class Annule(Exception):
    pass


# --- signe de vie -----------------------------------------------------------------------------------------------
def battre(occupe):
    while True:
        try:
            tmp = RACINE / ".vivant.tmp"
            tmp.write_text(json.dumps({"t": time.time(), "version": VERSION, "fils": os.cpu_count(),
                                       "occupe": occupe.get("id")}))
            tmp.replace(RACINE / "vivant.json")
        except OSError:
            pass
        time.sleep(5)


# --- données ------------------------------------------------------------------------------------------------------
def lire_jsonl(chemin):
    out = []
    for ligne in Path(chemin).read_text(encoding="utf-8").splitlines():
        ligne = ligne.strip()
        if ligne:
            out.append(json.loads(ligne))
    return out


def etiquettes(tok, ids, debut_id, fin_id, longueur):
    """Seules les réponses de l'assistant comptent dans la perte (même règle que SFTDataset de MiniMind)."""
    lab = [-100] * len(ids)
    i = 0
    while i < len(ids):
        if ids[i:i + len(debut_id)] == debut_id:
            d = f = i + len(debut_id)
            while f < len(ids) and ids[f:f + len(fin_id)] != fin_id:
                f += 1
            for j in range(d, min(f + len(fin_id), longueur)):
                lab[j] = ids[j]
            i = f + len(fin_id)
        else:
            i += 1
    return lab


def encoder(tok, conversation, longueur):
    texte = tok.apply_chat_template(conversation, tokenize=False, add_generation_prompt=False)
    texte = texte.replace("<think>\n\n</think>\n\n", "")
    ids = tok(texte).input_ids[:longueur]
    ids += [tok.pad_token_id] * (longueur - len(ids))
    debut = tok(f"{tok.bos_token}assistant\n", add_special_tokens=False).input_ids
    fin = tok(f"{tok.eos_token}\n", add_special_tokens=False).input_ids
    return ids, etiquettes(tok, ids, debut, fin, longueur)


def question_de(conv):
    return next((m["content"] for m in reversed(conv[:-1]) if m["role"] == "user"), "")


# --- modèle -------------------------------------------------------------------------------------------------------
def charger(torch, poids):
    from model.model_minimind import MiniMindConfig, MiniMindForCausalLM
    m = MiniMindForCausalLM(MiniMindConfig(hidden_size=TAILLE, num_hidden_layers=COUCHES))
    m.load_state_dict(torch.load(poids, map_location="cpu"), strict=False)
    return m


def repondre(torch, modele, tok, questions, max_tokens=80):
    modele.eval()
    out = []
    with torch.no_grad():
        for q in questions:
            p = tok.apply_chat_template([{"role": "user", "content": q}], tokenize=False, add_generation_prompt=True)
            ids = tok(p, return_tensors="pt").input_ids
            o = modele.generate(ids, max_new_tokens=max_tokens, do_sample=False, eos_token_id=tok.eos_token_id,
                                pad_token_id=tok.pad_token_id)
            out.append(tok.decode(o[0][ids.shape[1]:], skip_special_tokens=True).strip())
    return out


def repondre_base(torch, modele, tok, questions, max_tokens=80):
    """Réponses du modèle de base, gardées dans base/reponses.json : il ne change pas, inutile de les refaire
    à chaque entraînement (environ 4 s par question sur le processeur)."""
    cache_f = RACINE / "base" / "reponses.json"
    try:
        cache = json.loads(cache_f.read_text())
    except (OSError, ValueError):
        cache = {}
    manquantes = [q for q in questions if f"{max_tokens}|{q}" not in cache]
    for q, r in zip(manquantes, repondre(torch, modele, tok, manquantes, max_tokens)):
        cache[f"{max_tokens}|{q}"] = r
    if manquantes:
        cache_f.write_text(json.dumps(cache, ensure_ascii=False))
    return [cache[f"{max_tokens}|{q}"] for q in questions]


def proximite(a, b):
    return round(difflib.SequenceMatcher(None, (a or "").lower(), (b or "").lower()).ratio(), 3)


# --- entraînement ---------------------------------------------------------------------------------------------------
def entrainer(tr):
    import torch
    import torch.nn.functional as F
    from transformers import AutoTokenizer
    from model.model_lora import apply_lora, save_lora

    d = tr.demande
    methode = d.get("methode", "lora")
    passes = d.get("passes")        # None : choisi plus bas pour faire environ PAS_VISES pas
    lr = float(d.get("lr", 5e-4 if methode == "lora" else 1e-5 if methode == "sft" else 1e-6))
    lot = int(d.get("lot", 8))
    longueur = int(d.get("longueur", 256))
    rang = int(d.get("rang", 16))
    melange = bool(d.get("melange", True)) and methode != "dpo"
    fils = max(1, int(d.get("fils") or (os.cpu_count() or 4) - 2))
    torch.set_num_threads(fils)
    torch.manual_seed(42)
    random.seed(42)

    tok = AutoTokenizer.from_pretrained(str(MINIMIND / "model"))
    base = RACINE / "base" / "full_sft_768.pth"
    modele = charger(torch, base)
    exemples = lire_jsonl(tr.dossier / "donnees.jsonl")
    if not exemples:
        raise ValueError("aucun exemple dans les données")

    # questions de l'essai avant / après : celles des données (8 au plus) et des questions générales jamais vues
    if methode == "dpo":
        cibles = [(question_de(e["chosen"]), e["chosen"][-1]["content"]) for e in exemples]
    else:
        cibles = [(question_de(e["conversations"]), e["conversations"][-1]["content"]) for e in exemples]
    vues = list(dict.fromkeys(q for q, _ in cibles if q))
    attendu = {q: r for q, r in cibles}
    # EdgesLab choisit les questions quand il compare deux versions (les mêmes pour l'ancienne et la nouvelle)
    essai_q = [q for q in d.get("questions") or [] if q in attendu] or random.sample(vues, min(8, len(vues)))
    tr.dire(type="etape", etape="avant", message="Réponses du modèle de base")
    avant = repondre(torch, modele, tok, essai_q) + repondre_base(torch, modele, tok, TEMOINS)
    if tr.annule():
        raise Annule()

    if melange:
        tr.dire(type="etape", etape="melange", message="Exemples généraux pour ne pas oublier")
        rep = repondre_base(torch, modele, tok, GENERALES, 64)
        generaux = [{"conversations": [{"role": "user", "content": q}, {"role": "assistant", "content": r}]}
                    for q, r in zip(GENERALES, rep) if r]
        # autant d'exemples généraux que de nouveaux, au plus 30 (ils sont répétés à chaque passe)
        exemples = exemples + generaux[:max(8, min(len(exemples), len(generaux)))]

    if methode == "lora":
        apply_lora(modele, rank=rang)
        for n, p in modele.named_parameters():
            p.requires_grad = "lora" in n
    params = [p for p in modele.parameters() if p.requires_grad]
    reference = None
    if methode == "dpo":
        reference = charger(torch, base)
        reference.eval().requires_grad_(False)
    opt = torch.optim.AdamW(params, lr=lr)

    if methode == "dpo":
        lots_donnees = [(encoder(tok, e["chosen"], longueur), encoder(tok, e["rejected"], longueur)) for e in exemples]
    else:
        lots_donnees = [encoder(tok, e["conversations"], longueur) for e in exemples]
    par_passe = (len(lots_donnees) + lot - 1) // lot
    if not passes:
        # LoRA à 5e-4 : 18 pas n'apprennent rien, 130 pas apprennent (fiche E04) ; on vise PAS_VISES pas
        passes = max(3, min(40, math.ceil(PAS_VISES[methode] / par_passe)))
    passes = int(passes)
    total = passes * par_passe
    tr.dire(type="etape", etape="entrainement", message="Entraînement", total=total, exemples=len(lots_donnees),
            parametres_entraines=sum(p.numel() for p in params))
    debut, pas = time.time(), 0
    modele.train()
    for passe in range(passes):
        ordre = list(range(len(lots_donnees)))
        random.shuffle(ordre)
        for i in range(0, len(ordre), lot):
            if tr.annule():
                raise Annule()
            choisis = [lots_donnees[k] for k in ordre[i:i + lot]]
            pas += 1
            taux = lr * (0.1 + 0.45 * (1 + math.cos(math.pi * pas / total)))   # cosinus, comme get_lr de MiniMind
            for g in opt.param_groups:
                g["lr"] = taux
            if methode == "dpo":
                x = torch.tensor([c[0][0] for c in choisis] + [c[1][0] for c in choisis])
                m = torch.tensor([c[0][1] for c in choisis] + [c[1][1] for c in choisis])
                entree, sortie, masque = x[:, :-1], x[:, 1:], (m[:, 1:] != -100).float()

                def logp(mod):
                    lp = F.log_softmax(mod(entree).logits, dim=2)
                    return (torch.gather(lp, 2, sortie.unsqueeze(2)).squeeze(-1) * masque).sum(1)
                with torch.no_grad():
                    ref = logp(reference)
                pol = logp(modele)
                n = len(choisis)
                logits = (pol[:n] - pol[n:]) - (ref[:n] - ref[n:])
                perte = -F.logsigmoid(0.1 * logits).mean()
            else:
                x = torch.tensor([c[0] for c in choisis])
                y = torch.tensor([c[1] for c in choisis])
                res = modele(x, labels=y)
                perte = res.loss + (res.aux_loss if res.aux_loss is not None else 0)
            opt.zero_grad(set_to_none=True)
            perte.backward()
            torch.nn.utils.clip_grad_norm_(params, 1.0)
            opt.step()
            ecoule = time.time() - debut
            tr.dire(type="perte", pas=pas, total=total, passe=passe + 1, perte=round(perte.item(), 4),
                    lr=taux, ecoule_s=round(ecoule, 1), reste_s=round(ecoule / pas * (total - pas), 1))

    tr.dire(type="etape", etape="apres", message="Réponses du modèle entraîné")
    apres = repondre(torch, modele, tok, essai_q + TEMOINS)
    essai = []
    for q, a, b in zip(essai_q + TEMOINS, avant, apres):
        cible = attendu.get(q)
        essai.append({"question": q, "avant": a, "apres": b, "attendu": cible, "temoin": q in TEMOINS,
                      "proximite_avant": proximite(a, cible) if cible else None,
                      "proximite_apres": proximite(b, cible) if cible else proximite(a, b)})
    comparaison = None
    if d.get("ancien"):
        # version servie jusqu'ici : mêmes questions, même mesure ; EdgesLab ne la remplace que si la nouvelle fait mieux
        tr.dire(type="etape", etape="comparaison", message="Réponses de la version servie")
        ancien = charger_version(torch, base, RACINE / "travaux" / d["ancien"]["dossier"], d["ancien"])
        if ancien is not None:
            rep_anc = repondre(torch, ancien, tok, essai_q)
            del ancien
            for x, r in zip(essai, rep_anc):
                x["ancien"] = r
                x["proximite_ancien"] = proximite(r, x["attendu"])
            n = max(1, len(essai_q))
            comparaison = {"ancien": round(sum(x["proximite_ancien"] for x in essai[:len(essai_q)]) / n, 3),
                           "nouveau": round(sum(x["proximite_apres"] for x in essai[:len(essai_q)]) / n, 3),
                           "questions": len(essai_q), "modele": d["ancien"].get("modele")}

    # poids complets (LoRA fusionné dans le modèle) pour l'export
    tr.dire(type="etape", etape="export", message="Export GGUF")
    poids = tr.dossier / "poids_768.pth"
    if methode == "lora":
        save_lora(modele, str(tr.dossier / "lora_768.pth"))
        etat = {}
        for nom, mod in modele.named_modules():
            if hasattr(mod, "lora"):
                delta = (mod.lora.B.weight.data.float() @ mod.lora.A.weight.data.float()) * mod.lora.scaling.float()
                etat[f"{nom}.weight"] = (mod.weight.data.float() + delta).half()
        for k, v in modele.state_dict().items():
            if ".lora." not in k and k not in etat:
                etat[k] = v.half()
    else:
        etat = {k: v.half() for k, v in modele.state_dict().items()}
    torch.save(etat, poids)
    del modele, reference
    gguf = exporter(tr, poids)
    # gardé pour comparer plus tard cette version à la suivante : le LoRA (2 Mo) suffit, sinon les poids (130 Mo)
    if methode == "lora":
        poids.unlink(missing_ok=True)
    else:
        poids.replace(tr.dossier / "version_768.pth")
    return {"essai": essai, "gguf": gguf.name, "taille_octets": gguf.stat().st_size, "methode": methode,
            "passes": passes, "lr": lr, "rang": rang, "exemples": len(lots_donnees), "comparaison": comparaison,
            "duree_s": round(time.time() - debut, 1)}


def charger_version(torch, base, dossier, infos):
    """Une version déjà entraînée : modèle de base + son LoRA, ou ses poids complets. None si ses fichiers ont disparu."""
    from model.model_lora import apply_lora, load_lora
    if (dossier / "lora_768.pth").exists():
        m = charger(torch, base)
        apply_lora(m, rank=int(infos.get("rang") or 16))
        load_lora(m, str(dossier / "lora_768.pth"))
        return m
    if (dossier / "version_768.pth").exists():
        return charger(torch, dossier / "version_768.pth")
    return None


def exporter(tr, poids):
    """Poids MiniMind -> transformers (Qwen3, script de MiniMind) -> GGUF Q8_0 (convert_hf_to_gguf de llama.cpp, avec
    le pré-découpage « qwen2 » du GGUF officiel de MiniMind)."""
    hf = tr.dossier / "hf"
    code = f"""
import sys, os
os.chdir({str(MINIMIND / 'scripts')!r}); sys.path.insert(0, '..')
import scripts.convert_model as cm
from model.model_minimind import MiniMindConfig
cm.lm_config = MiniMindConfig(hidden_size={TAILLE}, num_hidden_layers={COUCHES}, max_seq_len=8192, use_moe=False)
cm.convert_torch2transformers({str(poids)!r}, {str(hf)!r})
"""
    subprocess.run([sys.executable, "-c", code], check=True, capture_output=True, text=True)
    sortie = tr.dossier / "modele.gguf"
    conv = f"""
import sys, runpy
sys.path.insert(0, {str(CONVERSION)!r})
try:
    import conversion.base as base
    classes = [getattr(base, n) for n in dir(base)]
except ImportError:
    base = None
    classes = []
if not classes:
    sys.argv = ['x']
    import convert_hf_to_gguf as base
    classes = [getattr(base, n) for n in dir(base)]
for c in classes:
    if isinstance(c, type) and hasattr(c, 'get_vocab_base_pre'):
        c.get_vocab_base_pre = lambda self, tokenizer: 'qwen2'
sys.argv = ['convert_hf_to_gguf.py', {str(hf)!r}, '--outtype', 'q8_0', '--outfile', {str(sortie)!r}]
runpy.run_path({str(CONVERSION / 'convert_hf_to_gguf.py')!r}, run_name='__main__')
"""
    r = subprocess.run([sys.executable, "-c", conv], capture_output=True, text=True)
    if r.returncode != 0 or not sortie.exists():
        raise RuntimeError("conversion GGUF : " + (r.stderr or r.stdout).strip().splitlines()[-1][:300])
    shutil.rmtree(hf, ignore_errors=True)
    return sortie


def traiter(dossier, occupe):
    tr = Travail(dossier)
    occupe["id"] = dossier.name
    tr.dire(type="etape", etape="depart", message="Démarrage de l'atelier")
    try:
        resultat = entrainer(tr)
        (dossier / "resultat.json").write_text(json.dumps(resultat, ensure_ascii=False))
        tr.dire(type="fin", resultat=resultat)
    except Annule:
        tr.dire(type="annule")
    except Exception as e:  # noqa: BLE001 - l'erreur est rapportée à EdgesLab
        traceback.print_exc()
        tr.dire(type="erreur", message=str(e)[:500] or type(e).__name__)
    finally:
        occupe["id"] = None
        (dossier / "fini").write_text("1")


def main():
    sys.path.insert(0, str(MINIMIND))
    (RACINE / "travaux").mkdir(parents=True, exist_ok=True)
    occupe = {"id": None}
    threading.Thread(target=battre, args=(occupe,), daemon=True).start()
    print("atelier prêt", flush=True)
    while True:
        for dossier in sorted((RACINE / "travaux").iterdir(), key=lambda p: p.stat().st_mtime):
            if (dossier / "demande.json").exists() and not (dossier / "pris").exists():
                (dossier / "pris").write_text("1")
                traiter(dossier, occupe)
        time.sleep(2)


if __name__ == "__main__":
    main()
