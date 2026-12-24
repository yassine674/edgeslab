package main

// détection du matériel, une fois au démarrage : carte, processeur, mémoire, système,
// carte graphique (CUDA / Vulkan), écran, réseau. Tout est lu dans /proc, /sys ou par
// de petites commandes standard ; rien n'est installé.

import (
	"bufio"
	"context"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
)

type Materiel struct {
	OS            string            `json:"os"`
	Architecture  string            `json:"architecture"`
	Modele        string            `json:"modele,omitempty"`
	Processeur    string            `json:"processeur,omitempty"`
	Coeurs        int               `json:"coeurs"`
	CoeursPhys    int               `json:"coeurs_physiques"`
	FreqMaxMHz    int               `json:"freq_max_mhz,omitempty"`
	RamTotale     int64             `json:"ram_totale"`
	RamDisponible int64             `json:"ram_disponible"`
	SwapTotal     int64             `json:"swap_total"`
	Systeme       string            `json:"systeme,omitempty"`
	Noyau         string            `json:"noyau,omitempty"`
	Glibc         string            `json:"glibc,omitempty"`
	GPU           GPU               `json:"gpu"`
	Ecran         Ecran             `json:"ecran"`
	Disque        Disque            `json:"disque"`
	Hote          string            `json:"hote"`
	Moteurs       map[string]string `json:"moteurs"`
	MoteurSysteme string            `json:"moteur_systeme,omitempty"` // llama.cpp déjà présent (compilé sur place...)
	Instructions  []string          `json:"instructions"`             // jeux d'instructions utiles à llama.cpp
	Jetson        *Jetson           `json:"jetson,omitempty"`
	Raspberry     bool              `json:"raspberry,omitempty"`
	Chassis       string            `json:"chassis,omitempty"`  // type de boîtier DMI (9/10 = portable, 3 = tour, 35 = mini PC...)
	Batterie      bool              `json:"batterie,omitempty"` // une batterie : un portable
}

type GPU struct {
	Nom       string `json:"nom,omitempty"`
	CUDA      string `json:"cuda,omitempty"`
	Vulkan    bool   `json:"vulkan"`
	VulkanNom string `json:"vulkan_nom,omitempty"`
	// false quand seul le pilote est présent (vulkaninfo absent) : à confirmer en essayant le moteur
	VulkanVerifie bool   `json:"vulkan_verifie,omitempty"`
	VramOctets    int64  `json:"vram_octets,omitempty"`
	Pilote        string `json:"pilote,omitempty"`
}

type Jetson struct {
	L4T     string `json:"l4t,omitempty"`
	ModeNvp string `json:"mode_energie,omitempty"`
}

type Ecran struct {
	Bureau   bool     `json:"bureau"`
	Session  string   `json:"session,omitempty"` // wayland | x11
	Serveurs []string `json:"serveurs"`          // serveurs VNC disponibles
	PortVNC  int      `json:"port_vnc,omitempty"`
	Actif    bool     `json:"vnc_actif"`
}

type Disque struct {
	Libre int64 `json:"libre"`
	Total int64 `json:"total"`
	// débit de lecture mesuré (Go/s) et genre de stockage : absents tant qu'aucun modèle n'est téléchargé
	DebitLectureGoS float64 `json:"debit_lecture_go_s,omitempty"`
	Support         string  `json:"support,omitempty"`
}

type Reseau struct {
	Adresses   []string          `json:"adresses"`
	Passerelle string            `json:"passerelle,omitempty"`
	Interfaces []InterfaceReseau `json:"interfaces,omitempty"`
}

// InterfaceReseau : une interface réseau physique de l'appareil. Type : ethernet, wifi, usb (carte réseau ou gadget USB) ou
// tunnel (Tailscale, WireGuard). Le PC s'en sert pour reconnaître un câble branché directement, sans adresse à saisir.
type InterfaceReseau struct {
	Nom     string `json:"nom"`
	Type    string `json:"type"`
	Adresse string `json:"adresse,omitempty"`
	Vitesse int    `json:"vitesse_mbps,omitempty"`
	// adresse IPv6 de lien local (fe80::…, sans zone) : elle existe sur tout câble branché, même sans DHCP, et
	// permet à un autre appareil branché sur le même câble de joindre celui-ci
	LienLocal string `json:"lien_local,omitempty"`
	Branche   bool   `json:"branche,omitempty"` // câble branché et lien actif (/sys/class/net/<nom>/carrier)
}

