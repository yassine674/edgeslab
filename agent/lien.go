package main

// la connexion avec le PC : une seule WebSocket ouverte PAR l'appareil (ça traverse les box
// et les appareils qui partagent leur connexion), reconnexion automatique, et exécution des
// demandes du PC.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type Agent struct {
	c        *Config
	capteurs *Capteurs
	moteur   *Moteur
	conn     *websocket.Conn
	envoi    sync.Mutex
	annuler  map[string]context.CancelFunc
	verrou   sync.Mutex
	approuve bool
	statut   string
}

func NouvelAgent(c *Config) *Agent {
	return &Agent{c: c, capteurs: NouveauxCapteurs(), moteur: &Moteur{Etat: "arret"}, annuler: map[string]context.CancelFunc{}}
}

func jsonEncode(v any) ([]byte, error) { return json.Marshal(v) }
func jsonDecode(b []byte, v any) error { return json.Unmarshal(b, v) }

func (a *Agent) authentifier(r *http.Request) {
	r.Header.Set("X-Edgeslab-Id", a.c.ID)
	r.Header.Set("X-Edgeslab-Cle", a.c.Cle)
}

func (a *Agent) envoyer(msg any) {
	a.envoi.Lock()
	defer a.envoi.Unlock()
	if a.conn == nil {
		return
	}
	ctx, annuler := context.WithTimeout(context.Background(), 10*time.Second)
	defer annuler()
	if err := wsjson.Write(ctx, a.conn, msg); err != nil {
		a.conn.Close(websocket.StatusGoingAway, "erreur d'envoi")
	}
}

func (a *Agent) modelesLocaux() []map[string]any {
	racine := filepath.Join(a.c.Dossier, "modeles")
	r := []map[string]any{}
	_ = filepath.Walk(racine, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && strings.HasSuffix(info.Name(), ".gguf") {
			rel, _ := filepath.Rel(racine, p)
			r = append(r, map[string]any{"chemin": filepath.ToSlash(rel), "taille": info.Size()})
		}
		return nil
	})
	return r
}

func (a *Agent) envoyerMateriel() {
	a.envoyer(map[string]any{"type": "materiel", "materiel": DetecterMateriel(a.c)})
}

func urlWS(base, chemin string) string {
	u, _ := url.Parse(base)
	if u.Scheme == "https" {
		u.Scheme = "wss"
	} else {
		u.Scheme = "ws"
	}
	u.Path = chemin
	return u.String()
}

func (a *Agent) Boucle() {
	attente := time.Second
	echecs := 0
	for {
		debut := time.Now()
		err := a.session()
		if time.Since(debut) > time.Minute {
			attente = time.Second
			echecs = 0
		}
		echecs++
		EcrireEtat(a.c, false, a.statut)
		// l'appareil a peut-être changé de réseau : on cherche le PC par diffusion
		if echecs%3 == 0 {
			// on ne suit la nouvelle adresse que si c'est bien le même PC (même empreinte)
			if trouves := ChercherPC(2 * time.Second); len(trouves) == 1 && trouves[0].URL != a.c.PC &&
				memePC(trouves[0].URL, a.c.Empreinte) {
				log.Printf("PC retrouvé sur le réseau : %s (avant : %s)", trouves[0].URL, a.c.PC)
				a.c.PC = trouves[0].URL
				_ = a.c.enregistrer()
				attente = time.Second
				continue
			}
		}
		log.Printf("connexion au PC perdue (%v), nouvel essai dans %s", err, attente)
		time.Sleep(attente)
		if attente < 30*time.Second {
			attente *= 2
		}
	}
}

