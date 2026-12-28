package main

// « edgeslab-agent ssh » : la SEULE commande que la clé SSH du PC peut lancer sur l'appareil.
// Dans ~/.ssh/authorized_keys, la clé est écrite ainsi :
//
//	restrict,port-forwarding,permitopen="127.0.0.1:5900",...,command="…/edgeslab-agent ssh" ssh-ed25519 AAAA… edgeslab@pc
//
// restrict : pas de terminal, pas d'autre transfert ; command= : quoi que demande le PC,
// c'est ce programme qui démarre, et il ne connaît que la liste ci-dessous (la demande du PC
// arrive dans la variable SSH_ORIGINAL_COMMAND). Les transferts de port ne vont que vers le
// serveur d'écran local (partage d'écran).
//
//	relier                      relie le PC au service de l'agent (socket Unix)
//	recevoir <chemin> <taille> <décalage>   reçoit un fichier de modèle (reprise possible)
//	telecharger <chemin> <taille> <url>   l'appareil télécharge lui-même le modèle depuis Hugging Face (reprise possible)
//	moteur-vider <variante>     prépare la réception d'un moteur llama.cpp
//	moteur-recevoir <variante>  reçoit une archive du moteur (tar.gz) et l'extrait
//	moteur-valider <variante>   met le moteur en place et l'essaie (llama-server --version)
//	moteur-verifier <variante>  essaie un moteur déjà installé (« systeme » : celui de l'appareil)
//	outils-vider | outils-recevoir | outils-valider   outils de parole et d'images (whisper-cli,
//	                            sd-cli) : préparer, recevoir l'archive, essayer puis mettre en place
//	mettre-a-jour <taille> [gz] remplace l'agent par la version envoyée (compressée en gzip si « gz »), puis redémarre le service
//	autoriser-passage <ip> <port>  passerelle : ouvre le SSH d'un appareil branché derrière celui-ci
//	fond                        miniature du fond d'écran de l'appareil
//	iroh                        ticket du tunnel iroh (joindre l'appareil sans adresse publique)
//	tailscale                   adresse de l'appareil dans le tailnet (si Tailscale est installé et connecté)
//	voisins                     appareils vus sur ses réseaux (pour trouver ceux branchés derrière)
//	radar [profond]             balaie ses réseaux locaux et dit ce qu'il y voit (ports, MAC, appareils EdgesLab à appairer)
//	tailscale-marche | tailscale-arret   démarre ou arrête Tailscale (installé mais éteint tant qu'une route ne l'utilise pas)
//	sonder <ip> <port>          mesure le temps de connexion TCP vers une adresse privée (relais : le PC compare les routes)
//	debit <Mo>                  envoie <Mo> Mo de données neutres sur la sortie (le PC en déduit le débit de la route)
//	oublier-pc                  retire la clé du PC de ~/.ssh/authorized_keys (appareil oublié)
//	identite | materiel | version | etat

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var reVariante = regexp.MustCompile(`^[A-Za-z0-9._-]{1,80}$`)

func repondre(v any) {
	donnees, _ := json.Marshal(v)
	fmt.Println(string(donnees))
}

func echec(err error) int {
	fmt.Fprintln(os.Stderr, "edgeslab-agent :", err)
	return 1
}

