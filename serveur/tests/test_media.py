import io
import wave

from edgeslab import media as M


def wav(secondes, frequence=16000):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(frequence)
        w.writeframes(b"\x00\x00" * int(secondes * frequence))
    return b.getvalue()


def test_duree_wav():
    assert abs(M.duree_wav(wav(2.5)) - 2.5) < 1e-6
    assert M.duree_wav(b"pas un wav") is None


def test_catalogue():
    ids = [m["id"] for m in M.CATALOGUE]
    assert len(ids) == len(set(ids))
    for m in M.CATALOGUE:
        assert m["categorie"] in M.CATEGORIES and m["taille_octets"] > 0 and m["licence"]
        assert m["id"] == f"{m['depot']}:{m['format']}"
    assert M.fiche("ggerganov/whisper.cpp:base-q5_1")["fichier"] == "ggml-base-q5_1.bin"


class _Concentrateur:
    def __init__(self, materiel):
        self.materiel = materiel

    def etat(self, _id):
        return {"materiel": self.materiel}


def test_archive_outils_selon_l_appareil(tmp_path):
    (tmp_path / "outils-linux-arm64.tar.gz").write_bytes(b"x")
    m = M.Media(None, _Concentrateur({"os": "linux", "architecture": "arm64"}), None, None, None, tmp_path / "images", tmp_path)
    assert m.archive_outils("a").name == "outils-linux-arm64.tar.gz"
    m.c = _Concentrateur({"os": "linux", "architecture": "riscv64"})
    assert m.archive_outils("a") is None


def test_une_image_creee_dans_une_discussion_devient_la_reponse_de_l_assistant(tmp_path):
    from edgeslab.stockage import Stockage
    st = Stockage(tmp_path / "t.db")
    d = st.creer_discussion("a1", "Green-Sky/SD-Turbo-GGUF:q8_0", {})
    m = M.Media(st, None, None, None, None, tmp_path / "images")
    m.noter_dans_discussion(d, "tache1", {"prompt": "un chat", "etapes": 4, "graine": 7}, {"duree_s": 31.5})
    msg = st.discussion(d)["messages"][-1]
    assert msg["role"] == "assistant" and msg["contenu"] == ""
    assert msg["mesures"]["image"] == "tache1" and msg["mesures"]["prompt"] == "un chat" and msg["mesures"]["duree_s"] == 31.5


def test_decrire_une_image_vide_est_refuse(tmp_path):
    import pytest
    from edgeslab.appareils import ErreurAppareil
    from edgeslab.stockage import Stockage
    st = Stockage(tmp_path / "t.db")
    d = st.creer_discussion("a1", "m", {})
    m = M.Media(st, None, None, None, None, tmp_path / "images")
    with pytest.raises(ErreurAppareil):
        m.lancer_dans_discussion(d, "   ")


def test_les_reglages_d_image_du_plus_sont_transmis_et_la_graine_vide_reste_aleatoire(tmp_path):
    from edgeslab.stockage import Stockage
    st = Stockage(tmp_path / "t.db")
    d = st.creer_discussion("a1", "m", {})
    m = M.Media(st, None, None, None, None, tmp_path / "images")
    vus = []
    m.lancer_image = lambda app, mod, reg, discussion=None: vus.append(reg) or "t"
    m.lancer_dans_discussion(d, "un chat", {"etapes": 8, "largeur": 384, "hauteur": 384, "graine": 99, "inconnu": 1})
    m.lancer_dans_discussion(d, "un chien", {"etapes": 2, "graine": None})
    assert vus[0] == {"graine": 99, "etapes": 8, "largeur": 384, "hauteur": 384, "prompt": "un chat"}
    assert vus[1]["etapes"] == 2 and vus[1]["graine"] > 0 and "inconnu" not in vus[0]
