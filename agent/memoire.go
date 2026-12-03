package main

// « Libérer la mémoire » : arrête ce qui tourne en arrière-plan sur l'appareil sans servir à faire
// tourner un modèle, vide les caches et remet le swap à zéro. Seule la liste ci-dessous est touchée :
// jamais un processus inconnu. Les services arrêtés sont notés, pour pouvoir les relancer. Les
// commandes qui demandent les droits root passent par « sudo -n », limité par install.sh à ces
// commandes exactes.

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
)

// services système sans rapport avec l'inférence ; le bureau graphique a son propre bouton
var servicesInutiles = []string{"ollama", "docker.socket", "docker", "containerd", "snapd.socket", "snapd", "cups",
	"cups-browsed", "bluetooth", "ModemManager", "whoopsie", "apport", "packagekit", "unattended-upgrades"}

// processus de l'utilisateur qui ne servent qu'au confort du bureau (noms tronqués à 15 caractères, comme /proc)
var processusInutiles = []string{"update-notifier", "tracker-miner-f", "tracker-extract", "check-new-relea",
	"gnome-software", "snap-store", "evolution-data-", "gsd-print-notif", "gsd-sharing"}

func serviceActif(s string) bool {
	return exec.Command("systemctl", "is-active", "--quiet", s).Run() == nil
}

func fichierLiberes(dossier string) string { return filepath.Join(dossier, "liberes.json") }

// processusDeLUtilisateur : pid des processus de l'utilisateur dont le nom (comm) est dans la liste
func processusDeLUtilisateur(noms []string) []int {
	uid := os.Getuid()
	var pids []int
	entrees, _ := os.ReadDir("/proc")
	for _, e := range entrees {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		info, err := os.Stat(filepath.Join("/proc", e.Name()))
		if err != nil {
			continue
		}
		if st, ok := info.Sys().(*syscall.Stat_t); !ok || int(st.Uid) != uid {
			continue
		}
		comm := strings.TrimSpace(lireFichier(filepath.Join("/proc", e.Name(), "comm")))
		for _, n := range noms {
			if comm == n {
				pids = append(pids, pid)
			}
		}
	}
	return pids
}

func sudo(args ...string) error {
	return exec.Command("sudo", append([]string{"-n"}, args...)...).Run()
}

// libererMemoire : renvoie ce qui a été arrêté et la mémoire gagnée (MemAvailable avant/après)
func libererMemoire(dossier string) map[string]any {
	avant := meminfo()
	arretes, refuses := []string{}, []string{}
	for _, s := range servicesInutiles {
		if !serviceActif(s) {
			continue
		}
		if sudo("systemctl", "stop", s) == nil {
			arretes = append(arretes, s)
		} else {
			refuses = append(refuses, s)
		}
	}
	tues := 0
	for _, pid := range processusDeLUtilisateur(processusInutiles) {
		if syscall.Kill(pid, syscall.SIGTERM) == nil {
			tues++
		}
	}
	if len(arretes) > 0 {
		brut, _ := json.Marshal(arretes)
		deja, _ := os.ReadFile(fichierLiberes(dossier))
		var anciens []string
		_ = json.Unmarshal(deja, &anciens)
		brut, _ = json.Marshal(append(anciens, arretes...))
		_ = os.WriteFile(fichierLiberes(dossier), brut, 0o600)
	}
	_ = exec.Command("sync").Run()
	cache := exec.Command("sudo", "-n", "tee", "/proc/sys/vm/drop_caches")
	cache.Stdin = strings.NewReader("3\n")
	cacheOK := cache.Run() == nil
	// le swap n'est vidé que si la RAM peut absorber ce qu'il contient, sinon le système serait tué
	mi := meminfo()
	swapUtilise := mi["SwapTotal"] - mi["SwapFree"]
	swapOK := false
	if swapUtilise > 0 && mi["MemAvailable"] > swapUtilise+300<<20 {
		swapOK = sudo("swapoff", "-a") == nil
		_ = sudo("swapon", "-a")
	}
	apres := meminfo()
	return map[string]any{"services_arretes": arretes, "services_refuses": refuses, "processus_arretes": tues,
		"caches_vides": cacheOK, "swap_vide": swapOK, "disponible_avant": avant["MemAvailable"],
		"disponible_apres": apres["MemAvailable"], "swap_apres": apres["SwapTotal"] - apres["SwapFree"]}
}

// restaurerMemoire : relance les services arrêtés par libererMemoire
func restaurerMemoire(dossier string) map[string]any {
	brut, _ := os.ReadFile(fichierLiberes(dossier))
	var services []string
	_ = json.Unmarshal(brut, &services)
	relances := []string{}
	for i := len(services) - 1; i >= 0; i-- { // ordre inverse : les sockets après les services
		if sudo("systemctl", "start", services[i]) == nil {
			relances = append(relances, services[i])
		}
	}
	_ = os.Remove(fichierLiberes(dossier))
	return map[string]any{"services_relances": relances}
}
