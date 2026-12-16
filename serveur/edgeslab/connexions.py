# Connexions : machines du réseau (ou joignables par Internet) qui font déjà tourner leur propre moteur d'inférence
# (llama.cpp server, Ollama, LM Studio, vLLM...). EdgesLab ne les pilote pas : il les interroge au format OpenAI,
# reconnaît le moteur, liste les modèles, envoie les discussions et mesure chaque requête (vitesse, TTFT, anatomie).
# Rien n'est ouvert sur le PC : c'est toujours lui qui appelle.
import asyncio
import ipaddress
import json
import re
import socket
import statistics
import time
import uuid
from urllib.parse import urlparse

import httpx
from fastapi import HTTPException

from .appareils import ErreurAppareil

PORTS = (8080, 11434, 1234, 8000, 5000)          # llama.cpp, Ollama, LM Studio, vLLM, divers
PERIODES = {"24h": 86400, "7j": 7 * 86400, "30j": 30 * 86400}
TRANCHES_TTFT = (0.5, 1.0, 2.0)                  # < 0,5 s · 0,5 à 1 s · 1 à 2 s · > 2 s

# famille du modèle -> éditeur sur Hugging Face (logo du modèle dans l'interface)
EDITEURS = [(r"qwen|qwq", "Qwen"), (r"gemma", "google"), (r"llama", "meta-llama"), (r"mi[sx]tral|ministral|devstral|magistral", "mistralai"),
            (r"phi", "microsoft"), (r"granite", "ibm-granite"), (r"lfm", "LiquidAI"), (r"smol", "HuggingFaceTB"),
            (r"deepseek", "deepseek-ai"), (r"gpt-oss", "openai"), (r"glm", "zai-org"), (r"kimi", "moonshotai"),
            (r"nomic", "nomic-ai"), (r"whisper", "openai"), (r"olmo", "allenai"), (r"command|aya", "CohereLabs")]
QUANT = re.compile(r"(?i)\b(UD-)?(IQ\d_[A-Z]+|Q\d_K_[SML]|Q\d_K|Q\d_[01]|BF16|F16|F32|MXFP4)\b")


def _base(adresse):
    """« 192.168.1.30 », « pc.local:8080 » ou une URL -> (schéma, hôte, port ou None)."""
    a = adresse.strip()
    if not re.match(r"^[a-z]+://", a):
        a = "http://" + a
    u = urlparse(a)
    if not u.hostname:
        raise ErreurAppareil("adresse invalide", "invalide")
    return u.scheme or "http", u.hostname, u.port


def editeur(nom):
    n = nom.lower()
    if "/" in nom and not nom.startswith(("hf.co/", "huggingface.co/")):
        return nom.split("/")[0]
    return next((e for motif, e in EDITEURS if re.search(motif, n)), None)


def _modele(id_, quant=None, taille=None, contexte=None, params=None, famille=None):
    propre = re.sub(r"(?i)\.gguf$", "", id_.split("/")[-1])
    q = quant or (m.group(0) if (m := QUANT.search(id_)) else None)
    nom = re.sub(r"(?i)[-_.:]?(UD-)?(IQ\d_[A-Z]+|Q\d_K_[SML]|Q\d_K|Q\d_[01]|BF16|F16|F32|MXFP4)$", "", propre).replace("-GGUF", "")
    return {"id": id_, "nom": nom or propre, "quant": q, "taille": taille, "contexte": contexte, "params": params,
            "famille": famille, "editeur": editeur(nom or id_)}


