package main

// Route iroh : un tunnel chiffré qui joint cet appareil sans adresse publique ni port ouvert, même derrière
// une box ou un pare-feu (les deux bouts se trouvent par leur identité et se relient en direct ou, à défaut,
// par un relais public qui ne voit que du chiffré). On lance « dumbpipe listen-tcp » (n0-computer) qui relie
// les connexions iroh au SSH local (127.0.0.1:22) : le PC arrive donc sur le même sshd, avec sa clé et la même
// vérification d'empreinte que par les autres routes.
//
// Sans le programme dumbpipe sur l'appareil, rien n'est lancé : la route iroh n'est simplement pas proposée.
// Le secret (identité stable de l'appareil) est créé une fois et gardé dans iroh.json : le « ticket » que le PC
// utilise pour joindre l'appareil reste donc le même après un redémarrage.

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

// dumbpipe (n0-computer) : version et empreinte SHA-256 de chaque archive officielle, vérifiées avant l'installation
const versionDumbpipe = "v0.40.3"

var empreintesDumbpipe = map[string]string{
	"linux-aarch64": "15d9a084538dddc92149716ea1f12af1b3911de2c312609b8eea2a732310f2ba",
	"linux-x86_64":  "c6677ab6fc621daa2e6f72a5c35673719455673a06e2c9fe6501c66dfdb5d445",
}

type configIroh struct {
	Secret string `json:"secret"`
	Ticket string `json:"ticket,omitempty"`
}

var (
	ticketIroh    string
	ticketIrohMtx sync.Mutex
)

// TicketIroh : le ticket pour joindre cet appareil par iroh ("" tant que le tunnel n'est pas prêt)
func TicketIroh() string {
	ticketIrohMtx.Lock()
	defer ticketIrohMtx.Unlock()
	return ticketIroh
}

func definirTicketIroh(t string) {
	ticketIrohMtx.Lock()
	ticketIroh = t
	ticketIrohMtx.Unlock()
}

func cheminIroh(c *Config) string { return filepath.Join(c.Dossier, "iroh.json") }

// binaireIroh : le dumbpipe installé avec l'agent, sinon celui du système
func binaireIroh(c *Config) string {
	local := filepath.Join(c.Dossier, "bin", "dumbpipe")
	if st, err := os.Stat(local); err == nil && !st.IsDir() {
		return local
	}
	if exe, err := os.Executable(); err == nil {
		if p := filepath.Join(filepath.Dir(exe), "dumbpipe"); fichierExiste(p) {
			return p
		}
	}
	if p, err := exec.LookPath("dumbpipe"); err == nil {
		return p
	}
	return ""
}

// ticketEnregistre lit le dernier ticket sans rien créer (commande « iroh » lancée par la clé SSH du PC)
func ticketEnregistre(c *Config) string {
	var ci configIroh
	if brut, err := os.ReadFile(cheminIroh(c)); err == nil {
		_ = json.Unmarshal(brut, &ci)
	}
	return ci.Ticket
}

func lireConfigIroh(c *Config) configIroh {
	var ci configIroh
	if brut, err := os.ReadFile(cheminIroh(c)); err == nil {
		_ = json.Unmarshal(brut, &ci)
	}
	if len(ci.Secret) != 64 {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		ci = configIroh{Secret: hex.EncodeToString(b)}
		ecrireConfigIroh(c, ci)
	}
	return ci
}

func ecrireConfigIroh(c *Config, ci configIroh) {
	brut, _ := json.Marshal(ci)
	_ = os.MkdirAll(c.Dossier, 0o755)
	_ = os.WriteFile(cheminIroh(c), brut, 0o600)
}

// ticketDeLigne extrait le ticket d'une ligne « dumbpipe connect-tcp <ticket> » écrite par dumbpipe
func ticketDeLigne(ligne string) string {
	champs := strings.Fields(ligne)
	if len(champs) == 3 && champs[0] == "dumbpipe" && champs[1] == "connect-tcp" {
		return champs[2]
	}
	return ""
}