// Passage exécute la demande du PC arrivée par SSH ; renvoie le code de sortie.
func Passage(c *Config) int {
	demande := strings.Fields(os.Getenv("SSH_ORIGINAL_COMMAND"))
	if len(demande) == 0 {
		// quelqu'un a essayé d'ouvrir un terminal avec la clé du PC
		fmt.Fprintln(os.Stderr, "Cette clé ne sert qu'à EdgesLab : pas de terminal.")
		return 1
	}
	arg := func(i int) string {
		if i < len(demande) {
			return demande[i]
		}
		return ""
	}
	switch demande[0] {
	case "relier":
		return relier(c)
	case "recevoir":
		taille, err1 := strconv.ParseInt(arg(2), 10, 64)
		decalage, err2 := strconv.ParseInt(arg(3), 10, 64)
		if err1 != nil || err2 != nil || decalage < 0 || decalage > taille {
			return echec(errors.New("usage : recevoir <chemin> <taille> <décalage>"))
		}
		chemin, err := url.PathUnescape(arg(1)) // le PC encode le chemin (espaces...)
		if err != nil {
			return echec(errors.New("chemin invalide"))
		}
		if err := recevoirFichier(c, chemin, taille, decalage); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true, "octets": taille})
		return 0
	case "telecharger":
		taille, err1 := strconv.ParseInt(arg(2), 10, 64)
		chemin, err2 := url.PathUnescape(arg(1))
		if err1 != nil || err2 != nil || taille <= 0 {
			return echec(errors.New("usage : telecharger <chemin> <taille> <url>"))
		}
		if err := telechargerFichier(c, chemin, taille, arg(3), "", nil); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true, "octets": taille})
		return 0
	case "moteur-vider", "moteur-recevoir", "moteur-valider", "moteur-verifier":
		variante := arg(1)
		if !reVariante.MatchString(variante) {
			return echec(errors.New("nom de moteur invalide"))
		}
		return commandeMoteur(c, demande[0], variante)
	case "outils-vider", "outils-recevoir", "outils-valider":
		return commandeOutils(c, demande[0])
	case "mettre-a-jour":
		taille, err := strconv.ParseInt(arg(1), 10, 64)
		if err != nil || taille <= 0 || taille > 200<<20 {
			return echec(errors.New("usage : mettre-a-jour <taille>"))
		}
		// « gz » : l'agent arrive compressé (2,5 Mo au lieu de 6 : 15 s au lieu de 38 sur un lien lent)
		if err := mettreAJour(c, taille, arg(2) == "gz"); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
		return 0
	case "materiel":
		donnees, _ := json.Marshal(DetecterMateriel(c))
		fmt.Println(string(donnees))
		return 0
	case "version":
		fmt.Println(Version)
		return 0
	case "identite":
		hote, _ := os.Hostname()
		repondre(map[string]any{"id": c.ID, "version": Version, "hote": hote})
		return 0
	case "autoriser-passage":
		// cet appareil sert de passerelle (ex. Jetson branchée sur la Pi) : la clé du PC peut
		// désormais rejoindre le SSH de CETTE adresse locale, et rien d'autre
		port, err := strconv.Atoi(arg(2))
		hote, ok := cibleLocale(arg(1))
		if err != nil || port <= 0 || port > 65535 || !ok {
			return echec(errors.New("usage : autoriser-passage <adresse locale> <port>"))
		}
		if err := ajouterPassage(net.JoinHostPort(hote, strconv.Itoa(port))); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
		return 0
	case "fond":
		// fond d'écran de l'appareil, en miniature JPEG (base64)
		repondre(fondEcran())
		return 0
	case "sonder":
		// l'appareil sert de relais possible : il dit s'il voit cette adresse locale, et en combien de temps
		port, err := strconv.Atoi(arg(2))
		hote, ok := cibleLocale(arg(1))
		if err != nil || port <= 0 || port > 65535 || !ok {
			return echec(errors.New("usage : sonder <adresse locale> <port>"))
		}
		if ms, err := sonderTCP(hote, port, 3*time.Second); err != nil {
			repondre(map[string]any{"ok": false, "erreur": "adresse injoignable depuis ce relais"})
		} else {
			repondre(map[string]any{"ok": true, "ms": ms})
		}
		return 0
	case "debit":
		mo, err := strconv.Atoi(arg(1))
		if err != nil || mo < 1 || mo > 64 {
			return echec(errors.New("usage : debit <Mo entre 1 et 64>"))
		}
		if err := ecrireDebit(os.Stdout, mo); err != nil {
			return echec(err)
		}
		return 0
	case "iroh":
		// ticket du tunnel iroh de cet appareil (vide si dumbpipe n'est pas installé ou pas encore prêt)
		repondre(map[string]any{"ticket": ticketEnregistre(c)})
		return 0
	case "tailscale":
		// adresse de l'appareil dans le tailnet, si Tailscale est installé et connecté (sinon vide)
		repondre(DetecterTailscale())
		return 0
	case "radar":
		repondre(map[string]any{"hotes": Balayer(arg(1) == "profond")})
		return 0
	case "tailscale-marche":
		repondre(DemarrerTailscale())
		return 0
	case "tailscale-arret":
		repondre(ArreterTailscale())
		return 0
	case "voisins":
		// appareils vus par celui-ci sur ses réseaux (table ARP) : aide à trouver une Jetson
		// branchée derrière lui
		repondre(map[string]any{"voisins": voisins()})
		return 0
	case "oublier-pc":
		// l'appareil est retiré d'EdgesLab : on efface la clé du PC de authorized_keys
		if err := retirerClePC(); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
		return 0
	case "etat":
		donnees, err := os.ReadFile(cheminEtat(c))
		if err != nil {
			fmt.Println(`{"service":false}`)
			return 0
		}
		fmt.Println(string(donnees))
		return 0
	}
	return echec(fmt.Errorf("demande refusée : %s", demande[0]))
}

