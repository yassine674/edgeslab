# API Tailscale (https://api.tailscale.com/api/v2) avec le jeton d'API de l'utilisateur : liste des appareils du tailnet
# et création d'une clé d'appairage à usage unique pour y ajouter un edge. Le jeton n'est jamais écrit dans un journal.
import time

import httpx

BASE = "https://api.tailscale.com/api/v2"


class ErreurTailscale(Exception):
    pass


class ClientTailscale:
    def __init__(self, jeton, transport=None):
        self._http = httpx.AsyncClient(transport=transport, timeout=10, headers={"Authorization": f"Bearer {jeton}", "User-Agent": "edgeslab/1"})

    async def _appel(self, methode, chemin, **kw):
        try:
            r = await self._http.request(methode, BASE + chemin, **kw)
        except httpx.HTTPError as e:
            raise ErreurTailscale(f"Tailscale injoignable ({type(e).__name__})") from e
        if r.status_code == 401:
            raise ErreurTailscale("jeton refusé par Tailscale (expiré ou mal copié)")
        if r.status_code == 403:
            raise ErreurTailscale("ce jeton n'a pas le droit de faire cela (droits insuffisants)")
        if r.status_code >= 400:
            raise ErreurTailscale(f"Tailscale a répondu {r.status_code}")
        return r.json()

    async def appareils(self):
        """Appareils du tailnet : [{nom, hote, ip, ip_v6, en_ligne, os, vu}]"""
        rep = await self._appel("GET", "/tailnet/-/devices", params={"fields": "default"})
        maintenant = time.time()
        sortie = []
        for d in rep.get("devices", []):
            adresses = d.get("addresses") or []
            ip4 = next((a for a in adresses if "." in a), None)
            en_ligne = d.get("connectedToControl")
            if en_ligne is None:
                vu = d.get("lastSeen")
                en_ligne = bool(vu) and _depuis(vu, maintenant) < 300
            sortie.append({"nom": (d.get("name") or "").split(".")[0] or d.get("hostname"), "hote": d.get("hostname"),
                           "dns": d.get("name"), "ip": ip4, "en_ligne": bool(en_ligne), "os": d.get("os")})
        return sortie

    async def creer_cle(self, duree_s=3600):
        """Clé d'appairage à usage unique, déjà autorisée, qui expire vite (pour un seul edge)."""
        rep = await self._appel("POST", "/tailnet/-/keys", json={
            "capabilities": {"devices": {"create": {"reusable": False, "ephemeral": False, "preauthorized": True}}},
            "expirySeconds": int(duree_s), "description": "EdgesLab : ajout d'un edge"})
        if not rep.get("key"):
            raise ErreurTailscale("Tailscale n'a pas renvoyé de clé")
        return rep["key"]


def _depuis(iso, maintenant):
    from datetime import datetime
    try:
        return maintenant - datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 10 ** 9
