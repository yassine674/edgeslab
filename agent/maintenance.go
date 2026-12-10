package main

// Le script d'installation voyage avec l'agent : sur la carte, « edgeslab » dans un terminal ouvre son menu (état, mise à
// jour, redémarrage, appairage, désinstallation) sans navigateur ni GitHub, trop lourds pour un petit edge.

import (
	"bytes"
	_ "embed"
	"log"
	"os"
	"path/filepath"
)

//go:embed install.sh
var scriptInstallation []byte

// ecrireScript pose le script sous le nom « edgeslab » dans ce dossier, à la version de l'agent ; renvoie son chemin, ou ""
// si un autre fichier porte déjà ce nom (on ne l'écrase pas).
func ecrireScript(dossier string) string {
	chemin := filepath.Join(dossier, "edgeslab")
	ancien, err := os.ReadFile(chemin)
	if err == nil && !bytes.Contains(ancien, []byte("EdgesLab : installation")) {
		return ""
	}
	if err == nil && bytes.Equal(ancien, scriptInstallation) {
		return chemin
	}
	if err := os.WriteFile(chemin+".nouveau", scriptInstallation, 0o755); err != nil {
		log.Printf("script de maintenance non écrit : %v", err)
		return ""
	}
	if err := os.Rename(chemin+".nouveau", chemin); err != nil {
		return ""
	}
	return chemin
}