// relier : l'entrée et la sortie de SSH sont branchées sur la socket du service
func relier(c *Config) int {
	conn, err := net.DialTimeout("unix", c.Socket(), 5*time.Second)
	if err != nil {
		repondre(map[string]any{"type": "service_arrete", "message": "le service de l'agent ne tourne pas"})
		return 3
	}
	defer conn.Close()
	fini := make(chan struct{}, 2)
	go func() { _, _ = io.Copy(conn, os.Stdin); fini <- struct{}{} }()
	go func() { _, _ = io.Copy(os.Stdout, conn); fini <- struct{}{} }()
	<-fini
	return 0
}

func fichierModeleAccepte(cible string) bool {
	nom := filepath.Base(cible)
	return strings.HasSuffix(nom, ".gguf") || (strings.HasPrefix(nom, "ggml-") && strings.HasSuffix(nom, ".bin")) ||
		(strings.HasPrefix(nom, "dllama_model_") && strings.HasSuffix(nom, ".m")) ||
		(strings.HasPrefix(nom, "dllama_tokenizer_") && strings.HasSuffix(nom, ".t"))
}

func recevoirFichier(c *Config, relatif string, taille, decalage int64) error {
	cible, err := cheminSur(filepath.Join(c.Dossier, "modeles"), relatif)
	if err != nil {
		return err
	}
	// modèles de llama.cpp et de stable-diffusion.cpp (.gguf), de whisper.cpp (ggml-*.bin) ou de distributed-llama
	// (dllama_model_*.m, dllama_tokenizer_*.t)
	if !fichierModeleAccepte(cible) {
		return errors.New("seuls les fichiers de modèle .gguf, ggml-*.bin ou dllama_*.m/.t sont acceptés")
	}
	if err := os.MkdirAll(filepath.Dir(cible), 0o755); err != nil {
		return err
	}
	partiel := cible + ".partiel"
	f, err := os.OpenFile(partiel, os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	if err := f.Truncate(decalage); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Seek(decalage, io.SeekStart); err != nil {
		f.Close()
		return err
	}
	n, err := io.CopyN(f, os.Stdin, taille-decalage)
	f.Close()
	if err != nil {
		if errors.Is(err, io.EOF) {
			return fmt.Errorf("envoi interrompu (%d octets reçus sur %d)", decalage+n, taille)
		}
		return fmt.Errorf("écriture impossible (carte pleine ?) : %w", err)
	}
	return os.Rename(partiel, cible)
}

// erreurDefinitive : le téléchargement ne réussira pas en recommençant (adresse refusée, accès refusé, fichier
// introuvable, taille fausse). Les autres erreurs (coupure réseau) se reprennent là où elles se sont arrêtées.
type erreurDefinitive struct{ error }

// telechargerFichier : l'appareil va chercher le fichier lui-même, seulement chez Hugging Face (https), avec
// reprise (.partiel + Range). jeton : jeton Hugging Face pour les modèles protégés, envoyé seulement à
// huggingface.co (le client Go ne le transmet pas aux redirections vers un autre domaine).
// suivi reçoit le nombre d'octets présents sur le disque au fil de l'écriture.
func telechargerFichier(c *Config, relatif string, taille int64, adresse, jeton string, suivi func(int64)) error {
	u, err := url.Parse(adresse)
	if err != nil || u.Scheme != "https" || u.Host != "huggingface.co" || !strings.Contains(u.Path, "/resolve/") {
		return erreurDefinitive{errors.New("adresse refusée : seulement https://huggingface.co/…/resolve/…")}
	}
	cible, err := cheminSur(filepath.Join(c.Dossier, "modeles"), relatif)
	if err != nil {
		return erreurDefinitive{err}
	}
	if !fichierModeleAccepte(cible) {
		return erreurDefinitive{errors.New("seuls les fichiers de modèle .gguf, ggml-*.bin ou dllama_*.m/.t sont acceptés")}
	}
	if err := os.MkdirAll(filepath.Dir(cible), 0o755); err != nil {
		return erreurDefinitive{err}
	}
	if st, err := os.Stat(cible); err == nil && st.Size() == taille {
		return nil // déjà complet
	}
	partiel := cible + ".partiel"
	var debut int64
	if st, err := os.Stat(partiel); err == nil && st.Size() <= taille {
		debut = st.Size()
	}
	requete, err := http.NewRequest("GET", adresse, nil)
	if err != nil {
		return erreurDefinitive{err}
	}
	if debut > 0 {
		requete.Header.Set("Range", fmt.Sprintf("bytes=%d-", debut))
	}
	if jeton != "" {
		requete.Header.Set("Authorization", "Bearer "+jeton)
	}
	client := &http.Client{Timeout: 0}
	r, err := client.Do(requete)
	if err != nil {
		return fmt.Errorf("Hugging Face injoignable depuis l'appareil : %w", err)
	}
	defer r.Body.Close()
	switch {
	case r.StatusCode == http.StatusOK:
		debut = 0 // pas de reprise possible : on repart de zéro
	case r.StatusCode == http.StatusPartialContent:
	case r.StatusCode == http.StatusUnauthorized || r.StatusCode == http.StatusForbidden:
		return erreurDefinitive{fmt.Errorf("modèle protégé (%d) : acceptez sa licence sur Hugging Face et ajoutez votre jeton dans Comptes et clés", r.StatusCode)}
	case r.StatusCode == http.StatusNotFound || r.StatusCode == http.StatusRequestedRangeNotSatisfiable:
		return erreurDefinitive{fmt.Errorf("téléchargement refusé (%d)", r.StatusCode)}
	default:
		return fmt.Errorf("téléchargement refusé (%d)", r.StatusCode)
	}
	drapeaux := os.O_CREATE | os.O_WRONLY
	if debut == 0 {
		drapeaux |= os.O_TRUNC
	} else {
		drapeaux |= os.O_APPEND
	}
	f, err := os.OpenFile(partiel, drapeaux, 0o644)
	if err != nil {
		return erreurDefinitive{err}
	}
	var w io.Writer = f
	if suivi != nil {
		suivi(debut)
		w = &compteur{w: f, n: debut, suivi: suivi}
	}
	n, err := io.Copy(w, r.Body)
	f.Close()
	if err != nil {
		return fmt.Errorf("téléchargement interrompu (%d octets sur %d) : %w", debut+n, taille, err)
	}
	if debut+n != taille {
		os.Remove(partiel)
		return erreurDefinitive{fmt.Errorf("taille inattendue (%d octets au lieu de %d)", debut+n, taille)}
	}
	return os.Rename(partiel, cible)
}

type compteur struct {
	w     io.Writer
	n     int64
	suivi func(int64)
}

func (c *compteur) Write(b []byte) (int, error) {
	k, err := c.w.Write(b)
	c.n += int64(k)
	c.suivi(c.n)
	return k, err
}

func commandeMoteur(c *Config, action, variante string) int {
	racine := filepath.Join(c.Dossier, "moteurs")
	tmp := filepath.Join(racine, variante+".reception")
	cible := filepath.Join(racine, variante)
	switch action {
	case "moteur-vider":
		if err := os.RemoveAll(tmp); err != nil {
			return echec(err)
		}
		if err := os.MkdirAll(tmp, 0o755); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true})
	case "moteur-recevoir":
		if err := extraireMoteur(os.Stdin, tmp); err != nil {
			return echec(fmt.Errorf("archive du moteur illisible : %w", err))
		}
		repondre(map[string]any{"ok": true})
	case "moteur-valider":
		binaire := trouverServeur(tmp)
		if binaire == "" {
			return echec(errors.New("pas de serveur d'inférence (llama-server, mistralrs) dans le moteur reçu"))
		}
		ok, sortie, peripheriques := verifierMoteur(binaire)
		if !ok {
			// on ne garde pas un moteur qui ne démarre pas sur cet appareil
			_ = os.RemoveAll(tmp)
			repondre(map[string]any{"ok": false, "sortie": sortie})
			return 0
		}
		_ = os.RemoveAll(cible)
		if err := os.Rename(tmp, cible); err != nil {
			return echec(err)
		}
		repondre(map[string]any{"ok": true, "sortie": sortie, "peripheriques": peripheriques, "binaire": trouverServeur(cible)})
	case "moteur-verifier":
		var binaire string
		if variante == "systeme" {
			binaire = moteurSysteme(c.Dossier)
		} else {
			binaire = trouverServeur(cible)
		}
		if binaire == "" {
			repondre(map[string]any{"ok": false, "sortie": "moteur absent"})
			return 0
		}
		ok, sortie, peripheriques := verifierMoteur(binaire)
		repondre(map[string]any{"ok": ok, "sortie": sortie, "peripheriques": peripheriques, "binaire": binaire})
	}
	return 0
}

