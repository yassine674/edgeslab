# diagnostic : ce qui freine un appareil, dit en clair, avec la mesure qui le prouve et un conseil.
#
# Les règles lisent les mesures envoyées chaque seconde par l'agent. Les compteurs cumulés
# (swap lu / écrit, pages du modèle relues, temps processeur du moteur) donnent un débit sur la
# fenêtre étudiée : la durée d'une réponse, ou les 30 dernières secondes pour la santé en direct.
#
# Un constat : {code, niveau ("probleme" | "attention"), titre, detail, conseil, commande, preuves}
# (commande : à lancer sur l'appareil, quand le conseil en demande une).
import re
import statistics

MIO = 1024 ** 2

SEUIL_SWAP_O_S = 256 * 1024       # échanges avec le swap (un appareil sain n'en a pas)
SEUIL_SWAP_HAUSSE = 32 * MIO      # swap utilisé qui grossit pendant la fenêtre
SEUIL_RELECTURE_S = 50            # défauts de page majeurs du moteur par seconde
SEUIL_PRESSION_PCT = 10           # PSI mémoire « some avg10 »
SEUIL_TEMP_C = 80                 # début du bridage de la Raspberry Pi
SEUIL_FREQ_BRIDEE = 0.8           # fréquence sous 80 % du maximum
SEUIL_AUTRES_CPU_PCT = 25         # processeur pris par d'autres programmes que le moteur
SEUIL_LENT = 0.5                  # écriture sous la moitié de la vitesse estimée
ORDRE = {"probleme": 0, "attention": 1}

ALERTES_PI = {"bride": "un bridage en cours", "limite_temperature": "la limite de température atteinte",
              "frequence_plafonnee": "une fréquence plafonnée"}
CONSEIL_MEMOIRE = ("Réduisez le contexte, prenez une version plus légère du modèle (Q4 au lieu de Q8) ou passez "
                   "le cache KV en q8_0 ; fermez aussi les autres programmes de l'appareil.")


def _mo(n):
    return f"{n / MIO:.0f} Mo" if n < 1024 * MIO else f"{n / 1024 ** 3:.1f} Go".replace(".", ",")


def _n(v, d=0):
    return f"{v:.{d}f}".replace(".", ",")


def _entier(v):
    return f"{v:,.0f}".replace(",", " ")


def constat(code, niveau, titre, detail, conseil, commande=None, **preuves):
    return {"code": code, "niveau": niveau, "titre": titre, "detail": detail, "conseil": conseil,
            "commande": commande, "preuves": {k: v for k, v in preuves.items() if v is not None}}


def fenetre(mesures, debut, fin):
    return [m for m in mesures if debut - 0.5 <= m.get("t", 0) <= fin + 0.5]


def debit(fen, cle):
    """Hausse par seconde d'un compteur cumulé entre la première et la dernière mesure ;
    None si moins de deux mesures ou si le compteur est reparti de zéro (moteur relancé)."""
    v = [(m["t"], m[cle]) for m in fen if m.get(cle) is not None and m.get("t") is not None]
    if len(v) < 2 or v[-1][0] - v[0][0] < 0.5:
        return None
    hausse = v[-1][1] - v[0][1]
    return hausse / (v[-1][0] - v[0][0]) if hausse >= 0 else None


def _valeurs(fen, cle):
    return [m[cle] for m in fen if m.get(cle) is not None]


