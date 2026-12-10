package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestClasserSupport(t *testing.T) {
	cas := map[string]string{
		"/sys/devices/pci0000:00/0000:00:1d.0/0000:3d:00.0/nvme/nvme0/nvme0n1": "nvme",
		"/sys/devices/platform/soc/mmc_host/mmc0/mmc0:0001/block/mmcblk0":      "sd_emmc",
		"/sys/devices/platform/xhci/usb2/2-1/host0/target0:0:0/block/sda":      "usb",
		"/sys/devices/pci0000:00/ata1/host0/target0:0:0/block/sda":             "sata",
		"": "",
	}
	for chemin, attendu := range cas {
		if got := classerSupport(chemin); got != attendu {
			t.Errorf("classerSupport(%q) = %q, attendu %q", chemin, got, attendu)
		}
	}
}

func TestMesurerDebitLecture(t *testing.T) {
	dossier := t.TempDir()
	if plusGrosModele(dossier) != "" {
		t.Fatal("aucun modèle : rien à mesurer")
	}
	os.MkdirAll(filepath.Join(dossier, "modeles", "org--m--Q4_K_M"), 0o755)
	f := filepath.Join(dossier, "modeles", "org--m--Q4_K_M", "m.gguf")
	if err := os.WriteFile(f, make([]byte, 40<<20), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := plusGrosModele(dossier); got != f {
		t.Fatalf("plusGrosModele = %q", got)
	}
	d, err := mesurerDebitLecture(f)
	if err != nil || d <= 0 {
		t.Fatalf("débit = %v, err = %v", d, err)
	}
	petit := filepath.Join(dossier, "modeles", "org--m--Q4_K_M", "petit.gguf")
	os.WriteFile(petit, make([]byte, 1<<20), 0o644)
	if _, err := mesurerDebitLecture(petit); err == nil {
		t.Fatal("un fichier trop petit ne donne pas de mesure")
	}
}
