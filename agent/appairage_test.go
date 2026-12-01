package main

import (
	"strings"
	"testing"
)

func TestCode(t *testing.T) {
	for i := 0; i < 200; i++ {
		c := nouveauCode()
		if len(c) != 5 || strings.ContainsAny(c, "0O1I") {
			t.Fatalf("code %q", c)
		}
	}
}

func TestLigneCle(t *testing.T) {
	cle := "ssh-ed25519 AAAAC3Nza pc@edgeslab"
	l := ligneCle("/home/pi/.local/bin/edgeslab-agent", cle, "OpenSSH_8.2p1 Ubuntu")
	if !strings.HasPrefix(l, `restrict,port-forwarding,permitopen="127.0.0.1:5900",`) || !strings.HasSuffix(l, `command="/home/pi/.local/bin/edgeslab-agent ssh" `+cle) {
		t.Fatal(l)
	}
	if !strings.HasPrefix(ligneCle("/a", cle, "OpenSSH_7.1"), "no-pty,") {
		t.Fatal("ancien OpenSSH")
	}
	if reCle.MatchString("ssh-ed25519 AAA\ncommand=\"x\"") {
		t.Fatal("clé avec saut de ligne acceptée")
	}
}

func TestScellement(t *testing.T) {
	k := []byte("0123456789abcdef0123456789abcdef")
	h, _ := sceller(k, map[string]string{"cle_pc": "x"})
	var v map[string]string
	if err := ouvrir(k, h, &v); err != nil || v["cle_pc"] != "x" {
		t.Fatal(err)
	}
	if ouvrir([]byte("autre-cle-autre-cle-autre-cle-32"), h, &v) == nil {
		t.Fatal("ouvert avec une autre clé")
	}
}
