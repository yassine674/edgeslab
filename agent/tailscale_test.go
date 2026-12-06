package main

import "testing"

func TestIPTailscale(t *testing.T) {
	if got := ipTailscale("100.88.14.3\nfd7a:115c:a1e0::1\n"); got != "100.88.14.3" {
		t.Fatalf("ip = %q", got)
	}
	for _, s := range []string{"", "192.168.1.5", "8.8.8.8", "100.128.0.1", "pas une adresse"} {
		if ipTailscale(s) != "" {
			t.Fatalf("%q n'est pas une adresse Tailscale", s)
		}
	}
}

func TestNomTailscale(t *testing.T) {
	if got := nomTailscale([]byte(`{"Self":{"DNSName":"jetson.tail3db437.ts.net."}}`)); got != "jetson.tail3db437.ts.net" {
		t.Fatalf("nom = %q", got)
	}
	if nomTailscale([]byte("pas du json")) != "" {
		t.Fatal("nom vide attendu")
	}
}
