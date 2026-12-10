# diagnostic d'un edge coupé, en clair : ce qui s'est passé, ce qui a été essayé, quoi faire.
# Les essais eux-mêmes sont faits par Concentrateur.sonder_routes ; ici on les explique.

# ce que la carte signalait juste avant la coupure, et ce que cela suggère de faire
AVANT = {
    "alimentation": ("sous-alimentation", "Changez l'alimentation de la carte (et son câble) : elle manquait de courant avant la coupure, ce qui suffit à la faire redémarrer ou s'éteindre."),
    "temperature": ("surchauffe", "Laissez refroidir la carte et ajoutez un dissipateur ou un ventilateur : elle chauffait avant la coupure."),
    "swap": ("mémoire pleine", "La mémoire était pleine avant la coupure : la carte peut être bloquée. Redémarrez-la, puis prenez un modèle plus léger."),
    "pression_memoire": ("mémoire presque pleine", "La mémoire était presque pleine avant la coupure : redémarrez la carte, puis prenez un modèle plus léger."),
    "moteur_tue": ("moteur arrêté faute de mémoire", "Le système avait arrêté le moteur faute de mémoire : prenez un modèle plus léger."),
}
# pannes où le réseau n'y est pour rien : l'appareil répond, mais la liaison est refusée ou l'agent ne suit pas
PAR_CODE = {
    "empreinte": "L'empreinte SSH a changé : EdgesLab refuse par sécurité. Si la carte a été réinstallée, retirez-le puis ajoutez-le à nouveau.",
    "refuse": "L'appareil refuse la clé du PC : ajoutez-le à nouveau (Ajouter un appareil).",
    "service": "Le service de l'agent est arrêté sur l'appareil. Sur l'appareil : systemctl --user restart edgeslab-agent",
    "agent": "L'agent ne répond pas comme prévu. Sur l'appareil : edgeslab-agent etat",
    "mise_a_jour": "L'agent se met à jour et redémarre : attendez une minute.",
}


def titre_route(r, noms):
    t = r.get("type")
    if t == "direct":
        return f"Câble ({r.get('hote')})" if r.get("cable") else f"Réseau local ({r.get('hote')})"
    if t == "via":
        return f"En passant par {noms.get(r.get('via'), 'un autre edge')} ({r.get('hote')})"
    return {"iroh": "Internet (iroh)", "tailscale": "Tailscale", "pont": "Internet (appel de l'appareil)"}.get(t, t)


def duree(secondes):
    if secondes < 60:
        return "moins d'une minute"
    if secondes < 3600:
        return f"{int(secondes // 60)} min"
    if secondes < 86400:
        return f"{int(secondes // 3600)} h"
    return f"{int(secondes // 86400)} j"


def bilan(nom, en_ligne, probleme, vu, routes, avant, noms, maintenant):
    """-> {resume, essais: [{titre, ok, detail}], conseils: [phrases, la plus utile d'abord]}."""
    essais = []
    for r in routes:
        m = r.get("mesure") or {}
        ok = bool(m.get("ok"))
        detail = (f"répond en {round(m['latence_ms'])} ms" if m.get("latence_ms") is not None else "répond") if ok \
            else f"ne répond pas ({m['erreur']})" if m.get("erreur") else "ne répond pas"
        essais.append({"titre": titre_route(r, noms), "ok": ok, "detail": detail})
    bons = [e["titre"] for e in essais if e["ok"]]
    if en_ligne:
        active = next((titre_route(r, noms) for r in routes if r.get("active")), bons[0] if bons else None)
        return {"resume": f"{nom} est connecté" + (f" par {active}." if active else "."), "essais": essais, "conseils": []}
    depuis = f" depuis {duree(maintenant - vu)}" if vu else ""
    code = (probleme or {}).get("code")
    conseils = [AVANT[c][1] for c in avant if c in AVANT]
    if code in PAR_CODE:
        resume = f"{nom} est joignable mais la liaison échoue{depuis}."
        conseils.insert(0, PAR_CODE[code])
    elif bons:
        resume = f"{nom} répond par {bons[0]} : la liaison est coupée{depuis}, pas l'appareil."
        conseils.append("La reconnexion se fait toute seule, en général en moins de 30 s. Si elle n'arrive pas, redémarrez l'appareil.")
    else:
        resume = f"{nom} ne répond sur aucun chemin{depuis}."
        conseils += ["Vérifiez que la carte est alimentée et allumée (voyant).",
                     "Vérifiez son câble réseau ou son Wi-Fi, et que le PC est sur le même réseau.",
                     "Débranchez-la 10 secondes puis rebranchez-la : EdgesLab la reprend dès qu'elle répond."]
    if signes := [AVANT[c][0] for c in avant if c in AVANT]:
        resume += f" Avant la coupure, elle signalait : {', '.join(signes)}."
    return {"resume": resume, "essais": essais, "conseils": conseils}
