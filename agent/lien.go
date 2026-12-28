package main

// Le service de l'agent : il écoute sur une socket Unix (un fichier, pas un port réseau),
// que seul l'utilisateur de l'agent peut ouvrir. Le PC y arrive à travers SSH
// (« edgeslab-agent ssh » + « relier », voir passage.go). Un seul PC à la fois : une nouvelle
// connexion remplace l'ancienne (le PC qui se reconnecte après une coupure).
//
// Messages : un objet JSON par ligne, dans les deux sens.
//   agent -> PC : bonjour, materiel, mesures (1/s), moteur, modeles, et les réponses aux
//                 appels (reponse, flux, progression, fin, erreur)
//   PC -> agent : rpc {req, action, params}

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type Agent struct {
	c          *Config
	capteurs   *Capteurs
	moteur     *Moteur
	couches    suiviCouches
	rpc        *ServeurRPC // aide d'un modèle réparti sur plusieurs appareils
	sortie     io.Writer   // connexion du PC en cours (nil si aucun PC)
	envoi      sync.Mutex
	annuler    map[string]context.CancelFunc
	verrou     sync.Mutex
	ecran      *exec.Cmd // serveur d'écran lancé pour un partage, arrêté à la fin
	disc       *StockDiscussions
	iface      *Interface
	session    net.Conn
	sessionM   sync.Mutex
	lancements *MemoireLancements
	locales    atomic.Int64 // requêtes de l'interface de l'edge en cours (voir Mesure.RequetesLocales)
}

func NouvelAgent(c *Config) *Agent {
	return &Agent{c: c, capteurs: NouveauxCapteurs(), moteur: &Moteur{Etat: "arret"}, rpc: &ServeurRPC{}, annuler: map[string]context.CancelFunc{}, disc: NouveauStockDiscussions(c), lancements: &MemoireLancements{chemin: cheminLancements(c)}}
}

func jsonEncode(v any) ([]byte, error) { return json.Marshal(v) }
func jsonDecode(b []byte, v any) error { return json.Unmarshal(b, v) }

func (a *Agent) envoyer(msg any) {
	ligne, err := json.Marshal(msg)
	if err != nil {
		return
	}
	a.envoi.Lock()
	defer a.envoi.Unlock()
	if a.sortie == nil {
		return
	}
	if _, err := a.sortie.Write(append(ligne, '\n')); err != nil {
		a.sortie = nil
	}
}