func (a *Agent) session() error {
	ctx, annuler := context.WithCancel(context.Background())
	defer annuler()
	client, err := a.c.ClientPC()
	if err != nil {
		return err
	}
	conn, _, err := websocket.Dial(ctx, urlWS(a.c.PC, "/api/agent/ws"), &websocket.DialOptions{HTTPClient: client})
	if err != nil {
		return err
	}
	conn.SetReadLimit(16 * 1024 * 1024)
	a.envoi.Lock()
	a.conn = conn
	a.envoi.Unlock()
	defer func() {
		a.envoi.Lock()
		a.conn = nil
		a.envoi.Unlock()
		conn.Close(websocket.StatusNormalClosure, "")
	}()
	hote, _ := os.Hostname()
	nom := a.c.Nom
	if nom == "" {
		nom = hote
	}
	a.envoyer(map[string]any{
		"type": "bonjour", "id": a.c.ID, "cle": a.c.Cle, "code": a.c.Code(), "nom": nom, "version": Version,
		"materiel": DetecterMateriel(a.c), "modeles": a.modelesLocaux(), "moteur": a.moteur.etatMessage(),
		"reseau": reseau(), "url_pc": a.c.PC, "jeton_installation": a.c.JetonInstallation,
	})
	go a.envoyerMesures(ctx)
	for {
		var msg map[string]any
		if err := wsjson.Read(ctx, conn, &msg); err != nil {
			return err
		}
		switch msg["type"] {
		case "bienvenue":
			statut, _ := msg["statut"].(string)
			a.approuve = statut == "approuve"
			a.statut = statut
			EcrireEtat(a.c, true, statut)
			if a.approuve && a.c.JetonInstallation != "" {
				a.c.JetonInstallation = ""
				_ = a.c.enregistrer()
			}
			if statut == "en_attente" {
				log.Printf("en attente d'approbation sur le PC : code %s", a.c.Code())
			}
		case "refus":
			log.Printf("le PC a refusé cet appareil (%v)", msg["raison"])
			a.statut = "refuse"
			EcrireEtat(a.c, true, "refuse")
			time.Sleep(30 * time.Second)
			return errors.New("refusé")
		case "rpc":
			go a.executer(ctx, msg)
		}
	}
}

func (a *Agent) envoyerMesures(ctx context.Context) {
	t := time.NewTicker(time.Second)
	defer t.Stop()
	n := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			a.moteur.mu.Lock()
			pid := a.moteur.Pid
			a.moteur.mu.Unlock()
			a.envoyer(a.capteurs.Lire(a.c.Dossier, pid))
			n++
			if n%60 == 0 {
				a.envoyer(map[string]any{"type": "modeles", "modeles": a.modelesLocaux()})
			}
		}
	}
}

func (a *Agent) executer(parent context.Context, msg map[string]any) {
	req, _ := msg["req"].(string)
	action, _ := msg["action"].(string)
	p, _ := msg["params"].(map[string]any)
	if !a.approuve && action != "annuler" {
		a.envoyer(map[string]any{"type": "erreur", "req": req, "message": "appareil pas encore approuvé", "code": "non_approuve"})
		return
	}
	ctx, annuler := context.WithCancel(parent)
	a.verrou.Lock()
	a.annuler[req] = annuler
	a.verrou.Unlock()
	defer func() {
		annuler()
		a.verrou.Lock()
		delete(a.annuler, req)
		a.verrou.Unlock()
	}()
	var reponse map[string]any
	var err error
	switch action {
	case "annuler":
		cible, _ := p["cible"].(string)
		a.verrou.Lock()
		if f := a.annuler[cible]; f != nil {
			f()
		}
		a.verrou.Unlock()
		return
	case "moteur.demarrer":
		reponse, err = a.demarrerMoteur(ctx, p)
	case "moteur.arreter":
		a.arreterMoteur()
		reponse = map[string]any{"ok": true}
	case "generer":
		err = a.generer(ctx, req, p)
		if err == nil {
			return // "fin" déjà envoyé
		}
	case "fichier.recuperer":
		reponse, err = a.recupererFichier(ctx, req, p)
	case "fichier.supprimer":
		reponse, err = a.supprimerDossier(p)
	case "systeme.vider_cache":
		// vide le cache disque pour mesurer un vrai démarrage à froid (seulement si sudo sans mot de passe)
		_ = exec.Command("sync").Run()
		err = exec.Command("sudo", "-n", "sh", "-c", "echo 1 > /proc/sys/vm/drop_caches").Run()
		reponse = map[string]any{"vide": err == nil}
		err = nil
	case "tunnel.ouvrir":
		reponse, err = a.ouvrirTunnel(p)
	case "materiel":
		a.envoyerMateriel()
		reponse = map[string]any{"ok": true}
	default:
		err = fmt.Errorf("action inconnue : %s", action)
	}
	if err != nil {
		code := "erreur"
		if errors.Is(err, context.Canceled) {
			code = "annule"
		}
		a.envoyer(map[string]any{"type": "erreur", "req": req, "message": err.Error(), "code": code})
		return
	}
	reponse["type"], reponse["req"] = "reponse", req
	a.envoyer(reponse)
}

