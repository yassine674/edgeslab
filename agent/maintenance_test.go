package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestScriptDeMaintenance(t *testing.T) {
	d := t.TempDir()
	chemin := ecrireScript(d)
	info, err := os.Stat(chemin)
	if err != nil || info.Mode().Perm()&0o100 == 0 {
		t.Fatalf("script absent ou non exécutable : %v", err)
	}
	if ecrireScript(d) != chemin {
		t.Fatal("une seconde écriture doit rendre le même chemin")
	}
	os.WriteFile(filepath.Join(d, "edgeslab"), []byte("#!/bin/sh\n# un autre programme\n"), 0o755)
	if ecrireScript(d) != "" {
		t.Fatal("un fichier qui n'est pas à nous ne doit pas être écrasé")
	}
}
