# Comptes et clés : services externes dont l'utilisateur peut saisir une clé d'accès pour débloquer des options.
# Rien n'est obligatoire : sans clé, l'application marche comme avant. La clé reste sur le PC (base de l'application) ;
# l'interface n'en reçoit jamais que les 4 derniers caractères.
import re

SERVICES = {
    "tailscale": {
        "titre": "Tailscale",
        "aide": "Jeton d'API (tskey-api-…) : liste les appareils du tailnet et crée des clés pour y ajouter un edge.",
        "prefixe": "tskey-",
    },
    "huggingface": {
        "titre": "Hugging Face",
        "aide": "Jeton d'accès (hf_…) : modèles à accès restreint et limites de téléchargement plus larges.",
        "prefixe": "hf_",
    },
}


class ErreurCompte(ValueError):
    pass


def nettoyer(service, jeton):
    """Jeton prêt à être gardé, ou ErreurCompte avec un message clair."""
    if service not in SERVICES:
        raise ErreurCompte("service inconnu")
    jeton = (jeton or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_\-]{10,400}", jeton):
        raise ErreurCompte("jeton invalide : lettres, chiffres, tirets et soulignés seulement (10 caractères au moins)")
    if not jeton.startswith(SERVICES[service]["prefixe"]):
        raise ErreurCompte(f"ce jeton ne ressemble pas à un jeton {SERVICES[service]['titre']} (il commence par « {SERVICES[service]['prefixe']} »)")
    return jeton


def fin(jeton):
    return jeton[-4:] if jeton else None
