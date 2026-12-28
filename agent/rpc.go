package main

// aide d'un modèle réparti : ggml-rpc-server (livré avec llama.cpp) prête la mémoire et le processeur
// de cet appareil à llama-server qui tourne sur un autre edge du réseau local.
//
// ggml-rpc-server n'a pas d'authentification : il n'écoute que sur l'adresse réseau local demandée
// par le PC (jamais 0.0.0.0), sur un port libre tiré au hasard, et seulement pendant la répartition
// (le PC l'arrête avec le moteur). Rien n'est ouvert sur le PC.

import (
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"sync"
	"syscall"
	"time"
)

type ServeurRPC struct {
	mu   sync.Mutex
	cmd  *exec.Cmd
	Hote string
	Port int
}

// trouverRPC : le serveur RPC à côté du llama-server du moteur choisi
func trouverRPC(binaireServeur string) string {
	for _, nom := range []string{"ggml-rpc-server", "rpc-server", "llama-rpc-server"} {
		p := filepath.Join(filepath.Dir(binaireServeur), nom)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			return p
		}
	}
	return ""
}

// adresseLocale : l'adresse doit appartenir à une interface de cet appareil (on refuse 0.0.0.0 et
// les adresses d'autres machines : le serveur n'écoute que là où le PC l'a demandé)
func adresseLocale(hote string) bool {
	ip := net.ParseIP(hote)
	if ip == nil || ip.IsUnspecified() {
		return false
	}
	adresses, _ := net.InterfaceAddrs()
	for _, a := range adresses {
		if n, ok := a.(*net.IPNet); ok && n.IP.Equal(ip) {
			return true
		}
	}
	return false
}

func (a *Agent) demarrerRPC(p map[string]any) (map[string]any, error) {
	variante, _ := p["variante"].(string)
	hote, _ := p["hote"].(string)
	if !adresseLocale(hote) {
		return nil, fmt.Errorf("adresse %q : ce n'est pas une adresse de cet appareil", hote)
	}
	serveur, err := a.binaireMoteur(variante)
	if err != nil {
		return nil, err
	}
	// programme « dllama » : worker de distributed-llama (découpage tensoriel), sinon serveur RPC de llama.cpp
	programme, _ := p["programme"].(string)
	binaire := trouverRPC(serveur)
	if programme == "dllama" {
		binaire = filepath.Join(filepath.Dir(serveur), "dllama")
		if _, err := os.Stat(binaire); err != nil {
			return nil, errors.New("distributed-llama (dllama) n'est pas installé sur cet appareil")
		}
	} else if binaire == "" {
		return nil, errors.New("ce moteur llama.cpp n'a pas de serveur RPC (ggml-rpc-server)")
	}
	a.arreterRPC()
	l, err := net.Listen("tcp", net.JoinHostPort(hote, "0"))
	if err != nil {
		return nil, err
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	args := []string{"-H", hote, "-p", strconv.Itoa(port)}
	if t, ok := p["threads"].(float64); ok && t > 0 {
		args = append(args, "-t", strconv.Itoa(int(t)))
	}
	if programme == "dllama" {
		args = []string{"worker", "--host", hote, "--port", strconv.Itoa(port), "--nthreads", "4"}
		if t, ok := p["threads"].(float64); ok && t > 0 {
			args[len(args)-1] = strconv.Itoa(int(t))
		}
	}
	cmd := exec.Command(binaire, args...)
	cmd.Env = append(os.Environ(), envMoteur(binaire))
	cmd.Dir = filepath.Dir(binaire)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	// s'il meurt (mémoire pleine, connexion coupée), le PC doit le savoir : il le croirait encore actif
	go func() {
		_ = cmd.Wait()
		a.rpc.mu.Lock()
		mort := a.rpc.cmd == cmd
		if mort {
			a.rpc.cmd, a.rpc.Port = nil, 0
		}
		a.rpc.mu.Unlock()
		if mort {
			a.envoyer(a.etatRPC())
		}
	}()
	// prêt quand le port répond
	for i := 0; i < 50; i++ {
		if c, err := net.DialTimeout("tcp", net.JoinHostPort(hote, strconv.Itoa(port)), 200*time.Millisecond); err == nil {
			c.Close()
			a.rpc.mu.Lock()
			a.rpc.cmd, a.rpc.Hote, a.rpc.Port = cmd, hote, port
			a.rpc.mu.Unlock()
			a.envoyer(a.etatRPC())
			return map[string]any{"hote": hote, "port": port}, nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	_ = cmd.Process.Kill()
	return nil, errors.New("le serveur RPC ne répond pas")
}

func (a *Agent) arreterRPC() {
	a.rpc.mu.Lock()
	cmd := a.rpc.cmd
	a.rpc.cmd, a.rpc.Port = nil, 0
	a.rpc.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Signal(syscall.SIGTERM)
		time.Sleep(300 * time.Millisecond)
		_ = cmd.Process.Kill()
	}
	a.envoyer(a.etatRPC())
}

// etatRPC : actif ou non, et la mémoire que les couches reçues occupent (RSS du serveur RPC)
func (a *Agent) etatRPC() map[string]any {
	a.rpc.mu.Lock()
	defer a.rpc.mu.Unlock()
	m := map[string]any{"type": "rpc", "actif": a.rpc.cmd != nil}
	if a.rpc.cmd != nil && a.rpc.cmd.Process != nil {
		m["hote"], m["port"], m["memoire_octets"] = a.rpc.Hote, a.rpc.Port, rss(a.rpc.cmd.Process.Pid)
	}
	return m
}
