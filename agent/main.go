// edgeslab-agent : le petit programme qui tourne sur chaque edge.
//
// Il se connecte LUI-MÊME au PC (WebSocket), envoie la fiche matériel et les mesures
// (une par seconde), et exécute ce que le PC demande : récupérer un modèle, démarrer
// llama.cpp avec les bons réglages, relayer une discussion, ouvrir le partage d'écran.
// Il ne garde aucune donnée à part sa configuration et les fichiers des modèles.
//
//	edgeslab-agent            lance l'agent (service)
//	edgeslab-agent code       affiche le code d'appairage à comparer avec celui du PC
//	edgeslab-agent configurer <url du PC> [empreinte] [jeton]
//	edgeslab-agent empreinte <url du PC>   lit l'empreinte du certificat du PC
package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const Version = "0.2.0"

type Config struct {
	PC                string `json:"pc"`
	Empreinte         string `json:"empreinte,omitempty"` // empreinte du certificat du PC (sha256//...)
	ID                string `json:"id"`
	Cle               string `json:"cle"`
	Nom               string `json:"nom,omitempty"`
	JetonInstallation string `json:"jeton_installation,omitempty"`
	Dossier           string `json:"dossier"`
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
	if c.Cle == "" {
		c.Cle = aleatoire(24)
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

// état de la connexion, écrit par l'agent pour le script d'installation (« edgeslab-agent etat »)
func cheminEtat(c *Config) string {
	return filepath.Join(c.Dossier, "etat.json")
}

func EcrireEtat(c *Config, connecte bool, statut string) {
	donnees, _ := json.Marshal(map[string]any{"connecte": connecte, "statut": statut, "pc": c.PC, "empreinte": c.Empreinte, "code": c.Code(),
		"version": Version, "t": time.Now().Unix()})
	_ = os.MkdirAll(c.Dossier, 0o755)
	_ = os.WriteFile(cheminEtat(c), donnees, 0o644)
}

// code d'appairage : dérivé de l'identifiant, le même à chaque démarrage (ex. K7QM-2XFD)
func (c *Config) Code() string {
	h := sha256.Sum256([]byte(c.ID))
	s := base32.StdEncoding.EncodeToString(h[:])
	s = strings.NewReplacer("0", "8", "1", "9", "O", "P", "I", "J").Replace(s)
	return s[:4] + "-" + s[4:8]
}

func main() {
	log.SetFlags(log.Ldate | log.Ltime)
	c, err := chargerConfig()
	if err != nil {
		log.Fatal(err)
	}
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "code":
			fmt.Println(c.Code())
			return
		case "version":
			fmt.Println(Version)
			return
		case "configurer":
			if len(os.Args) < 3 {
				log.Fatal("usage : edgeslab-agent configurer <url du PC> [empreinte] [jeton]")
			}
			c.PC = strings.TrimRight(os.Args[2], "/")
			for _, arg := range os.Args[3:] {
				switch {
				case strings.HasPrefix(arg, prefixeEmpreinte):
					c.Empreinte = arg
				case arg != "":
					c.JetonInstallation = arg
				}
			}
			if err := c.enregistrer(); err != nil {
				log.Fatal(err)
			}
			fmt.Println(c.Code())
			return
		case "chercher":
			// une ligne par PC trouvé : adresse, nom, version (lue par le script d'installation)
			for _, p := range ChercherPC(2 * time.Second) {
				fmt.Printf("%s\t%s\t%s\n", p.URL, p.Nom, p.Version)
			}
			return
		case "empreinte":
			// empreinte complète puis version courte, séparées par une tabulation
			if len(os.Args) < 3 {
				log.Fatal("usage : edgeslab-agent empreinte <url du PC>")
			}
			e, err := LireEmpreinte(os.Args[2])
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			fmt.Printf("%s\t%s\n", e, EmpreinteCourte(e))
			return
		case "etat":
			donnees, err := os.ReadFile(cheminEtat(c))
			if err != nil {
				fmt.Println(`{"connecte":false,"statut":"inconnu"}`)
				return
			}
			fmt.Println(string(donnees))
			return
		case "materiel":
			m := DetecterMateriel(c)
			donnees, _ := json.MarshalIndent(m, "", "  ")
			fmt.Println(string(donnees))
			return
		}
	}
	if c.PC == "" {
		log.Fatal("adresse du PC inconnue : relancez le script d'installation")
	}
	if err := os.MkdirAll(filepath.Join(c.Dossier, "modeles"), 0o755); err != nil {
		log.Fatal(err)
	}
	log.Printf("EdgesLab agent %s, code d'appairage %s, PC %s", Version, c.Code(), c.PC)
	a := NouvelAgent(c)
	a.Boucle()
}
