package main

// « edgeslab-agent appairer » : appairage avec le PC par un code de 5 caractères, sans mot de passe
// ni longue commande. Pendant 10 minutes au plus, l'appareil écoute sur le port 47120 (sur l'edge,
// jamais sur le PC) ; le PC le trouve en balayant le réseau local, puis :
//
//  1. SPAKE2 avec le code : les deux côtés obtiennent la même clé seulement s'ils ont le même code ;
//     le code ne circule jamais. Un seul essai : un mauvais code ferme l'appairage.
//  2. Preuves (HMAC) des deux côtés, puis échange chiffré (ChaCha20-Poly1305) : l'appareil donne son
//     utilisateur et sa clé d'hôte SSH, le PC donne sa clé publique.
//  3. La clé du PC est écrite dans ~/.ssh/authorized_keys, bridée (elle ne lance que l'agent).
// Ensuite tout passe par SSH, comme avant.

import (
	"bufio"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/chacha20poly1305"
	"salsa.debian.org/vasudev/gospake2"
)

const (
	PortAppairage  = 47120
	DureeAppairage = 10 * time.Minute
	AlphabetCode   = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ" // sans 0, O, 1, I
	IdentitePAKE   = "edgeslab-appairage-1"
)

var PortsEcran = []int{5900, 5901, 5917} // comme install.sh : seul le partage d'écran local

func nouveauCode() string {
	b := make([]byte, 5)
	for i := range b {
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(AlphabetCode))))
		b[i] = AlphabetCode[n.Int64()]
	}
	return string(b)
}

func sousCle(cle []byte, etiquette string) []byte {
	m := hmac.New(sha256.New, cle)
	m.Write([]byte(etiquette))
	return m.Sum(nil)
}

func sceller(cle []byte, v any) (string, error) {
	aead, err := chacha20poly1305.New(sousCle(cle, "chiffrement"))
	if err != nil {
		return "", err
	}
	clair, _ := json.Marshal(v)
	nonce := make([]byte, aead.NonceSize())
	_, _ = rand.Read(nonce)
	return hex.EncodeToString(aead.Seal(nonce, nonce, clair, nil)), nil
}

func ouvrir(cle []byte, h string, v any) error {
	aead, err := chacha20poly1305.New(sousCle(cle, "chiffrement"))
	if err != nil {
		return err
	}
	brut, err := hex.DecodeString(h)
	if err != nil || len(brut) < aead.NonceSize() {
		return errors.New("message illisible")
	}
	clair, err := aead.Open(nil, brut[:aead.NonceSize()], brut[aead.NonceSize():], nil)
	if err != nil {
		return errors.New("message altéré")
	}
	return json.Unmarshal(clair, v)
}

var reCle = regexp.MustCompile(`^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/=]+( [A-Za-z0-9@._-]+)?$`)

// ligneCle : même règle que install.sh (ligne_cle_pc) ; « restrict » depuis OpenSSH 7.2
func ligneCle(agent, cle string, versionSSH string) string {
	ouvertures := ""
	for _, p := range PortsEcran {
		ouvertures += fmt.Sprintf(`permitopen="127.0.0.1:%d",`, p)
	}
	restrict := true
	if m := regexp.MustCompile(`OpenSSH_(\d+)\.(\d+)`).FindStringSubmatch(versionSSH); m != nil {
		maj, _ := strconv.Atoi(m[1])
		min, _ := strconv.Atoi(m[2])
		restrict = maj > 7 || (maj == 7 && min >= 2)
	}
	if restrict {
		return fmt.Sprintf(`restrict,port-forwarding,%scommand="%s ssh" %s`, ouvertures, agent, cle)
	}
	return fmt.Sprintf(`no-pty,no-agent-forwarding,no-X11-forwarding,%scommand="%s ssh" %s`, ouvertures, agent, cle)
}

func autoriserCle(cle string) error {
	if !reCle.MatchString(cle) {
		return errors.New("clé du PC invalide")
	}
	agent, err := os.Executable()
	if err != nil {
		return err
	}
	version, _ := exec.Command("ssh", "-V").CombinedOutput()
	home, _ := os.UserHomeDir()
	fichier := filepath.Join(home, ".ssh", "authorized_keys")
	if err := os.MkdirAll(filepath.Dir(fichier), 0o700); err != nil {
		return err
	}
	ancien, _ := os.ReadFile(fichier)
	b64 := strings.Fields(cle)[1]
	lignes := []string{}
	for _, l := range strings.Split(strings.TrimRight(string(ancien), "\n"), "\n") {
		if l != "" && !strings.Contains(l, b64) {
			lignes = append(lignes, l)
		}
	}
	lignes = append(lignes, ligneCle(agent, cle, string(version)))
	tmp := fichier + ".edgeslab"
	if err := os.WriteFile(tmp, []byte(strings.Join(lignes, "\n")+"\n"), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, fichier)
}