// plateformeDumbpipe : nom de la plateforme dans les archives publiées ("" si aucune n'existe)
func plateformeDumbpipe() string {
	if runtime.GOOS != "linux" {
		return ""
	}
	switch runtime.GOARCH {
	case "arm64":
		return "linux-aarch64"
	case "amd64":
		return "linux-x86_64"
	}
	return ""
}

// extraireDumbpipe vérifie l'empreinte de l'archive puis en sort le programme « dumbpipe »
func extraireDumbpipe(archive []byte, attendu, dest string) error {
	somme := sha256.Sum256(archive)
	if hex.EncodeToString(somme[:]) != attendu {
		return fmt.Errorf("empreinte de l'archive différente de celle attendue")
	}
	gz, err := gzip.NewReader(strings.NewReader(string(archive)))
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			return fmt.Errorf("pas de programme dumbpipe dans l'archive")
		}
		if err != nil {
			return err
		}
		if filepath.Base(h.Name) != "dumbpipe" || h.Typeflag != tar.TypeReg {
			continue
		}
		tmp := dest + ".nouveau"
		f, err := os.OpenFile(tmp, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
		if err != nil {
			return err
		}
		if _, err := io.Copy(f, io.LimitReader(tr, 64<<20)); err != nil {
			f.Close()
			return err
		}
		if err := f.Close(); err != nil {
			return err
		}
		return os.Rename(tmp, dest)
	}
}

// installerDumbpipe télécharge dumbpipe depuis GitHub (si l'appareil a Internet) dans le dossier de l'agent
func installerDumbpipe(c *Config) string {
	pf := plateformeDumbpipe()
	attendu := empreintesDumbpipe[pf]
	if attendu == "" {
		return ""
	}
	base := os.Getenv("EDGESLAB_DUMBPIPE_URL")
	if base == "" {
		base = "https://github.com/n0-computer/dumbpipe/releases/download/" + versionDumbpipe
	}
	client := &http.Client{Timeout: 90 * time.Second}
	rep, err := client.Get(fmt.Sprintf("%s/dumbpipe-%s-%s.tar.gz", base, versionDumbpipe, pf))
	if err != nil {
		return ""
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return ""
	}
	brut, err := io.ReadAll(io.LimitReader(rep.Body, 32<<20))
	if err != nil {
		return ""
	}
	dest := filepath.Join(c.Dossier, "bin", "dumbpipe")
	_ = os.MkdirAll(filepath.Dir(dest), 0o755)
	if err := extraireDumbpipe(brut, attendu, dest); err != nil {
		log.Printf("dumbpipe non installé : %v", err)
		return ""
	}
	if exec.Command(dest, "--version").Run() != nil {
		_ = os.Remove(dest)
		return ""
	}
	log.Printf("dumbpipe %s installé pour la route iroh", versionDumbpipe)
	return dest
}

// Iroh garde le tunnel iroh allumé tant que l'agent tourne (le relance s'il s'arrête)
func Iroh(ctx context.Context, c *Config) {
	bin := binaireIroh(c)
	for bin == "" && ctx.Err() == nil { // pas encore de dumbpipe : on le télécharge dès que l'appareil a Internet
		if bin = installerDumbpipe(c); bin != "" {
			break
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Minute):
		}
	}
	if bin == "" {
		return
	}
	ci := lireConfigIroh(c)
	if ci.Ticket != "" {
		definirTicketIroh(ci.Ticket) // valable tout de suite : même identité qu'avant le redémarrage
	}
	for ctx.Err() == nil {
		cmd := exec.CommandContext(ctx, bin, "listen-tcp", "--host", "127.0.0.1:22")
		cmd.Env = append(os.Environ(), "IROH_SECRET="+ci.Secret)
		sortie, err := cmd.StderrPipe()
		if err == nil && cmd.Start() == nil {
			lecteur := bufio.NewScanner(sortie)
			lecteur.Buffer(make([]byte, 64<<10), 1<<20)
			for lecteur.Scan() {
				if t := ticketDeLigne(lecteur.Text()); t != "" {
					if t != ci.Ticket {
						ci.Ticket = t
						ecrireConfigIroh(c, ci)
					}
					definirTicketIroh(t)
					log.Printf("route iroh prête")
				}
			}
			_ = cmd.Wait()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(10 * time.Second):
		}
	}
}