func cheminSur(racine, relatif string) (string, error) {
	p := filepath.Join(racine, filepath.FromSlash(relatif))
	if !strings.HasPrefix(p, filepath.Clean(racine)+string(os.PathSeparator)) {
		return "", errors.New("chemin refusé")
	}
	return p, nil
}

func (a *Agent) recupererFichier(ctx context.Context, req string, p map[string]any) (map[string]any, error) {
	adresse, _ := p["url"].(string)
	relatif, _ := p["chemin"].(string)
	cible, err := cheminSur(filepath.Join(a.c.Dossier, "modeles"), relatif)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(cible), 0o755); err != nil {
		return nil, err
	}
	r, _ := http.NewRequestWithContext(ctx, "GET", adresse, nil)
	a.authentifier(r)
	client, err := a.c.ClientPC()
	if err != nil {
		return nil, err
	}
	rep, err := client.Do(r)
	if err != nil {
		return nil, err
	}
	defer rep.Body.Close()
	if rep.StatusCode != 200 {
		return nil, fmt.Errorf("le PC a refusé le fichier (%d)", rep.StatusCode)
	}
	partiel := cible + ".partiel"
	f, err := os.Create(partiel)
	if err != nil {
		return nil, err
	}
	tampon := make([]byte, 1<<20)
	var fait int64
	derniere := time.Now()
	for {
		n, lerr := rep.Body.Read(tampon)
		if n > 0 {
			if _, werr := f.Write(tampon[:n]); werr != nil {
				f.Close()
				os.Remove(partiel)
				return nil, fmt.Errorf("écriture impossible (carte pleine ?) : %w", werr)
			}
			fait += int64(n)
			if time.Since(derniere) > 500*time.Millisecond {
				derniere = time.Now()
				a.envoyer(map[string]any{"type": "progression", "req": req, "octets": fait})
			}
		}
		if lerr == io.EOF {
			break
		}
		if lerr != nil {
			f.Close()
			os.Remove(partiel)
			return nil, lerr
		}
	}
	f.Close()
	if err := os.Rename(partiel, cible); err != nil {
		return nil, err
	}
	a.envoyer(map[string]any{"type": "modeles", "modeles": a.modelesLocaux()})
	return map[string]any{"octets": fait}, nil
}

func (a *Agent) supprimerDossier(p map[string]any) (map[string]any, error) {
	dossier, _ := p["dossier"].(string)
	cible, err := cheminSur(filepath.Join(a.c.Dossier, "modeles"), dossier)
	if err != nil {
		return nil, err
	}
	a.moteur.mu.Lock()
	enCours := a.moteur.Etat == "pret" && strings.Contains(strings.Join(a.moteur.Args, " "), dossier)
	a.moteur.mu.Unlock()
	if enCours {
		a.arreterMoteur()
	}
	if err := os.RemoveAll(cible); err != nil {
		return nil, err
	}
	a.envoyer(map[string]any{"type": "modeles", "modeles": a.modelesLocaux()})
	return map[string]any{"ok": true}, nil
}

