package main

import (
	"os"
	"strings"
	"testing"
)

func TestListeBlancheSansProcessusSysteme(t *testing.T) {
	// la liste ne doit contenir ni le moteur d'EdgesLab, ni l'agent, ni sshd, ni le réseau
	interdits := []string{"edgeslab-agent", "llama-server", "sshd", "ssh", "NetworkManager", "systemd", "tailscaled"}
	for _, liste := range [][]string{servicesInutiles, processusInutiles} {
		for _, n := range liste {
			for _, i := range interdits {
				if n == i {
					t.Fatalf("%s ne doit pas être arrêté", n)
				}
			}
		}
	}
}

func TestProcessusDeLUtilisateurIgnoreLesAutres(t *testing.T) {
	if pids := processusDeLUtilisateur([]string{"nom-qui-nexiste-pas"}); len(pids) != 0 {
		t.Fatalf("pids inattendus : %v", pids)
	}
	// ce processus de test appartient à l'utilisateur : il est trouvé par son nom
	comm := strings.TrimSpace(lireFichier("/proc/self/comm"))
	if len(processusDeLUtilisateur([]string{comm})) == 0 {
		t.Fatalf("le processus courant (%s, uid %d) aurait dû être trouvé", comm, os.Getuid())
	}
}
