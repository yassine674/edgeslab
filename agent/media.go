package main

// parole et images sur l'appareil : whisper-cli (whisper.cpp) transcrit un enregistrement, sd-cli
// (stable-diffusion.cpp) crée une image. Les deux outils sont compilés par EdgesLab (pas de binaire
// ARM publié) et envoyés par le PC dans <dossier>/outils. Chaque appel lance l'outil, le laisse
// finir, puis rend le résultat avec la durée et la mémoire maximale prise (getrusage).

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var OUTILS = []string{"whisper-cli", "sd-cli"}

func dossierOutils(c *Config) string { return filepath.Join(c.Dossier, "outils") }

// essaie un outil (--help) : la seule façon sûre de savoir s'il démarre sur cet appareil (glibc...)
func essayerOutil(binaire string) (bool, string) {
	ctx, annuler := context.WithTimeout(context.Background(), 20*time.Second)
	defer annuler()
	sortie, err := exec.CommandContext(ctx, binaire, "--help").CombinedOutput()
	texte := strings.TrimSpace(string(sortie))
	if len(texte) > 800 {
		texte = texte[:800]
	}
	if err != nil {
		// --help peut sortir avec un code non nul : seul un échec de lancement compte
		var ee *exec.ExitError
		if !errors.As(err, &ee) || strings.Contains(texte, "GLIBC") || strings.Contains(texte, "error while loading") {
			return false, texte
		}
	}
	return true, ""
}

func commandeOutils(c *Config, action string) int {
	cible := dossierOutils(c)
	tmp := cible + ".reception"
	switch action {
	case "outils-vider":
		if err := os.RemoveAll(tmp); err != nil {
			return echec(err)
		}
		if err := os.MkdirAll(tmp, 0o755); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
	case "outils-recevoir":
		if err := extraireMoteur(os.Stdin, tmp); err != nil {
			return echec(fmt.Errorf("archive des outils illisible : %w", err))
		}
		repondre(map[string]any{"ok": true})
	case "outils-valider":
		for _, nom := range OUTILS {
			if ok, sortie := essayerOutil(filepath.Join(tmp, nom)); !ok {
				_ = os.RemoveAll(tmp)
				repondre(map[string]any{"ok": false, "outil": nom, "sortie": sortie})
				return 0
			}
		}
		_ = os.RemoveAll(cible)
		if err := os.Rename(tmp, cible); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
	}
	return 0
}

// cheminModele : un fichier du dossier des modèles, sans sortir du dossier
func (a *Agent) cheminModele(relatif string) (string, error) {
	base := filepath.Join(a.c.Dossier, "modeles")
	p := filepath.Join(base, filepath.Clean("/"+relatif))
	if _, err := os.Stat(p); err != nil {
		return "", fmt.Errorf("modèle absent de l'appareil : %s", relatif)
	}
	return p, nil
}

func (a *Agent) outil(nom string) (string, error) {
	p := filepath.Join(dossierOutils(a.c), nom)
	if _, err := os.Stat(p); err != nil {
		return "", errors.New("outils de parole et d'images absents de cet appareil")
	}
	return p, nil
}

func memoireMax(cmd *exec.Cmd) int64 {
	if cmd.ProcessState == nil {
		return 0
	}
	if ru, ok := cmd.ProcessState.SysUsage().(*syscall.Rusage); ok {
		return int64(ru.Maxrss) * 1024 // Linux : kio (entier 32 bits sur ARM 32 bits)
	}
	return 0
}

func threadsParDefaut(p map[string]any) string {
	if t, ok := p["threads"].(float64); ok && t > 0 {
		return strconv.Itoa(int(t))
	}
	return "4"
}

// texteWhisper : le texte d'un fichier -oj de whisper-cli (segments mis bout à bout)
func texteWhisper(donnees []byte) (string, error) {
	var r struct {
		Transcription []struct {
			Text string `json:"text"`
		} `json:"transcription"`
	}
	if err := json.Unmarshal(donnees, &r); err != nil {
		return "", err
	}
	morceaux := []string{}
	for _, s := range r.Transcription {
		if t := strings.TrimSpace(s.Text); t != "" {
			morceaux = append(morceaux, t)
		}
	}
	return strings.Join(morceaux, " "), nil
}

