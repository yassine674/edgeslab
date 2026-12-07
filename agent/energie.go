package main

// Sources de puissance, par ordre de confiance, pour savoir combien d'énergie coûte un token :
//   carte   : tegrastats (Jetson), la carte entière ;
//   capteur : un capteur de puissance du noyau (hwmon power1_*), quand la carte en a un ;
//   pmic    : le circuit d'alimentation d'une Raspberry Pi 5 (vcgencmd pmic_read_adc), somme tension x courant
//             de chaque rail, sans les pertes de l'alimentation ni les périphériques USB ;
//   rapl    : le compteur d'énergie du processeur (x86, /sys/class/powercap), c'est-à-dire le processeur seul,
//             sans la mémoire, le disque ni la carte graphique. C'est la mesure que PowerJoular utilise.
// Les sources ne mesurent pas la même chose : la source est donc envoyée avec chaque mesure, et le PC ne compare
// que des joules par token de même source.

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var rePMIC = regexp.MustCompile(`^\s*(\S+)_([AV])\s+(?:current|volt)\(\d+\)=([\d.]+)[AV]`)

// parsePMIC : somme des tension x courant des rails dont on a les deux valeurs.
func parsePMIC(sortie string) (float64, bool) {
	tension, courant := map[string]float64{}, map[string]float64{}
	for _, l := range strings.Split(sortie, "\n") {
		m := rePMIC.FindStringSubmatch(l)
		if m == nil {
			continue
		}
		v, err := strconv.ParseFloat(m[3], 64)
		if err != nil {
			continue
		}
		if m[2] == "V" {
			tension[m[1]] = v
		} else {
			courant[m[1]] = v
		}
	}
	total, n := 0.0, 0
	for rail, i := range courant {
		if v, ok := tension[rail]; ok {
			total += v * i
			n++
		}
	}
	return total, n > 0
}

// puissanceHwmon : premier capteur « power1_input » ou « power1_average » (en microwatts) du noyau.
func puissanceHwmon() (float64, bool) {
	for _, nom := range []string{"power1_input", "power1_average"} {
		fichiers, _ := filepath.Glob("/sys/class/hwmon/hwmon*/" + nom)
		for _, f := range fichiers {
			if uw, err := strconv.ParseFloat(strings.TrimSpace(lireFichier(f)), 64); err == nil && uw > 0 {
				return uw / 1e6, true
			}
		}
	}
	return 0, false
}

// rapl : compteur d'énergie cumulée du processeur ; la puissance est la variation entre deux lectures.
type rapl struct {
	chemin  string
	max     uint64
	dernier uint64
	t       time.Time
	dispo   bool
}

func nouveauRapl() *rapl {
	for _, d := range []string{"/sys/class/powercap/intel-rapl:0", "/sys/class/powercap/intel-rapl/intel-rapl:0"} {
		if _, err := os.ReadFile(filepath.Join(d, "energy_uj")); err == nil {
			max, _ := strconv.ParseUint(strings.TrimSpace(lireFichier(filepath.Join(d, "max_energy_range_uj"))), 10, 64)
			return &rapl{chemin: d, max: max, dispo: true}
		}
	}
	return &rapl{} // absent (Raspberry Pi, Jetson) ou illisible (depuis le noyau 5.10, réservé à root)
}

// watts : puissance moyenne depuis la lecture précédente (false à la première lecture ou si illisible).
func (r *rapl) watts(maintenant time.Time) (float64, bool) {
	if !r.dispo {
		return 0, false
	}
	return r.depuis(strings.TrimSpace(lireFichier(filepath.Join(r.chemin, "energy_uj"))), maintenant)
}

func (r *rapl) depuis(texte string, maintenant time.Time) (float64, bool) {
	e, err := strconv.ParseUint(texte, 10, 64)
	if err != nil {
		return 0, false
	}
	avant, tAvant := r.dernier, r.t
	r.dernier, r.t = e, maintenant
	if tAvant.IsZero() {
		return 0, false
	}
	dt := maintenant.Sub(tAvant).Seconds()
	if dt <= 0 {
		return 0, false
	}
	var delta uint64
	if e >= avant {
		delta = e - avant
	} else if r.max > 0 { // le compteur est reparti de zéro
		delta = r.max - avant + e
	} else {
		return 0, false
	}
	return float64(delta) / 1e6 / dt, true
}
