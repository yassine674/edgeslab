package main

import "testing"

func TestStatProcessus(t *testing.T) {
	// champs : pid (comm) état ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt utime stime
	s := "4242 (llama server) S 1 4242 4242 0 -1 4194304 9000 0 137 0 250 50 0 0 20 0 4 0"
	maj, cpu := statProcessus(s)
	if maj != 137 || cpu != 3 {
		t.Fatalf("défauts %d, cpu %v", maj, cpu)
	}
	if m, c := statProcessus("vide"); m != 0 || c != 0 {
		t.Fatal("texte invalide : zéro")
	}
}

func TestCompterCoeurs(t *testing.T) {
	for liste, n := range map[string]int{"0-3": 4, "0-1": 2, "0-1,3": 3, "0": 1, "0-3,6-7\n": 6, "": 0} {
		if got := compterCoeurs(liste); got != n {
			t.Fatalf("%q : %d au lieu de %d", liste, got, n)
		}
	}
}

func TestPressionMemoire(t *testing.T) {
	p := pressionMemoire("some avg10=12.50 avg60=3.00 avg300=1.00 total=123\nfull avg10=2.00 avg60=0 avg300=0 total=1")
	if p == nil || *p != 12.5 {
		t.Fatalf("pression : %v", p)
	}
	if pressionMemoire("") != nil {
		t.Fatal("absente : nil")
	}
}
