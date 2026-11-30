package main

// Sécurité de la liaison avec le PC.
//
// Le PC a son propre certificat TLS, signé par personne. L'agent ne fait donc pas confiance
// à une autorité : il retient l'EMPREINTE de la clé publique du PC (sha256, comme
// curl --pinnedpubkey ou les empreintes SSH) et refuse tout serveur qui n'a pas exactement
// celle-là. Un faux PC sur le réseau ne peut ni lire les échanges, ni recevoir la clé de
// l'appareil : la vérification a lieu avant que l'agent n'envoie quoi que ce soit.

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const prefixeEmpreinte = "sha256//"

func empreinteCle(spki []byte) string {
	h := sha256.Sum256(spki)
	return prefixeEmpreinte + base64.StdEncoding.EncodeToString(h[:])
}

// EmpreinteCourte : version lisible à comparer à l'œil avec celle affichée dans EdgesLab.
func EmpreinteCourte(e string) string {
	b, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(e, prefixeEmpreinte))
	if err != nil || len(b) < 8 {
		return "?"
	}
	h := strings.ToUpper(hex.EncodeToString(b[:8]))
	return h[0:4] + "-" + h[4:8] + "-" + h[8:12] + "-" + h[12:16]
}

// une adresse en clair (http) n'est acceptée que vers l'appareil lui-même (essais sur le PC)
func adresseLocale(base string) bool {
	u, err := url.Parse(base)
	if err != nil {
		return false
	}
	h := u.Hostname()
	ip := net.ParseIP(h)
	return h == "localhost" || (ip != nil && ip.IsLoopback())
}

func configTLS(empreinte string) *tls.Config {
	return &tls.Config{
		// pas d'autorité de certification : la vérification est faite juste en dessous, par l'empreinte
		InsecureSkipVerify: true,
		MinVersion:         tls.VersionTLS12,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if empreinte == "" {
				return errors.New("empreinte du PC inconnue : relancez l'installateur (« Changer l'adresse du PC »)")
			}
			if len(cs.PeerCertificates) == 0 || empreinteCle(cs.PeerCertificates[0].RawSubjectPublicKeyInfo) != empreinte {
				return errors.New("ce n'est pas le PC attendu (empreinte différente) : connexion refusée")
			}
			return nil
		},
	}
}

var (
	clientsVerrou sync.Mutex
	clients       = map[string]*http.Client{}
)

// ClientPC : client HTTP (et WebSocket) qui ne parle qu'au PC enregistré.
func (c *Config) ClientPC() (*http.Client, error) {
	u, err := url.Parse(c.PC)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") {
		return nil, errors.New("adresse du PC invalide : " + c.PC)
	}
	if u.Scheme == "http" && !adresseLocale(c.PC) {
		return nil, errors.New("liaison en clair refusée (http) : l'adresse du PC doit commencer par https://")
	}
	cle := c.PC + "|" + c.Empreinte
	clientsVerrou.Lock()
	defer clientsVerrou.Unlock()
	if cl, ok := clients[cle]; ok {
		return cl, nil
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.TLSClientConfig = configTLS(c.Empreinte)
	cl := &http.Client{Transport: tr}
	clients[cle] = cl
	return cl, nil
}

// LireEmpreinte se connecte au PC sans rien envoyer et renvoie l'empreinte de son certificat
// (à l'installation, pour la montrer et la faire comparer avec celle affichée dans EdgesLab).
func LireEmpreinte(base string) (string, error) {
	u, err := url.Parse(base)
	if err != nil || u.Hostname() == "" {
		return "", errors.New("adresse invalide")
	}
	hote := u.Host
	if u.Port() == "" {
		hote = net.JoinHostPort(u.Hostname(), "8485")
	}
	conn, err := tls.DialWithDialer(&net.Dialer{Timeout: 5 * time.Second}, "tcp", hote, &tls.Config{InsecureSkipVerify: true})
	if err != nil {
		return "", err
	}
	defer conn.Close()
	certs := conn.ConnectionState().PeerCertificates
	if len(certs) == 0 {
		return "", errors.New("le serveur n'a pas présenté de certificat")
	}
	return empreinteCle(certs[0].RawSubjectPublicKeyInfo), nil
}
