package main

import "testing"

func TestChoisirSortiePrendLHdmiActif(t *testing.T) {
	texte := "DSI-1 \"(null) (null) (DSI-1)\"\n  Enabled: yes\nHDMI-A-1 \"Dell Inc. DELL P2425D (HDMI-A-1)\"\n  Enabled: yes\n"
	if s := choisirSortie(texte); s != "HDMI-A-1" {
		t.Fatalf("obtenu %q", s)
	}
	if s := choisirSortie("DSI-1 \"x\"\n  Enabled: no\nVGA-1 \"y\"\n  Enabled: yes\n"); s != "VGA-1" {
		t.Fatalf("obtenu %q", s)
	}
}