def _memoire(fen):
    c = []
    echange = sum(x for x in (debit(fen, "swap_lu"), debit(fen, "swap_ecrit")) if x)
    swap = _valeurs(fen, "swap_utilise")
    hausse = (swap[-1] - swap[0]) if len(swap) >= 2 else 0
    if echange > SEUIL_SWAP_O_S or hausse > SEUIL_SWAP_HAUSSE:
        detail = (f"{_mo(echange)}/s échangés avec le swap" if echange > SEUIL_SWAP_O_S
                  else f"Le swap a grossi de {_mo(hausse)}")
        c.append(constat("swap", "probleme", "Mémoire pleine : le système utilise le swap",
                         f"{detail} (swap utilisé : {_mo(max(swap) if swap else 0)}). Le swap est des centaines "
                         "de fois plus lent que la RAM.", CONSEIL_MEMOIRE,
                         echange_o_s=round(echange), swap_max_octets=max(swap) if swap else None))
    relues = debit(fen, "moteur_defauts")
    if relues is not None and relues > SEUIL_RELECTURE_S:
        c.append(constat("relecture_modele", "probleme", "Le modèle ne tient plus en mémoire",
                         "Le système a dû retirer une partie du modèle de la RAM : il la relit sans cesse depuis la "
                         f"carte SD ou le disque ({_entier(relues)} lectures par seconde).", CONSEIL_MEMOIRE,
                         pages_s=round(relues)))
    pression = _valeurs(fen, "pression_memoire")
    if pression and max(pression) > SEUIL_PRESSION_PCT and not c:
        c.append(constat("pression_memoire", "attention", "Mémoire sous pression",
                         f"Des programmes ont attendu de la mémoire {_n(max(pression))} % du temps.",
                         CONSEIL_MEMOIRE, pression_pct=max(pression)))
    return c


def _chaleur(fen):
    c = []
    alertes = {a for m in fen for a in (m.get("alertes") or [])}
    temps = _valeurs(fen, "temp_c")
    tmax = max(temps) if temps else None
    if "sous_tension" in alertes:
        c.append(constat("alimentation", "probleme", "Alimentation trop faible",
                         "La carte signale une sous-tension : elle baisse sa fréquence pour ne pas s'éteindre.",
                         "Utilisez l'alimentation officielle de la carte et un câble court (Pi 3 : 5 V, 2,5 A ; Pi 4 : 5 V, 3 A ; "
                         "Pi 5 : 5 V, 5 A ; Jetson Nano : 5 V, 4 A sur la prise ronde)."))
    vues = [ALERTES_PI[a] for a in ALERTES_PI if a in alertes]
    if vues:
        c.append(constat("bridage", "probleme", "Bridage : le processeur ralentit",
                         f"La carte signale {', '.join(vues)}" + (f" ; température maximale {_n(tmax)} °C." if tmax else "."),
                         "Ajoutez un dissipateur ou un ventilateur, et posez la carte à l'air libre.",
                         temp_max_c=tmax, alertes=sorted(alertes)))
        return c
    freqs = _valeurs(fen, "freq_mhz")
    fmax = max(_valeurs(fen, "freq_max_mhz") or [0])
    fmed = statistics.median(freqs) if freqs else None
    if tmax is not None and tmax >= SEUIL_TEMP_C:
        if fmed and fmax and fmed <= SEUIL_FREQ_BRIDEE * fmax:
            c.append(constat("bridage", "attention", "Bridage thermique probable",
                             f"{_n(tmax)} °C et processeur à {_n(fmed)} MHz sur {_n(fmax)} MHz possibles "
                             f"({_n(100 * fmed / fmax)} %).",
                             "Ajoutez un dissipateur ou un ventilateur, ou espacez les requêtes.",
                             temp_max_c=tmax, freq_mhz=fmed, freq_max_mhz=fmax))
        else:
            c.append(constat("temperature", "attention", "Appareil très chaud",
                             f"{_n(tmax)} °C : au-delà, la carte commence à ralentir pour refroidir.",
                             "Ajoutez un dissipateur ou un ventilateur.", temp_max_c=tmax))
    return c