func (a *Agent) transcrire(ctx context.Context, p map[string]any) (map[string]any, error) {
	binaire, err := a.outil("whisper-cli")
	if err != nil {
		return nil, err
	}
	modele, _ := p["modele"].(string)
	chemin, err := a.cheminModele(modele)
	if err != nil {
		return nil, err
	}
	audio, err := base64.StdEncoding.DecodeString(fmt.Sprint(p["audio"]))
	if err != nil || len(audio) < 44 {
		return nil, errors.New("enregistrement illisible")
	}
	dossier, err := os.MkdirTemp("", "edgeslab-parole-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dossier)
	wav := filepath.Join(dossier, "voix.wav")
	if err := os.WriteFile(wav, audio, 0o600); err != nil {
		return nil, err
	}
	langue, _ := p["langue"].(string)
	if langue == "" {
		langue = "auto"
	}
	sortie := filepath.Join(dossier, "texte")
	cmd := exec.CommandContext(ctx, binaire, "-m", chemin, "-f", wav, "-l", langue, "-t", threadsParDefaut(p), "-oj", "-of", sortie, "-np")
	debut := time.Now()
	journal, err := cmd.CombinedOutput()
	duree := time.Since(debut).Seconds()
	if err != nil {
		return nil, fmt.Errorf("whisper-cli : %s", derniereLigne(string(journal), err))
	}
	donnees, err := os.ReadFile(sortie + ".json")
	if err != nil {
		return nil, err
	}
	texte, err := texteWhisper(donnees)
	if err != nil {
		return nil, err
	}
	return map[string]any{"texte": texte, "duree_s": duree, "memoire_max_octets": memoireMax(cmd)}, nil
}

// progression de sd-cli : « |=====>      | 3/8 - 2.41s/it »
var etapeSD = regexp.MustCompile(`\|\s*(\d+)/(\d+)\s*-\s*([\d.]+)(s/it|it/s)`)

func lireEtape(ligne string) (int, int, float64, bool) {
	m := etapeSD.FindStringSubmatch(ligne)
	if m == nil {
		return 0, 0, 0, false
	}
	n, _ := strconv.Atoi(m[1])
	total, _ := strconv.Atoi(m[2])
	v, _ := strconv.ParseFloat(m[3], 64)
	if m[4] == "it/s" && v > 0 {
		v = 1 / v
	}
	return n, total, v, true
}

func (a *Agent) genererImage(ctx context.Context, req string, p map[string]any) (map[string]any, error) {
	binaire, err := a.outil("sd-cli")
	if err != nil {
		return nil, err
	}
	modele, _ := p["modele"].(string)
	chemin, err := a.cheminModele(modele)
	if err != nil {
		return nil, err
	}
	invite, _ := p["prompt"].(string)
	if strings.TrimSpace(invite) == "" {
		return nil, errors.New("décrivez l'image à créer")
	}
	entier := func(cle string, defaut int) string {
		if v, ok := p[cle].(float64); ok && v > 0 {
			return strconv.Itoa(int(v))
		}
		return strconv.Itoa(defaut)
	}
	dossier, err := os.MkdirTemp("", "edgeslab-image-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dossier)
	png := filepath.Join(dossier, "image.png")
	cfg := "1"
	if v, ok := p["cfg"].(float64); ok && v > 0 {
		cfg = strconv.FormatFloat(v, 'f', 1, 64)
	}
	cmd := exec.CommandContext(ctx, binaire, "-m", chemin, "-p", invite, "-o", png,
		"--steps", entier("etapes", 4), "--cfg-scale", cfg, "-W", entier("largeur", 512), "-H", entier("hauteur", 512),
		"-s", entier("graine", 42), "-t", threadsParDefaut(p))
	sortie, _ := cmd.StdoutPipe()
	cmd.Stderr = cmd.Stdout
	debut := time.Now()
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	var dernieres []string
	s := bufio.NewScanner(sortie)
	s.Buffer(make([]byte, 64*1024), 1024*1024)
	s.Split(scanLignesOuRetours)
	secondesParEtape := 0.0
	for s.Scan() {
		l := s.Text()
		if n, total, v, ok := lireEtape(l); ok && total > 0 {
			secondesParEtape = v
			a.envoyer(map[string]any{"type": "progression", "req": req, "fait": n, "total": total, "s_par_etape": v})
			continue
		}
		if strings.TrimSpace(l) != "" {
			dernieres = append(dernieres, l)
			if len(dernieres) > 6 {
				dernieres = dernieres[1:]
			}
		}
	}
	err = cmd.Wait()
	duree := time.Since(debut).Seconds()
	if err != nil {
		return nil, fmt.Errorf("sd-cli : %s", derniereLigne(strings.Join(dernieres, "\n"), err))
	}
	image, err := os.ReadFile(png)
	if err != nil {
		return nil, errors.New("sd-cli n'a pas produit d'image")
	}
	return map[string]any{"image": base64.StdEncoding.EncodeToString(image), "duree_s": duree,
		"s_par_etape": secondesParEtape, "memoire_max_octets": memoireMax(cmd)}, nil
}

// la barre de progression de sd-cli se réécrit avec « \r » : chaque retour est une ligne
func scanLignesOuRetours(donnees []byte, fin bool) (int, []byte, error) {
	for i, b := range donnees {
		if b == '\n' || b == '\r' {
			return i + 1, donnees[:i], nil
		}
	}
	if fin && len(donnees) > 0 {
		return len(donnees), donnees, nil
	}
	return 0, nil, nil
}

func derniereLigne(texte string, err error) string {
	lignes := strings.Split(strings.TrimSpace(texte), "\n")
	for i := len(lignes) - 1; i >= 0; i-- {
		if l := strings.TrimSpace(lignes[i]); l != "" {
			if len(l) > 300 {
				l = l[:300]
			}
			return l
		}
	}
	return err.Error()
}
