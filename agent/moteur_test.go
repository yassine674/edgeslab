package main

import "testing"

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
