package main

// le moteur llama.cpp (llama-server) : installation de la bonne version (envoyée par le PC),
// démarrage avec les réglages choisis, attente qu'il soit prêt, arrêt. La mémoire réellement
// prise est mesurée par la baisse de MemAvailable (elle compte aussi la mémoire GPU d'une
// Jetson, qui partage la RAM et n'apparaît pas dans la RSS du processus).

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

type Moteur struct {
	mu         sync.Mutex
	cmd        *exec.Cmd
	Port       int
	Etat       string // arret | demarrage | pret | erreur
	Modele     string
	Args       []string
	Variante   string
	Detail     string
	Journal    []string
	Chargement float64
	Memoire    int64
	Liberable  int64 // ce que l'arrêt rendra : baisse de MemAvailable ou mémoire anonyme, sans les pages du fichier (mmap)
	Tampons    map[string]int64
	Distants   map[string]map[string]int64 // tampons placés sur les aides (modèle réparti), par adresse
	CouchesGPU []int                       // couches mises sur le GPU, couches du modèle (journal de llama.cpp)
	Arret      string                      // cause d'un arrêt non demandé : memoire | tue | plantage | code
	Pid        int
}

// tailles des tampons écrites par llama.cpp au chargement, par exemple :
//
//	load_tensors:   CPU_Mapped model buffer size =   271.81 MiB
//	llama_kv_cache:        CPU KV buffer size =    24.00 MiB
//	llama_context:      CUDA0 compute buffer size =    28.94 MiB
var ligneTampon = regexp.MustCompile(`(\S+)\s+(model|KV|compute|output) buffer size =\s+([\d.]+) MiB`)

var nomTampon = map[string]string{"model": "poids", "KV": "cache_kv", "compute": "calcul", "output": "sortie"}

// « load_tensors: offloaded 22/29 layers to GPU » (aussi dans les anciennes versions, b5050)
var ligneCouches = regexp.MustCompile(`offloaded (\d+)/(\d+) layers to GPU`)

func lireCouches(journal []string) []int {
	for _, l := range journal {
		if m := ligneCouches.FindStringSubmatch(l); m != nil {
			a, _ := strconv.Atoi(m[1])
			b, _ := strconv.Atoi(m[2])
			return []int{a, b}
		}
	}
	return nil
}

// causeArret : pourquoi llama-server s'est arrêté sans qu'on le demande. Un SIGKILL que l'agent
// n'a pas envoyé vient presque toujours du noyau à court de mémoire (OOM killer) ; le compteur
// oom_kill le confirme quand le noyau l'a (absent sur la Jetson Nano, noyau 4.9).
func causeArret(err error, oomAvant, oomApres int64, oomConnu bool) (string, string) {
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		if st, ok := ee.Sys().(syscall.WaitStatus); ok {
			if st.Signaled() {
				if st.Signal() == syscall.SIGKILL {
					if !oomConnu || oomApres > oomAvant {
						return "memoire", "llama-server a été arrêté par le système, faute de mémoire"
					}
					return "tue", "llama-server a été tué (signal KILL)"
				}
				return "plantage", fmt.Sprintf("llama-server a planté (%v)", st.Signal())
			}
			return "code", fmt.Sprintf("llama-server s'est arrêté (code %d)", st.ExitStatus())
		}
	}
	return "code", fmt.Sprintf("llama-server s'est arrêté (%v)", err)
}

// zone d'un aide de répartition : « RPC0[192.168.1.20:50052] »
var zoneRPC = regexp.MustCompile(`^RPC\d+\[(.+)\]$`)

// lireTampons additionne, par nature, les tampons rapportés par llama.cpp sur cet appareil
// (processeur, carte graphique, mémoire épinglée) ; les tampons placés sur les aides d'un modèle
// réparti (zones RPC) n'en font pas partie. nil si le journal n'en dit rien.
func lireTampons(journal []string) map[string]int64 {
	return tamponsDeZone(journal, func(zone string) bool { return !zoneRPC.MatchString(zone) })
}

// lireTamponsDistants : tampons placés sur chaque aide, par adresse (hôte:port)
func lireTamponsDistants(journal []string) map[string]map[string]int64 {
	adresses := map[string]bool{}
	for _, l := range journal {
		if m := ligneTampon.FindStringSubmatch(l); m != nil {
			if z := zoneRPC.FindStringSubmatch(m[1]); z != nil {
				adresses[z[1]] = true
			}
		}
	}
	if len(adresses) == 0 {
		return nil
	}
	r := map[string]map[string]int64{}
	for ad := range adresses {
		r[ad] = tamponsDeZone(journal, func(zone string) bool {
			z := zoneRPC.FindStringSubmatch(zone)
			return z != nil && z[1] == ad
		})
	}
	return r
}

