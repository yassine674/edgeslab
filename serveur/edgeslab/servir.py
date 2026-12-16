"""Servir EdgesLab : le PC devient un point d'accès compatible OpenAI (/v1) pour d'autres outils.

Désactivé par défaut. Deux modes :
- « pc » : seulement sur ce PC (127.0.0.1:8484/v1), clé facultative ;
- « reseau » : en plus, un second port (8486) ouvert au réseau local, clé obligatoire, seulement /v1/models et
  /v1/chat/completions, adresses privées uniquement, 30 requêtes par minute et par machine.
Se coupe tout seul après une période sans requête. Chaque requête est journalisée pour la page d'analyse."""
import asyncio
import ipaddress
import json
import secrets
import socket
import statistics
import time

import uvicorn

PORT_RESEAU = 8486   # 8485 sert déjà aux edges (accueil.py)
LIMITE_MINUTE = 30
CHEMINS_RESEAU = {("GET", "/v1/models"), ("POST", "/v1/chat/completions")}
DEFAUT = {"actif": False, "mode": "pc", "cle": None, "inactivite_min": 30, "depuis": None}


def ip_locale():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


async def _repondre(send, statut, message):
    corps = json.dumps({"error": {"message": message, "type": "edgeslab"}}).encode()
    await send({"type": "http.response.start", "status": statut, "headers": [(b"content-type", b"application/json")]})
    await send({"type": "http.response.body", "body": corps})


