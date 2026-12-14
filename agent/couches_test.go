package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

// petit GGUF : une clé, trois tenseurs (deux de la couche 0, un de la couche 1), données alignées sur 32 octets
func ecrireGGUF(t *testing.T, chemin string) {
	var b bytes.Buffer
	e := func(v any) { _ = binary.Write(&b, binary.LittleEndian, v) }
	ch := func(s string) { e(uint64(len(s))); b.WriteString(s) }
	b.WriteString("GGUF")
	e(uint32(3))
	e(uint64(3))
	e(uint64(1))
	ch("general.name")
	e(uint32(8))
	ch("essai")
	for i, n := range []string{"blk.0.attn_q.weight", "blk.0.ffn_up.weight", "blk.1.attn_q.weight"} {
		ch(n)
		e(uint32(1))
		e(uint64(8))
		e(uint32(0))
		e(uint64(i * 64))
	}
	for b.Len()%32 != 0 {
		b.WriteByte(0)
	}
	b.Write(make([]byte, 192))
	if err := os.WriteFile(chemin, b.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestPlagesCouches(t *testing.T) {
	f := filepath.Join(t.TempDir(), "m.gguf")
	ecrireGGUF(t, f)
	c, err := plagesCouches(f)
	if err != nil {
		t.Fatal(err)
	}
	if len(c) != 2 || len(c[0]) != 2 || len(c[1]) != 1 {
		t.Fatalf("couches lues : %+v", c)
	}
	if c[0][1].fin != c[1][0].debut || c[1][0].fin-c[1][0].debut != 64 {
		t.Fatalf("plages : %+v", c)
	}
}

func TestCheminModeleEtMorceaux(t *testing.T) {
	if cheminModele([]string{"-c", "4096", "-m", "{MODELES}/a/b.gguf"}, "/d") != "/d/a/b.gguf" {
		t.Fatal("chemin du modèle")
	}
	l := fichiersModele("/x/m-00001-of-00003.gguf")
	if len(l) != 3 || l[2] != "/x/m-00003-of-00003.gguf" {
		t.Fatalf("morceaux : %v", l)
	}
}