func tamponsDeZone(journal []string, garder func(string) bool) map[string]int64 {
	mio := map[string]float64{}
	for _, l := range journal {
		if m := ligneTampon.FindStringSubmatch(l); m != nil && garder(m[1]) {
			if v, err := strconv.ParseFloat(m[3], 64); err == nil {
				mio[nomTampon[m[2]]] += v
			}
		}
	}
	if len(mio) == 0 {
		return nil
	}
	t := map[string]int64{}
	for k, v := range mio {
		t[k] = int64(v*1024*1024 + 0.5)
	}
	return t
}

func (m *Moteur) etatMessage() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.Journal
	if len(j) > 30 {
		j = j[len(j)-30:]
	}
	return map[string]any{"type": "moteur", "etat": m.Etat, "modele": m.Modele, "args": m.Args, "variante": m.Variante,
		"detail": m.Detail, "journal": j, "chargement_s": m.Chargement, "memoire_octets": m.Memoire, "memoire_liberable_octets": m.Liberable, "tampons": m.Tampons,
		"couches_gpu": m.CouchesGPU, "arret": m.Arret, "distants": m.Distants, "pid": m.Pid}
}

// serveurs d'inférence reconnus dans le dossier d'un moteur : llama.cpp (llama-server) et mistral.rs (mistralrs,
// écrit en Rust) ; tous répondent à /v1/chat/completions, le PC leur passe leurs propres arguments
// et distributed-llama (dllama-api, racine d'un modèle découpé entre cartes ; son voisin « dllama » sert de worker)
var serveursConnus = map[string]bool{"llama-server": true, "mistralrs": true, "dllama-api": true}

func trouverServeur(dossier string) string {
	var trouve string
	_ = filepath.Walk(dossier, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && serveursConnus[info.Name()] && trouve == "" {
			trouve = p
		}
		return nil
	})
	return trouve
}

func portLibre() int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 8080
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

// extrait une archive llama.cpp (tar.gz des versions officielles) envoyée par le PC à travers
// SSH, dans un dossier temporaire ; plusieurs archives peuvent s'y ajouter (CUDA : moteur +
// bibliothèques CUDA), puis validerMoteur met le tout en place.
func extraireMoteur(r io.Reader, dossier string) error {
	gz, err := gzip.NewReader(r)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		nom := filepath.Clean(h.Name)
		if strings.HasPrefix(nom, "..") || filepath.IsAbs(nom) {
			continue
		}
		p := filepath.Join(dossier, nom)
		switch h.Typeflag {
		case tar.TypeDir:
			os.MkdirAll(p, 0o755)
		case tar.TypeSymlink:
			if !strings.Contains(h.Linkname, "..") && !filepath.IsAbs(h.Linkname) {
				os.MkdirAll(filepath.Dir(p), 0o755)
				os.Remove(p)
				os.Symlink(h.Linkname, p)
			}
		case tar.TypeReg:
			os.MkdirAll(filepath.Dir(p), 0o755)
			f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, os.FileMode(h.Mode)&0o755|0o644)
			if err != nil {
				return err
			}
			if _, err := io.Copy(f, tr); err != nil {
				f.Close()
				return err
			}
			f.Close()
		}
	}
}

// essaie vraiment le moteur sur l'appareil (llama-server --version) : c'est la seule façon
// sûre de savoir s'il démarre (bibliothèques, glibc, pilotes). --list-devices dit en plus
// quelle accélération il voit (CUDA, Vulkan, Metal...).
func verifierMoteur(binaire string) (bool, string, string) {
	lancer := func(arg string) (string, error) {
		ctx, annuler := context.WithTimeout(context.Background(), 30*time.Second)
		defer annuler()
		cmd := exec.CommandContext(ctx, binaire, arg)
		cmd.Env = append(os.Environ(), envMoteur(binaire))
		cmd.Dir = filepath.Dir(binaire)
		sortie, err := cmd.CombinedOutput()
		texte := strings.TrimSpace(string(sortie))
		if len(texte) > 1500 {
			texte = texte[len(texte)-1500:]
		}
		return texte, err
	}
	if filepath.Base(binaire) == "dllama-api" {
		// dllama-api ne démarre pas sans modèle : on essaie son voisin dllama, qui sort tout de suite
		// dllama sans mode connu répond « Unsupported mode » et sort avec 1 (0 sur certaines versions) : c'est la
		// preuve qu'il a démarré (bibliothèques, glibc, jeu d'instructions) ; tout autre échec est une vraie panne
		binaire = filepath.Join(filepath.Dir(binaire), "dllama")
		sortie, err := lancer("--version")
		var sortieErr *exec.ExitError
		if err != nil && !(errors.As(err, &sortieErr) && strings.Contains(sortie, "Unsupported mode")) {
			return false, "distributed-llama ne démarre pas : " + sortie, ""
		}
		return true, "distributed-llama", ""
	}
	version, err := lancer("--version")
	if err != nil {
		return false, version, ""
	}
	if filepath.Base(binaire) != "llama-server" {
		return true, version, "" // mistral.rs : version processeur, pas de liste d'accélérateurs
	}
	appareils, _ := lancer("--list-devices")
	return true, version, appareils
}

