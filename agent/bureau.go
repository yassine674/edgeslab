package main

// Bureau graphique de l'appareil : l'éteindre libère de la mémoire (jusqu'à environ 500 Mo sur une
// Jetson Nano) pour le modèle, le rallumer rend l'écran. Seul le gestionnaire de session (gdm3,
// lightdm ou sddm) est démarré ou arrêté, et seulement par « sudo -n systemctl » : install.sh
// autorise exactement ces commandes, rien d'autre.

import (
	"errors"
	"os/exec"
	"strings"
)

var gestionnairesBureau = []string{"gdm3", "lightdm", "sddm"}

func gestionnaireBureau() string {
	for _, g := range gestionnairesBureau {
		if exec.Command("systemctl", "cat", g).Run() == nil {
			return g
		}
	}
	return ""
}

func etatBureau() map[string]any {
	g := gestionnaireBureau()
	if g == "" {
		return map[string]any{"gestionnaire": "", "actif": false}
	}
	sortie, _ := exec.Command("systemctl", "is-active", g).Output()
	return map[string]any{"gestionnaire": g, "actif": strings.TrimSpace(string(sortie)) == "active"}
}

func reglerBureau(actif bool) (map[string]any, error) {
	g := gestionnaireBureau()
	if g == "" {
		return nil, errors.New("aucun bureau graphique sur cet appareil")
	}
	verbe := "stop"
	if actif {
		verbe = "start"
	}
	if sortie, err := exec.Command("sudo", "-n", "systemctl", verbe, g).CombinedOutput(); err != nil {
		return nil, errors.New("droit manquant sur l'appareil : relancez la commande d'installation d'EdgesLab dessus (" +
			strings.TrimSpace(string(sortie)) + ")")
	}
	return etatBureau(), nil
}
