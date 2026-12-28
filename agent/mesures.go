package main

// mesures en direct, une par seconde : mémoire, swap, processeur, température, GPU,
// puissance, bridage, et les compteurs qui servent au diagnostic (activité du swap, pages du
// modèle relues depuis le disque, cœurs éteints, fréquence, pression mémoire). Sur une Jetson, tegrastats donne GPU, températures et puissance ;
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
	// pour le diagnostic (le PC calcule les débits entre deux mesures) : compteurs cumulés
	// depuis le démarrage de l'appareil (swap) ou du moteur (défauts de page, temps processeur)
	SwapLu        int64    `json:"swap_lu,omitempty"`
	SwapEcrit     int64    `json:"swap_ecrit,omitempty"`
	OOM           int64    `json:"oom_kill,omitempty"`
	MoteurDefauts int64    `json:"moteur_defauts,omitempty"`
	MoteurCPU     float64  `json:"moteur_cpu_s,omitempty"`
	FreqMaxMHz    int      `json:"freq_max_mhz,omitempty"`
	CoeursActifs  int      `json:"coeurs_actifs,omitempty"`
	CoeursTotal   int      `json:"coeurs_total,omitempty"`
	Gouverneur    string   `json:"gouverneur,omitempty"`
	PressionMem   *float64 `json:"pression_memoire,omitempty"`
	AideRSS       int64    `json:"aide_rss,omitempty"` // serveur RPC actif : mémoire prêtée à un modèle réparti
	// requêtes en cours lancées depuis l'interface de l'edge : le PC ne les voit pas passer, il doit les compter pour ne pas surcharger l'appareil
	RequetesLocales int `json:"requetes_locales,omitempty"`
	// modèle lancé : part de chaque couche en mémoire (%) et couches lues sur le disque depuis la seconde précédente
	CouchesRAM  []int `json:"couches_ram,omitempty"`
	CouchesLues []int `json:"couches_lues,omitempty"`
}

type Capteurs struct {
	mu         sync.Mutex
	dernierCPU [2]uint64
	tegra      map[string]float64
	vcgencmd   string
	bridage    []string
	majVcg     time.Time
	pw         sync.Mutex // protège rapl et pmic : Lire est appelé par la liaison du PC et par l'interface de l'edge
	rapl       *rapl
	pmicW      float64
	pmicOK     bool
	majPmic    time.Time
}

var (
	reGR3D  = regexp.MustCompile(`\bGR3D_FREQ (\d+)%`)
	reTemp  = regexp.MustCompile(`\b(CPU|GPU)@(-?[\d.]+)C`)
	rePuiss = regexp.MustCompile(`\b(?:VDD_IN|POM_5V_IN) (\d+)(?:mW)?/`)
)

