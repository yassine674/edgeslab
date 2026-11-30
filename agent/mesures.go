package main

// mesures en direct, une par seconde : mémoire, swap, processeur, température, GPU,
// puissance, bridage. Sur une Jetson, tegrastats donne GPU, températures et puissance ;
// sur une Raspberry Pi, vcgencmd donne les alertes d'alimentation et de bridage.

import (
	"bufio"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Mesure struct {
	Type          string   `json:"type"`
	T             float64  `json:"t"`
	RamTotale     int64    `json:"ram_totale"`
	RamDisponible int64    `json:"ram_disponible"`
	RamUtilisee   int64    `json:"ram_utilisee"`
	SwapUtilise   int64    `json:"swap_utilise"`
	CPU           float64  `json:"cpu_pct"`
	FreqMHz       int      `json:"freq_mhz,omitempty"`
	Temp          *float64 `json:"temp_c,omitempty"`
	TempGPU       *float64 `json:"temp_gpu_c,omitempty"`
	GPU           *float64 `json:"gpu_pct,omitempty"`
	Puissance     *float64 `json:"puissance_w,omitempty"`
	SourcePuiss   string   `json:"source_puissance,omitempty"`
	Bridage       bool     `json:"bridage,omitempty"`
	Alertes       []string `json:"alertes,omitempty"`
	MoteurRSS     int64    `json:"moteur_rss,omitempty"`
	DisqueLibre   int64    `json:"disque_libre"`
	AgentRSS      int64    `json:"agent_rss"`
}

type Capteurs struct {
	mu         sync.Mutex
	dernierCPU [2]uint64
	tegra      map[string]float64
	vcgencmd   string
	bridage    []string
	majVcg     time.Time
}

var (
	reGR3D  = regexp.MustCompile(`\bGR3D_FREQ (\d+)%`)
	reTemp  = regexp.MustCompile(`\b(CPU|GPU)@(-?[\d.]+)C`)
	rePuiss = regexp.MustCompile(`\b(?:VDD_IN|POM_5V_IN) (\d+)(?:mW)?/`)
)

func NouveauxCapteurs() *Capteurs {
	c := &Capteurs{tegra: map[string]float64{}}
	c.vcgencmd, _ = exec.LookPath("vcgencmd")
	if p, err := exec.LookPath("tegrastats"); err == nil {
		go c.suivreTegrastats(p)
	}
	c.cpu()
	return c
}

func (c *Capteurs) suivreTegrastats(p string) {
	for {
		cmd := exec.Command(p, "--interval", "1000")
		sortie, err := cmd.StdoutPipe()
		if err != nil || cmd.Start() != nil {
			return
		}
		s := bufio.NewScanner(sortie)
		for s.Scan() {
			l := s.Text()
			v := map[string]float64{}
			if m := reGR3D.FindStringSubmatch(l); m != nil {
				v["gpu"], _ = strconv.ParseFloat(m[1], 64)
			}
			for _, m := range reTemp.FindAllStringSubmatch(l, -1) {
				t, _ := strconv.ParseFloat(m[2], 64)
				if t > -200 {
					v["temp_"+strings.ToLower(m[1])] = t
				}
			}
			if m := rePuiss.FindStringSubmatch(l); m != nil {
				mw, _ := strconv.ParseFloat(m[1], 64)
				v["puissance"] = mw / 1000
			}
			c.mu.Lock()
			c.tegra = v
			c.mu.Unlock()
		}
		_ = cmd.Wait()
		time.Sleep(5 * time.Second)
	}
}

func (c *Capteurs) cpu() float64 {
	l := strings.Fields(strings.SplitN(lireFichier("/proc/stat"), "\n", 2)[0])
	if len(l) < 5 {
		return 0
	}
	var total, repos uint64
	for i, s := range l[1:] {
		v, _ := strconv.ParseUint(s, 10, 64)
		total += v
		if i == 3 || i == 4 {
			repos += v
		}
	}
	dt, dr := total-c.dernierCPU[0], repos-c.dernierCPU[1]
	c.dernierCPU = [2]uint64{total, repos}
	if dt == 0 {
		return 0
	}
	return 100 * float64(dt-dr) / float64(dt)
}

func temperature() *float64 {
	zones, _ := filepath.Glob("/sys/class/thermal/thermal_zone*")
	var meilleure *float64
	for _, z := range zones {
		typ := strings.ToLower(lireFichier(filepath.Join(z, "type")))
		v, err := strconv.ParseFloat(lireFichier(filepath.Join(z, "temp")), 64)
		if err != nil || v <= 0 {
			continue
		}
		t := v / 1000
		if strings.Contains(typ, "cpu") || strings.Contains(typ, "soc") || strings.Contains(typ, "x86_pkg") {
			return &t
		}
		if meilleure == nil || t > *meilleure {
			meilleure = &t
		}
	}
	return meilleure
}

var alertesPi = map[int]string{0: "sous_tension", 1: "frequence_plafonnee", 2: "bride", 3: "limite_temperature"}

func (c *Capteurs) raspberry() []string {
	if c.vcgencmd == "" {
		return nil
	}
	if time.Since(c.majVcg) < 5*time.Second {
		return c.bridage
	}
	c.majVcg = time.Now()
	s := commande(2*time.Second, c.vcgencmd, "get_throttled")
	c.bridage = nil
	if i := strings.Index(s, "=0x"); i >= 0 {
		v, err := strconv.ParseUint(strings.TrimSpace(s[i+3:]), 16, 32)
		if err == nil {
			for bit, nom := range alertesPi {
				if v&(1<<bit) != 0 {
					c.bridage = append(c.bridage, nom)
				}
			}
		}
	}
	return c.bridage
}

func rss(pid int) int64 {
	for _, l := range strings.Split(lireFichier("/proc/"+strconv.Itoa(pid)+"/status"), "\n") {
		if strings.HasPrefix(l, "VmRSS:") {
			f := strings.Fields(l)
			if len(f) >= 2 {
				v, _ := strconv.ParseInt(f[1], 10, 64)
				return v * 1024
			}
		}
	}
	return 0
}

func (c *Capteurs) Lire(dossier string, pidMoteur int) Mesure {
	mi := meminfo()
	m := Mesure{Type: "mesures", T: float64(time.Now().UnixMilli()) / 1000,
		RamTotale: mi["MemTotal"], RamDisponible: mi["MemAvailable"], RamUtilisee: mi["MemTotal"] - mi["MemAvailable"],
		SwapUtilise: mi["SwapTotal"] - mi["SwapFree"], CPU: c.cpu(), Temp: temperature(),
		DisqueLibre: espaceDisque(dossier).Libre, AgentRSS: rss(os.Getpid())}
	if f := lireFichier("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq"); f != "" {
		khz, _ := strconv.Atoi(f)
		m.FreqMHz = khz / 1000
	}
	c.mu.Lock()
	t := c.tegra
	c.mu.Unlock()
	if v, ok := t["gpu"]; ok {
		m.GPU = &v
	}
	if v, ok := t["temp_cpu"]; ok {
		m.Temp = &v
	}
	if v, ok := t["temp_gpu"]; ok {
		m.TempGPU = &v
	}
	if v, ok := t["puissance"]; ok {
		m.Puissance, m.SourcePuiss = &v, "carte"
	}
	if m.GPU == nil {
		// GPU intégré d'une Jetson sans tegrastats lisible : charge 0-1000 dans sysfs
		for _, p := range []string{"/sys/devices/gpu.0/load", "/sys/devices/57000000.gpu/load", "/sys/devices/17000000.ga10b/load"} {
			if s := lireFichier(p); s != "" {
				if v, err := strconv.ParseFloat(s, 64); err == nil {
					v = v / 10
					m.GPU = &v
					break
				}
			}
		}
	}
	if a := c.raspberry(); len(a) > 0 {
		m.Alertes = a
		for _, x := range a {
			if x == "bride" || x == "limite_temperature" || x == "frequence_plafonnee" {
				m.Bridage = true
			}
		}
	}
	if pidMoteur > 0 {
		m.MoteurRSS = rss(pidMoteur)
	}
	return m
}