// mettreAJour : la nouvelle version arrive par SSH, elle est essayée avant de remplacer
// l'ancienne, puis le service redémarre tout seul (systemd/launchd le relancent).
func mettreAJour(c *Config, taille int64, compresse bool) error {
	actuel, err := os.Executable()
	if err != nil {
		return err
	}
	actuel, _ = filepath.EvalSymlinks(actuel)
	nouveau := actuel + ".nouveau"
	f, err := os.OpenFile(nouveau, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return err
	}
	if compresse {
		var gz *gzip.Reader
		if gz, err = gzip.NewReader(io.LimitReader(os.Stdin, taille)); err == nil {
			_, err = io.Copy(f, io.LimitReader(gz, 200<<20))
			gz.Close()
		}
	} else {
		_, err = io.CopyN(f, os.Stdin, taille)
	}
	f.Close()
	if err != nil {
		os.Remove(nouveau)
		return fmt.Errorf("envoi interrompu : %w", err)
	}
	if sortie, err := exec.Command(nouveau, "version").Output(); err != nil || len(sortie) == 0 {
		os.Remove(nouveau)
		return errors.New("la nouvelle version ne démarre pas sur cet appareil")
	}
	if err := os.Rename(nouveau, actuel); err != nil {
		return err
	}
	// le service se termine ; son gestionnaire (systemd Restart=always, launchd KeepAlive) le relance
	if conn, err := net.DialTimeout("unix", c.Socket(), 2*time.Second); err == nil {
		donnees, _ := json.Marshal(map[string]any{"type": "rpc", "req": "maj", "action": "redemarrer"})
		_, _ = conn.Write(append(donnees, '\n'))
		time.Sleep(300 * time.Millisecond)
		conn.Close()
	}
	return nil
}

