package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestLireTampons(t *testing.T) {
	journal := []string{
		"0.00.10 I load_tensors:   CPU_Mapped model buffer size =   271.81 MiB",
		"0.00.20 I llama_context:        CPU  output buffer size =     1.00 MiB",
		"0.00.30 I llama_kv_cache:        CPU KV buffer size =    24.00 MiB",
		"0.00.31 I llama_kv_cache:        CPU KV buffer size =    15.00 MiB",
		"llama_context:      CUDA0 compute buffer size =    28.94 MiB",
		"llama_context:  CUDA_Host compute buffer size =     1.06 MiB",
		"srv  load_model: initializing, n_slots = 1",
	}
	got := lireTampons(journal)
	mio := int64(1024 * 1024)
	if got["cache_kv"] != 39*mio || got["sortie"] != mio || got["calcul"] != 30*mio {
		t.Fatalf("tampons lus : %v", got)
	}
	if got["poids"] < 271*mio || got["poids"] > 272*mio {
		t.Fatalf("poids : %d", got["poids"])
	}
	if lireTampons([]string{"rien"}) != nil {
		t.Fatal("un journal sans tampon doit donner nil")
	}
}

func TestLireCouches(t *testing.T) {
	j := []string{"llm_load_tensors: offloading 22 repeating layers to GPU", "load_tensors: offloaded 22/29 layers to GPU"}
	if c := lireCouches(j); len(c) != 2 || c[0] != 22 || c[1] != 29 {
		t.Fatalf("couches : %v", c)
	}
	if lireCouches([]string{"rien"}) != nil {
		t.Fatal("sans ligne : nil")
	}
}

func TestCauseArret(t *testing.T) {
	err := exec.Command("sh", "-c", "kill -KILL $$").Run()
	if c, _ := causeArret(err, 3, 4, true); c != "memoire" {
		t.Fatalf("KILL + oom_kill monté : %s", c)
	}
	if c, _ := causeArret(err, 0, 0, false); c != "memoire" {
		t.Fatalf("KILL sans compteur oom (noyau ancien) : %s", c)
	}
	if c, _ := causeArret(err, 4, 4, true); c != "tue" {
		t.Fatalf("KILL sans oom : %s", c)
	}
	err = exec.Command("sh", "-c", "kill -SEGV $$").Run()
	if c, _ := causeArret(err, 0, 0, true); c != "plantage" {
		t.Fatalf("SEGV : %s", c)
	}
	err = exec.Command("sh", "-c", "exit 3").Run()
	if c, txt := causeArret(err, 0, 0, true); c != "code" || txt != "llama-server s'est arrêté (code 3)" {
		t.Fatalf("code 3 : %s %s", c, txt)
	}
}

func TestTamponsRepartis(t *testing.T) {
	j := []string{
		"load_tensors:   CPU_Mapped model buffer size =    28.00 MiB",
		"load_tensors: RPC0[192.168.1.20:50052] model buffer size =   100.00 MiB",
		"load_tensors: RPC1[192.168.1.21:41000] model buffer size =    50.00 MiB",
		"llama_kv_cache: RPC0[192.168.1.20:50052] KV buffer size =    10.00 MiB",
		"llama_context:        CPU  output buffer size =     1.00 MiB",
	}
	mio := int64(1024 * 1024)
	local := lireTampons(j)
	if local["poids"] != 28*mio || local["sortie"] != mio || local["cache_kv"] != 0 {
		t.Fatalf("local : %v", local)
	}
	d := lireTamponsDistants(j)
	if d["192.168.1.20:50052"]["poids"] != 100*mio || d["192.168.1.20:50052"]["cache_kv"] != 10*mio || d["192.168.1.21:41000"]["poids"] != 50*mio {
		t.Fatalf("distants : %v", d)
	}
	if lireTamponsDistants(j[:1]) != nil {
		t.Fatal("sans aide : nil")
	}
}

func TestAdresseLocale(t *testing.T) {
	if adresseLocale("0.0.0.0") || adresseLocale("203.0.113.9") || adresseLocale("pas-une-ip") {
		t.Fatal("adresse étrangère acceptée")
	}
	if !adresseLocale("127.0.0.1") {
		t.Fatal("boucle locale refusée")
	}
}

func TestTrouverServeurMistralrs(t *testing.T) {
	d := t.TempDir()
	if err := os.WriteFile(filepath.Join(d, "mistralrs"), []byte("#!/bin/sh\necho mistralrs 0.9.5\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if b := trouverServeur(d); filepath.Base(b) != "mistralrs" {
		t.Fatalf("mistralrs non trouvé : %q", b)
	}
	if ok, v, peri := verifierMoteur(filepath.Join(d, "mistralrs")); !ok || v != "mistralrs 0.9.5" || peri != "" {
		t.Fatalf("essai : %v %q %q", ok, v, peri)
	}
}

func TestVerifierDllama(t *testing.T) {
	d := t.TempDir()
	// dllama réel : « Unsupported mode » et code 1 sans mode ; dllama-api ne démarre pas sans modèle
	if err := os.WriteFile(filepath.Join(d, "dllama"), []byte("#!/bin/sh\necho '🚨 Critical error: Unsupported mode'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(d, "dllama-api"), []byte("#!/bin/sh\nexit 134\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if ok, v, _ := verifierMoteur(filepath.Join(d, "dllama-api")); !ok || v != "distributed-llama" {
		t.Fatalf("dllama refusé : %v %q", ok, v)
	}
	if err := os.WriteFile(filepath.Join(d, "dllama"), []byte("#!/bin/sh\necho 'GLIBC_2.99 not found'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if ok, _, _ := verifierMoteur(filepath.Join(d, "dllama-api")); ok {
		t.Fatal("un dllama qui ne démarre pas est accepté")
	}
}

func TestFichierModeleAccepte(t *testing.T) {
	for nom, ok := range map[string]bool{"a/m.gguf": true, "ggml-small.bin": true, "x/dllama/dllama_model_qwen3_0.6b_q40.m": true,
		"x/dllama/dllama_tokenizer_qwen3_0.6b.t": true, "x/script.sh": false, "x/autre.m": false, "x/dllama_model_x.sh": false} {
		if fichierModeleAccepte(nom) != ok {
			t.Errorf("%s : attendu %v", nom, ok)
		}
	}
}
