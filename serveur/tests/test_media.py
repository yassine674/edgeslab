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