func (a *Agent) modelesLocaux() []map[string]any {
	racine := filepath.Join(a.c.Dossier, "modeles")
	r := []map[string]any{}
	_ = filepath.Walk(racine, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && (strings.HasSuffix(info.Name(), ".gguf") ||
			strings.HasPrefix(info.Name(), "dllama_")) { // fichiers distributed-llama (.m, .t) : pour ne pas les renvoyer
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

// Servir : boucle principale du service.
func (a *Agent) Servir() error {
	chemin := a.c.Socket()
	_ = os.Remove(chemin)          // socket laissée par un arrêt brutal
	masque := syscall.Umask(0o177) // la socket naît en 0600 : personne d'autre ne peut l'ouvrir
	l, err := net.Listen("unix", chemin)
	syscall.Umask(masque)
	if err != nil {
		return fmt.Errorf("socket impossible (%s) : %w", chemin, err)
	}
	_ = os.Chmod(chemin, 0o600)
	EcrireEtat(a.c, false)
	for {
		conn, err := l.Accept()
		if err != nil {
			return err
		}
		a.sessionM.Lock()
		if a.session != nil {
			a.session.Close() // le PC s'est reconnecté : l'ancienne liaison est périmée
		}
		a.session = conn
		a.sessionM.Unlock()
		go a.servirPC(conn)
	}
}

func (a *Agent) servirPC(conn net.Conn) {
	ctx, annuler := context.WithCancel(context.Background())
	defer annuler()
	defer conn.Close()
	a.envoi.Lock()
	a.sortie = conn
	a.envoi.Unlock()
	EcrireEtat(a.c, true)
	log.Printf("PC connecté")
	defer func() {
		a.envoi.Lock()
		if a.sortie == conn {
			a.sortie = nil
		}
		a.envoi.Unlock()
		a.sessionM.Lock()
		dernier := a.session == conn
		if dernier {
			a.session = nil
		}
		a.sessionM.Unlock()
		if dernier {
			EcrireEtat(a.c, false)
			log.Printf("PC déconnecté")
		}
	}()
	hote, _ := os.Hostname()
	nom := a.c.Nom
	if nom == "" {
		nom = hote
	}
	a.envoyer(map[string]any{
		"type": "bonjour", "id": a.c.ID, "nom": nom, "version": Version, "maj_gz": true,
		"materiel": DetecterMateriel(a.c), "modeles": a.modelesLocaux(), "moteur": a.moteur.etatMessage(), "aide": a.etatRPC(),
		"reseau": reseau(), "iroh": TicketIroh(), "tailscale": DetecterTailscale().IP,
	})
	go a.envoyerMesures(ctx)
	lecteur := bufio.NewReaderSize(conn, 1<<16)
	for {
		ligne, err := lecteur.ReadBytes('\n')
		if len(ligne) > 64<<20 {
			return
		}
		if err != nil {
			return
		}
		var msg map[string]any
		if json.Unmarshal(ligne, &msg) != nil {
			continue
		}
		if msg["type"] == "rpc" {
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
			pret, args := a.moteur.Etat == "pret", append([]string(nil), a.moteur.Args...)
			a.moteur.mu.Unlock()
			m := a.capteurs.Lire(a.c.Dossier, pid)
			m.RequetesLocales = int(a.locales.Load())
			if pret {
				m.CouchesRAM, m.CouchesLues = a.couches.mesurer(args, filepath.Join(a.c.Dossier, "modeles"))
			}
			a.rpc.mu.Lock()
			if a.rpc.cmd != nil && a.rpc.cmd.Process != nil {
				m.AideRSS = rss(a.rpc.cmd.Process.Pid)
			}
			a.rpc.mu.Unlock()
			a.envoyer(m)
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
	case "parole.transcrire":
		reponse, err = a.transcrire(ctx, p)
	case "image.generer":
		reponse, err = a.genererImage(ctx, req, p)
	case "rpc.demarrer":
		reponse, err = a.demarrerRPC(p)
	case "rpc.arreter":
		a.arreterRPC()
		reponse = map[string]any{"ok": true}
	case "memoire.liberer":
		reponse = libererMemoire(a.c.Dossier)
	case "memoire.restaurer":
		reponse = restaurerMemoire(a.c.Dossier)
	case "bureau.etat":
		reponse = etatBureau()
	case "bureau.regler":
		actif, _ := p["actif"].(bool)
		reponse, err = reglerBureau(actif)
	case "rpc.etat":
		reponse = a.etatRPC()
		delete(reponse, "type")
	case "interface.http":
		err = a.interfaceHTTP(ctx, req, p)
		if err == nil {
			return // "fin" déjà envoyé
		}
	case "interface.etat":
		reponse = map[string]any{"ok": true}
		if a.iface != nil {
			reponse = a.iface.Etat()
		}
	case "interface.regler":
		lan, _ := p["lan"].(bool)
		if a.iface == nil {
			err = errors.New("l'interface de l'edge n'est pas démarrée")
		} else if err = a.iface.RegLAN(lan); err == nil {
			reponse = a.iface.Etat()
		}
	case "generer":
		err = a.generer(ctx, req, p)
		if err == nil {
			return // "fin" déjà envoyé
		}
	case "fichier.etat":
		reponse, err = a.etatFichier(p)
	case "telechargement":
		reponse, err = a.lancerTelechargement(p)
	case "telechargement.etat":
		reponse, err = a.etatTelechargement(p)
	case "fichier.supprimer":
		reponse, err = a.supprimerDossier(p)
	case "modeles":
		reponse = map[string]any{"modeles": a.modelesLocaux()}
		a.envoyer(map[string]any{"type": "modeles", "modeles": reponse["modeles"]})
	case "systeme.vider_cache":
		// vide le cache disque pour mesurer un vrai démarrage à froid (seulement si sudo sans mot de passe)
		_ = exec.Command("sync").Run()
		err = exec.Command("sudo", "-n", "sh", "-c", "echo 1 > /proc/sys/vm/drop_caches").Run()
		reponse = map[string]any{"vide": err == nil}
		err = nil
	case "ecran.preparer":
		reponse, err = a.preparerEcran(p)
	case "ecran.fermer":
		a.fermerEcran()
		reponse = map[string]any{"ok": true}
	case "materiel":
		a.envoyerMateriel()
		reponse = map[string]any{"ok": true}
	case "redemarrer":
		// après une mise à jour : on s'arrête proprement, le gestionnaire de service relance
		log.Printf("redémarrage demandé (mise à jour)")
		a.arreterMoteur()
		a.arreterRPC()
		go func() { time.Sleep(200 * time.Millisecond); os.Exit(0) }()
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

// où en est un fichier envoyé par le PC (pour reprendre un envoi coupé)
func (a *Agent) etatFichier(p map[string]any) (map[string]any, error) {
	relatif, _ := p["chemin"].(string)
	cible, err := cheminSur(filepath.Join(a.c.Dossier, "modeles"), relatif)
	if err != nil {
		return nil, err
	}
	r := map[string]any{"complet": int64(0), "partiel": int64(0)}
	if s, err := os.Stat(cible); err == nil {
		r["complet"] = s.Size()
	}
	if s, err := os.Stat(cible + ".partiel"); err == nil {
		r["partiel"] = s.Size()
	}
	return r, nil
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

// --- partage d'écran ---------------------------------------------------------------------------
// L'agent ne fait que s'assurer qu'un serveur VNC écoute en LOCAL (127.0.0.1). Le PC y accède
// par un transfert de port SSH, autorisé seulement vers ces ports-là par la clé du PC.
var portsEcran = []int{5900, 5901, 5917}

func (a *Agent) preparerEcran(p map[string]any) (map[string]any, error) {
	port := 5900
	if v, ok := p["port"].(float64); ok && v > 0 {
		port = int(v)
	}
	if portEcoute(port) {
		return map[string]any{"port": port, "lance": false}, nil
	}
	a.fermerEcran()
	lance, port, err := lancerServeurVNC()
	if err != nil {
		return nil, err
	}
	for i := 0; i < 30; i++ {
		if portEcoute(port) {
			a.verrou.Lock()
			a.ecran = lance
			a.verrou.Unlock()
			return map[string]any{"port": port, "lance": true}, nil
		}
		time.Sleep(200 * time.Millisecond)
	}
	_ = lance.Process.Kill()
	_, _ = lance.Process.Wait()
	return nil, errors.New("le serveur d'écran n'a pas démarré")
}

func (a *Agent) fermerEcran() {
	a.verrou.Lock()
	lance := a.ecran
	a.ecran = nil
	a.verrou.Unlock()
	if lance != nil && lance.Process != nil {
		_ = lance.Process.Kill()
		_, _ = lance.Process.Wait()
	}
}

func lancerServeurVNC() (*exec.Cmd, int, error) {
	port := 5917
	if p, err := exec.LookPath("wayvnc"); err == nil {
		// un wayvnc resté d'un ancien agent (redémarré pendant un partage) garderait le port et le mauvais écran
		_ = exec.Command("pkill", "-f", fmt.Sprintf("wayvnc.* 127.0.0.1 %d", port)).Run()
		time.Sleep(300 * time.Millisecond)
		args := []string{"127.0.0.1", fmt.Sprint(port)}
		if o := sortieEcran(); o != "" {
			args = append([]string{"-o", o}, args...)
		}
		cmd := exec.Command(p, args...)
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

// sortieEcran : l'écran à partager. wayvnc prend la première sortie, qui peut être un connecteur vide (DSI-1 d'une
// Raspberry Pi sans écran tactile) : on prend la première sortie active, HDMI d'abord.
func sortieEcran() string {
	cmd := exec.Command("wlr-randr")
	cmd.Env = append(os.Environ(), envSession()...)
	sortie, err := cmd.Output()
	if err != nil {
		return ""
	}
	return choisirSortie(string(sortie))
}

func choisirSortie(texte string) string {
	var actives []string
	nom := ""
	for _, l := range strings.Split(texte, "\n") {
		if l != "" && !strings.HasPrefix(l, " ") {
			nom = strings.Fields(l)[0]
		} else if strings.TrimSpace(l) == "Enabled: yes" && nom != "" {
			actives = append(actives, nom)
		}
	}
	for _, n := range actives {
		if strings.HasPrefix(n, "HDMI") {
			return n
		}
	}
	if len(actives) > 0 {
		return actives[0]
	}
	return ""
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