// binaireMoteur : le llama-server du moteur choisi pour cet appareil. « systeme » désigne un
// llama.cpp déjà présent sur l'appareil (compilé sur place, par exemple sur une Jetson Nano).
func (a *Agent) binaireMoteur(variante string) (string, error) {
	if variante != "" && variante != "systeme" {
		if b := trouverServeur(filepath.Join(a.c.Dossier, "moteurs", variante)); b != "" {
			return b, nil
		}
		return "", fmt.Errorf("le moteur %s n'est pas installé sur cet appareil", variante)
	}
	if b := moteurSysteme(a.c.Dossier); b != "" {
		return b, nil
	}
	return "", errors.New("aucun llama.cpp trouvé sur cet appareil")
}

func (a *Agent) arreterMoteur() {
	m := a.moteur
	m.mu.Lock()
	cmd := m.cmd
	m.cmd = nil
	m.Etat, m.Modele, m.Args, m.Pid, m.Memoire, m.Liberable = "arret", "", nil, 0, 0, 0
	m.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Signal(syscall.SIGTERM)
		fini := make(chan struct{})
		go func() { _ = cmd.Wait(); close(fini) }()
		select {
		case <-fini:
		case <-time.After(8 * time.Second):
			_ = cmd.Process.Kill()
			<-fini
		}
	}
	a.envoyer(m.etatMessage())
}

