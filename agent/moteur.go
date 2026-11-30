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
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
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
	Pid        int
}

func (m *Moteur) etatMessage() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.Journal
	if len(j) > 30 {
		j = j[len(j)-30:]
	}
	return map[string]any{"type": "moteur", "etat": m.Etat, "modele": m.Modele, "args": m.Args, "variante": m.Variante,
		"detail": m.Detail, "journal": j, "chargement_s": m.Chargement, "memoire_octets": m.Memoire, "pid": m.Pid}
}

func trouverServeur(dossier string) string {
	var trouve string
	_ = filepath.Walk(dossier, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && info.Name() == "llama-server" && trouve == "" {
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

// installe une archive llama.cpp (tar.gz des versions officielles) envoyée par le PC
func (a *Agent) installerMoteur(ctx context.Context, url, variante string) error {
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	a.authentifier(req)
	client, err := a.c.ClientPC()
	if err != nil {
		return err
	}
	rep, err := client.Do(req)
	if err != nil {
		return err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return fmt.Errorf("le PC a refusé le moteur (%d)", rep.StatusCode)
	}
	cible := filepath.Join(a.c.Dossier, "moteurs", variante)
	tmp := cible + ".tmp"
	os.RemoveAll(tmp)
	gz, err := gzip.NewReader(rep.Body)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		nom := filepath.Clean(h.Name)
		if strings.HasPrefix(nom, "..") || filepath.IsAbs(nom) {
			continue
		}
		p := filepath.Join(tmp, nom)
		switch h.Typeflag {
		case tar.TypeDir:
			os.MkdirAll(p, 0o755)
		case tar.TypeSymlink:
			if !strings.Contains(h.Linkname, "..") && !filepath.IsAbs(h.Linkname) {
				os.MkdirAll(filepath.Dir(p), 0o755)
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
	os.RemoveAll(cible)
	return os.Rename(tmp, cible)
}

func (a *Agent) binaireMoteur(variante string) (string, error) {
	if variante != "" {
		if b := trouverServeur(filepath.Join(a.c.Dossier, "moteurs", variante)); b != "" {
			return b, nil
		}
	}
	// une installation déjà présente (compilée sur place, par exemple sur une Jetson Nano)
	for _, d := range []string{filepath.Join(a.c.Dossier, "moteurs", "local")} {
		if b := trouverServeur(d); b != "" {
			return b, nil
		}
	}
	if p, err := exec.LookPath("llama-server"); err == nil {
		return p, nil
	}
	return "", errors.New("aucun moteur llama.cpp sur cet appareil")
}

func (a *Agent) arreterMoteur() {
	m := a.moteur
	m.mu.Lock()
	cmd := m.cmd
	m.cmd = nil
	m.Etat, m.Modele, m.Args, m.Pid, m.Memoire = "arret", "", nil, 0, 0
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
	if archive, _ := p["archive"].(string); archive != "" {
		a.moteur.mu.Lock()
		a.moteur.Etat, a.moteur.Detail = "demarrage", "installation du moteur"
		a.moteur.mu.Unlock()
		a.envoyer(a.moteur.etatMessage())
		if err := a.installerMoteur(ctx, archive, variante); err != nil {
			return nil, fmt.Errorf("installation du moteur impossible : %w", err)
		}
		a.envoyerMateriel()
	}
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
	cmd := exec.Command(binaire, args...)
	cmd.Env = append(os.Environ(), "LD_LIBRARY_PATH="+filepath.Dir(binaire)+":"+os.Getenv("LD_LIBRARY_PATH"))
	cmd.Dir = filepath.Dir(binaire)
	sortie, _ := cmd.StdoutPipe()
	cmd.Stderr = cmd.Stdout
	m := a.moteur
	m.mu.Lock()
	m.Etat, m.Modele, m.Args, m.Variante, m.Detail, m.Journal, m.Port = "demarrage", fmt.Sprint(p["modele"]), argsOrigine, variante, "chargement du modèle", nil, port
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

	client := &http.Client{Timeout: 2 * time.Second}
	limite := time.After(15 * time.Minute)
	for {
		select {
		case err := <-termine:
			m.mu.Lock()
			j := m.Journal
			if len(j) > 8 {
				j = j[len(j)-8:]
			}
			m.Etat, m.Detail, m.cmd, m.Pid = "erreur", fmt.Sprintf("llama-server s'est arrêté (%v)", err), nil, 0
			m.mu.Unlock()
			a.envoyer(m.etatMessage())
			return nil, fmt.Errorf("le moteur n'a pas pu charger le modèle : %s", strings.Join(j, " | "))
		case <-limite:
			a.arreterMoteur()
			return nil, errors.New("le modèle met plus de 15 minutes à charger")
		case <-ctx.Done():
			a.arreterMoteur()
			return nil, ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
		rep, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/health", port))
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
	if r := rss(cmd.Process.Pid); r > memoire {
		memoire = r
	}
	m.mu.Lock()
	m.Etat, m.Detail, m.Chargement, m.Memoire = "pret", "", chargement, memoire
	m.mu.Unlock()
	a.envoyer(m.etatMessage())
	go func() {
		// si llama-server s'arrête plus tard (manque de mémoire...), le PC doit le savoir
		err := <-termine
		m.mu.Lock()
		if m.cmd == cmd {
			m.Etat, m.Detail, m.cmd, m.Pid = "erreur", fmt.Sprintf("llama-server s'est arrêté (%v)", err), nil, 0
		}
		m.mu.Unlock()
		a.envoyer(m.etatMessage())
	}()
	return map[string]any{"chargement_s": chargement, "memoire_octets": memoire, "port": port}, nil
}

// relaie une requête de chat à llama-server et renvoie chaque morceau du flux au PC
func (a *Agent) generer(ctx context.Context, req string, p map[string]any) error {
	a.moteur.mu.Lock()
	port, etat := a.moteur.Port, a.moteur.Etat
	a.moteur.mu.Unlock()
	if etat != "pret" {
		return errors.New("le moteur n'est pas prêt")
	}
	corps, _ := jsonEncode(p["corps"])
	r, _ := http.NewRequestWithContext(ctx, "POST", fmt.Sprintf("http://127.0.0.1:%d/v1/chat/completions", port),
		strings.NewReader(string(corps)))
	r.Header.Set("Content-Type", "application/json")
	debut := time.Now()
	rep, err := (&http.Client{}).Do(r)
	if err != nil {
		return err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(rep.Body, 2000))
		return fmt.Errorf("llama-server a répondu %d : %s", rep.StatusCode, string(b))
	}
	var premier float64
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
		a.envoyer(map[string]any{"type": "flux", "req": req, "donnees": donnees})
	}
	if err := s.Err(); err != nil {
		return err
	}
	a.envoyer(map[string]any{"type": "fin", "req": req, "ttft_s": premier, "duree_s": time.Since(debut).Seconds()})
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
