// Débit de lecture du disque, mesuré sur l'appareil : il sert à estimer la vitesse d'un modèle trop gros pour la RAM,
// dont les poids sont relus depuis le disque (voir serveur/edgeslab/estimation.py, streaming). On lit au plus 256 Mo d'un
// modèle déjà téléchargé, après avoir demandé au noyau d'oublier ce qu'il en garde en mémoire : sans cela, on mesurerait la
// RAM, pas le disque. Sans modèle téléchargé, rien n'est mesuré (le serveur garde alors un débit supposé).
package main

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	octetsMesureMax = 256 << 20
	octetsMesureMin = 32 << 20
	tailleLecture   = 4 << 20
	validiteMesure  = 24 * time.Hour
)

type MesureDisque struct {
	DebitGoS float64   `json:"debit_go_s"`
	Support  string    `json:"support,omitempty"`
	Fichier  string    `json:"fichier,omitempty"`
	Le       time.Time `json:"le"`
}

// plusGrosModele : le plus gros fichier .gguf du dossier des modèles, s'il fait au moins de quoi mesurer.
func plusGrosModele(dossier string) string {
	entrees, _ := filepath.Glob(filepath.Join(dossier, "modeles", "*", "*.gguf"))
	directs, _ := filepath.Glob(filepath.Join(dossier, "modeles", "*.gguf"))
	var meilleur string
	var taille int64
	for _, c := range append(entrees, directs...) {
		if i, err := os.Stat(c); err == nil && i.Mode().IsRegular() && i.Size() > taille {
			meilleur, taille = c, i.Size()
		}
	}
	if taille < octetsMesureMin {
		return ""
	}
	return meilleur
}

// mesurerDebitLecture lit le fichier d'un bout (au plus octetsMesureMax) et rend le débit en Go/s.
func mesurerDebitLecture(chemin string) (float64, error) {
	f, err := os.Open(chemin)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	oublierCache(f)
	tampon := make([]byte, tailleLecture)
	var lus int64
	debut := time.Now()
	for lus < octetsMesureMax {
		n, err := f.Read(tampon)
		lus += int64(n)
		if err == io.EOF {
			break
		}
		if err != nil {
			return 0, err
		}
	}
	duree := time.Since(debut).Seconds()
	if lus < octetsMesureMin || duree <= 0 {
		return 0, io.ErrUnexpectedEOF
	}
	return float64(lus) / duree / 1e9, nil
}

// classerSupport dit de quel genre de stockage il s'agit d'après le chemin sysfs du disque
// (ex. /sys/devices/platform/.../mmc_host/mmc0/mmc0:0001/block/mmcblk0).
func classerSupport(sysfs string) string {
	s := strings.ToLower(sysfs)
	switch {
	case strings.Contains(s, "nvme"):
		return "nvme"
	case strings.Contains(s, "mmcblk"):
		return "sd_emmc"
	case strings.Contains(s, "/usb"):
		return "usb"
	case s == "":
		return ""
	}
	return "sata"
}

var (
	verrouDisque  sync.Mutex
	mesureDisque  *MesureDisque
	disqueEnCours bool
)

// debitDisque rend la dernière mesure (lue sur disque au premier appel) et en lance une nouvelle en arrière-plan quand
// elle date de plus d'un jour : DetecterMateriel est appelé souvent, il ne doit jamais attendre une lecture de disque.
func debitDisque(c *Config) *MesureDisque {
	verrouDisque.Lock()
	defer verrouDisque.Unlock()
	fichier := filepath.Join(c.Dossier, "debit_disque.json")
	if mesureDisque == nil {
		if b, err := os.ReadFile(fichier); err == nil {
			var m MesureDisque
			if json.Unmarshal(b, &m) == nil && m.DebitGoS > 0 {
				mesureDisque = &m
			}
		}
	}
	perimee := mesureDisque == nil || time.Since(mesureDisque.Le) > validiteMesure
	if perimee && !disqueEnCours {
		if modele := plusGrosModele(c.Dossier); modele != "" {
			disqueEnCours = true
			go func() {
				debit, err := mesurerDebitLecture(modele)
				verrouDisque.Lock()
				defer verrouDisque.Unlock()
				disqueEnCours = false
				if err != nil {
					return
				}
				m := &MesureDisque{DebitGoS: debit, Support: supportDe(modele), Fichier: filepath.Base(modele), Le: time.Now()}
				mesureDisque = m
				if b, err := json.Marshal(m); err == nil {
					_ = os.WriteFile(fichier, b, 0o644)
				}
			}()
		}
	}
	return mesureDisque
}
