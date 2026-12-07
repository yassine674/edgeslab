package main

// Mode kiosque : l'interface de l'edge s'ouvre toute seule en plein écran sur l'écran branché à l'appareil, à
// l'ouverture de la session graphique (fichier de démarrage automatique de l'utilisateur, aucun droit root).
// Rien n'est ouvert sur le réseau : le navigateur parle à l'interface en 127.0.0.1.
//   edgeslab-agent kiosque activer      écrit ~/.config/autostart/edgeslab-kiosque.desktop
//   edgeslab-agent kiosque desactiver   le retire
//   edgeslab-agent kiosque etat         dit s'il est actif et quel navigateur serait utilisé

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

var navigateursKiosque = []string{"chromium-browser", "chromium", "google-chrome", "firefox"}

func cheminKiosque() string {
	base := os.Getenv("XDG_CONFIG_HOME")
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "autostart", "edgeslab-kiosque.desktop")
}

// commandeKiosque : la ligne de commande qui ouvre l'URL en plein écran, sans barre ni message d'erreur.
func commandeKiosque(navigateur, url string) string {
	if strings.Contains(navigateur, "firefox") {
		return fmt.Sprintf("%s --kiosk %s", navigateur, url)
	}
	return fmt.Sprintf("%s --kiosk --noerrdialogs --disable-infobars --no-first-run --password-store=basic --app=%s", navigateur, url)
}

func contenuKiosque(navigateur, url string) string {
	return "[Desktop Entry]\nType=Application\nName=EdgesLab (plein écran)\nComment=Interface de l'edge en plein écran\n" +
		"Exec=" + commandeKiosque(navigateur, url) + "\nX-GNOME-Autostart-enabled=true\n"
}

func trouverNavigateur() string {
	for _, n := range navigateursKiosque {
		if p, err := exec.LookPath(n); err == nil {
			return filepath.Base(p)
		}
	}
	return ""
}

func urlKiosque(c *Config) string {
	return fmt.Sprintf("http://127.0.0.1:%d/?kiosque=1", portInterface(lireConfigInterface(c)))
}

func portInterface(ci configInterface) int {
	if ci.Port > 0 {
		return ci.Port
	}
	return portInterfaceDefaut
}

func Kiosque(c *Config, args []string) int {
	action := "etat"
	if len(args) > 0 {
		action = args[0]
	}
	chemin := cheminKiosque()
	switch action {
	case "activer":
		nav := trouverNavigateur()
		if nav == "" {
			fmt.Fprintln(os.Stderr, "aucun navigateur trouvé (chromium, google-chrome ou firefox) : installez-en un, par exemple « sudo apt install chromium-browser »")
			return 1
		}
		if err := os.MkdirAll(filepath.Dir(chemin), 0o755); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		if err := os.WriteFile(chemin, []byte(contenuKiosque(nav, urlKiosque(c))), 0o644); err != nil {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		fmt.Printf("kiosque activé (%s) : l'interface s'ouvrira en plein écran à la prochaine ouverture de session\n", nav)
	case "desactiver":
		if err := os.Remove(chemin); err != nil && !os.IsNotExist(err) {
			fmt.Fprintln(os.Stderr, err)
			return 1
		}
		fmt.Println("kiosque désactivé")
	case "etat":
		_, err := os.Stat(chemin)
		fmt.Printf("kiosque : %v ; navigateur : %q\n", err == nil, trouverNavigateur())
	default:
		fmt.Fprintln(os.Stderr, "usage : edgeslab-agent kiosque activer|desactiver|etat")
		return 2
	}
	return 0
}