// --- partage d'écran : tunnel entre le PC et le serveur VNC local, seulement pendant qu'on regarde
func (a *Agent) ouvrirTunnel(p map[string]any) (map[string]any, error) {
	tunnel, _ := p["tunnel"].(string)
	port := 5900
	if v, ok := p["port"].(float64); ok && v > 0 {
		port = int(v)
	}
	var lance *exec.Cmd
	vnc, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 2*time.Second)
	if err != nil {
		// aucun serveur VNC actif : on en lance un, local seulement, le temps du partage
		lance, port, err = lancerServeurVNC()
		if err != nil {
			return nil, err
		}
		for i := 0; i < 30; i++ {
			if vnc, err = net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), time.Second); err == nil {
				break
			}
			time.Sleep(200 * time.Millisecond)
		}
		if err != nil {
			lance.Process.Kill()
			return nil, errors.New("le serveur d'écran n'a pas démarré")
		}
	}
	ctx := context.Background()
	u := urlWS(a.c.PC, "/api/agent/tunnel/"+tunnel)
	entetes := http.Header{}
	entetes.Set("X-Edgeslab-Id", a.c.ID)
	entetes.Set("X-Edgeslab-Cle", a.c.Cle)
	client, err := a.c.ClientPC()
	var ws *websocket.Conn
	if err == nil {
		ws, _, err = websocket.Dial(ctx, u, &websocket.DialOptions{HTTPHeader: entetes, HTTPClient: client})
	}
	if err != nil {
		vnc.Close()
		if lance != nil {
			lance.Process.Kill()
		}
		return nil, err
	}
	ws.SetReadLimit(32 * 1024 * 1024)
	nc := websocket.NetConn(ctx, ws, websocket.MessageBinary)
	go func() {
		fini := make(chan struct{}, 2)
		go func() { io.Copy(nc, vnc); fini <- struct{}{} }()
		go func() { io.Copy(vnc, nc); fini <- struct{}{} }()
		<-fini
		nc.Close()
		vnc.Close()
		if lance != nil && lance.Process != nil {
			lance.Process.Kill()
			lance.Wait()
		}
	}()
	return map[string]any{"ok": true, "port": port, "lance": lance != nil}, nil
}

func lancerServeurVNC() (*exec.Cmd, int, error) {
	port := 5917
	if p, err := exec.LookPath("wayvnc"); err == nil {
		cmd := exec.Command(p, "127.0.0.1", fmt.Sprint(port))
		cmd.Env = append(os.Environ(), envSession()...)
		if cmd.Start() == nil {
			return cmd, port, nil
		}
	}
	if p, err := exec.LookPath("x11vnc"); err == nil {
		cmd := exec.Command(p, "-display", ":0", "-auth", "guess", "-localhost", "-rfbport", fmt.Sprint(port),
			"-nopw", "-shared", "-forever", "-quiet")
		cmd.Env = append(os.Environ(), "DISPLAY=:0")
		if cmd.Start() == nil {
			return cmd, port, nil
		}
	}
	return nil, 0, errors.New("aucun serveur d'écran (wayvnc ou x11vnc) sur cet appareil")
}

// variables de la session graphique (pour wayvnc lancé depuis un service)
func envSession() []string {
	uid := os.Getuid()
	run := fmt.Sprintf("/run/user/%d", uid)
	env := []string{"XDG_RUNTIME_DIR=" + run}
	if m, _ := filepath.Glob(run + "/wayland-*"); len(m) > 0 {
		for _, x := range m {
			if !strings.HasSuffix(x, ".lock") {
				env = append(env, "WAYLAND_DISPLAY="+filepath.Base(x))
				break
			}
		}
	}
	return env
}