func cleHoteSSH() string {
	for _, f := range []string{"/etc/ssh/ssh_host_ed25519_key.pub", "/etc/ssh/ssh_host_ecdsa_key.pub", "/etc/ssh/ssh_host_rsa_key.pub"} {
		if b, err := os.ReadFile(f); err == nil {
			ch := strings.Fields(string(b))
			if len(ch) >= 2 {
				return ch[0] + " " + ch[1]
			}
		}
	}
	return ""
}

type messageAppairage map[string]any

func lire(r *bufio.Reader) (messageAppairage, error) {
	l, err := r.ReadString('\n')
	if err != nil {
		return nil, err
	}
	var m messageAppairage
	return m, json.Unmarshal([]byte(l), &m)
}

func ecrire(c net.Conn, m messageAppairage) {
	b, _ := json.Marshal(m)
	_, _ = c.Write(append(b, '\n'))
}

// echangeAppairage : une connexion du PC. Renvoie true si l'appairage a réussi, une erreur si le
// code était faux (l'appairage s'arrête alors), et (false, nil) pour une simple présentation.
func echangeAppairage(c net.Conn, code string, presentation messageAppairage, autoriser func(string) error) (bool, error) {
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(30 * time.Second))
	r := bufio.NewReader(c)
	m, err := lire(r)
	if err != nil {
		return false, nil
	}
	if m["type"] == "bonjour" {
		ecrire(c, presentation)
		return false, nil
	}
	a, _ := hex.DecodeString(fmt.Sprint(m["a"]))
	if m["type"] != "pake" || len(a) == 0 {
		return false, nil
	}
	s := gospake2.SPAKE2Symmetric(gospake2.NewPassword(code), gospake2.NewIdentityS(IdentitePAKE))
	ecrire(c, messageAppairage{"b": hex.EncodeToString(s.Start())})
	cle, err := s.Finish(a)
	if err != nil {
		return false, errors.New("échange invalide")
	}
	m, err = lire(r)
	if err != nil {
		return false, errors.New("le PC a coupé l'échange")
	}
	preuve, _ := hex.DecodeString(fmt.Sprint(m["preuve"]))
	if !hmac.Equal(preuve, sousCle(cle, "preuve-pc")) {
		ecrire(c, messageAppairage{"erreur": "code incorrect"})
		return false, errors.New("code incorrect")
	}
	utilisateur := os.Getenv("USER")
	if utilisateur == "" {
		utilisateur = os.Getenv("LOGNAME")
	}
	donnees, _ := sceller(cle, messageAppairage{"utilisateur": utilisateur, "cle_hote": cleHoteSSH(), "port": 22,
		"nom": presentation["nom"]})
	ecrire(c, messageAppairage{"preuve": hex.EncodeToString(sousCle(cle, "preuve-edge")), "donnees": donnees})
	m, err = lire(r)
	if err != nil {
		return false, errors.New("le PC a coupé l'échange")
	}
	var pc struct {
		Cle string `json:"cle_pc"`
	}
	if err := ouvrir(cle, fmt.Sprint(m["donnees"]), &pc); err != nil {
		return false, err
	}
	if err := autoriser(pc.Cle); err != nil {
		ecrire(c, messageAppairage{"erreur": err.Error()})
		return false, err
	}
	ecrire(c, messageAppairage{"ok": true})
	return true, nil
}

func Appairer(c *Config) int {
	code := nouveauCode()
	l, err := net.Listen("tcp", fmt.Sprintf(":%d", PortAppairage))
	if err != nil {
		fmt.Fprintf(os.Stderr, "Port d'appairage %d indisponible : %v\n", PortAppairage, err)
		return 1
	}
	defer l.Close()
	nom, _ := os.Hostname()
	m := DetecterMateriel(c)
	presentation := messageAppairage{"edgeslab": true, "nom": nom, "carte": m.Modele, "processeur": m.Processeur,
		"ram_totale": m.RamTotale, "architecture": m.Architecture, "version": Version}
	fmt.Printf("\n  Code d'appairage :  %s\n\n  Dans EdgesLab : Appareils > Ajouter, choisissez « %s », puis tapez ce code.\n  Valable 10 minutes, un seul essai.\n\n", code, nom)
	fin := time.Now().Add(DureeAppairage)
	for time.Now().Before(fin) {
		_ = l.(*net.TCPListener).SetDeadline(fin)
		conn, err := l.Accept()
		if err != nil {
			break
		}
		ok, err := echangeAppairage(conn, code, presentation, autoriserCle)
		if ok {
			fmt.Println("  Appairé avec le PC. La suite se fait dans EdgesLab.")
			return 0
		}
		if err != nil {
			fmt.Printf("  Appairage refusé (%v). Relancez : %s appairer\n", err, os.Args[0])
			return 1
		}
	}
	fmt.Printf("  Code expiré. Relancez : %s appairer\n", os.Args[0])
	return 1
}
