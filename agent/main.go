// edgeslab-agent : le petit programme qui tourne sur chaque edge.
//
// Il n'ouvre AUCUN port réseau. Le PC se connecte à l'appareil par SSH (le port 22 que
// l'appareil a déjà), avec une clé qui ne peut lancer que « edgeslab-agent ssh » : pas de
// terminal, pas d'autre commande. À travers SSH, le PC parle au service de l'agent, qui
// écoute seulement sur un fichier local (une socket Unix lisible par cet utilisateur seul).
//
// Le service envoie la fiche matériel et les mesures (une par seconde), et exécute ce que le
// PC demande : démarrer llama.cpp avec les bons réglages, relayer une discussion, préparer
// le partage d'écran. Il ne garde aucune donnée à part son identifiant, les modèles et les
// moteurs reçus.
//
//	edgeslab-agent            lance le service (systemd, launchd...)
//	edgeslab-agent ssh        commande imposée par la clé SSH du PC (voir passage.go)
//	edgeslab-agent materiel   affiche la détection du matériel (JSON)
//	edgeslab-agent etat       affiche l'état (JSON), pour le script d'installation
//	edgeslab-agent version
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"
)

const Version = "1.10.10"

type Config struct {
	ID      string `json:"id"`
	Nom     string `json:"nom,omitempty"`
	Dossier string `json:"dossier"`
}

func cheminConfig() string {
	if p := os.Getenv("EDGESLAB_CONFIG"); p != "" {
		return p
	}
	base := os.Getenv("XDG_CONFIG_HOME")
	if base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "edgeslab", "agent.json")
}

func aleatoire(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func chargerConfig() (*Config, error) {
	c := &Config{}
	donnees, err := os.ReadFile(cheminConfig())
	if err == nil {
		if err := json.Unmarshal(donnees, c); err != nil {
			return nil, fmt.Errorf("configuration illisible : %w", err)
		}
	}
	modifie := false
	if c.ID == "" {
		c.ID = aleatoire(8)
		modifie = true
	}
	if c.Dossier == "" {
		home, _ := os.UserHomeDir()
		c.Dossier = filepath.Join(home, ".local", "share", "edgeslab")
		modifie = true
	}
	if modifie {
		if err := c.enregistrer(); err != nil {
			return nil, err
		}
	}
	return c, nil
}

func (c *Config) enregistrer() error {
	p := cheminConfig()
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	donnees, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(p, donnees, 0o600)
}

// socket Unix du service : seul l'utilisateur de l'agent peut l'ouvrir
func (c *Config) Socket() string {
	return filepath.Join(c.Dossier, "agent.sock")
}

// état écrit par le service pour le script d'installation (« edgeslab-agent etat »)
func cheminEtat(c *Config) string {
	return filepath.Join(c.Dossier, "etat.json")
}

func EcrireEtat(c *Config, pcConnecte bool) {
	donnees, _ := json.Marshal(map[string]any{"service": true, "pc_connecte": pcConnecte, "id": c.ID,
		"version": Version, "t": time.Now().Unix()})
	_ = os.MkdirAll(c.Dossier, 0o755)
	_ = os.WriteFile(cheminEtat(c), donnees, 0o644)
}

func main() {
	log.SetFlags(log.Ldate | log.Ltime)
	c, err := chargerConfig()
	if err != nil {
		log.Fatal(err)
	}
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "version":
			fmt.Println(Version)
			return
		case "ssh":
			os.Exit(Passage(c))
		case "etat":
			donnees, err := os.ReadFile(cheminEtat(c))
			if err != nil {
				fmt.Println(`{"service":false,"pc_connecte":false}`)
				return
			}
			fmt.Println(string(donnees))
			return
		case "appairer":
			os.Exit(Appairer(c))
		case "kiosque":
			os.Exit(Kiosque(c, os.Args[2:]))
		case "materiel":
			m := DetecterMateriel(c)
			donnees, _ := json.MarshalIndent(m, "", "  ")
			fmt.Println(string(donnees))
			return
		default:
			log.Fatalf("commande inconnue : %s", os.Args[1])
		}
	}
	for _, d := range []string{"modeles", "moteurs"} {
		if err := os.MkdirAll(filepath.Join(c.Dossier, d), 0o755); err != nil {
			log.Fatal(err)
		}
	}
	log.Printf("EdgesLab agent %s (%s), en attente du PC sur %s", Version, c.ID, c.Socket())
	a := NouvelAgent(c)
	go a.Pont(context.Background())
	go Iroh(context.Background(), c)
	a.LancerInterface()
	if err := a.Servir(); err != nil {
		log.Fatal(err)
	}
}