class Servir:
    def __init__(self, stockage, app):
        self.stockage = stockage
        self.app = app
        self.serveur = None
        self.tache = None
        self.fenetres = {}          # ip -> instants des requêtes de la dernière minute
        self.derniere = time.time()
        self.erreur = None

    # --- réglages -------------------------------------------------------------------------------------------------
    def etat(self):
        return {**DEFAUT, **(self.stockage.reglage("servir") or {})}

    def public(self):
        e = self.etat()
        ip = ip_locale()
        return {**{k: v for k, v in e.items() if k != "cle"}, "cle": e.get("cle") if e["mode"] == "reseau" else None,
                "adresse_pc": "http://127.0.0.1:8484/v1",
                "adresse_reseau": f"http://{ip}:{PORT_RESEAU}/v1" if ip else None,
                "reseau_ouvert": bool(self.serveur and self.serveur.started), "derniere": self.derniere, "erreur": self.erreur}

    async def modifier(self, champs):
        e = self.etat()
        for k in ("actif", "mode", "inactivite_min"):
            if k in champs:
                e[k] = champs[k]
        if e["mode"] not in ("pc", "reseau"):
            e["mode"] = "pc"
        if champs.get("nouvelle_cle") or (e["mode"] == "reseau" and not e.get("cle")):
            e["cle"] = "el-" + secrets.token_urlsafe(24)
        if champs.get("actif"):
            e["depuis"] = time.time()
            self.derniere = time.time()
        self.stockage.definir_reglage("servir", e)
        await self.appliquer()
        return self.public()

    async def appliquer(self):
        e = self.etat()
        veut = e["actif"] and e["mode"] == "reseau"
        if veut and not self.serveur:
            # port déjà pris : on le dit au lieu de laisser uvicorn quitter tout le processus
            try:
                essai = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                essai.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                essai.bind(("0.0.0.0", PORT_RESEAU))
                essai.close()
            except OSError:
                self.erreur = f"Le port {PORT_RESEAU} est déjà utilisé sur ce PC."
                return
            self.erreur = None
            self.serveur = uvicorn.Server(uvicorn.Config(self.asgi_reseau, host="0.0.0.0", port=PORT_RESEAU, log_level="warning", interface="asgi3", lifespan="off"))
            self.serveur.install_signal_handlers = lambda: None

            async def servir():
                try:
                    await self.serveur.serve()
                except (SystemExit, Exception) as e:
                    self.erreur = f"Le port {PORT_RESEAU} n'a pas pu être ouvert ({e})."
                    self.serveur = None
            self.tache = asyncio.create_task(servir())
        elif not veut and self.serveur:
            self.serveur.should_exit = True
            try:
                await asyncio.wait_for(self.tache, 5)
            except Exception:
                pass
            self.serveur = self.tache = None

    async def surveiller(self):
        """Coupe le service après `inactivite_min` minutes sans requête (0 = jamais)."""
        while True:
            await asyncio.sleep(30)
            e = self.etat()
            if e["actif"] and e.get("inactivite_min") and time.time() - max(self.derniere, e.get("depuis") or 0) > e["inactivite_min"] * 60:
                await self.modifier({"actif": False})

    async def fermer(self):
        if self.serveur:
            self.serveur.should_exit = True

    # --- intergiciel : garde et journal de /v1 ---------------------------------------------------------------------
    def intergiciel(self, suivant, origine="pc"):
        async def asgi(scope, receive, send):
            if scope["type"] != "http" or not scope["path"].startswith("/v1") or scope.get("edgeslab_v1"):
                return await suivant(scope, receive, send)
            e = self.etat()
            if not e["actif"]:
                return await _repondre(send, 403, "Servir EdgesLab est désactivé : activez-le dans EdgesLab, fenêtre API.")
            # sur le PC lui-même (port 8484, lié à 127.0.0.1), la clé n'est pas demandée
            # corps de la requête : lu une fois pour en tirer le modèle, puis rejoué
            morceaux, fini = [], False
            while not fini:
                m = await receive()
                morceaux.append(m.get("body", b""))
                fini = not m.get("more_body")
            corps = b"".join(morceaux)
            try:
                demande = json.loads(corps) if corps else {}
            except ValueError:
                demande = {}
            rejoue = False

            async def recevoir():
                nonlocal rejoue
                if not rejoue:
                    rejoue = True
                    return {"type": "http.request", "body": corps, "more_body": False}
                return await receive()

            debut, premier, statut, sortie, n_flux = time.time(), None, 0, [], 0

            async def envoyer(m):
                nonlocal premier, statut, n_flux
                if m["type"] == "http.response.start":
                    statut = m["status"]
                elif m["type"] == "http.response.body" and m.get("body"):
                    if premier is None:
                        premier = time.time()
                    b = m["body"]
                    n_flux += b.count(b"data: {")
                    if sum(len(x) for x in sortie) < 200_000:
                        sortie.append(b)
                await send(m)

            try:
                await suivant({**scope, "edgeslab_v1": True}, recevoir, envoyer)
            finally:
                self.derniere = time.time()
                if scope["path"] != "/v1/models":
                    self._journaliser(scope, origine, demande, statut, debut, premier, b"".join(sortie), n_flux)
        return asgi

    def _journaliser(self, scope, origine, demande, statut, debut, premier, sortie, n_flux):
        fin = time.time()
        n_prompt = n_gen = None
        texte = sortie.decode("utf-8", "ignore")
        for ligne in reversed(texte.splitlines() if demande.get("stream") else [texte]):
            try:
                u = json.loads(ligne.removeprefix("data: ")).get("usage")
            except (ValueError, AttributeError):
                continue
            if u:
                n_prompt, n_gen = u.get("prompt_tokens"), u.get("completion_tokens")
                break
        if n_gen is None and demande.get("stream"):
            n_gen = max(0, n_flux - 1)
        generation = fin - (premier or fin)
        client = (scope.get("client") or ("?",))[0]
        self.stockage.ajouter_requete_servie(
            client=client, origine=origine, chemin=scope["path"], modele=demande.get("model"), statut=statut,
            n_prompt=n_prompt, n_gen=n_gen, ttft=(premier - debut) if premier else None, duree=fin - debut,
            ecriture=(n_gen / generation) if n_gen and generation > 0.05 and demande.get("stream") else None, cree=debut)

    # --- port du réseau local --------------------------------------------------------------------------------------
    async def asgi_reseau(self, scope, receive, send):
        if scope["type"] == "lifespan":
            while True:
                m = await receive()
                if m["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif m["type"] == "lifespan.shutdown":
                    await send({"type": "lifespan.shutdown.complete"})
                    return
        if scope["type"] != "http":
            return
        ip = (scope.get("client") or ("0.0.0.0",))[0]
        try:
            privee = ipaddress.ip_address(ip).is_private
        except ValueError:
            privee = False
        if not privee:
            return await _repondre(send, 403, "Réservé au réseau local.")
        if (scope["method"], scope["path"]) not in CHEMINS_RESEAU:
            return await _repondre(send, 404, "Seuls /v1/models et /v1/chat/completions sont servis.")
        entetes = dict(scope.get("headers") or [])
        cle = self.etat().get("cle")
        if not cle or entetes.get(b"authorization", b"").decode() != f"Bearer {cle}":
            return await _repondre(send, 401, "Clé API manquante ou fausse (en-tête Authorization: Bearer ...).")
        maintenant = time.time()
        f = [t for t in self.fenetres.get(ip, []) if maintenant - t < 60]
        if len(f) >= LIMITE_MINUTE:
            return await _repondre(send, 429, f"Limite de {LIMITE_MINUTE} requêtes par minute atteinte.")
        self.fenetres[ip] = f + [maintenant]
        await self.intergiciel(self.app, "reseau")(scope, receive, send)

    # --- analyse -----------------------------------------------------------------------------------------------------
    def stats(self, periode="24h"):
        duree = {"24h": 86400, "7j": 7 * 86400, "30j": 30 * 86400}.get(periode, 86400)
        maintenant = time.time()
        rq = self.stockage.requetes_servies(maintenant - duree)
        n_seaux = 24 if periode == "24h" else 28 if periode == "7j" else 30
        seaux = [[] for _ in range(n_seaux)]
        for r in rq:
            seaux[min(n_seaux - 1, int((r["cree"] - (maintenant - duree)) / duree * n_seaux))].append(r)
        med = lambda xs: statistics.median(xs) if xs else None
        ok = [r for r in rq if 200 <= (r["statut"] or 0) < 300]

        def par(cle):
            d = {}
            for r in rq:
                k = r[cle] or "?"
                x = d.setdefault(k, {"cle": k, "n": 0, "tokens": 0, "ecritures": []})
                x["n"] += 1
                x["tokens"] += r["n_gen"] or 0
                if r["ecriture"]:
                    x["ecritures"].append(r["ecriture"])
            return sorted(({"cle": x["cle"], "n": x["n"], "tokens": x["tokens"], "ecriture": med(x["ecritures"])} for x in d.values()),
                          key=lambda x: -x["n"])

        return {"n": len(rq), "erreurs": len(rq) - len(ok), "tokens": sum(r["n_gen"] or 0 for r in rq),
                "clients": len({r["client"] for r in rq}),
                "ecriture_mediane": med([r["ecriture"] for r in ok if r["ecriture"]]),
                "ttft_mediane": med([r["ttft"] for r in ok if r["ttft"] is not None]),
                "serie": [{"debut": maintenant - duree + i * duree / n_seaux, "n": len(s),
                           "erreurs": sum(1 for r in s if not 200 <= (r["statut"] or 0) < 300)} for i, s in enumerate(seaux)],
                "par_client": par("client"), "par_modele": par("modele"),
                "recentes": self.stockage.requetes_servies(0, 40)}
