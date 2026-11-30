# sécurité des échanges entre le PC et les appareils, sur le réseau local.
#
# - L'interface web n'écoute que sur le PC lui-même (127.0.0.1) : personne sur le réseau
#   ne peut l'ouvrir.
# - Les appareils parlent au PC sur un port à part, en TLS (chiffré). Ce port ne sert que
#   les adresses des agents (/api/agent/...) et le script d'installation.
# - Le PC a son propre certificat, créé au premier lancement. Les appareils ne font pas
#   confiance à une autorité : ils retiennent l'empreinte de la clé publique du PC
#   (« épinglage », comme les empreintes de SSH). Un faux PC sur le réseau ne peut donc
#   ni lire les échanges, ni recevoir la clé d'un appareil.
# - Dans l'autre sens, chaque appareil prouve son identité avec sa clé, acceptée seulement
#   après approbation dans l'interface (ou avec un jeton d'installation à usage unique).
import base64
import datetime
import hashlib
import socket
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

# seules adresses servies sur le port des appareils
CHEMINS_AGENTS = ("/api/agent/", "/installer.sh")


def certificat(dossier: Path):
    """Certificat TLS du PC (créé une seule fois). Renvoie (certificat, clé privée, empreinte)."""
    dossier = Path(dossier) / "tls"
    cert, cle = dossier / "pc.crt", dossier / "pc.key"
    if not (cert.exists() and cle.exists()):
        dossier.mkdir(parents=True, exist_ok=True)
        privee = ec.generate_private_key(ec.SECP256R1())
        nom = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"EdgesLab {socket.gethostname()}")])
        maintenant = datetime.datetime.now(datetime.timezone.utc)
        c = (x509.CertificateBuilder().subject_name(nom).issuer_name(nom).public_key(privee.public_key())
             .serial_number(x509.random_serial_number())
             .not_valid_before(maintenant - datetime.timedelta(days=1))
             .not_valid_after(maintenant + datetime.timedelta(days=3650))
             .sign(privee, hashes.SHA256()))
        cle.touch(mode=0o600)
        cle.write_bytes(privee.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                             serialization.NoEncryption()))
        cert.write_bytes(c.public_bytes(serialization.Encoding.PEM))
    return cert, cle, empreinte(cert)


def empreinte(cert: Path):
    """Empreinte de la clé publique, au format de curl --pinnedpubkey : sha256//<base64>."""
    c = x509.load_pem_x509_certificate(Path(cert).read_bytes())
    spki = c.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    return "sha256//" + base64.b64encode(hashlib.sha256(spki).digest()).decode()


def empreinte_courte(e: str):
    """Version lisible à comparer à l'œil (ex. 3F9A-07C2-B1D4-E856), identique côté agent."""
    h = base64.b64decode(e.removeprefix("sha256//"))[:8].hex().upper()
    return "-".join(h[i:i + 4] for i in range(0, 16, 4))


class SeulementAgents:
    """Enveloppe ASGI du port des appareils : tout ce qui n'est pas pour un agent est refusé."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] in ("http", "websocket") and not scope["path"].startswith(CHEMINS_AGENTS):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 4003})
            else:
                await send({"type": "http.response.start", "status": 404,
                            "headers": [(b"content-type", b"text/plain; charset=utf-8")]})
                await send({"type": "http.response.body", "body": "introuvable".encode()})
            return
        await self.app(scope, receive, send)
