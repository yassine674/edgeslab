package main

import (
	"os"
	"path/filepath"
	"testing"
)

func fausseInterface(t *testing.T, racine, nom string, fichiers []string, lien string) {
	t.Helper()
	base := filepath.Join(racine, nom)
	if err := os.MkdirAll(base, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, f := range fichiers {
		if err := os.MkdirAll(filepath.Join(base, f), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if lien != "" {
		if err := os.Symlink(lien, filepath.Join(base, "device")); err != nil {
			t.Fatal(err)
		}
	}
}

func TestTypeInterface(t *testing.T) {
	r := t.TempDir()
	fausseInterface(t, r, "wlan0", []string{"wireless"}, "")
	fausseInterface(t, r, "eth0", nil, "../../../devices/platform/soc/ethernet")
	fausseInterface(t, r, "enx1234", nil, "../../../devices/pci0000:00/usb1/1-1/1-1:1.0")
	fausseInterface(t, r, "docker0", nil, "")
	fausseInterface(t, r, "tailscale0", nil, "")
	fausseInterface(t, r, "dummy0", nil, "")
	attendu := map[string]string{"wlan0": "wifi", "eth0": "ethernet", "enx1234": "usb", "docker0": "", "tailscale0": "tunnel", "dummy0": ""}
	for nom, t0 := range attendu {
		if got := typeInterface(r, nom); got != t0 {
			t.Errorf("%s : %q, attendu %q", nom, got, t0)
		}
	}
}

func TestVitesseInterface(t *testing.T) {
	r := t.TempDir()
	fausseInterface(t, r, "eth0", nil, "")
	if err := os.WriteFile(filepath.Join(r, "eth0", "speed"), []byte("1000\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if v := vitesseInterface(r, "eth0"); v != 1000 {
		t.Errorf("vitesse %d", v)
	}
	if err := os.WriteFile(filepath.Join(r, "eth0", "speed"), []byte("-1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if v := vitesseInterface(r, "eth0"); v != 0 {
		t.Errorf("lien coupé : %d", v)
	}
}
