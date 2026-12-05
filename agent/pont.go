package main

// Pont vers le PC : l'agent APPELLE le PC (l'« accueil » d'EdgesLab, joignable par une adresse publique
// fixe comme celle de Tailscale Funnel) au lieu d'attendre qu'on l'appelle. Il marche donc partout :
// réseau local ou non, adresse IP qui change, pare-feu. Deux temps :
//  1. inscription : l'agent se présente (nom, matériel, clé d'hôte) et attend que l'utilisateur
//     l'accepte dans EdgesLab (notification « Accepter ? ») ;
//  2. pont : l'agent garde toujours une connexion WebSocket libre vers le PC. Quand le PC la prend
//     (message OUVRIR), l'agent la relie à son SSH local (127.0.0.1:22) et en rouvre une autre.
// Le PC se connecte alors en SSH à travers ce pont, avec sa clé : tout le reste est inchangé.
// L'adresse du PC et le jeton viennent du script d'installation (fichier pont.json).

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/coder/websocket"
)

type ConfigPont struct {
	URL    string `json:"url"`
	Jeton  string `json:"jeton"`
	Secret string `json:"secret"`
	Code   string `json:"code,omitempty"`
}

func cheminPont(c *Config) string { return filepath.Join(c.Dossier, "pont.json") }

// lirePont renvoie nil s'il n'y a pas de pont configuré ; crée le secret de l'appareil au premier passage
func lirePont(c *Config) *ConfigPont {
	brut, err := os.ReadFile(cheminPont(c))
	if err != nil {
		return nil
	}
	var p ConfigPont
	if json.Unmarshal(brut, &p) != nil || p.URL == "" {
		return nil
	}
	p.URL = strings.TrimRight(p.URL, "/")
	if p.Secret == "" {
		b := make([]byte, 16)
		_, _ = rand.Read(b)
		p.Secret = hex.EncodeToString(b)
		if sortie, err := json.Marshal(p); err == nil {
			_ = os.WriteFile(cheminPont(c), sortie, 0o600)
		}
	}
	return &p
}

func urlWS(base, chemin string) string {
	u, _ := url.Parse(base)
	if u.Scheme == "https" {
		u.Scheme = "wss"
	} else {
		u.Scheme = "ws"
	}
	u.Path = strings.TrimRight(u.Path, "/") + chemin
	return u.String()
}