func NouveauxCapteurs() *Capteurs {
	c := &Capteurs{tegra: map[string]float64{}, rapl: nouveauRapl()}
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

// vmstat : compteurs du noyau (pswpin, pswpout en pages, oom_kill)
func vmstat() map[string]int64 {
	v := map[string]int64{}
	for _, l := range strings.Split(lireFichier("/proc/vmstat"), "\n") {
		if f := strings.Fields(l); len(f) == 2 {
			v[f[0]], _ = strconv.ParseInt(f[1], 10, 64)
		}
	}
	return v
}

// statProcessus lit /proc/<pid>/stat : défauts de page majeurs (pages relues depuis le disque)
// et temps processeur (utilisateur + système, en secondes ; 100 tops par seconde sous Linux)
func statProcessus(texte string) (int64, float64) {
	i := strings.LastIndex(texte, ")")
	if i < 0 {
		return 0, 0
	}
	f := strings.Fields(texte[i+1:])
	if len(f) < 13 {
		return 0, 0
	}
	majeurs, _ := strconv.ParseInt(f[9], 10, 64)
	u, _ := strconv.ParseFloat(f[11], 64)
	s, _ := strconv.ParseFloat(f[12], 64)
	return majeurs, (u + s) / 100
}

// compterCoeurs : nombre de processeurs d'une liste du noyau, par exemple « 0-3,5 » -> 5
func compterCoeurs(liste string) int {
	n := 0
	for _, morceau := range strings.Split(strings.TrimSpace(liste), ",") {
		if morceau == "" {
			continue
		}
		a, b, intervalle := strings.Cut(morceau, "-")
		debut, err1 := strconv.Atoi(a)
		if !intervalle {
			if err1 == nil {
				n++
			}
			continue
		}
		fin, err2 := strconv.Atoi(b)
		if err1 == nil && err2 == nil && fin >= debut {
			n += fin - debut + 1
		}
	}
	return n
}

// pressionMemoire : part du temps où des tâches attendent de la mémoire (PSI, « some avg10 »),
// absente sur les noyaux anciens (Jetson Nano : 4.9)
func pressionMemoire(texte string) *float64 {
	for _, l := range strings.Split(texte, "\n") {
		if !strings.HasPrefix(l, "some ") {
			continue
		}
		for _, f := range strings.Fields(l) {
			if v, ok := strings.CutPrefix(f, "avg10="); ok {
				if x, err := strconv.ParseFloat(v, 64); err == nil {
					return &x
				}
			}
		}
	}
	return nil
}

// frequences : fréquence actuelle la plus haute et fréquence maximale des cœurs (MHz)
func frequences() (int, int) {
	var cur, max int
	dossiers, _ := filepath.Glob("/sys/devices/system/cpu/cpu[0-9]*/cpufreq")
	for _, d := range dossiers {
		if v, err := strconv.Atoi(lireFichier(filepath.Join(d, "scaling_cur_freq"))); err == nil && v/1000 > cur {
			cur = v / 1000
		}
		if v, err := strconv.Atoi(lireFichier(filepath.Join(d, "cpuinfo_max_freq"))); err == nil && v/1000 > max {
			max = v / 1000
		}
	}
	return cur, max
}

func rss(pid int) int64 {
	return champStatus(pid, "VmRSS:")
}

// champStatus : une ligne en kB de /proc/<pid>/status (VmRSS, RssAnon…), en octets ; 0 si absente
func champStatus(pid int, champ string) int64 {
	for _, l := range strings.Split(lireFichier("/proc/"+strconv.Itoa(pid)+"/status"), "\n") {
		if strings.HasPrefix(l, champ) {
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
	m.FreqMHz, m.FreqMaxMHz = frequences()
	m.CoeursActifs = compterCoeurs(lireFichier("/sys/devices/system/cpu/online"))
	m.CoeursTotal = compterCoeurs(lireFichier("/sys/devices/system/cpu/present"))
	// « powersave » n'est un frein qu'avec les pilotes classiques (sur un PC, intel_pstate l'utilise
	// par défaut sans brider)
	if !strings.Contains(lireFichier("/sys/devices/system/cpu/cpu0/cpufreq/scaling_driver"), "pstate") {
		m.Gouverneur = lireFichier("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor")
	}
	m.PressionMem = pressionMemoire(lireFichier("/proc/pressure/memory"))
	vm := vmstat()
	page := int64(os.Getpagesize())
	m.SwapLu, m.SwapEcrit, m.OOM = vm["pswpin"]*page, vm["pswpout"]*page, vm["oom_kill"]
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
	} else if v, src, ok := c.autrePuissance(); ok {
		m.Puissance, m.SourcePuiss = &v, src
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
		m.MoteurDefauts, m.MoteurCPU = statProcessus(lireFichier("/proc/" + strconv.Itoa(pidMoteur) + "/stat"))
	}
	return m
}

// autrePuissance : puissance quand la carte n'a pas de tegrastats (voir energie.go pour ce que chaque source mesure).
func (c *Capteurs) autrePuissance() (float64, string, bool) {
	c.pw.Lock()
	defer c.pw.Unlock()
	if v, ok := puissanceINA("/sys/bus/i2c/drivers/ina3221x"); ok {
		return v, "carte", true
	}
	if v, ok := puissanceHwmon(); ok {
		return v, "capteur", true
	}
	if c.vcgencmd != "" {
		if time.Since(c.majPmic) >= 2*time.Second { // l'appel à vcgencmd coûte un processus : une fois toutes les 2 s
			c.majPmic = time.Now()
			c.pmicW, c.pmicOK = parsePMIC(commande(2*time.Second, c.vcgencmd, "pmic_read_adc"))
		}
		if c.pmicOK {
			return c.pmicW, "pmic", true
		}
	}
	if v, ok := c.rapl.watts(time.Now()); ok {
		return v, "rapl", true
	}
	return 0, "", false
}
