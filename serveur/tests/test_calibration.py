# Calibration automatique : le moteur de l'appareil d'abord (3 mesures), puis chaque candidat que l'exécution demande
# d'essayer ; terminée quand plus rien n'attend de mesure.
from edgeslab import calibration as CA
from edgeslab import moteurs as MO
from edgeslab.appareils import ErreurAppareil


class Stockage:
    def __init__(self, vitesses):
        self.v = vitesses

    def vitesses(self, appareil, limite=200, modele=None):
        return [x for x in self.v if x.get("modele") == modele]

    def modele(self, id_):
        return {"id": id_, "architecture": {}}


class Conc:
    def etat(self, _id):
        return {"en_ligne": True, "moteur_choisi": {"variante": MO.JETSON_CUDA10}, "materiel": {}}


class Execution:
    def __init__(self, reponse):
        self.reponse = reponse

    def moteur_pour(self, _a, _m):
        if isinstance(self.reponse, Exception):
            raise self.reponse
        return self.reponse


def _cal(vitesses, reponse=(None, None)):
    return CA.Calibration(Stockage(vitesses), Conc(), Execution(reponse), None, None, None, None, None)


def _v(variante, n):
    return [{"modele": CA.REFERENCE, "ecriture": 20, "moteur": f"{variante}:b"} for _ in range(n)]


def test_moteur_de_l_appareil_d_abord():
    assert _cal(_v(MO.JETSON_CUDA10, 1)).reste("x") == 2


def test_candidat_a_essayer_puis_fini():
    v = _v(MO.JETSON_CUDA10, 3)
    assert _cal(v, (MO.GROUPE_VULKAN, "essai mesuré de llama.cpp Vulkan (1/3)")).reste("x") == 1
    assert _cal(v, (MO.GROUPE_VULKAN, "mesuré 1.5 fois plus rapide")).reste("x") == 0
    assert _cal(v, (None, None)).reste("x") == 0


def test_modele_illisible_rien_a_calibrer():
    assert _cal(_v(MO.JETSON_CUDA10, 3), ErreurAppareil("illisible", "moteur")).reste("x") == 0


def test_les_decoupages_ne_comptent_pas():
    v = [{**x, "reparti": 1} for x in _v(MO.JETSON_CUDA10, 3)]
    assert _cal(v).reste("x") == 3
