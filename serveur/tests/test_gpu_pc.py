import json

from edgeslab import gpu_pc


def _dri(tmp_path, *noms):
    d = tmp_path / "dri"
    d.mkdir()
    for n in noms:
        (d / n).write_text("")
    return d


def test_noeuds_rendu_ignore_la_carte_ecran(tmp_path):
    d = _dri(tmp_path, "card1", "renderD128", "renderD129")
    assert gpu_pc.noeuds_rendu(d) == ["renderD128", "renderD129"]


def test_sans_gpu_pas_de_vulkan(tmp_path):
    assert not gpu_pc.vulkan_possible(tmp_path / "absent", tmp_path / "nvidiactl")
    e = gpu_pc.etat({}, tmp_path / "absent", tmp_path, tmp_path / "nvidiactl")
    assert e["gpus"] == [] and not e["vulkan"] and not e["detecte_par_bureau"]


def test_resume_du_bureau_et_gpu_bien_recu(tmp_path):
    d = _dri(tmp_path, "renderD128")
    env = {"EDGESLAB_GPU": json.dumps({"gpus": [
        {"nom": "Intel UHD 620", "marque": "intel", "noeud": "renderD128"},
        {"nom": "RTX 4060", "marque": "nvidia", "noeud": None}],
        "manque": "nvidia-container-toolkit absent"})}
    e = gpu_pc.etat(env, d, tmp_path, tmp_path / "nvidiactl")
    assert [(g["nom"], g["recu"]) for g in e["gpus"]] == [("Intel UHD 620", True), ("RTX 4060", False)]
    assert e["vulkan"] and e["detecte_par_bureau"] and e["manque"].startswith("nvidia-container-toolkit")


def test_sans_bureau_le_conteneur_dit_ce_qu_il_voit(tmp_path):
    d = _dri(tmp_path, "renderD128")
    sysd = tmp_path / "sys" / "renderD128" / "device"
    sysd.mkdir(parents=True)
    (sysd / "vendor").write_text("0x1002\n")
    (sysd / "device").write_text("0x1681\n")
    e = gpu_pc.etat({}, d, tmp_path / "sys", tmp_path / "nvidiactl")
    assert e["gpus"] == [{"nom": "0x1002:0x1681", "marque": "amd", "noeud": "renderD128", "recu": True}]


def test_nvidia_seule_suffit_pour_vulkan(tmp_path):
    (tmp_path / "nvidiactl").write_text("")
    assert gpu_pc.vulkan_possible(tmp_path / "absent", tmp_path / "nvidiactl")
