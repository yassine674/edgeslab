# API compatible OpenAI (/v1/models, /v1/chat/completions) : d'autres applications (Open WebUI, scripts, éditeurs de
# code) peuvent utiliser les modèles qui tournent déjà sur les edges, comme ils utiliseraient Ollama ou LM Studio.
# Ce module ne fait aucune entrée-sortie : il choisit l'edge et met les réponses au format OpenAI.
import time
import uuid


class ErreurApi(Exception):
    def __init__(self, message, statut=400, code="invalid_request_error"):
        super().__init__(message)
        self.statut, self.code = statut, code


def charges(etats):
    """Modèles servis maintenant : [{appareil, nom, modele}] pour chaque edge en ligne dont le moteur est prêt."""
    return [{"appareil": e["id"], "nom": e["nom"], "modele": (e.get("moteur") or {}).get("modele")}
            for e in etats if e.get("en_ligne") and (e.get("moteur") or {}).get("etat") == "pret" and (e.get("moteur") or {}).get("modele")]


def identifiant(c):
    return f"{c['modele']}@{c['nom']}"


def _court(modele):
    """« depot/Nom-GGUF:Q4_K_M » -> « Nom-GGUF » (ce que les gens tapent quand ils ne veulent pas tout recopier)."""
    return modele.split(":")[0].split("/")[-1].lower()


class ContexteSilencieux:
    """Contexte de tâche pour un chargement lancé par l'API : personne n'y suit une progression."""
    id = None

    async def evenement(self, _e):
        pass

    async def progression(self, _p, _d=None):
        pass


def decouper(demande):
    """« modele@edge » -> (modele, edge) ; sans « @ », edge est vide."""
    modele, _, edge = (demande or "").rpartition("@")
    return (modele, edge) if modele else (edge, "")


def modele_du_stock(ids, demande):
    """Modèle du stock du PC que `demande` désigne (identifiant exact ou nom court), ou None."""
    modele, _ = decouper(demande)
    if modele in ids:
        return modele
    court = [i for i in ids if _court(i) == modele.lower()]
    return court[0] if len(court) == 1 else None


def choisir(etats, demande, file=None, groupes=None):
    """L'edge qui répondra à `demande` : « modele », « modele@edge » ou le nom court du modèle. Parmi plusieurs edges qui
    ont ce modèle chargé, le moins occupé. Lève ErreurApi si aucun ne l'a chargé."""
    file = file or {}
    tous = charges(etats)
    if not tous:
        raise ErreurApi("aucun modèle n'est chargé sur les edges : lancez une discussion ou Modèles > Optimiser, puis réessayez",
                        404, "model_not_found")
    modele, edge = decouper(demande)
    groupes = groupes or {}
    candidats = [c for c in tous if (not edge or edge in (c["nom"], c["appareil"]) or c["appareil"] in groupes.get(edge, ()))
                 and (modele == c["modele"] or modele.lower() == _court(c["modele"]))]
    if not candidats:
        dispo = ", ".join(identifiant(c) for c in tous)
        raise ErreurApi(f"le modèle « {demande} » n'est pas chargé sur un edge en ligne. Disponibles : {dispo}", 404, "model_not_found")
    return min(candidats, key=lambda c: file.get(c["appareil"], 0))


def liste_modeles(etats, stock=()):
    """Modèles chargés (prêts tout de suite), puis ceux du stock du PC : chargés sur un edge à la première demande."""
    chargees = charges(etats)
    deja = {c["modele"] for c in chargees}
    data = [{"id": identifiant(c), "object": "model", "created": 0, "owned_by": c["nom"]} for c in chargees]
    data += [{"id": i, "object": "model", "created": 0, "owned_by": "stock du PC (chargé à la demande)"} for i in stock if i not in deja]
    return {"object": "list", "data": data}


def corps_moteur(corps):
    """Requête OpenAI -> requête envoyée à llama-server : seulement les champs que l'on sait servir."""
    messages = corps.get("messages")
    if not isinstance(messages, list) or not messages:
        raise ErreurApi("« messages » est obligatoire et ne peut pas être vide")
    sortie = {"messages": messages, "cache_prompt": True}
    for cle in ("temperature", "top_p", "max_tokens", "stop", "seed", "presence_penalty", "frequency_penalty"):
        if corps.get(cle) is not None:
            sortie[cle] = corps[cle]
    return sortie


def _chunk(id_, modele, delta, fin=None):
    return {"id": id_, "object": "chat.completion.chunk", "created": int(time.time()), "model": modele,
            "choices": [{"index": 0, "delta": delta, "finish_reason": fin}]}


def nouvel_id():
    return "chatcmpl-" + uuid.uuid4().hex[:24]


def morceau(id_, modele, texte, pense=""):
    delta = {"content": texte} if texte else {}
    if pense:
        delta["reasoning_content"] = pense
    return _chunk(id_, modele, delta)


def debut(id_, modele):
    return _chunk(id_, modele, {"role": "assistant", "content": ""})


def fin(id_, modele):
    return _chunk(id_, modele, {}, "stop")


def reponse(id_, modele, resultat, edge):
    """Réponse complète (sans flux) au format OpenAI, avec la vitesse mesurée sur l'edge."""
    m = resultat["mesures"]
    entree, sortie = m.get("tokens_prompt") or 0, m.get("tokens_generes") or 0
    message = {"role": "assistant", "content": resultat["texte"]}
    if resultat.get("raisonnement"):
        message["reasoning_content"] = resultat["raisonnement"]
    return {"id": id_, "object": "chat.completion", "created": int(time.time()), "model": modele,
            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": entree, "completion_tokens": sortie, "total_tokens": entree + sortie},
            "edgeslab": {"edge": edge, "ecriture_tokens_s": m.get("ecriture_tokens_s"), "premier_mot_s": m.get("ttft_s")}}


def erreur(e):
    return {"error": {"message": str(e), "type": e.code if isinstance(e, ErreurApi) else "server_error", "code": e.code if isinstance(e, ErreurApi) else None}}