func appelPC(ctx context.Context, methode, adresse string, corps any) (map[string]any, error) {
	var lecteur io.Reader
	if corps != nil {
		b, _ := json.Marshal(corps)
		lecteur = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, methode, adresse, lecteur)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	rep, err := (&http.Client{Timeout: 20 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer rep.Body.Close()
	var r map[string]any
	_ = json.NewDecoder(rep.Body).Decode(&r)
	if rep.StatusCode >= 300 {
		return r, fmt.Errorf("le PC répond %d : %v", rep.StatusCode, r["erreur"])
	}
	return r, nil
}

// Pont tourne tant que l'agent tourne : inscription (une fois acceptée, jamais redemandée), puis pont.
func (a *Agent) Pont(ctx context.Context) {
	p := lirePont(a.c)
	if p == nil {
		return
	}
	pause := 2 * time.Second
	for ctx.Err() == nil {
		if err := a.inscrire(ctx, p); err != nil {
			log.Printf("pont : %v (nouvel essai dans %s)", err, pause)
			attendre(ctx, pause)
			if pause < 30*time.Second {
				pause *= 2
			}
			continue
		}
		pause = 2 * time.Second
		a.garderPont(ctx, p)
	}
}

func attendre(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// inscrire se présente au PC et attend d'être accepté
func (a *Agent) inscrire(ctx context.Context, p *ConfigPont) error {
	nom, _ := os.Hostname()
	utilisateur := os.Getenv("USER")
	if utilisateur == "" {
		utilisateur = os.Getenv("LOGNAME")
	}
	m := DetecterMateriel(a.c)
	corps := map[string]any{"jeton": p.Jeton, "id": a.c.ID, "secret": p.Secret, "nom": nom, "utilisateur": utilisateur,
		"cle_hote": cleHoteSSH(), "materiel": m, "version": Version, "code": p.Code}
	r, err := appelPC(ctx, "POST", p.URL+"/inscrire", corps)
	if err != nil {
		return err
	}
	signale := false
	for ctx.Err() == nil {
		switch r["etat"] {
		case "accepte":
			return nil
		case "refuse":
			return fmt.Errorf("le PC a refusé cet appareil")
		}
		if !signale {
			log.Printf("pont : en attente d'acceptation dans EdgesLab")
			signale = true
		}
		attendre(ctx, 3*time.Second)
		r, err = appelPC(ctx, "GET", p.URL+"/statut/"+a.c.ID+"?secret="+p.Secret, nil)
		if err != nil {
			return err
		}
	}
	return ctx.Err()
}

// garderPont garde une connexion libre vers le PC ; rend la main si le PC ne reconnaît plus l'appareil
func (a *Agent) garderPont(ctx context.Context, p *ConfigPont) {
	pause := time.Second
	adresse := urlWS(p.URL, "/pont/"+a.c.ID) + "?secret=" + p.Secret
	for ctx.Err() == nil {
		ws, rep, err := websocket.Dial(ctx, adresse, nil)
		if err != nil {
			if rep != nil && (rep.StatusCode == 401 || rep.StatusCode == 403 || rep.StatusCode == 404) {
				log.Printf("pont : le PC ne reconnaît plus cet appareil, nouvelle inscription")
				return
			}
			attendre(ctx, pause)
			if pause < 20*time.Second {
				pause *= 2
			}
			continue
		}
		pause = time.Second
		ws.SetReadLimit(1 << 20)
		a.attendrePC(ctx, ws)
	}
}

// attendrePC garde la connexion libre jusqu'à ce que le PC la prenne (OUVRIR) ou qu'elle tombe
func (a *Agent) attendrePC(ctx context.Context, ws *websocket.Conn) {
	arret, annuler := context.WithCancel(ctx)
	defer annuler()
	go func() { // un signe de vie régulier garde la connexion ouverte à travers les relais
		for {
			select {
			case <-arret.Done():
				return
			case <-time.After(25 * time.Second):
				if ws.Ping(arret) != nil {
					return
				}
			}
		}
	}()
	for {
		t, d, err := ws.Read(ctx)
		if err != nil {
			_ = ws.CloseNow()
			return
		}
		if t == websocket.MessageText && string(d) == "OUVRIR" {
			ssh, err := net.DialTimeout("tcp", "127.0.0.1:22", 5*time.Second)
			if err != nil {
				_ = ws.Close(websocket.StatusInternalError, "ssh local injoignable")
				return
			}
			go relierPont(ctx, ws, ssh) // la connexion est prise : on en rouvre une autre tout de suite
			return
		}
	}
}

// relierPont copie les octets dans les deux sens entre le WebSocket du PC et le SSH local
func relierPont(ctx context.Context, ws *websocket.Conn, tcp net.Conn) {
	fini := make(chan struct{}, 2)
	go func() {
		buf := make([]byte, 32*1024)
		for {
			n, err := tcp.Read(buf)
			if n > 0 && ws.Write(ctx, websocket.MessageBinary, buf[:n]) != nil {
				break
			}
			if err != nil {
				break
			}
		}
		fini <- struct{}{}
	}()
	go func() {
		for {
			t, d, err := ws.Read(ctx)
			if err != nil {
				break
			}
			if t == websocket.MessageBinary {
				if _, err := tcp.Write(d); err != nil {
					break
				}
			}
		}
		fini <- struct{}{}
	}()
	<-fini
	_ = tcp.Close()
	_ = ws.CloseNow()
}