class Connexions:
    def __init__(self, stockage, taches):
        self.stockage = stockage
        self.taches = taches
        self.http = httpx.AsyncClient(timeout=httpx.Timeout(6, read=600), follow_redirects=True)
        self.en_cours = {}       # connexion -> requêtes envoyées par EdgesLab en ce moment

    async def fermer(self):
        await self.http.aclose()

    # --- détection ---------------------------------------------------------------------
    async def _json(self, url, cle=None, delai=2.5):
        try:
            r = await self.http.get(url, headers={"Authorization": f"Bearer {cle}"} if cle else None, timeout=delai)
        except (httpx.HTTPError, OSError):
            return None, None
        try:
            return r.status_code, r.json()
        except ValueError:
            return r.status_code, None

    async def _sonder_base(self, base, cle=None):
        """Ce qui tourne à cette adresse exacte, ou None."""
        t0 = time.perf_counter()
        code, v = await self._json(f"{base}/api/version", cle)
        c_t, tags = (await self._json(f"{base}/api/tags", cle)) if code == 200 and isinstance(v, dict) and "version" in v else (None, None)
        if c_t == 200 and isinstance(tags, dict) and isinstance(tags.get("models"), list):     # pas Open WebUI, qui a aussi /api/version
            latence = time.perf_counter() - t0
            modeles = [_modele(m["name"], (m.get("details") or {}).get("quantization_level"), m.get("size"), None,
                               (m.get("details") or {}).get("parameter_size"), (m.get("details") or {}).get("family"))
                       for m in (tags or {}).get("models", [])]
            _, ps = await self._json(f"{base}/api/ps", cle)
            gpu = any((m.get("size_vram") or 0) > 0 for m in (ps or {}).get("models", []))
            return {"url": base, "type": "ollama", "moteur": "Ollama", "version": v["version"], "modeles": modeles,
                    "latence_ms": round(latence * 1000, 1), "cle_requise": False, "acceleration": "GPU" if gpu else None}
        t0 = time.perf_counter()
        code, lst = await self._json(f"{base}/v1/models", cle)
        latence = time.perf_counter() - t0
        if code in (401, 403):
            return {"url": base, "type": "openai", "moteur": "OpenAI compatible", "version": None, "modeles": [],
                    "latence_ms": round(latence * 1000, 1), "cle_requise": True, "acceleration": None}
        if code != 200 or not isinstance(lst, dict) or not isinstance(lst.get("data"), list):
            return None
        infos = {"url": base, "type": "openai", "moteur": "OpenAI compatible", "version": None,
                 "latence_ms": round(latence * 1000, 1), "cle_requise": False, "acceleration": None,
                 "modeles": [_modele(m.get("id", "?"), None, (m.get("meta") or {}).get("size"), (m.get("meta") or {}).get("n_ctx_train"),
                                     (m.get("meta") or {}).get("n_params")) for m in lst["data"]]}
        c_lm, lm = await self._json(f"{base}/api/v0/models", cle)
        if c_lm == 200 and isinstance(lm, dict) and isinstance(lm.get("data"), list):
            infos["moteur"] = "LM Studio"
            par_id = {m.get("id"): m for m in lm["data"]}
            infos["modeles"] = [_modele(m["id"], par_id.get(m["id"], {}).get("quantization"), None,
                                        par_id.get(m["id"], {}).get("max_context_length"), None, par_id.get(m["id"], {}).get("arch"))
                                for m in infos["modeles"]]
            return infos
        c_p, props = await self._json(f"{base}/props", cle)
        if c_p == 200 and isinstance(props, dict) and ("default_generation_settings" in props or "model_path" in props):
            infos["moteur"] = "llama.cpp"
            b = props.get("build_info") or ""
            infos["version"] = (re.search(r"b\d{3,5}", b) or [None])[0] or (b[:20] or None)
            n_ctx = (props.get("default_generation_settings") or {}).get("n_ctx")
            for m in infos["modeles"]:
                m["contexte"] = m.get("contexte") or n_ctx
            return infos
        c_v, ver = await self._json(f"{base}/version", cle)
        if c_v == 200 and isinstance(ver, dict) and ver.get("version"):
            infos["moteur"], infos["version"] = "vLLM", ver["version"]
        return infos

    async def sonder(self, adresse, cle=None):
        """Adresse tapée par l'utilisateur -> ce qui y tourne. Sans port, les ports habituels sont essayés."""
        schema, hote, port = _base(adresse)
        ports = [port] if port else list(PORTS)
        res = await asyncio.gather(*(self._sonder_base(f"{schema}://{hote}:{p}", cle) for p in ports))
        trouve = next((r for r in res if r), None)
        if not trouve:
            raise ErreurAppareil(f"aucun moteur d'inférence ne répond sur {hote}"
                                 + (f":{port}" if port else f" (ports {', '.join(map(str, PORTS))})"), "introuvable")
        trouve["hote"] = hote
        try:
            trouve["nom_machine"] = (await asyncio.get_running_loop().run_in_executor(None, socket.gethostbyaddr, hote))[0]
        except (OSError, socket.herror):
            trouve["nom_machine"] = None
        return trouve

    async def scanner(self):
        """Machines du réseau local qui font tourner un moteur : chaque adresse du /24 du PC, ports habituels."""
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
            s.close()
        except OSError:
            return []
        reseau = ipaddress.ip_network(f"{ip}/24", strict=False)
        limite = asyncio.Semaphore(256)

        async def ouvert(h, p):
            async with limite:
                try:
                    _, w = await asyncio.wait_for(asyncio.open_connection(str(h), p), 0.4)
                    w.close()
                    return (str(h), p)
                except (OSError, asyncio.TimeoutError):
                    return None

        hotes = ["127.0.0.1", *map(str, reseau.hosts())]          # ce PC aussi (un moteur qui n'écoute que sur lui-même)
        ouverts = [x for x in await asyncio.gather(*(ouvert(h, p) for h in hotes for p in PORTS)) if x]
        deja = {c["url"] for c in self.stockage.connexions()}
        res = await asyncio.gather(*(self._sonder_base(f"http://{h}:{p}") for h, p in ouverts))
        trouves = []
        for (h, p), r in zip(ouverts, res):
            if not r:
                continue
            try:
                r["nom_machine"] = (await asyncio.get_running_loop().run_in_executor(None, socket.gethostbyaddr, h))[0]
            except (OSError, socket.herror):
                r["nom_machine"] = None
            r["hote"], r["ce_pc"], r["deja"] = h, h in (ip, "127.0.0.1"), r["url"] in deja
            trouves.append(r)
        return trouves

    # --- gestion -----------------------------------------------------------------------
    def liste(self):
        return [self._public(c) for c in self.stockage.connexions()]

    def _public(self, c):
        rq = self.stockage.requetes_connexion(c["id"], time.time() - 86400, 200)
        vit = [r["ecriture"] for r in reversed(rq) if r.get("ecriture")]
        return {**{k: v for k, v in c.items() if k != "cle"}, "a_cle": bool(c.get("cle")),
                "ecriture": statistics.median(vit) if vit else None, "serie": vit[-12:], "en_cours": self.en_cours.get(c["id"], 0)}

    async def ajouter(self, adresse, nom=None, cle=None, genre="pc"):
        infos = await self.sonder(adresse, cle)
        if infos["cle_requise"] and not cle:
            raise ErreurAppareil("ce serveur demande une clé API", "cle")
        id_ = uuid.uuid4().hex[:10]
        self.stockage.ajouter_connexion(id=id_, nom=(nom or infos.get("nom_machine") or infos["hote"]).split(".")[0][:40],
                                        url=infos["url"], type=infos["type"], cle=cle, genre=genre if genre in
                                        ("pc", "portable", "jetson", "raspberry", "pro") else "pc", infos=infos, vu=time.time())
        return self._public(self.stockage.connexion(id_))

    def _connexion(self, id_):
        c = self.stockage.connexion(id_)
        if not c:
            raise ErreurAppareil("connexion introuvable", "introuvable")
        return c

    async def verifier(self, id_):
        c = self._connexion(id_)
        infos = await self._sonder_base(c["url"], c.get("cle"))
        if infos:
            self.stockage.modifier_connexion(id_, infos={**(c.get("infos") or {}), **infos, "hors_ligne": False}, vu=time.time())
        else:
            self.stockage.modifier_connexion(id_, infos={**(c.get("infos") or {}), "hors_ligne": True})
        return self._public(self.stockage.connexion(id_))

    def modifier(self, id_, champs):
        self._connexion(id_)
        ok = {k: champs[k] for k in ("nom", "actif", "masques", "genre", "cle") if k in champs}
        if "actif" in ok:
            ok["actif"] = 1 if ok["actif"] else 0
        self.stockage.modifier_connexion(id_, **ok)
        return self._public(self.stockage.connexion(id_))

    def modeles_visibles(self):
        """Modèles des connexions actives, pour Mes modèles et le choix du modèle d'une discussion."""
        out = []
        for c in self.stockage.connexions():
            if not c["actif"]:
                continue
            masques = set(c.get("masques") or [])
            for m in (c.get("infos") or {}).get("modeles", []):
                if m["id"] not in masques:
                    out.append({**m, "connexion": c["id"], "connexion_nom": c["nom"], "genre": c["genre"],
                                "hors_ligne": bool((c.get("infos") or {}).get("hors_ligne"))})
        return out

    # --- en cours d'exécution -----------------------------------------------------------
    async def direct(self, id_):
        """Ce que la machine fait tourner en ce moment (si son moteur le dit) et la dernière mesure d'EdgesLab."""
        c = self._connexion(id_)
        base, cle = c["url"], c.get("cle")
        out = {"modele": None}
        if c["type"] == "ollama":
            _, ps = await self._json(f"{base}/api/ps", cle)
            m = ((ps or {}).get("models") or [None])[0]
            if m:
                out.update(modele=_modele(m["name"], (m.get("details") or {}).get("quantization_level"), m.get("size")),
                           contexte=m.get("context_length"), memoire=m.get("size"), vram=m.get("size_vram"))
        else:
            _, props = await self._json(f"{base}/props", cle)
            code, slots = await self._json(f"{base}/slots", cle)
            if isinstance(props, dict) and props.get("model_path"):
                out["modele"] = _modele(props["model_path"].split("/")[-1])
                out["contexte"] = (props.get("default_generation_settings") or {}).get("n_ctx")
                out["slots_total"] = props.get("total_slots")
            if code == 200 and isinstance(slots, list):
                out["slots_total"] = len(slots)
                out["slots_occupes"] = sum(1 for s in slots if s.get("is_processing"))
            if not out["modele"] and (c.get("infos") or {}).get("modeles") and (c.get("infos") or {}).get("moteur") != "LM Studio":
                out["modele"] = c["infos"]["modeles"][0]
        derniere = next(iter(self.stockage.requetes_connexion(id_, 0, 1)), None)
        out["derniere"] = derniere
        return out

    # --- mesures -----------------------------------------------------------------------
    def stats(self, id_, periode="7j"):
        self._connexion(id_)
        duree = PERIODES.get(periode, PERIODES["7j"])
        maintenant = time.time()
        rq = [r for r in self.stockage.requetes_connexion(id_, maintenant - duree) if not r.get("erreur")]
        n_seaux = 24 if periode == "24h" else 28 if periode == "7j" else 30
        seaux = [[] for _ in range(n_seaux)]
        for r in rq:
            i = min(n_seaux - 1, int((r["cree"] - (maintenant - duree)) / duree * n_seaux))
            seaux[i].append(r)
        serie = [{"debut": maintenant - duree + i * duree / n_seaux,
                  "ecriture": statistics.median([r["ecriture"] for r in s if r.get("ecriture")]) if any(r.get("ecriture") for r in s) else None,
                  "ttft": statistics.median([r["ttft"] for r in s if r.get("ttft")]) if any(r.get("ttft") for r in s) else None,
                  "n": len(s)} for i, s in enumerate(seaux)]
        ttft = [r["ttft"] for r in rq if r.get("ttft") is not None]
        tr = [0, 0, 0, 0]
        for t in ttft:
            tr[sum(t >= b for b in TRANCHES_TTFT)] += 1
        moy = lambda k: statistics.fmean([r[k] for r in rq if r.get(k) is not None]) if any(r.get(k) is not None for r in rq) else None
        anat = {k: moy(k) for k in ("reseau", "attente", "prefill", "generation")}
        ecr = [r["ecriture"] for r in rq if r.get("ecriture")]
        return {"n": len(rq), "serie": serie, "ecriture_mediane": statistics.median(ecr) if ecr else None,
                "ttft_mediane": statistics.median(ttft) if ttft else None,
                "ttft_tranches": [round(100 * x / len(ttft)) if ttft else 0 for x in tr],
                "anatomie": anat, "total_moyen": sum(v for v in anat.values() if v) or None,
                "recentes": self.stockage.requetes_connexion(id_, 0, 30)}

    # --- génération --------------------------------------------------------------------
    async def generer(self, id_, modele, messages, morceau, origine="discussion", reglages=None):
        """Envoie la conversation au format OpenAI (streaming), mesure la requête et l'enregistre."""
        c = self._connexion(id_)
        if not c["actif"]:
            raise ErreurAppareil("connexion désactivée", "hors_ligne")
        reglages = reglages or {}
        reseau = ((c.get("infos") or {}).get("latence_ms") or 0) / 1000
        corps = {"model": modele, "messages": messages, "stream": True, "stream_options": {"include_usage": True},
                 "temperature": reglages.get("temperature", 0.7), "max_tokens": reglages.get("max_tokens", 1024)}
        entetes = {"Authorization": f"Bearer {c['cle']}"} if c.get("cle") else {}
        texte, pense, usage, timings = [], [], {}, {}
        n_morceaux = 0
        t0 = time.perf_counter()
        premier = None
        self.en_cours[id_] = self.en_cours.get(id_, 0) + 1
        try:
            async with self.http.stream("POST", f"{c['url']}/v1/chat/completions", json=corps, headers=entetes) as r:
                if r.status_code >= 400:
                    detail = (await r.aread()).decode(errors="replace")[:300]
                    raise ErreurAppareil(f"{c['nom']} a répondu {r.status_code} : {detail}", "moteur")
                async for ligne in r.aiter_lines():
                    if not ligne.startswith("data:"):
                        continue
                    donnee = ligne[5:].strip()
                    if donnee == "[DONE]":
                        break
                    try:
                        j = json.loads(donnee)
                    except ValueError:
                        continue
                    usage = j.get("usage") or usage
                    timings = j.get("timings") or timings
                    for ch in j.get("choices") or []:
                        d = ch.get("delta") or {}
                        m, p = d.get("content") or "", d.get("reasoning_content") or d.get("reasoning") or ""
                        if m or p:
                            if premier is None:
                                premier = time.perf_counter()
                            n_morceaux += 1
                            texte.append(m)
                            pense.append(p)
                            await morceau(m, p)
        except httpx.HTTPError as e:
            self.stockage.ajouter_requete_connexion(connexion=id_, modele=modele, origine=origine, erreur=str(e)[:200])
            raise ErreurAppareil(f"{c['nom']} ne répond plus : {e}", "hors_ligne") from e
        finally:
            self.en_cours[id_] = max(0, self.en_cours.get(id_, 1) - 1)
        fin = time.perf_counter()
        ttft = (premier - t0) if premier else None
        n_gen = usage.get("completion_tokens") or timings.get("predicted_n") or n_morceaux
        n_prompt = usage.get("prompt_tokens") or timings.get("prompt_n")
        prefill = (timings.get("prompt_ms") or 0) / 1000 or (max(0.0, ttft - reseau) if ttft else None)
        generation = (timings.get("predicted_ms") or 0) / 1000 or ((fin - premier) if premier else None)
        ecriture = timings.get("predicted_per_second") or ((n_gen - 1) / generation if generation and n_gen > 1 else None)
        attente = max(0.0, (ttft or 0) - reseau - (prefill or 0)) if ttft else None
        self.stockage.ajouter_requete_connexion(connexion=id_, modele=modele, origine=origine, n_prompt=n_prompt, n_gen=n_gen,
                                                ttft=ttft, ecriture=ecriture, reseau=reseau, attente=attente, prefill=prefill,
                                                generation=generation)
        mesures = {"ttft_s": ttft, "ecriture_tokens_s": ecriture, "n_gen": n_gen, "n_prompt": n_prompt,
                   "prefill_tokens_s": timings.get("prompt_per_second") or (n_prompt / prefill if n_prompt and prefill else None),
                   "duree_s": fin - t0, "appareil": {"id": f"cnx:{id_}", "nom": c["nom"]}}
        return {"texte": "".join(texte), "raisonnement": "".join(pense), "mesures": mesures}

    def telecharger(self, id_, depot, format_=None):
        """Fait télécharger un GGUF de Hugging Face par le moteur distant lui-même (Ollama : hf.co/<dépôt>:<quant> ;
        LM Studio : /api/v1/models/download). llama.cpp et vLLM servent le modèle reçu au lancement : impossible."""
        c = self._connexion(id_)
        moteur = (c.get("infos") or {}).get("moteur")
        if moteur not in ("Ollama", "LM Studio"):
            raise HTTPException(400, f"{moteur} ne sait pas télécharger de modèle : seuls Ollama et LM Studio le permettent.")
        base, entetes = c["url"], ({"Authorization": f"Bearer {c['cle']}"} if c.get("cle") else {})
        nom = f"hf.co/{depot}:{format_}" if format_ else f"hf.co/{depot}"

        async def travail(ctx):
            await ctx.progression(0.0, {"etape": "demande", "cible": c["nom"]}, force=True)
            if moteur == "Ollama":
                async with self.http.stream("POST", f"{base}/api/pull", json={"model": nom, "stream": True}, headers=entetes, timeout=None) as r:
                    async for ligne in r.aiter_lines():
                        if not ligne.strip():
                            continue
                        e = json.loads(ligne)
                        if e.get("error"):
                            raise RuntimeError(e["error"])
                        if e.get("total"):
                            await ctx.progression(e.get("completed", 0) / e["total"], {"octets": e.get("completed", 0), "total": e["total"], "etape": e.get("status")})
            else:
                r = await self.http.post(f"{base}/api/v1/models/download", json={"model": f"https://huggingface.co/{depot}", "quantization": format_}, headers=entetes)
                r.raise_for_status()
            await self.verifier(id_)
            return {"modele": nom, "connexion": id_}

        return self.taches.lancer("telechargement", travail, appareil=f"cnx:{id_}", modele=nom,
                                  parametres={"depot": depot, "format": format_, "connexion": id_})

    def benchmark(self, id_, modele, repetitions=3):
        """Mesure une machine API comme un edge : un prompt court (écriture) et un prompt long (~1000 tokens, lecture),
        plusieurs fois chacun. Un identifiant unique en tête de chaque prompt empêche le moteur de réutiliser son cache."""
        c = self._connexion(id_)
        repetitions = max(1, min(10, int(repetitions or 3)))
        paragraphe = ("Edge devices run language models close to the data. Memory bandwidth, quantization and the KV cache "
                      "decide how fast tokens are read and written. ")
        prompts = {"court": "Explain in five sentences why the sky is blue.",
                   "long": paragraphe * 34 + "\nSummarize the text above in three sentences."}

        async def travail(ctx):
            essais = []
            total = 2 * repetitions
            for type_, texte in prompts.items():
                for i in range(repetitions):
                    await ctx.progression(len(essais) / total, {"etape": type_, "essai": i + 1, "repetitions": repetitions, "essais": essais}, force=True)
                    nonce = f"[run {uuid.uuid4().hex[:8]}] "

                    async def rien(_m, _p):
                        pass
                    r = await self.generer(id_, modele, [{"role": "user", "content": nonce + texte}], rien, origine="benchmark",
                                           reglages={"temperature": 0, "max_tokens": 128})
                    m = r["mesures"]
                    essais.append({"type": type_, "ttft": m["ttft_s"], "lecture": m["prefill_tokens_s"], "ecriture": m["ecriture_tokens_s"],
                                   "n_prompt": m["n_prompt"], "n_gen": m["n_gen"], "duree": m["duree_s"]})
            med = lambda t, k: (statistics.median(v) if (v := [e[k] for e in essais if e["type"] == t and e[k]]) else None)
            resume = {t: {k: med(t, k) for k in ("ttft", "lecture", "ecriture", "n_prompt")} for t in prompts}
            return {"connexion": id_, "nom": c["nom"], "moteur": (c.get("infos") or {}).get("moteur"), "modele": modele,
                    "repetitions": repetitions, "essais": essais, "resume": resume}

        return self.taches.lancer("benchmark_cnx", travail, appareil=f"cnx:{id_}", modele=modele,
                                  parametres={"connexion": id_, "repetitions": repetitions})

    def lancer_reponse(self, discussion_id, contenu, relancer=False):
        d = self.stockage.discussion(discussion_id)
        if not d:
            raise ErreurAppareil("discussion introuvable", "introuvable")
        id_cnx = d["appareil"].split(":", 1)[1]
        self._connexion(id_cnx)
        dernier = (d.get("messages") or [None])[-1]
        if relancer and dernier and dernier["role"] == "assistant":
            self.stockage.supprimer_message(dernier["id"])
            d = self.stockage.discussion(discussion_id)
            dernier = (d.get("messages") or [None])[-1]
        if relancer:
            if not dernier or dernier["role"] != "user":
                raise ErreurAppareil("aucun message sans réponse à relancer", "introuvable")
        else:
            self.stockage.ajouter_message(discussion_id, "user", contenu)
        if not d["titre"]:
            self.stockage.modifier_discussion(discussion_id, titre=(contenu or "").strip().splitlines()[0][:60] if contenu else "")

        async def travail(ctx):
            historique = self.stockage.discussion(discussion_id)["messages"]
            messages = [{"role": m["role"], "content": m["contenu"]} for m in historique if m["role"] in ("user", "assistant")]
            await ctx.evenement({"type": "etape", "etape": "generation"})
            ecrit = ["", ""]

            async def morceau(m, p):
                ecrit[0] += m
                ecrit[1] += p
                await ctx.evenement({"type": "token", "texte": m, "pense": p})
            try:
                r = await self.generer(id_cnx, d["modele"], messages, morceau, "discussion", d.get("reglages") or {})
            except asyncio.CancelledError:
                if ecrit[0].strip():
                    self.stockage.ajouter_message(discussion_id, "assistant", ecrit[0], {"interrompu": "arrêtée", "raisonnement": ecrit[1] or None})
                raise
            id_msg = self.stockage.ajouter_message(discussion_id, "assistant", r["texte"],
                                                   {**r["mesures"], "raisonnement": r["raisonnement"] or None})
            return {"message": id_msg, "mesures": r["mesures"]}

        return self.taches.lancer("discussion", travail, appareil=d["appareil"], modele=d["modele"],
                                  parametres={"discussion": discussion_id})
