# erreurs montrées à l'utilisateur : une phrase qui dit ce qui s'est passé et quoi faire, jamais le journal brut du
# moteur ni un nom d'exception.
import re

CHARGEMENT = "le moteur n'a pas pu charger le modèle"
# (motif dans le texte brut, phrase affichée à sa place) ; le premier qui correspond l'emporte
PHRASES = [
    (r"error loading model architecture|unknown model architecture",
     "le moteur de cet appareil ne connaît pas ce type de modèle (trop récent) : choisissez un autre modèle ou un autre appareil"),
    (r"failed to allocate|out of memory|cudaMalloc|unable to allocate|bad_alloc",
     "pas assez de mémoire pour charger le modèle : réduisez le contexte ou prenez une version plus légère"),
    (r"invalid magic|tensor '.*' data is not within|file bounds|failed to read tensor",
     "le fichier du modèle est incomplet ou abîmé : supprimez-le de l'appareil puis renvoyez-le"),
    (r"GGML_ASSERT|CUDA error|Segmentation fault|core dumped",
     "le moteur a planté : essayez un contexte plus court ou une autre version du modèle"),
    (r"unexpected EOF", "la connexion avec le moteur s'est coupée (moteur arrêté ou carte redémarrée) : réessayez"),
    (r"peer closed connection|incomplete message body", "le téléchargement s'est coupé : relancez-le, il reprendra"),
    (r"SSH connection closed|Connection lost", "la liaison avec l'appareil s'est coupée pendant l'opération : réessayez"),
    (r"^open failed$", "impossible d'écrire sur l'appareil : vérifiez qu'il reste de la place sur son disque"),
]
EXCEPTIONS = {"TimeoutError": "pas de réponse à temps", "ConnectionRefusedError": "connexion refusée",
              "ConnectionResetError": "connexion coupée", "gaierror": "nom introuvable sur le réseau"}


def clair(texte):
    brut = str(texte or "")
    for motif, phrase in PHRASES:
        if re.search(motif, brut):
            return phrase
    if brut.startswith(CHARGEMENT + " : ") and " | " in brut:
        return f"{CHARGEMENT} (détail : {brut.rsplit(' | ', 1)[1].strip()[-160:]})"
    for nom, phrase in EXCEPTIONS.items():
        brut = re.sub(rf"\b{nom}\b", phrase, brut)
    return brut
