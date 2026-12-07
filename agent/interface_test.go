package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

// agent de test : faux llama-server qui répond « Bonjour » en deux morceaux
func agentDeTest(t *testing.T) (*Agent, *Interface) {
	llama := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for _, m := range []string{`{"choices":[{"delta":{"content":"Bon"}}]}`, `{"choices":[{"delta":{"content":"jour"}}]}`} {
			w.Write([]byte("data: " + m + "\n\n"))
		}
		w.Write([]byte("data: [DONE]\n\n"))
	}))
	t.Cleanup(llama.Close)
	u, _ := url.Parse(llama.URL)
	port, _ := strconv.Atoi(u.Port())
	c := &Config{ID: "t", Dossier: t.TempDir()}
	a := NouvelAgent(c)
	a.moteur.Etat, a.moteur.Port, a.moteur.Modele = "pret", port, "/m/petit.gguf"
	i := &Interface{a: a, cfg: configInterface{Port: portInterfaceDefaut}}
	i.gestion = i.routes()
	a.iface = i
	return a, i
}

func appel(i *Interface, methode, chemin, hote, corps string, entetes map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(methode, chemin, strings.NewReader(corps))
	r.Host = hote
	for k, v := range entetes {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	i.gestion.ServeHTTP(w, r)
	return w
}

func TestInterfaceRefuseUnAutreHote(t *testing.T) {
	_, i := agentDeTest(t)
	if w := appel(i, "GET", "/api/etat", "127.0.0.1:7865", "", nil); w.Code != 200 {
		t.Fatalf("boucle locale refusée : %d", w.Code)
	}
	for _, h := range []string{"evil.example.com", "192.168.1.5:7865", "monsite.local"} {
		if w := appel(i, "GET", "/api/etat", h, "", nil); w.Code != 403 {
			t.Fatalf("hôte %q accepté sans accès réseau local : %d", h, w.Code)
		}
	}
	i.cfg.LAN = true
	if w := appel(i, "GET", "/api/etat", "192.168.1.5:7865", "", nil); w.Code != 200 {
		t.Fatalf("IP locale refusée avec l'accès réseau local : %d", w.Code)
	}
	if w := appel(i, "GET", "/api/etat", "evil.example.com", "", nil); w.Code != 403 {
		t.Fatal("un nom de domaine quelconque doit rester refusé (rebond DNS)")
	}
}

func TestInterfaceRefuseLesEcrituresDUneAutreOrigine(t *testing.T) {
	_, i := agentDeTest(t)
	w := appel(i, "POST", "/api/chat", "127.0.0.1:7865", `{"message":"salut"}`, map[string]string{"Origin": "https://evil.example.com"})
	if w.Code != 403 {
		t.Fatalf("origine étrangère acceptée : %d", w.Code)
	}
}

func TestChatLocalEnregistreLaDiscussion(t *testing.T) {
	a, i := agentDeTest(t)
	w := appel(i, "POST", "/api/chat", "127.0.0.1:7865", `{"message":"Dis bonjour"}`, map[string]string{"Origin": "http://127.0.0.1:7865"})
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"texte":"Bon"`) || !strings.Contains(w.Body.String(), `"fin":true`) {
		t.Fatalf("flux inattendu : %d %s", w.Code, w.Body.String())
	}
	liste := a.disc.Lister()
	if len(liste) != 1 || liste[0].Source != "edge" || liste[0].Titre != "Dis bonjour" || liste[0].Messages != 2 {
		t.Fatalf("liste = %+v", liste)
	}
	d, _ := a.disc.Lire(liste[0].ID)
	if d.Messages[1].Role != "assistant" || d.Messages[1].Contenu != "Bonjour" {
		t.Fatalf("réponse enregistrée = %+v", d.Messages)
	}
	// suite de la même discussion : l'historique est renvoyé au modèle et recopié
	w = appel(i, "POST", "/api/chat", "127.0.0.1:7865", `{"id":"`+liste[0].ID+`","message":"Encore"}`, nil)
	if w.Code != 200 {
		t.Fatalf("suite refusée : %d", w.Code)
	}
	d, _ = a.disc.Lire(liste[0].ID)
	if len(d.Messages) != 4 {
		t.Fatalf("4 messages attendus, %d", len(d.Messages))
	}
}

func TestChatRefuseSansModeleCharge(t *testing.T) {
	a, i := agentDeTest(t)
	a.moteur.Etat = "arret"
	if w := appel(i, "POST", "/api/chat", "127.0.0.1:7865", `{"message":"salut"}`, nil); w.Code != 409 {
		t.Fatalf("409 attendu, %d", w.Code)
	}
}

func TestDiscussionRecopieeDepuisLePC(t *testing.T) {
	a, _ := agentDeTest(t)
	msgs := []any{map[string]any{"role": "user", "content": "Question ?"}}
	if err := a.disc.EnregistrerEchange("pc-42", "Ma discussion", "petit.gguf", "pc", msgs, "Réponse."); err != nil {
		t.Fatal(err)
	}
	d, err := a.disc.Lire("pc-42")
	if err != nil || d.Source != "pc" || d.Titre != "Ma discussion" || len(d.Messages) != 2 {
		t.Fatalf("d = %+v err = %v", d, err)
	}
	if err := a.disc.EnregistrerEchange("../evasion", "x", "", "pc", msgs, ""); err == nil {
		t.Fatal("un identifiant avec des points et des barres doit être refusé")
	}
}

func TestInterfaceNeSortPasDuDossier(t *testing.T) {
	_, i := agentDeTest(t)
	if w := appel(i, "GET", "/api/discussions/..%2f..%2fagent.json", "127.0.0.1:7865", "", nil); w.Code == 200 {
		t.Fatal("la lecture hors du dossier des discussions doit échouer")
	}
}

func TestPagesEmbarquees(t *testing.T) {
	_, i := agentDeTest(t)
	for _, c := range []string{"/", "/app.js", "/app.css"} {
		if w := appel(i, "GET", c, "127.0.0.1:7865", "", nil); w.Code != 200 || w.Body.Len() == 0 {
			t.Fatalf("%s : %d", c, w.Code)
		}
	}
	w := appel(i, "GET", "/", "127.0.0.1:7865", "", nil)
	if !strings.Contains(w.Header().Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatal("politique de sécurité de contenu attendue")
	}
}

func TestRequetesLocalesCompteesPendantUnChat(t *testing.T) {
	var a Agent
	if a.locales.Load() != 0 {
		t.Fatal("aucune requête au départ")
	}
	a.locales.Add(1)
	m := Mesure{RequetesLocales: int(a.locales.Load())}
	if m.RequetesLocales != 1 {
		t.Fatalf("attendu 1, obtenu %d", m.RequetesLocales)
	}
	a.locales.Add(-1)
}

func TestMemoireLancements(t *testing.T) {
	l := &MemoireLancements{chemin: t.TempDir() + "/l.json"}
	args := []string{"-m", "{MODELES}/depot--m/m.Q4.gguf", "-c", "2048", "--port", "0"}
	l.Noter("depot/m:Q4", args, "systeme")
	d, ok := l.Dernier("depot--m/m.Q4.gguf")
	if !ok || d.ModeleID != "depot/m:Q4" || d.Variante != "systeme" || len(d.Args) != len(args) {
		t.Fatalf("lancement mal gardé : %+v %v", d, ok)
	}
	// un modèle réparti dépend d'autres appareils : jamais relancé seul
	l.Noter("depot/g:Q4", []string{"-m", "{MODELES}/g/g.gguf", "--rpc", "10.0.0.2:50052"}, "")
	if _, ok := l.Dernier("g/g.gguf"); ok {
		t.Fatal("un modèle réparti ne doit pas être mémorisé")
	}
	for _, mauvais := range []string{"", "../x.gguf", "/etc/x.gguf", "a.txt"} {
		if cheminModeleValide(mauvais) {
			t.Fatalf("chemin accepté à tort : %q", mauvais)
		}
	}
	if !cheminModeleValide("depot--m/m.Q4.gguf") {
		t.Fatal("chemin valide refusé")
	}
}

func TestKiosque(t *testing.T) {
	if c := commandeKiosque("chromium-browser", "http://127.0.0.1:7865/?kiosque=1"); !strings.Contains(c, "--kiosk") || !strings.Contains(c, "--app=http://127.0.0.1:7865/?kiosque=1") {
		t.Fatalf("commande chromium : %s", c)
	}
	if c := commandeKiosque("firefox", "http://x"); c != "firefox --kiosk http://x" {
		t.Fatalf("commande firefox : %s", c)
	}
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	if !strings.HasSuffix(cheminKiosque(), "autostart/edgeslab-kiosque.desktop") {
		t.Fatal(cheminKiosque())
	}
	if portInterface(configInterface{}) != 7865 || portInterface(configInterface{Port: 9000}) != 9000 {
		t.Fatal("port de l'interface")
	}
	c := &Config{Dossier: t.TempDir()}
	if Kiosque(c, []string{"desactiver"}) != 0 || Kiosque(c, []string{"inconnu"}) != 2 {
		t.Fatal("codes de retour")
	}
}
