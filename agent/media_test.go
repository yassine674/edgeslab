package main

import "testing"

func TestTexteWhisper(t *testing.T) {
	j := []byte(`{"transcription":[{"text":" Bonjour,"},{"text":" je teste la dictée. "}]}`)
	if s, err := texteWhisper(j); err != nil || s != "Bonjour, je teste la dictée." {
		t.Fatalf("%q %v", s, err)
	}
}

func TestLireEtape(t *testing.T) {
	n, total, v, ok := lireEtape("  |=========>          | 3/8 - 2.41s/it")
	if !ok || n != 3 || total != 8 || v != 2.41 {
		t.Fatalf("%d %d %v %v", n, total, v, ok)
	}
	if _, _, v, ok := lireEtape("|===| 1/1 - 4.00it/s"); !ok || v != 0.25 {
		t.Fatalf("it/s : %v", v)
	}
	if _, _, _, ok := lireEtape("sampling completed"); ok {
		t.Fatal("ligne sans étape")
	}
}

func TestRecevoirModeleWhisper(t *testing.T) {
	c := &Config{Dossier: t.TempDir()}
	if err := recevoirFichier(c, "x/script.sh", 1, 0); err == nil {
		t.Fatal("fichier quelconque accepté")
	}
	if err := recevoirFichier(c, "x/poids.bin", 1, 0); err == nil {
		t.Fatal(".bin sans le préfixe ggml- accepté")
	}
}
