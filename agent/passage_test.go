package main

import (
	"bytes"
	"net"
	"testing"
	"time"
)

func TestSonderTCP(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	ms, err := sonderTCP("127.0.0.1", l.Addr().(*net.TCPAddr).Port, time.Second)
	if err != nil || ms < 0 {
		t.Fatalf("connexion attendue : %v %v", ms, err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	if _, err := sonderTCP("127.0.0.1", port, 300*time.Millisecond); err == nil {
		t.Fatal("un port fermé doit échouer")
	}
}

func TestEcrireDebit(t *testing.T) {
	var b bytes.Buffer
	if err := ecrireDebit(&b, 3); err != nil || b.Len() != 3<<20 {
		t.Fatalf("3 Mio attendus, reçu %d (%v)", b.Len(), err)
	}
}
