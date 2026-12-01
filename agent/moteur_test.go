package main

import (
	"os/exec"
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
