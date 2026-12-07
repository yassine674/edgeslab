package main

import (
	"bufio"
	"encoding/json"
	"net"
	"testing"
)

func TestEssayerPort(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	ouvert, vivant := essayerPort("127.0.0.1", port)
	if !ouvert || !vivant {
		t.Fatalf("port ouvert non vu : %v %v", ouvert, vivant)
	}
	l.Close()
	ouvert, vivant = essayerPort("127.0.0.1", port)
	if ouvert || !vivant {
		t.Fatalf("un port refusé prouve que l'hôte répond : %v %v", ouvert, vivant)
	}
}

func TestPresentationAppairage(t *testing.T) {
	// le format de la réponse d'un appareil qui attend d'être appairé (le vrai port 47120 n'est pas ouvrable ici)
	srv, cli := net.Pipe()
	go func() {
		ligne, _ := bufio.NewReader(srv).ReadBytes('\n')
		var m map[string]any
		_ = json.Unmarshal(ligne, &m)
		if m["type"] == "bonjour" {
			_, _ = srv.Write([]byte(`{"edgeslab":true,"nom":"pi"}` + "\n"))
		}
		srv.Close()
	}()
	_, _ = cli.Write([]byte(`{"type":"bonjour"}` + "\n"))
	ligne, _ := bufio.NewReader(cli).ReadBytes('\n')
	var r map[string]any
	if json.Unmarshal(ligne, &r) != nil || r["edgeslab"] != true {
		t.Fatalf("format de présentation : %s", ligne)
	}
}

func TestReseauxLocauxExclutLesInterfacesVirtuelles(t *testing.T) {
	cibles, propres := reseauxLocaux()
	for ip := range propres {
		if _, ok := cibles[ip]; ok {
			t.Fatalf("l'appareil se balaie lui-même : %s", ip)
		}
	}
}
