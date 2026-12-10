package main

// Interface de l'edge : un petit site web servi par l'agent lui-même, pour voir et mener des discussions avec le
// modèle qui tourne sur CET appareil, même quand le PC est éteint.
//
// Sécurité (c'est une porte d'entrée de plus, donc la plus petite possible) :
//   - elle n'écoute que 127.0.0.1 par défaut : seules les personnes devant l'appareil (ou par SSH) y accèdent ;
//   - l'accès depuis le réseau local est un réglage par appareil, éteint par défaut (interface.json, « lan ») ;
//   - le nom d'hôte de chaque requête est vérifié (contre les attaques par rebond DNS d'un site web quelconque) et
//     les écritures n'acceptent que la même origine ;
//   - rien n'est lu en dehors des discussions de l'appareil et de son état ; aucune commande n'est exécutée.
//
// Le PC y accède sans ouvrir de port : action « interface.http » (voir lien.go), qui rejoue la requête ici et
// renvoie la réponse morceau par morceau à travers la liaison déjà établie.

import (
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed interface/*
var siteInterface embed.FS

const portInterfaceDefaut = 7865

type configInterface struct {
	Port int  `json:"port,omitempty"`
	LAN  bool `json:"lan"`
}

func cheminInterface(c *Config) string { return filepath.Join(c.Dossier, "interface.json") }

func lireConfigInterface(c *Config) configInterface {
	var ci configInterface
	if brut, err := os.ReadFile(cheminInterface(c)); err == nil {
		_ = json.Unmarshal(brut, &ci)
	}
	if ci.Port < 1024 || ci.Port > 65535 {
		ci.Port = portInterfaceDefaut
	}
	return ci
}

func ecrireConfigInterface(c *Config, ci configInterface) error {
	brut, _ := json.Marshal(ci)
	if err := os.MkdirAll(c.Dossier, 0o755); err != nil {
		return err
	}
	return os.WriteFile(cheminInterface(c), brut, 0o600)
}

type Interface struct {
	a       *Agent
	script  string // « edgeslab », le script de maintenance posé à côté de l'agent
	mu      sync.Mutex
	cfg     configInterface
	srv     *http.Server
	gestion http.Handler
}

func (a *Agent) LancerInterface() {
	i := &Interface{a: a, cfg: lireConfigInterface(a.c)}
	i.gestion = i.routes()
	if soi, err := os.Executable(); err == nil {
		i.script = ecrireScript(filepath.Dir(soi))
	}
	a.iface = i
	i.demarrer()
}

func (i *Interface) adresse() string {
	if i.cfg.LAN {
		return fmt.Sprintf("0.0.0.0:%d", i.cfg.Port)
	}
	return fmt.Sprintf("127.0.0.1:%d", i.cfg.Port)
}

func (i *Interface) demarrer() {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.arreterSansVerrou()
	ecoute, err := net.Listen("tcp", i.adresse())
	if err != nil {
		log.Printf("interface de l'edge indisponible sur %s : %v", i.adresse(), err)
		return
	}
	i.srv = &http.Server{Handler: i.gestion, ReadHeaderTimeout: 10 * time.Second}
	go func(s *http.Server) { _ = s.Serve(ecoute) }(i.srv)
	log.Printf("interface de l'edge sur http://%s/", i.adresse())
}

func (i *Interface) arreterSansVerrou() {
	if i.srv != nil {
		ctx, annuler := context.WithTimeout(context.Background(), 2*time.Second)
		_ = i.srv.Shutdown(ctx)
		annuler()
		i.srv = nil
	}
}

// RegLAN change l'accès depuis le réseau local (éteint par défaut) et redémarre l'écoute
func (i *Interface) RegLAN(actif bool) error {
	i.mu.Lock()
	i.cfg.LAN = actif
	cfg := i.cfg
	i.mu.Unlock()
	if err := ecrireConfigInterface(i.a.c, cfg); err != nil {
		return err
	}
	i.demarrer()
	return nil
}

func (i *Interface) Etat() map[string]any {
	i.mu.Lock()
	defer i.mu.Unlock()
	return map[string]any{"port": i.cfg.Port, "lan": i.cfg.LAN, "ecoute": i.adresse()}
}

// hoteAutorise : seulement la boucle locale ; avec l'accès réseau local, aussi une adresse IP ou un nom .local
func (i *Interface) hoteAutorise(hote string) bool {
	h, _, err := net.SplitHostPort(hote)
	if err != nil {
		h = hote
	}
	h = strings.Trim(strings.ToLower(h), "[]")
	if h == "localhost" || h == "127.0.0.1" || h == "::1" {
		return true
	}
	i.mu.Lock()
	lan := i.cfg.LAN
	i.mu.Unlock()
	return lan && (net.ParseIP(h) != nil || strings.HasSuffix(h, ".local"))
}

func (i *Interface) routes() http.Handler {
	mux := http.NewServeMux()
	site, _ := fs.Sub(siteInterface, "interface")
	fichiers := http.FileServer(http.FS(site))
	mux.Handle("/", fichiers)
	mux.HandleFunc("/api/etat", i.etat)
	mux.HandleFunc("/api/discussions", i.listeDiscussions)
	mux.HandleFunc("/api/discussions/", i.uneDiscussion)
	mux.HandleFunc("/api/chat", i.chat)
	mux.HandleFunc("/api/modeles", i.modeles)
	mux.HandleFunc("/api/moteur", i.moteurAction)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !i.hoteAutorise(r.Host) {
			http.Error(w, "hôte refusé", http.StatusForbidden)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if o := r.Header.Get("Origin"); o != "" && !strings.HasSuffix(o, "//"+r.Host) {
				http.Error(w, "origine refusée", http.StatusForbidden)
				return
			}
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'")
		mux.ServeHTTP(w, r)
	})
}

func ecrireJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func (i *Interface) etat(w http.ResponseWriter, r *http.Request) {
	m := i.a.moteur.etatMessage()
	pid, _ := m["pid"].(int)
	mes := i.a.capteurs.Lire(i.a.c.Dossier, pid)
	mes.RequetesLocales = int(i.a.locales.Load())
	hote, _ := os.Hostname()
	nom := i.a.c.Nom
	if nom == "" {
		nom = hote
	}
	modele, _ := m["modele"].(string)
	ecrireJSON(w, 200, map[string]any{
		"version": Version, "nom": nom,
		"moteur": map[string]any{"etat": m["etat"], "modele": filepath.Base(modele), "detail": m["detail"]},
		"mesure": mes, "interface": i.Etat(), "script": i.script,
	})
}

// modeles : les modèles présents sur l'appareil, et ceux qu'on peut relancer d'ici (EdgesLab les a déjà lancés une fois).
func (i *Interface) modeles(w http.ResponseWriter, r *http.Request) {
	i.a.moteur.mu.Lock()
	actif, etat := i.a.moteur.Modele, i.a.moteur.Etat
	i.a.moteur.mu.Unlock()
	liste := []map[string]any{}
	for _, m := range i.a.modelesLocaux() {
		chemin, _ := m["chemin"].(string)
		dernier, relancable := i.a.lancements.Dernier(chemin)
		liste = append(liste, map[string]any{"chemin": chemin, "nom": filepath.Base(chemin), "taille": m["taille"],
			"relancable": relancable, "charge": etat == "pret" && dernier.ModeleID != "" && actif == dernier.ModeleID})
	}
	ecrireJSON(w, 200, map[string]any{"modeles": liste})
}

// moteurAction : charger un modèle (« charger ») ou arrêter le moteur (« arreter ») depuis l'edge.
// Le navigateur ne choisit qu'un modèle de la liste ; les arguments sont ceux du dernier lancement réussi par EdgesLab.
func (i *Interface) moteurAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		ecrireJSON(w, 405, map[string]any{"erreur": "méthode non permise"})
		return
	}
	var req struct {
		Action string `json:"action"`
		Modele string `json:"modele"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil {
		ecrireJSON(w, 400, map[string]any{"erreur": "requête illisible"})
		return
	}
	i.a.verrou.Lock()
	pcOccupe := len(i.a.annuler) > 0
	i.a.verrou.Unlock()
	if pcOccupe {
		ecrireJSON(w, 409, map[string]any{"erreur": "EdgesLab utilise l'appareil en ce moment : réessayez dans un instant."})
		return
	}
	if i.a.locales.Load() > 0 {
		ecrireJSON(w, 409, map[string]any{"erreur": "une réponse est en cours sur cet appareil."})
		return
	}
	i.a.moteur.mu.Lock()
	etat := i.a.moteur.Etat
	i.a.moteur.mu.Unlock()
	if etat == "demarrage" {
		ecrireJSON(w, 409, map[string]any{"erreur": "un modèle est déjà en cours de chargement."})
		return
	}
	switch req.Action {
	case "arreter":
		i.a.arreterMoteur()
		ecrireJSON(w, 200, map[string]any{"ok": true})
	case "charger":
		if !cheminModeleValide(req.Modele) {
			ecrireJSON(w, 400, map[string]any{"erreur": "modèle invalide"})
			return
		}
		present := false
		for _, m := range i.a.modelesLocaux() {
			if m["chemin"] == req.Modele {
				present = true
			}
		}
		dernier, connu := i.a.lancements.Dernier(req.Modele)
		if !present {
			ecrireJSON(w, 404, map[string]any{"erreur": "ce modèle n'est pas sur l'appareil"})
			return
		}
		if !connu {
			ecrireJSON(w, 409, map[string]any{"erreur": "EdgesLab n'a jamais lancé ce modèle ici : lancez-le une première fois depuis EdgesLab, qui règle le contexte selon la mémoire de l'appareil."})
			return
		}
		args := make([]any, len(dernier.Args))
		for k, a := range dernier.Args {
			args[k] = a
		}
		// le chargement dure de quelques secondes à plusieurs minutes : on répond tout de suite, l'état se suit sur /api/etat
		go func() {
			if _, err := i.a.demarrerMoteur(context.Background(), map[string]any{"modele": dernier.ModeleID, "args": args, "variante": dernier.Variante}); err != nil {
				log.Printf("chargement depuis l'interface de l'edge impossible : %v", err)
			}
		}()
		ecrireJSON(w, 202, map[string]any{"ok": true})
	default:
		ecrireJSON(w, 400, map[string]any{"erreur": "action inconnue"})
	}
}

func (i *Interface) listeDiscussions(w http.ResponseWriter, r *http.Request) {
	ecrireJSON(w, 200, map[string]any{"discussions": i.a.disc.Lister()})
}

func (i *Interface) uneDiscussion(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimPrefix(r.URL.Path, "/api/discussions/")
	switch r.Method {
	case http.MethodGet:
		d, err := i.a.disc.Lire(id)
		if err != nil {
			ecrireJSON(w, 404, map[string]any{"erreur": "discussion introuvable"})
			return
		}
		ecrireJSON(w, 200, d)
	case http.MethodDelete:
		if err := i.a.disc.Supprimer(id); err != nil {
			ecrireJSON(w, 404, map[string]any{"erreur": "discussion introuvable"})
			return
		}
		ecrireJSON(w, 200, map[string]any{"ok": true})
	default:
		ecrireJSON(w, 405, map[string]any{"erreur": "méthode non permise"})
	}
}

// chat : un message de l'utilisateur, la réponse du modèle en flux (SSE : « data: <json> »), puis copie locale
func (i *Interface) chat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		ecrireJSON(w, 405, map[string]any{"erreur": "méthode non permise"})
		return
	}
	var req struct {
		ID      string `json:"id"`
		Message string `json:"message"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil || strings.TrimSpace(req.Message) == "" {
		ecrireJSON(w, 400, map[string]any{"erreur": "message vide"})
		return
	}
	if req.ID == "" {
		req.ID = "edge-" + aleatoire(6)
	}
	var existant []any
	if d, err := i.a.disc.Lire(req.ID); err == nil {
		for _, m := range d.Messages {
			existant = append(existant, map[string]any{"role": m.Role, "content": m.Contenu})
		}
	} else if !reIDDisc.MatchString(req.ID) {
		ecrireJSON(w, 400, map[string]any{"erreur": "identifiant invalide"})
		return
	}
	messages := append(existant, map[string]any{"role": "user", "content": req.Message})
	i.a.moteur.mu.Lock()
	pret, modele := i.a.moteur.Etat == "pret", i.a.moteur.Modele
	i.a.moteur.mu.Unlock()
	if !pret {
		ecrireJSON(w, 409, map[string]any{"erreur": "Le modèle n'est pas chargé sur cet appareil. Démarrez-le depuis EdgesLab."})
		return
	}
	i.a.locales.Add(1)
	defer i.a.locales.Add(-1)
	w.Header().Set("Content-Type", "text/event-stream")
	fl, _ := w.(http.Flusher)
	envoyer := func(v any) {
		b, _ := json.Marshal(v)
		fmt.Fprintf(w, "data: %s\n\n", b)
		if fl != nil {
			fl.Flush()
		}
	}
	envoyer(map[string]any{"id": req.ID})
	var reponse strings.Builder
	_, _, err := i.a.chatLlama(r.Context(), map[string]any{"messages": messages, "stream": true, "temperature": 0.7,
		"max_tokens": 1024, "cache_prompt": true}, func(d map[string]any) {
		if t := contenuDuMorceau(d); t != "" {
			reponse.WriteString(t)
			envoyer(map[string]any{"texte": t})
		}
	})
	if err != nil {
		envoyer(map[string]any{"erreur": err.Error()})
	}
	if reponse.Len() > 0 || err == nil {
		if e := i.a.disc.EnregistrerEchange(req.ID, "", filepath.Base(modele), "edge", messages, reponse.String()); e != nil {
			log.Printf("copie de la discussion impossible : %v", e)
		}
	}
	envoyer(map[string]any{"fin": true})
}

// --- passage par le PC : « interface.http » -------------------------------------------------------------------

// fluxHTTP écrit la réponse HTTP de l'interface en messages « flux » vers le PC (statut puis morceaux en base64)
type fluxHTTP struct {
	a      *Agent
	req    string
	entete http.Header
	statut bool
}

func (f *fluxHTTP) Header() http.Header { return f.entete }
func (f *fluxHTTP) WriteHeader(code int) {
	if f.statut {
		return
	}
	f.statut = true
	f.a.envoyer(map[string]any{"type": "flux", "req": f.req, "donnees": map[string]any{
		"statut": code, "type_contenu": f.entete.Get("Content-Type"), "csp": f.entete.Get("Content-Security-Policy")}})
}
func (f *fluxHTTP) Write(b []byte) (int, error) {
	if !f.statut {
		f.WriteHeader(200)
	}
	if len(b) > 0 {
		f.a.envoyer(map[string]any{"type": "flux", "req": f.req, "donnees": map[string]any{"octets": base64.StdEncoding.EncodeToString(b)}})
	}
	return len(b), nil
}
func (f *fluxHTTP) Flush() {}

func (a *Agent) interfaceHTTP(ctx context.Context, req string, p map[string]any) error {
	if a.iface == nil {
		return errors.New("l'interface de l'edge n'est pas démarrée")
	}
	methode, _ := p["methode"].(string)
	chemin, _ := p["chemin"].(string)
	corps, _ := p["corps"].(string)
	if methode != "GET" && methode != "POST" && methode != "DELETE" {
		return errors.New("méthode non permise")
	}
	if !strings.HasPrefix(chemin, "/") || strings.Contains(chemin, "//") {
		return errors.New("chemin invalide")
	}
	r, err := http.NewRequestWithContext(ctx, methode, "http://127.0.0.1"+chemin, strings.NewReader(corps))
	if err != nil {
		return err
	}
	r.Host = fmt.Sprintf("127.0.0.1:%d", a.iface.Etat()["port"])
	r.Header.Set("Content-Type", "application/json")
	a.iface.gestion.ServeHTTP(&fluxHTTP{a: a, req: req, entete: http.Header{}}, r)
	a.envoyer(map[string]any{"type": "fin", "req": req})
	return nil
}