def _reglages_carte(fen):
    c = []
    derniere = fen[-1]
    actifs, total = derniere.get("coeurs_actifs"), derniere.get("coeurs_total")
    if actifs and total and actifs < total:
        c.append(constat("coeurs_eteints", "attention", "Des cœurs du processeur sont éteints",
                         f"{actifs} cœurs actifs sur {total} : l'appareil est dans un mode basse consommation.",
                         "Sur une Jetson, passez en mode maximal (tous les cœurs, fréquences hautes) :",
                         "sudo nvpmodel -m 0 && sudo jetson_clocks", coeurs_actifs=actifs, coeurs_total=total))
    if derniere.get("gouverneur") == "powersave":
        c.append(constat("gouverneur", "attention", "Processeur en mode économie",
                         "Le gouverneur de fréquence est « powersave » : le processeur reste à sa fréquence la plus basse.",
                         "Sur l'appareil, passez le processeur en mode performance :",
                         "echo performance | sudo tee /sys/devices/system/cpu/cpu*/cpufreq/scaling_governor"))
    return c


def _gpu(contexte):
    if (contexte or {}).get("gpu_inutilise"):
        return [constat("gpu_inutilise", "attention", "La carte graphique ne sert pas",
                        "Ce modèle est plus récent que le moteur CUDA de cet appareil : il tourne sur le processeur, "
                        "plusieurs fois plus lent.",
                        "Prenez un modèle que le moteur CUDA connaît (Llama, Qwen 2.5/3, Gemma 2/3, Phi…) : "
                        "il ira sur la carte graphique.")]
    couches = (contexte or {}).get("couches_gpu")
    if (contexte or {}).get("acceleration", "cpu") == "cpu" or not couches or len(couches) != 2:
        return []
    faites, total = couches
    if total and faites < total:
        return [constat("gpu_partiel", "attention", "Le modèle n'est pas entièrement sur la carte graphique",
                        f"{faites} couches sur {total} sur le GPU : les autres tournent sur le processeur, plus lent.",
                        "Si la mémoire le permet, mettez toutes les couches sur le GPU (réglage « couches GPU »), "
                        "ou prenez une version plus légère du modèle.", couches_gpu=faites, couches=total)]
    return []


def _arret(moteur):
    if (moteur or {}).get("arret") == "memoire":
        return [constat("moteur_tue", "probleme", "Le moteur a été arrêté faute de mémoire",
                        "Le système a arrêté llama-server parce que la mémoire était pleine.", CONSEIL_MEMOIRE)]
    return []


def trier(constats):
    return sorted(constats, key=lambda c: ORDRE.get(c["niveau"], 9))


def diagnostiquer(fen, mesures=None, contexte=None):
    """Constats sur une réponse : fen = mesures de l'appareil pendant la génération, mesures =
    résultats de la génération (vitesse), contexte = {acceleration, couches_gpu, vitesse_estimee}."""
    mesures, contexte = mesures or {}, contexte or {}
    c = _gpu(contexte)
    if fen:
        memoire = _memoire(fen)
        if contexte.get("streaming"):
            # streaming : le modèle est lu sur le disque exprès, ce n'est pas un débordement (le swap, si)
            memoire = [x for x in memoire if x["code"] in ("swap",)]
        c += memoire + _chaleur(fen) + _reglages_carte(fen)
        cpu = _valeurs(fen, "cpu_pct")
        moteur = debit(fen, "moteur_cpu_s")
        coeurs = fen[-1].get("coeurs_actifs")
        # sous pression mémoire, le moteur attend le disque et le noyau travaille à libérer de la
        # RAM : le processeur pris « ailleurs » vient de là, pas d'un autre programme ; un modèle
        # réparti attend le réseau et ses aides : la règle ne s'applique pas non plus
        if cpu and moteur is not None and coeurs and not memoire and not contexte.get("reparti"):
            total, du_moteur = statistics.mean(cpu), min(100.0, 100 * moteur / coeurs)
            if total - du_moteur > SEUIL_AUTRES_CPU_PCT:
                c.append(constat("processeur_occupe", "attention", "Un autre programme occupe le processeur",
                                 f"Processeur utilisé à {_n(total)} %, dont {_n(du_moteur)} % par le moteur.",
                                 "Fermez les programmes lourds de l'appareil pendant les tests.",
                                 cpu_pct=round(total), moteur_pct=round(du_moteur)))
    if contexte.get("reseau_domine"):
        c.append(constat("reseau", "attention", "Le réseau limite le modèle réparti",
                         f"Le trajet entre les appareils prend {_n(100 * contexte['part_reseau'])} % du temps de chaque token "
                         f"({_n(contexte['reseau_ms'], 1)} ms sur ≈ {_n(contexte['calcul_ms'] + contexte['reseau_ms'], 1)} ms).",
                         "Branchez les appareils en filaire (RJ45), mettez-les sur le même réseau local, ou réduisez le nombre "
                         "d'appareils : chaque aide ajoute un aller-retour par token.",
                         reseau_ms=contexte["reseau_ms"], part_reseau=contexte["part_reseau"]))
    vitesse, attendue = mesures.get("ecriture_tokens_s"), contexte.get("vitesse_estimee")
    if not c and vitesse and attendue and (mesures.get("tokens_generes") or 0) >= 16 and vitesse < SEUIL_LENT * attendue:
        c.append(constat("lent", "attention", "Plus lent que prévu",
                         f"{_n(vitesse, 1)} tokens/s écrits, pour ≈ {_n(attendue, 1)} attendus d'après la bande "
                         "passante mémoire de la carte.",
                         "Lancez les benchmarks « Endurance · Chauffe » et « Meilleurs réglages · GPU » pour trouver la cause, ou essayez "
                         "moins de threads.", ecriture_tokens_s=vitesse, vitesse_estimee=attendue))
    return trier(c)