func lireFichier(p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(strings.Trim(string(b), "\x00"))
}

func commande(delai time.Duration, nom string, args ...string) string {
	ctx, annuler := context.WithTimeout(context.Background(), delai)
	defer annuler()
	sortie, err := exec.CommandContext(ctx, nom, args...).CombinedOutput()
	if err != nil && len(sortie) == 0 {
		return ""
	}
	return string(sortie)
}

func meminfo() map[string]int64 {
	r := map[string]int64{}
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return r
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		champs := strings.Fields(s.Text())
		if len(champs) >= 2 {
			v, _ := strconv.ParseInt(champs[1], 10, 64)
			r[strings.TrimSuffix(champs[0], ":")] = v * 1024
		}
	}
	return r
}

// numéros "CPU part" des cœurs ARM courants
var coeursARM = map[string]string{
	"0xd03": "Cortex-A53", "0xd04": "Cortex-A35", "0xd05": "Cortex-A55", "0xd07": "Cortex-A57",
	"0xd08": "Cortex-A72", "0xd09": "Cortex-A73", "0xd0a": "Cortex-A75", "0xd0b": "Cortex-A76",
	"0xd0d": "Cortex-A77", "0xd41": "Cortex-A78", "0xd42": "Cortex-A78AE", "0xd44": "Cortex-X1",
	"0xd46": "Cortex-A510", "0xd47": "Cortex-A710", "0xd4b": "Cortex-A78C", "0x004": "Carmel",
}

func processeur() string {
	texte := lireFichier("/proc/cpuinfo")
	for _, l := range strings.Split(texte, "\n") {
		if strings.HasPrefix(l, "model name") {
			return strings.TrimSpace(strings.SplitN(l, ":", 2)[1])
		}
	}
	vus := []string{}
	for _, l := range strings.Split(texte, "\n") {
		if strings.HasPrefix(l, "CPU part") {
			p := strings.TrimSpace(strings.SplitN(l, ":", 2)[1])
			if n, ok := coeursARM[p]; ok && !contient(vus, n) {
				vus = append(vus, n)
			}
		}
	}
	return strings.Join(vus, " + ")
}