// retirerClePC efface les lignes EdgesLab (celles qui lancent « edgeslab-agent ssh »)
func retirerClePC() error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	chemin := filepath.Join(home, ".ssh", "authorized_keys")
	donnees, err := os.ReadFile(chemin)
	if err != nil {
		return err
	}
	garder := []string{}
	for _, l := range strings.Split(string(donnees), "\n") {
		if strings.Contains(l, "edgeslab-agent ssh") {
			continue
		}
		garder = append(garder, l)
	}
	tmp := chemin + ".edgeslab"
	if err := os.WriteFile(tmp, []byte(strings.Join(garder, "\n")), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, chemin)
}

// ajouterPassage ajoute permitopen="ip:port" à la ligne EdgesLab de authorized_keys
// (prise en compte à la prochaine connexion du PC)
func ajouterPassage(cible string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	chemin := filepath.Join(home, ".ssh", "authorized_keys")
	donnees, err := os.ReadFile(chemin)
	if err != nil {
		return err
	}
	option := `permitopen="` + cible + `"`
	lignes := strings.Split(string(donnees), "\n")
	trouve := false
	for i, l := range lignes {
		if !strings.Contains(l, "edgeslab-agent ssh") {
			continue
		}
		trouve = true
		if !strings.Contains(l, option) {
			lignes[i] = strings.Replace(l, "command=", option+",command=", 1)
		}
	}
	if !trouve {
		return errors.New("ligne EdgesLab introuvable dans authorized_keys")
	}
	tmp := chemin + ".edgeslab"
	if err := os.WriteFile(tmp, []byte(strings.Join(lignes, "\n")), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, chemin)
}

