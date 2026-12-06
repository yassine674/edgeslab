package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"
)

func TestTicketDeLigne(t *testing.T) {
	if got := ticketDeLigne("dumbpipe connect-tcp endpointabc123"); got != "endpointabc123" {
		t.Fatalf("ticket = %q", got)
	}
	for _, l := range []string{"", "Forwarding incoming requests to '127.0.0.1:22'.", "To connect, use e.g.:", "using secret key aa"} {
		if ticketDeLigne(l) != "" {
			t.Fatalf("ligne ignorée attendue : %q", l)
		}
	}
}

func TestConfigIrohSecretStable(t *testing.T) {
	c := &Config{Dossier: t.TempDir()}
	a := lireConfigIroh(c)
	if len(a.Secret) != 64 {
		t.Fatal("secret de 32 octets attendu")
	}
	if b := lireConfigIroh(c); b.Secret != a.Secret {
		t.Fatal("le secret doit rester le même d'un lancement à l'autre")
	}
}

func archiveDeTest(t *testing.T, contenu string) ([]byte, string) {
	var tampon bytes.Buffer
	gz := gzip.NewWriter(&tampon)
	tw := tar.NewWriter(gz)
	_ = tw.WriteHeader(&tar.Header{Name: "./dumbpipe", Mode: 0o755, Size: int64(len(contenu)), Typeflag: tar.TypeReg})
	_, _ = tw.Write([]byte(contenu))
	tw.Close()
	gz.Close()
	somme := sha256.Sum256(tampon.Bytes())
	return tampon.Bytes(), hex.EncodeToString(somme[:])
}

func TestExtraireDumbpipeVerifieLEmpreinte(t *testing.T) {
	archive, somme := archiveDeTest(t, "#!/bin/sh\n")
	dest := filepath.Join(t.TempDir(), "dumbpipe")
	if err := extraireDumbpipe(archive, somme, dest); err != nil {
		t.Fatal(err)
	}
	if st, err := os.Stat(dest); err != nil || st.Mode()&0o100 == 0 {
		t.Fatal("programme exécutable attendu")
	}
	if err := extraireDumbpipe(archive, "00"+somme[2:], filepath.Join(t.TempDir(), "x")); err == nil {
		t.Fatal("une archive à l'empreinte différente doit être refusée")
	}
}