func contient(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

var reGlibc = regexp.MustCompile(`(\d+\.\d+)\s*$`)

func glibc() string {
	sortie := commande(3*time.Second, "ldd", "--version")
	premiere := strings.SplitN(sortie, "\n", 2)[0]
	if m := reGlibc.FindStringSubmatch(strings.TrimSpace(premiere)); m != nil {
		return m[1]
	}
	return ""
}

func systeme() string {
	for _, l := range strings.Split(lireFichier("/etc/os-release"), "\n") {
		if strings.HasPrefix(l, "PRETTY_NAME=") {
			return strings.Trim(strings.TrimPrefix(l, "PRETTY_NAME="), `"`)
		}
	}
	return runtime.GOOS
}

var reCudaVersion = regexp.MustCompile(`(?:CUDA Version|release|"version"\s*:\s*")\s*:?\s*(\d+\.\d+)`)

func detecterGPU(m *Materiel) {
	// Jetson : L4T, CUDA livré avec JetPack
	if t := lireFichier("/etc/nv_tegra_release"); t != "" {
		j := &Jetson{}
		if r := regexp.MustCompile(`R(\d+).*REVISION:\s*([\d.]+)`).FindStringSubmatch(t); r != nil {
			j.L4T = r[1] + "." + strings.TrimSuffix(r[2], ".")
		}
		if s := commande(3*time.Second, "nvpmodel", "-q"); s != "" {
			if r := regexp.MustCompile(`NV Power Mode:\s*(\S+)`).FindStringSubmatch(s); r != nil {
				j.ModeNvp = r[1]
			}
		}
		m.Jetson = j
		m.GPU.Nom = "NVIDIA Tegra"
		for _, p := range []string{"/usr/local/cuda/version.json", "/usr/local/cuda/version.txt"} {
			if r := reCudaVersion.FindStringSubmatch(lireFichier(p)); r != nil {
				m.GPU.CUDA = r[1]
				break
			}
		}
		if m.GPU.CUDA == "" {
			if r := reCudaVersion.FindStringSubmatch(commande(5*time.Second, "/usr/local/cuda/bin/nvcc", "--version")); r != nil {
				m.GPU.CUDA = r[1]
			}
		}
	} else if s := commande(4*time.Second, "nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"); s != "" && !strings.Contains(s, "failed") {
		champs := strings.Split(strings.SplitN(s, "\n", 2)[0], ",")
		if len(champs) >= 3 {
			m.GPU.Nom = strings.TrimSpace(champs[0])
			mo, _ := strconv.ParseInt(strings.TrimSpace(champs[1]), 10, 64)
			m.GPU.VramOctets = mo * 1024 * 1024
			m.GPU.Pilote = strings.TrimSpace(champs[2])
			if r := reCudaVersion.FindStringSubmatch(commande(4*time.Second, "nvidia-smi")); r != nil {
				m.GPU.CUDA = r[1]
			}
		}
	}
	// Vulkan (Raspberry Pi 4/5, cartes Mali, AMD, Intel...) ; on ignore llvmpipe (logiciel)
	if s := commande(6*time.Second, "vulkaninfo", "--summary"); s != "" {
		for _, l := range strings.Split(s, "\n") {
			if strings.Contains(l, "deviceName") {
				nom := strings.TrimSpace(strings.SplitN(l, "=", 2)[1])
				if !strings.Contains(strings.ToLower(nom), "llvmpipe") {
					m.GPU.Vulkan = true
					m.GPU.VulkanNom = nom
					m.GPU.VulkanVerifie = true
					if m.GPU.Nom == "" {
						m.GPU.Nom = nom
					}
					break
				}
			}
		}
	}
}

// pilote Vulkan installé, même sans l'outil vulkaninfo (Raspberry Pi OS : broadcom_icd.json)
func piloteVulkan(m *Materiel) {
	if m.GPU.Vulkan {
		return
	}
	for _, motif := range []string{"/usr/share/vulkan/icd.d/*.json", "/etc/vulkan/icd.d/*.json"} {
		fichiers, _ := filepath.Glob(motif)
		for _, f := range fichiers {
			nom := strings.TrimSuffix(filepath.Base(f), ".json")
			n := strings.ToLower(nom)
			if strings.Contains(n, "lvp") || strings.Contains(n, "llvmpipe") {
				continue // rendu logiciel, sans intérêt
			}
			m.GPU.Vulkan = true
			m.GPU.VulkanNom = strings.TrimSuffix(strings.Split(nom, ".")[0], "_icd")
			if m.GPU.Nom == "" {
				m.GPU.Nom = m.GPU.VulkanNom
			}
			return
		}
	}
}

// jeux d'instructions du processeur que llama.cpp sait utiliser
func instructions() []string {
	utiles := map[string]string{"avx": "AVX", "avx2": "AVX2", "avx512f": "AVX-512", "fma": "FMA", "f16c": "F16C",
		"asimd": "NEON", "asimddp": "DotProd", "i8mm": "I8MM", "sve": "SVE", "fphp": "FP16", "neon": "NEON"}
	vus := map[string]bool{}
	r := []string{}
	for _, l := range strings.Split(lireFichier("/proc/cpuinfo"), "\n") {
		if !strings.HasPrefix(l, "flags") && !strings.HasPrefix(l, "Features") {
			continue
		}
		for _, f := range strings.Fields(strings.SplitN(l, ":", 2)[1]) {
			if n, ok := utiles[f]; ok && !vus[n] {
				vus[n] = true
				r = append(r, n)
			}
		}
		break
	}
	if runtime.GOARCH == "arm64" && !vus["NEON"] {
		r = append([]string{"NEON"}, r...) // toujours présent en arm64
	}
	return r
}

// llama.cpp déjà installé sur l'appareil, hors EdgesLab
func moteurSysteme(dossier string) string {
	if b := trouverServeur(filepath.Join(dossier, "moteurs", "local")); b != "" {
		return b
	}
	if p, err := exec.LookPath("llama-server"); err == nil {
		return p
	}
	home, _ := os.UserHomeDir()
	for _, p := range []string{"/usr/local/bin/llama-server", filepath.Join(home, "llama.cpp", "build", "bin", "llama-server")} {
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// processus d'un bureau graphique (Raspberry Pi OS : labwc ou wayfire ; Jetson : Xorg)
var bureaux = map[string]string{"labwc": "wayland", "wayfire": "wayland", "gnome-shell": "wayland", "sway": "wayland",
	"Xorg": "x11", "Xwayland": "", "lxsession": "x11", "xfce4-session": "x11", "lightdm": "", "gdm3": "", "unity-panel-ser": "x11", "compiz": "x11"}

func processus() map[string]int {
	r := map[string]int{}
	entrees, _ := os.ReadDir("/proc")
	for _, e := range entrees {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		if nom := lireFichier(filepath.Join("/proc", e.Name(), "comm")); nom != "" {
			r[nom] = pid
		}
	}
	return r
}

func portEcoute(port int) bool {
	c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(port), 300*time.Millisecond)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

func detecterEcran() Ecran {
	e := Ecran{Serveurs: []string{}}
	procs := processus()
	for nom, session := range bureaux {
		if _, ok := procs[nom]; ok {
			e.Bureau = true
			if session != "" && e.Session == "" {
				e.Session = session
			}
		}
	}
	for _, s := range []string{"wayvnc", "x11vnc", "vncserver-x11-serviced"} {
		if _, err := exec.LookPath(s); err == nil {
			e.Serveurs = append(e.Serveurs, s)
		}
	}
	for _, port := range []int{5900, 5901} {
		if portEcoute(port) {
			e.PortVNC, e.Actif = port, true
			break
		}
	}
	return e
}

func espaceDisque(p string) Disque {
	var s syscall.Statfs_t
	if syscall.Statfs(p, &s) != nil {
		return Disque{}
	}
	return Disque{Libre: int64(s.Bavail) * int64(s.Bsize), Total: int64(s.Blocks) * int64(s.Bsize)}
}

func interfaceVirtuelle(nom string) bool {
	for _, p := range interfacesVirtuelles {
		if strings.HasPrefix(nom, p) {
			return true
		}
	}
	return false
}

func reseau() Reseau {
	r := Reseau{Adresses: []string{}}
	ifaces, _ := net.Interfaces()
	for _, i := range ifaces {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 || interfaceVirtuelle(i.Name) {
			continue // Docker, VPN... : leurs adresses existent aussi ailleurs, le PC n'y joindrait pas cet appareil
		}
		adresses, _ := i.Addrs()
		premiere, lienLocal := "", ""
		for _, a := range adresses {
			ip, _, err := net.ParseCIDR(a.String())
			if err != nil {
				continue
			}
			if ip.To4() != nil {
				r.Adresses = append(r.Adresses, ip.String())
				if premiere == "" {
					premiere = ip.String()
				}
			} else if ip.IsLinkLocalUnicast() && lienLocal == "" {
				lienLocal = ip.String()
			}
		}
		if t := typeInterface("/sys/class/net", i.Name); t != "" {
			r.Interfaces = append(r.Interfaces, InterfaceReseau{Nom: i.Name, Type: t, Adresse: premiere,
				Vitesse: vitesseInterface("/sys/class/net", i.Name), LienLocal: lienLocal,
				Branche: strings.TrimSpace(lireFichier(filepath.Join("/sys/class/net", i.Name, "carrier"))) == "1"})
		}
	}
	// passerelle par défaut : /proc/net/route, destination 00000000
	for _, l := range strings.Split(lireFichier("/proc/net/route"), "\n")[1:] {
		c := strings.Fields(l)
		if len(c) > 2 && c[1] == "00000000" {
			if v, err := strconv.ParseUint(c[2], 16, 32); err == nil {
				r.Passerelle = net.IPv4(byte(v), byte(v>>8), byte(v>>16), byte(v>>24)).String()
			}
			break
		}
	}
	return r
}

func moteursInstalles(dossier string) map[string]string {
	r := map[string]string{}
	entrees, _ := os.ReadDir(filepath.Join(dossier, "moteurs"))
	for _, e := range entrees {
		if e.IsDir() {
			if b := trouverServeur(filepath.Join(dossier, "moteurs", e.Name())); b != "" {
				r[e.Name()] = b
			}
		}
	}
	return r
}

// cœurs physiques : un cœur avec hyperthreading compte pour 2 cœurs logiques, mais llama.cpp
// va nettement plus vite avec un thread par cœur PHYSIQUE (mesuré : ×2,8 sur un i7-8650U)
func coeursPhysiques() int {
	vus := map[string]bool{}
	dirs, _ := filepath.Glob("/sys/devices/system/cpu/cpu[0-9]*/topology")
	for _, d := range dirs {
		cle := lireFichier(filepath.Join(d, "physical_package_id")) + "/" + lireFichier(filepath.Join(d, "core_id"))
		vus[cle] = true
	}
	if len(vus) == 0 {
		return runtime.NumCPU()
	}
	return len(vus)
}

func DetecterMateriel(c *Config) Materiel {
	mi := meminfo()
	hote, _ := os.Hostname()
	m := Materiel{
		OS: runtime.GOOS, Architecture: runtime.GOARCH, Coeurs: runtime.NumCPU(), CoeursPhys: coeursPhysiques(),
		RamTotale: mi["MemTotal"], RamDisponible: mi["MemAvailable"], SwapTotal: mi["SwapTotal"],
		Systeme: systeme(), Noyau: lireFichier("/proc/sys/kernel/osrelease"), Glibc: glibc(),
		Processeur: processeur(), Hote: hote, Moteurs: moteursInstalles(c.Dossier),
		Disque: espaceDisque(dossierExistant(c.Dossier)),
	}
	if d := debitDisque(c); d != nil {
		m.Disque.DebitLectureGoS, m.Disque.Support = d.DebitGoS, d.Support
	}
	m.Modele = lireFichier("/proc/device-tree/model")
	if m.Modele == "" {
		m.Modele = lireFichier("/sys/class/dmi/id/product_name")
	}
	m.Raspberry = strings.Contains(m.Modele, "Raspberry Pi")
	m.Chassis = lireFichier("/sys/class/dmi/id/chassis_type")
	if b, _ := filepath.Glob("/sys/class/power_supply/BAT*"); len(b) > 0 {
		m.Batterie = true
	}
	if f := lireFichier("/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq"); f != "" {
		khz, _ := strconv.Atoi(f)
		m.FreqMaxMHz = khz / 1000
	}
	detecterGPU(&m)
	piloteVulkan(&m)
	m.Ecran = detecterEcran()
	m.MoteurSysteme = moteurSysteme(c.Dossier)
	m.Instructions = instructions()
	return m
}

// le dossier de l'agent n'existe pas encore à la première détection : on mesure le disque
// qui le contiendra (le premier dossier parent existant)
func dossierExistant(p string) string {
	for d := p; d != "/" && d != "."; d = filepath.Dir(d) {
		if _, err := os.Stat(d); err == nil {
			return d
		}
	}
	return "/"
}

// typeInterface dit de quel genre est une interface d'après /sys/class/net (racine passée en paramètre pour les tests) :
// "wifi", "ethernet", "usb", "tunnel", ou "" pour une interface virtuelle (Docker, pont, veth) qui n'est pas un câble.
func typeInterface(racine, nom string) string {
	base := filepath.Join(racine, nom)
	for _, p := range []string{"docker", "veth", "br-", "virbr", "lxc", "cni", "flannel", "vmnet", "lo"} {
		if strings.HasPrefix(nom, p) {
			return ""
		}
	}
	for _, p := range []string{"tailscale", "tun", "wg", "zt"} {
		if strings.HasPrefix(nom, p) {
			return "tunnel"
		}
	}
	if _, err := os.Stat(filepath.Join(base, "wireless")); err == nil {
		return "wifi"
	}
	if _, err := os.Stat(filepath.Join(base, "phy80211")); err == nil {
		return "wifi"
	}
	if cible, err := os.Readlink(filepath.Join(base, "device")); err == nil {
		if strings.Contains(cible, "usb") {
			return "usb"
		}
		return "ethernet"
	}
	if _, err := os.Stat(filepath.Join(base, "device")); err == nil {
		return "ethernet"
	}
	return ""
}

// vitesseInterface : débit négocié en Mbit/s (0 si le lien est coupé ou inconnu).
func vitesseInterface(racine, nom string) int {
	v, err := strconv.Atoi(strings.TrimSpace(lireFichier(filepath.Join(racine, nom, "speed"))))
	if err != nil || v < 0 {
		return 0
	}
	return v
}
