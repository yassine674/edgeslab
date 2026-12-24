package main

import "testing"

func TestCibleLocale(t *testing.T) {
	cas := map[string]bool{
		"192.168.1.5": true, "169.254.3.4": true, "8.8.8.8": false,
		"fe80::1%lo": true, "fe80::1": false, "fe80::1%nexistepas0": false, "2001:db8::1%lo": false,
		"192.168.1.5%lo": false, "pas-une-adresse": false,
	}
	for s, attendu := range cas {
		if _, ok := cibleLocale(s); ok != attendu {
			t.Errorf("cibleLocale(%q) = %v, attendu %v", s, ok, attendu)
		}
	}
}