def sante(recentes, moteur=None, acceleration="cpu"):
    """Santé en direct d'un appareil (30 dernières secondes de mesures, état du moteur)."""
    c = _arret(moteur)
    # modèle découpé (--rpc) : les « couches sur le GPU » sont celles confiées aux aides, pas à une carte graphique
    if moteur and moteur.get("etat") == "pret" and "--rpc" not in (moteur.get("args") or []):
        c += _gpu({"acceleration": acceleration, "couches_gpu": moteur.get("couches_gpu")})
    if recentes:
        c += _memoire(recentes) + _chaleur(recentes) + _reglages_carte(recentes)
    return trier(c)


def fusionner(listes):
    """Constats de plusieurs réponses (un test) : un seul par code, le plus grave."""
    garde = {}
    for liste in listes:
        for x in liste or []:
            if x["code"] not in garde or ORDRE[x["niveau"]] < ORDRE[garde[x["code"]]["niveau"]]:
                garde[x["code"]] = x
    return trier(garde.values())


def memoire_degradee(constats):
    """Le diagnostic a vu la mémoire déborder pendant la mesure (swap, modèle relu, moteur tué)."""
    return any(c.get("code") in ("swap", "relecture_modele", "moteur_tue", "pression_memoire") for c in constats or [])


# --- cause racine -----------------------------------------------------------------------------------------------
# Plusieurs constats peuvent venir d'une seule cause (mémoire pleine -> processeur occupé à libérer des pages ->
# lent). Du plus « en amont » au plus en aval : le premier présent est la cause racine, les autres sont ses suites.
CAUSES_ORDRE = ["moteur_tue", "swap", "relecture_modele", "pression_memoire", "alimentation", "temperature", "bridage",
                "coeurs_eteints", "gouverneur", "gpu_inutilise", "gpu_partiel", "reseau", "processeur_occupe", "lent"]
# causes dont la correction ramène la vitesse vers l'attendu ; gpu_partiel et reseau ne se chiffrent pas d'ici
CAUSES_CHIFFRABLES = {"swap", "relecture_modele", "pression_memoire", "alimentation", "temperature", "bridage",
                      "coeurs_eteints", "gouverneur", "processeur_occupe"}