// cibleLocale : adresse qu'un relais a le droit de joindre : IPv4 privée, IPv4 de lien local (169.254.x.x, câble sans
// DHCP) ou IPv6 de lien local avec l'interface du câble (« fe80::1%eth0 », l'interface doit exister ici).
func cibleLocale(s string) (string, bool) {
	adresse, zone, avecZone := strings.Cut(s, "%")
	ip := net.ParseIP(adresse)
	if ip == nil {
		return "", false
	}
	if ip.To4() != nil {
		return ip.String(), !avecZone && (ip.IsPrivate() || ip.IsLinkLocalUnicast())
	}
	if !ip.IsLinkLocalUnicast() || !avecZone || zone == "" {
		return "", false
	}
	if _, err := net.InterfaceByName(zone); err != nil {
		return "", false
	}
	return ip.String() + "%" + zone, true
}

func voisins() []map[string]string {
	r := []map[string]string{}
	for _, l := range strings.Split(lireFichier("/proc/net/arp"), "\n")[1:] {
		c := strings.Fields(l)
		if len(c) >= 6 && c[2] != "0x0" && c[3] != "00:00:00:00:00:00" {
			r = append(r, map[string]string{"adresse": c[0], "interface": c[5]})
		}
	}
	return r
}

// sonderTCP renvoie le temps (ms) pour ouvrir une connexion TCP vers ip:port
func sonderTCP(ip string, port int, delai time.Duration) (float64, error) {
	debut := time.Now()
	c, err := net.DialTimeout("tcp", net.JoinHostPort(ip, strconv.Itoa(port)), delai)
	if err != nil {
		return 0, err
	}
	_ = c.Close()
	return float64(time.Since(debut).Microseconds()) / 1000, nil
}

// ecrireDebit écrit mo Mio d'octets nuls (données de mesure du débit d'une route)
func ecrireDebit(w io.Writer, mo int) error {
	bloc := make([]byte, 1<<20)
	for i := 0; i < mo; i++ {
		if _, err := w.Write(bloc); err != nil {
			return err
		}
	}
	return nil
}
