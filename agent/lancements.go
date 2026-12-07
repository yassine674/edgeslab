package main

// Mémoire des derniers lancements : pour chaque modèle, les arguments avec lesquels EdgesLab l'a démarré avec succès
// (contexte, threads, micro-lot... choisis par le PC d'après la mémoire de l'appareil). Elle permet de relancer un
// modèle depuis l'interface de l'edge, PC éteint, sans que le navigateur puisse imposer le moindre argument : il ne
// désigne qu'un modèle déjà présent sur l'appareil et déjà lancé une fois par EdgesLab.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type lancement struct {
	ModeleID string   `json:"modele_id"` // identifiant du modèle côté EdgesLab, repassé tel quel au démarrage
	Args     []string `json:"args"`
	Variante string   `json:"variante,omitempty"`
	Date     float64  `json:"date"`
}

type MemoireLancements struct {
	mu     sync.Mutex
	chemin string
}

func cheminLancements(c *Config) string { return filepath.Join(c.Dossier, "derniers_lancements.json") }

func (l *MemoireLancements) lire() map[string]lancement {
	m := map[string]lancement{}
	if b, err := os.ReadFile(l.chemin); err == nil {
		_ = json.Unmarshal(b, &m)
	}
	return m
}

// cheminDesArgs : le fichier du modèle (relatif au dossier des modèles) désigné par -m dans les arguments.
func cheminDesArgs(args []string) string {
	for k := 0; k+1 < len(args); k++ {
		if args[k] == "-m" || args[k] == "--model" {
			return strings.TrimPrefix(args[k+1], "{MODELES}/")
		}
	}
	return ""
}

// Noter garde les arguments d'un lancement réussi, rangés par fichier de modèle. Un modèle réparti (--rpc) dépend d'autres appareils : on ne le relance pas seul.
func (l *MemoireLancements) Noter(modeleID string, args []string, variante string) {
	chemin := cheminDesArgs(args)
	if modeleID == "" || chemin == "" {
		return
	}
	for _, a := range args {
		if a == "--rpc" {
			return
		}
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	m := l.lire()
	m[chemin] = lancement{ModeleID: modeleID, Args: args, Variante: variante, Date: float64(time.Now().UnixMilli()) / 1000}
	if b, err := json.Marshal(m); err == nil {
		_ = os.WriteFile(l.chemin, b, 0o600)
	}
}

func (l *MemoireLancements) Dernier(chemin string) (lancement, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	v, ok := l.lire()[chemin]
	return v, ok
}

// cheminModeleValide : « dossier/fichier.gguf », relatif, sans remontée de dossier
func cheminModeleValide(p string) bool {
	return p != "" && strings.HasSuffix(p, ".gguf") && !strings.Contains(p, "..") && !filepath.IsAbs(p)
}