def causes(constats, vitesse=None, attendue=None):
    """Cause racine des constats, ses conséquences, et le gain attendu si on la corrige.
    -> {racine: {code, titre, detail, conseil, commande}, consequences: [codes], gain: {vers, facteur} | None} ou None."""
    if not constats:
        return None
    par_code = {c["code"]: c for c in constats}
    ordre = sorted(par_code, key=lambda k: CAUSES_ORDRE.index(k) if k in CAUSES_ORDRE else len(CAUSES_ORDRE))
    racine = par_code[ordre[0]]
    gain = None
    if racine["code"] in CAUSES_CHIFFRABLES and vitesse and attendue and vitesse < 0.9 * attendue:
        gain = {"de": round(vitesse, 2), "vers": round(attendue, 2), "facteur": round(attendue / vitesse, 1)}
    return {"racine": {k: racine.get(k) for k in ("code", "titre", "detail", "conseil", "commande")},
            "consequences": [k for k in ordre[1:]], "gain": gain}


# --- dépannage : du constat à ce qu'on peut faire ------------------------------------------------------------------
# Une correction : {code, titre, pourquoi, action}. action.type :
#   test      lancer un test sur l'appareil (l'interface le démarre en un clic)
#   lien      ouvrir une page de l'application
#   commande  à lancer sur l'appareil (à copier)
#   conseil   rien à cliquer : c'est un geste physique ou un réglage de l'appareil
MEMOIRE = ("moteur_tue", "swap", "relecture_modele", "pression_memoire")
# Ce que « vérifier » veut dire, dans l'ordre où l'on vérifie : (titre, codes de constats qui le concernent)
VERIFICATIONS = [
    ("Mémoire", MEMOIRE),
    ("Chaleur et alimentation", ("alimentation", "temperature", "bridage")),
    ("Processeur", ("coeurs_eteints", "gouverneur", "processeur_occupe")),
    ("Carte graphique", ("gpu_partiel", "gpu_inutilise")),
    ("Réseau entre les appareils", ("reseau",)),
    ("Vitesse", ("lent",)),
]


def _depot(modele):
    """« depot/nom:Q4_K_M » -> « depot/nom » (le dépôt Hugging Face d'un modèle du stock)."""
    return modele.rsplit(":", 1)[0] if modele and "/" in modele else None


def corrections(constats, appareil, modele=None):
    """Ce qu'on peut faire contre ces constats, la cause racine en premier. Une seule correction par action."""
    par_code = {c["code"]: c for c in constats or []}
    ordre = sorted(par_code, key=lambda k: CAUSES_ORDRE.index(k) if k in CAUSES_ORDRE else len(CAUSES_ORDRE))
    depot, sortie, vues = _depot(modele), [], set()

    def ajouter(code, titre, pourquoi, **action):
        cle = (action.get("type"), action.get("url") or action.get("test") or action.get("commande") or titre)
        if cle not in vues:
            vues.add(cle)
            sortie.append({"code": code, "titre": titre, "pourquoi": pourquoi, "action": action})

    for code in ordre:
        c = par_code[code]
        if code == "gpu_partiel" and modele:
            ajouter(code, "Essayer plus de couches sur la carte graphique",
                    "EdgesLab relance le modèle avec plusieurs réglages (couches GPU, cache, lot), mesure chacun et garde le "
                    "plus rapide. Vous voyez le gain mesuré avant d'appliquer.", type="test", test="optimisation", modele=modele)
        if code in MEMOIRE or code == "gpu_partiel":
            if modele:
                ajouter(code, "Comparer les versions du modèle sur l'appareil",
                        "EdgesLab fait tourner plusieurs quantifications et montre vitesse, mémoire et qualité de chacune.",
                        type="test", test="quantification", modele=modele)
            if depot:
                ajouter(code, "Choisir une version plus légère, un contexte plus court",
                        "EdgesLab recalcule la meilleure version et les réglages qui tiennent dans la mémoire libre de l'appareil.",
                        type="lien", url=f"/modeles/optimiser?depot={depot}&appareil={appareil}&objectif=memoire")
            ajouter(code, "Voir les modèles qui tiennent sur cet appareil",
                    "L'Explorer n'affiche alors que les modèles qui tiennent (ou « juste ») en mémoire.",
                    type="lien", url=f"/modeles/catalogue?appareil={appareil}&tient=1")
        elif code == "gpu_inutilise":
            ajouter(code, "Voir les modèles qui iront sur la carte graphique",
                    "L'Explorer montre ce qui tient sur cet appareil ; préférez Llama, Qwen 2.5/3, Gemma 2/3 ou Phi, que son "
                    "moteur CUDA connaît.", type="lien", url=f"/modeles/rechercher?pour={appareil}")
        elif code == "lent":
            if modele:
                ajouter(code, "Lancer l'auto-optimisation",
                        "EdgesLab essaie plusieurs réglages (threads, lot, cache) sur l'appareil et garde le plus rapide. "
                        "Rien n'est appliqué sans votre accord.", type="test", test="optimisation", modele=modele)
        elif code == "reseau":
            ajouter(code, "Relier les appareils par câble ou les rapprocher du routeur",
                    c["conseil"], type="conseil")
        if code not in MEMOIRE and code not in ("gpu_partiel", "gpu_inutilise", "lent") and code != "reseau":
            ajouter(code, c["titre"], c["conseil"], type="commande" if c.get("commande") else "conseil",
                    **({"commande": c["commande"]} if c.get("commande") else {}))
    return sortie


