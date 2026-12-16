"""Traduction de la description d'un modèle (README Hugging Face, en anglais) dans la langue de l'interface. Faite par
le service de traduction de Google (sans clé), bloc par bloc : le Markdown, les adresses et le code ne passent pas par la
traduction. Gardée en mémoire : un modèle n'est traduit qu'une fois."""
import asyncio
import re

import httpx

_CACHE = {}
# Termes techniques gardés en anglais (le traducteur ferait « jetons », « réseaux Delta fermés », « attention groupée »...)
TERMES = [
    r"Linear Attention Heads?", r"Gated Delta ?Net(?:works?)?", r"Gated Attention", r"Grouped[- ]Query Attention", r"Multi[- ]head Latent Attention",
    r"(?:Sparse )?Mixture[- ]of[- ]Experts", r"Sliding[- ]Window(?: Attention)?", r"(?:Linear|Full|Global|Local) Attention",
    r"Attention Heads?", r"Head Dimension", r"Hidden (?:Dimension|Size|Layout)", r"Intermediate Dimension",
    r"Feed[- ]Forward Network", r"Rotary Position Embedding(?: Dimension)?", r"Token Embedding", r"LM Output",
    r"Multi[- ]Token Prediction", r"Reinforcement Learning", r"Vision[- ]Language(?: Model)?", r"Vision Encoder",
    r"Causal Language Model", r"Pre-?training", r"Post-?training", r"Fine-?tun\w*", r"Quantiz\w*", r"KV[- ]?cache",
    r"Context Length", r"thinking mode", r"tool[- ]call\w*", r"function[- ]call\w*", r"benchmarks?", r"prefill",
    r"decoding", r"inference", r"embeddings?", r"tokens?", r"tokenizer", r"checkpoints?", r"weights", r"layers?",
    r"experts?", r"MoE", r"RL", r"MTP", r"SFT", r"RLHF", r"DPO", r"GQA", r"MLA", r"SWA", r"RoPE", r"FFN", r"SSM",
]
_TERMES = re.compile(r"\b(?:" + "|".join(TERMES) + r")\b", re.IGNORECASE)
_URL = "https://translate.googleapis.com/translate_a/single"


async def _bloc(client, texte, langue):
    # adresses, code et balises protégés par des jetons que le traducteur laisse tels quels
    gardes = []

    def garder(m):
        gardes.append(m.group(0))
        return f"⟦{len(gardes) - 1}⟧"
    masque = re.sub(r"`[^`]+`|\]\([^)]+\)|https?://\S+|\*\*|<[^>]+>|^(?:#{1,6} |[-*] |> ?|\d+\. )", garder, texte, flags=re.MULTILINE)
    masque = _TERMES.sub(garder, masque)
    if not re.search(r"[A-Za-z]{3}", masque):
        return texte
    r = await client.get(_URL, params={"client": "gtx", "sl": "auto", "tl": langue, "dt": "t", "q": masque})
    r.raise_for_status()
    sortie = "".join(x[0] for x in r.json()[0] if x and x[0])
    sortie = re.sub(r"⟦\s*(\d+)\s*⟧", lambda m: gardes[int(m.group(1))] if int(m.group(1)) < len(gardes) else "", sortie)
    return sortie


async def traduire(texte, langue):
    """Texte Markdown -> même texte dans `langue`. Les blocs de code, les tableaux et les lignes d'image restent tels
    quels. Les paragraphes voisins partent ensemble (jusqu'à ~3 500 caractères par requête) : 5 à 10 requêtes en
    parallèle pour une description entière, au lieu d'une par paragraphe."""
    cle = (hash(texte), langue)
    if cle in _CACHE:
        return _CACHE[cle]
    blocs = re.split(r"\n{2,}", texte)
    morceaux, courant, dans_code = [], [], False      # morceaux : (à traduire ?, texte)
    for b in blocs:
        fixe = dans_code or "```" in b or b.lstrip().startswith(("|", "![")) or not b.strip()
        if b.count("```") % 2:
            dans_code = not dans_code
        if fixe or sum(len(x) for x in courant) + len(b) > 3500:
            if courant:
                morceaux.append((True, "\n\n".join(courant)))
                courant = []
        if fixe:
            morceaux.append((False, b))
        else:
            courant.append(b)
    if courant:
        morceaux.append((True, "\n\n".join(courant)))
    async with httpx.AsyncClient(timeout=20) as client:
        verrou = asyncio.Semaphore(10)

        async def un(a_traduire, m):
            if not a_traduire:
                return m
            async with verrou:
                try:
                    return await _bloc(client, m, langue)
                except (httpx.HTTPError, ValueError, IndexError, TypeError):
                    return m
        sortie = "\n\n".join(await asyncio.gather(*(un(t, m) for t, m in morceaux)))
    if len(_CACHE) > 200:
        _CACHE.pop(next(iter(_CACHE)))
    _CACHE[cle] = sortie
    return sortie