func (a *Agent) demarrerMoteur(ctx context.Context, p map[string]any) (map[string]any, error) {
	variante, _ := p["variante"].(string)
	binaire, err := a.binaireMoteur(variante)
	if err != nil {
		return nil, err
	}
	a.arreterMoteur()

	port := portLibre()
	dossierModeles := filepath.Join(a.c.Dossier, "modeles")
	brut, _ := p["args"].([]any)
	args := []string{}
	for i := 0; i < len(brut); i++ {
		s := fmt.Sprint(brut[i])
		s = strings.ReplaceAll(s, "{MODELES}", dossierModeles)
		if s == "--port" && i+1 < len(brut) {
			args = append(args, "--port", strconv.Itoa(port))
			i++
			continue
		}
		args = append(args, s)
	}
	argsOrigine := []string{}
	for _, x := range brut {
		argsOrigine = append(argsOrigine, fmt.Sprint(x))
	}

	avant := meminfo()["MemAvailable"]
	oomAvant, oomConnu := vmstat()["oom_kill"]
	arret := func(err error) (string, string) {
		apres := vmstat()["oom_kill"]
		return causeArret(err, oomAvant, apres, oomConnu)
	}
	cmd := exec.Command(binaire, args...)
	cmd.Env = append(os.Environ(), envMoteur(binaire))
	// tête d'un anneau prima.cpp : n'écoute ses voisins que sur cette adresse du réseau local (jamais 0.0.0.0)
	if h, _ := p["hote_ecoute"].(string); h != "" {
		if !adresseLocale(h) {
			return nil, fmt.Errorf("adresse %q : ce n'est pas une adresse de cet appareil", h)
		}
		cmd.Env = append(cmd.Env, "EDGESLAB_HOTE="+h)
	}
	cmd.Dir = filepath.Dir(binaire)
	sortie, _ := cmd.StdoutPipe()
	cmd.Stderr = cmd.Stdout
	m := a.moteur
	m.mu.Lock()
	m.Etat, m.Modele, m.Args, m.Variante, m.Detail, m.Journal, m.Port, m.Tampons = "demarrage", fmt.Sprint(p["modele"]), argsOrigine, variante, "chargement du modèle", nil, port, nil
	m.CouchesGPU, m.Arret, m.Distants = nil, "", nil
	m.mu.Unlock()
	debut := time.Now()
	if err := cmd.Start(); err != nil {
		m.mu.Lock()
		m.Etat, m.Detail = "erreur", err.Error()
		m.mu.Unlock()
		a.envoyer(m.etatMessage())
		return nil, err
	}
	m.mu.Lock()
	m.cmd, m.Pid = cmd, cmd.Process.Pid
	m.mu.Unlock()
	a.envoyer(m.etatMessage())

	termine := make(chan error, 1)
	go func() {
		s := bufio.NewScanner(sortie)
		s.Buffer(make([]byte, 64*1024), 1024*1024)
		for s.Scan() {
			m.mu.Lock()
			m.Journal = append(m.Journal, s.Text())
			if len(m.Journal) > 300 {
				m.Journal = m.Journal[len(m.Journal)-300:]
			}
			m.mu.Unlock()
		}
		termine <- cmd.Wait()
	}()

	sante, _ := p["sante"].(string) // chemin qui répond 200 quand le modèle est chargé (llama.cpp : /health)
	if sante == "" || !strings.HasPrefix(sante, "/") {
		sante = "/health"
	}
	client := &http.Client{Timeout: 2 * time.Second}
	limite := time.After(15 * time.Minute)
	for {
		select {
		case err := <-termine:
			cause, texte := arret(err)
			m.mu.Lock()
			j := m.Journal
			if len(j) > 8 {
				j = j[len(j)-8:]
			}
			m.Etat, m.Detail, m.Arret, m.cmd, m.Pid = "erreur", texte, cause, nil, 0
			m.mu.Unlock()
			a.envoyer(m.etatMessage())
			if cause == "memoire" {
				return nil, fmt.Errorf("le moteur n'a pas pu charger le modèle : %s ; réduisez le contexte ou prenez une version plus légère du modèle", texte)
			}
			return nil, fmt.Errorf("le moteur n'a pas pu charger le modèle : %s", strings.Join(j, " | "))
		case <-limite:
			a.arreterMoteur()
			return nil, errors.New("le modèle met plus de 15 minutes à charger")
		case <-ctx.Done():
			a.arreterMoteur()
			return nil, ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
		rep, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d%s", port, sante))
		if err == nil {
			rep.Body.Close()
			if rep.StatusCode == 200 {
				break
			}
		}
	}
	chargement := time.Since(debut).Seconds()
	time.Sleep(700 * time.Millisecond)
	apres := meminfo()["MemAvailable"]
	memoire := avant - apres
	// les poids lus en mmap sont des pages de fichier : récupérables par le système, déjà dans MemAvailable. Le VmRSS les
	// compte (affiché comme mémoire mesurée), mais l'arrêt du moteur ne rend que sa mémoire anonyme (cache KV, tampons) et
	// ce que la baisse de MemAvailable a vu partir (dont la mémoire CUDA d'une Jetson, absente du RSS)
	liberable := memoire
	if r := champStatus(cmd.Process.Pid, "RssAnon:"); r > liberable {
		liberable = r
	}
	if r := rss(cmd.Process.Pid); r > memoire {
		memoire = r
	}
	m.mu.Lock()
	tampons, couches, distants := lireTampons(m.Journal), lireCouches(m.Journal), lireTamponsDistants(m.Journal)
	m.Etat, m.Detail, m.Chargement, m.Memoire, m.Tampons, m.CouchesGPU, m.Distants = "pret", "", chargement, memoire, tampons, couches, distants
	m.Liberable = liberable
	m.mu.Unlock()
	a.lancements.Noter(fmt.Sprint(p["modele"]), argsOrigine, variante)
	a.envoyer(m.etatMessage())
	go func() {
		// si llama-server s'arrête plus tard (manque de mémoire...), le PC doit le savoir
		err := <-termine
		cause, texte := arret(err)
		m.mu.Lock()
		if m.cmd == cmd {
			m.Etat, m.Detail, m.Arret, m.cmd, m.Pid = "erreur", texte, cause, nil, 0
		}
		m.mu.Unlock()
		a.envoyer(m.etatMessage())
	}()
	return map[string]any{"chargement_s": chargement, "memoire_octets": memoire, "tampons": tampons, "couches_gpu": couches,
		"distants": distants, "port": port}, nil
}

// chatLlama envoie une requête de chat en flux à llama-server et appelle surDonnees pour chaque morceau reçu.
// Renvoie le délai avant le premier contenu et la durée totale (secondes).
func (a *Agent) chatLlama(ctx context.Context, corps any, surDonnees func(map[string]any)) (premier, duree float64, err error) {
	a.moteur.mu.Lock()
	port, etat := a.moteur.Port, a.moteur.Etat
	a.moteur.mu.Unlock()
	if etat != "pret" {
		return 0, 0, errors.New("le moteur n'est pas prêt")
	}
	brut, _ := jsonEncode(corps)
	r, _ := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("http://127.0.0.1:%d/v1/chat/completions", port),
		strings.NewReader(string(brut)))
	r.Header.Set("Content-Type", "application/json")
	debut := time.Now()
	rep, err := (&http.Client{}).Do(r)
	if err != nil {
		return 0, 0, err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(rep.Body, 2000))
		return 0, 0, fmt.Errorf("llama-server a répondu %d : %s", rep.StatusCode, string(b))
	}
	s := bufio.NewScanner(rep.Body)
	s.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for s.Scan() {
		l := s.Text()
		if !strings.HasPrefix(l, "data: ") {
			continue
		}
		d := strings.TrimPrefix(l, "data: ")
		if d == "[DONE]" {
			break
		}
		var donnees map[string]any
		if jsonDecode([]byte(d), &donnees) != nil {
			continue
		}
		if premier == 0 && aDuContenu(donnees) {
			premier = time.Since(debut).Seconds()
		}
		surDonnees(donnees)
	}
	if err := s.Err(); err != nil {
		return 0, 0, err
	}
	return premier, time.Since(debut).Seconds(), nil
}