def _go(o):
    return f"{o / 1e9:.1f} Go".replace(".", ",") if o is not None else None


def lectures(titre, mesure, moteur, vitesse, attendue, constats):
    """Ce qui a été lu pour une vérification : [{nom, valeur}], uniquement des valeurs réellement mesurées."""
    m, mo = mesure or {}, moteur or {}
    liste = []

    def ajouter(nom, valeur):
        if valeur is not None:
            liste.append({"nom": nom, "valeur": valeur})

    if titre == "Mémoire":
        ajouter("Mémoire vive libre", _go(m.get("ram_disponible")))
        ajouter("Swap utilisé", _go(m.get("swap_utilise")))
        if m.get("pression_memoire") is not None:
            ajouter("Temps passé à attendre de la mémoire", f"{m['pression_memoire']:.0f} %")
        if mo.get("memoire_octets"):
            ajouter("Mémoire prise par le moteur", _go(mo["memoire_octets"]))
    elif titre == "Chaleur et alimentation":
        if m.get("temp_c") is not None:
            ajouter("Température du processeur", f"{m['temp_c']:.0f} °C")
        alertes = m.get("alertes")
        if alertes is not None:
            ajouter("Alertes de la carte (sous-tension, bridage)", ", ".join(alertes) if alertes else "aucune")
    elif titre == "Processeur":
        if m.get("coeurs_actifs") and m.get("coeurs_total"):
            ajouter("Cœurs actifs", f"{m['coeurs_actifs']} sur {m['coeurs_total']}")
        if m.get("freq_mhz"):
            ajouter("Fréquence", f"{m['freq_mhz']} MHz" + (f" sur {m['freq_max_mhz']}" if m.get("freq_max_mhz") else ""))
        ajouter("Mode de fréquence (gouverneur)", m.get("gouverneur"))
        if m.get("cpu_pct") is not None:
            ajouter("Processeur utilisé", f"{m['cpu_pct']:.0f} %")
    elif titre == "Carte graphique":
        cg = mo.get("couches_gpu")
        if cg and len(cg) == 2:
            ajouter("Couches du modèle sur le GPU", f"{cg[0]} sur {cg[1]}")
    elif titre == "Réseau entre les appareils":
        for c in constats:
            if c["code"] == "reseau" and c["preuves"].get("part_reseau") is not None:
                ajouter("Part du réseau dans chaque token", f"{100 * c['preuves']['part_reseau']:.0f} %")
    elif titre == "Vitesse":
        if vitesse:
            ajouter("Vitesse mesurée", f"{vitesse:.1f} tokens/s")
        if attendue:
            ajouter("Vitesse attendue (bande passante mémoire)", f"{attendue:.1f} tokens/s")
    return liste


