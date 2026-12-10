package main

import (
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestParsePMIC(t *testing.T) {
	sortie := `  3V7_WL_SW_A current(1)=0.01098901A
 VDD_CORE_A current(7)=2.00000000A
 3V3_SYS_A current(2)=0.10000000A
 3V7_WL_SW_V volt(8)=3.69999000V
 VDD_CORE_V volt(15)=0.80000000V
 3V3_SYS_V volt(9)=3.30000000V
 EXT5V_V volt(24)=4.95000000V`
	w, ok := parsePMIC(sortie)
	want := 0.01098901*3.69999 + 2.0*0.8 + 0.1*3.3
	if !ok || math.Abs(w-want) > 1e-6 {
		t.Fatalf("pmic: %v %v, attendu %v", w, ok, want)
	}
	if _, ok := parsePMIC("rien d'utile"); ok {
		t.Fatal("une sortie vide ne doit pas donner de puissance")
	}
}

func TestRaplPuissance(t *testing.T) {
	r := &rapl{dispo: true, max: 1000000000}
	t0 := time.Unix(100, 0)
	if _, ok := r.depuis("5000000", t0); ok {
		t.Fatal("la première lecture n'a pas de référence")
	}
	w, ok := r.depuis("15000000", t0.Add(2*time.Second)) // 10 J en 2 s
	if !ok || math.Abs(w-5) > 1e-9 {
		t.Fatalf("rapl: %v %v", w, ok)
	}
	// le compteur repart de zéro : 999 990 000 -> 10 000 000 = 20 J
	r.dernier, r.t = 999990000, t0
	w, ok = r.depuis("10000", t0.Add(time.Second))
	if !ok || math.Abs(w-0.02) > 1e-9 {
		t.Fatalf("rapl bouclage: %v %v", w, ok)
	}
	if _, ok := r.depuis("pas un nombre", t0.Add(3*time.Second)); ok {
		t.Fatal("valeur illisible")
	}
}

func TestPuissanceINA(t *testing.T) {
	d := filepath.Join(t.TempDir(), "6-0040", "iio:device0")
	os.MkdirAll(d, 0o755)
	os.WriteFile(filepath.Join(d, "rail_name_0"), []byte("POM_5V_IN\n"), 0o644)
	os.WriteFile(filepath.Join(d, "in_power0_input"), []byte("2189\n"), 0o644)
	w, ok := puissanceINA(filepath.Dir(filepath.Dir(d)))
	if !ok || math.Abs(w-2.189) > 1e-9 {
		t.Fatalf("ina: %v %v", w, ok)
	}
}