// contenuDuMorceau : le texte de réponse d'un morceau de flux (sans le raisonnement)
func contenuDuMorceau(d map[string]any) string {
	var b strings.Builder
	choix, _ := d["choices"].([]any)
	for _, c := range choix {
		cm, _ := c.(map[string]any)
		delta, _ := cm["delta"].(map[string]any)
		if s, _ := delta["content"].(string); s != "" {
			b.WriteString(s)
		}
	}
	return b.String()
}

// relaie une requête de chat à llama-server et renvoie chaque morceau du flux au PC ; garde une copie de la
// discussion sur l'appareil quand le PC en indique l'identifiant
func (a *Agent) generer(ctx context.Context, req string, p map[string]any) error {
	var reponse strings.Builder
	premier, duree, err := a.chatLlama(ctx, p["corps"], func(d map[string]any) {
		reponse.WriteString(contenuDuMorceau(d))
		a.envoyer(map[string]any{"type": "flux", "req": req, "donnees": d})
	})
	if err != nil {
		return err
	}
	if disc, ok := p["discussion"].(map[string]any); ok {
		id, _ := disc["id"].(string)
		titre, _ := disc["titre"].(string)
		corps, _ := p["corps"].(map[string]any)
		msgs, _ := corps["messages"].([]any)
		a.moteur.mu.Lock()
		modele := a.moteur.Modele
		a.moteur.mu.Unlock()
		if id != "" {
			if err := a.disc.EnregistrerEchange(id, titre, filepath.Base(modele), "pc", msgs, reponse.String()); err != nil {
				log.Printf("copie de la discussion impossible : %v", err)
			}
		}
	}
	a.envoyer(map[string]any{"type": "fin", "req": req, "ttft_s": premier, "duree_s": duree})
	return nil
}

func aDuContenu(d map[string]any) bool {
	choix, _ := d["choices"].([]any)
	for _, c := range choix {
		cm, _ := c.(map[string]any)
		delta, _ := cm["delta"].(map[string]any)
		if s, _ := delta["content"].(string); s != "" {
			return true
		}
		if s, _ := delta["reasoning_content"].(string); s != "" {
			return true
		}
	}
	return false
}

// bibliothèques du moteur : son propre dossier, puis celles de CUDA livrées avec le système
// (Jetson : /usr/local/cuda/lib64), sans rien installer ni modifier dans le système
func envMoteur(binaire string) string {
	chemins := []string{filepath.Dir(binaire)}
	for _, d := range []string{"/usr/local/cuda/lib64", "/usr/local/cuda/targets/aarch64-linux/lib"} {
		if _, err := os.Stat(d); err == nil {
			chemins = append(chemins, d)
		}
	}
	if v := os.Getenv("LD_LIBRARY_PATH"); v != "" {
		chemins = append(chemins, v)
	}
	return "LD_LIBRARY_PATH=" + strings.Join(chemins, ":")
}