def depannage(en_ligne, constats, appareil, modele=None, vitesse=None, attendue=None, moteur=None, accelere=False, mesure=None):
    """Dépannage d'un appareil : ce qui a été vérifié (chaque point : ok, attention ou problème), la cause principale
    et ce qu'on peut faire. -> {verdict, resume, verifie: [{titre, etat, detail}], cause, corrections}."""
    constats = list(constats or [])
    verifie = [{"titre": "Connexion", "etat": "ok" if en_ligne else "probleme",
                "detail": "L'appareil répond." if en_ligne else "L'appareil ne répond pas : vérifiez qu'il est allumé et sur le réseau.",
                "lectures": [{"nom": "Réponse de l'agent sur l'appareil", "valeur": "oui" if en_ligne else "aucune"}]}]
    for titre, codes in VERIFICATIONS:
        trouves = [c for c in constats if c["code"] in codes]
        if titre == "Carte graphique" and not accelere and not trouves:
            continue
        if titre == "Réseau entre les appareils" and not trouves:
            continue
        if trouves:
            pire = min(trouves, key=lambda c: ORDRE[c["niveau"]])
            verifie.append({"titre": titre, "etat": pire["niveau"], "detail": pire["titre"],
                            "lectures": lectures(titre, mesure, moteur, vitesse, attendue, constats)})
        else:
            verifie.append({"titre": titre, "etat": "ok", "detail": "Rien d'anormal.",
                            "lectures": lectures(titre, mesure, moteur, vitesse, attendue, constats)})
    cause = causes(constats, vitesse, attendue)
    if not en_ligne:
        verdict, resume = "probleme", "L'appareil ne répond pas : rien d'autre ne peut être vérifié pour l'instant."
    elif not constats:
        verdict = "ok"
        resume = "Je n'ai trouvé aucune cause matérielle ou système."
        if vitesse and attendue and vitesse < 0.9 * attendue:
            resume += (f" La vitesse mesurée ({vitesse:.1f} tokens/s) est pourtant sous celle attendue ({attendue:.1f}) : "
                       "l'auto-optimisation peut trouver de meilleurs réglages.")
    else:
        verdict = "probleme" if any(c["niveau"] == "probleme" for c in constats) else "attention"
        resume = f"Cause principale : {cause['racine']['titre'].lower()}."
        if cause["gain"]:
            resume += f" Corrigée, la vitesse devrait passer de {cause['gain']['de']} à environ {cause['gain']['vers']} tokens/s."
    liste = corrections(constats, appareil, modele)
    if not constats and en_ligne and modele and vitesse and attendue and vitesse < 0.9 * attendue:
        liste = corrections([{"code": "lent", "niveau": "attention", "titre": "Plus lent que prévu", "detail": "", "conseil": ""}], appareil, modele)
    return {"verdict": verdict, "resume": resume, "verifie": verifie, "cause": cause, "corrections": liste}


# --- erreur d'une réponse ou d'un chargement : la cause, puis la réparation en un clic ------------------------------
# En plus des types de corrections() :
#   appel     requête à l'API d'EdgesLab, faite par l'interface au clic ({methode, url, corps}) ; relancer : la même
#             question est reposée juste après
#   relancer  reposer la même question
#   streaming reposer la question en lisant les poids sur le disque
def _court(modele):
    return (modele or "").split("/")[-1].split(":")[0].removesuffix("-GGUF") or "un autre modèle"


def remedes(message, code, appareils, modele=None, aides_de=None):
    """Erreur (message clair, code) sur ces appareils -> {cause, corrections}. aides_de : {appareil: modèle découpé
    qu'il aide}."""
    texte, sortie, aides_de = (message or "").lower(), [], aides_de or {}

    def ajouter(titre, pourquoi, **action):
        sortie.append({"code": code, "titre": titre, "pourquoi": pourquoi, "action": action})

    hors = [a for a in appareils if not a.get("en_ligne")]
    for a in hors:
        ajouter(f"Rebrancher {a['nom']}", f"{a['nom']} ne répond pas : vérifiez qu'il est allumé et relié au réseau. "
                "EdgesLab le reconnecte tout seul dès qu'il revient.", type="conseil")
    memoire = code == "trop_gros" or "mémoire" in texte
    if memoire:
        for a in appareils:
            if not a.get("en_ligne"):
                continue
            aide, moteur = a.get("aide") or {}, a.get("moteur") or {}
            if aide:
                ajouter(f"Arrêter le modèle découpé qui occupe {a['nom']}",
                        f"{a['nom']} prête {_mo(aide.get('memoire_octets') or 0)} à {_court(aides_de.get(a['id']))}, découpé entre "
                        "plusieurs appareils. L'arrêter rend cette mémoire.",
                        type="appel", methode="POST", url=f"/api/appareils/{a['id']}/moteur/arreter", relancer=True)
            elif moteur.get("etat") == "pret" and moteur.get("modele") and moteur.get("modele") != modele:
                ajouter(f"Décharger {_court(moteur['modele'])} de {a['nom']}",
                        f"{_court(moteur['modele'])} est encore chargé et garde {_mo(moteur.get('memoire_octets') or 0)}.",
                        type="appel", methode="POST", url=f"/api/appareils/{a['id']}/moteur/arreter", relancer=True)
            ajouter(f"Libérer la mémoire de {a['nom']}",
                    "Arrête ce qui tourne en arrière-plan sans servir au modèle et vide les caches du système. "
                    "Réversible depuis la page de l'appareil.",
                    type="appel", methode="POST", url=f"/api/appareils/{a['id']}/memoire/liberer", relancer=True)
        if "streaming" in texte:
            ajouter("Reposer la question en streaming", "Les poids sont lus sur le disque au fil de la réponse : "
                    "lent, mais le modèle tourne même s'il ne tient pas en mémoire.", type="streaming")
        if appareils:
            ajouter("Voir les modèles qui tiennent", "L'Explorer n'affiche que ceux qui tiennent dans la mémoire libre.",
                    type="lien", url=f"/modeles/catalogue?appareil={appareils[0]['id']}&tient=1")
    elif code == "moteur" or "ne connaît pas ce type de modèle" in texte or "ne sait pas lire ce modèle" in texte:
        for a in appareils:
            ajouter(f"Changer le moteur de {a['nom']}", "Ce modèle est plus récent que le moteur installé. La page de l'appareil "
                    "propose les moteurs possibles, le plus récent en premier.", type="lien", url=f"/appareils/{a['id']}")
        if appareils:
            ajouter("Voir les modèles que cet appareil connaît", "L'Explorer n'affiche que les modèles compatibles.",
                    type="lien", url=f"/modeles/catalogue?appareil={appareils[0]['id']}&tient=1")
    elif "incomplet ou abîmé" in texte and modele:
        for a in appareils:
            ajouter(f"Supprimer le fichier abîmé de {a['nom']}", "Il est renvoyé tout seul à la question suivante.",
                    type="appel", methode="POST", url=f"/api/appareils/{a['id']}/supprimer_modele", corps={"modele": modele},
                    relancer=True)
    elif "disque" in texte:
        for a in appareils:
            ajouter(f"Faire de la place sur {a['nom']}", "Sa page liste les modèles installés : supprimez ceux qui ne servent plus.",
                    type="lien", url=f"/appareils/{a['id']}")
    elif not hors and re.search(r"coupé|réessayez|pas de réponse à temps|planté", texte):
        ajouter("Reposer la question", "Le problème était passager : la même question repart telle quelle.", type="relancer")
    cause = sortie[0]["pourquoi"] if sortie and sortie[0]["action"]["type"] in ("appel", "conseil") else None
    return {"cause": cause, "corrections": sortie}
