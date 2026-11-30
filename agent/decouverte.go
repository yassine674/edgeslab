package main

// trouver le PC EdgesLab sur le réseau local, sans connaître son adresse : l'agent envoie
// "EDGESLAB?" en diffusion UDP (port 8484) et chaque PC EdgesLab répond avec son adresse.
// Cette réponse n'est qu'une indication : n'importe qui pourrait l'imiter, c'est pourquoi
// l'agent vérifie ensuite l'empreinte du PC en TLS avant de lui envoyer quoi que ce soit.
// Sert à l'installation (pas d'adresse à taper) et quand l'appareil change de réseau
// (l'agent retrouve le PC tout seul). La diffusion ne traverse pas un routeur ni un
// téléphone qui partage sa connexion : dans ce cas, on donne l'adresse à la main.

import (
	"encoding/json"
	"net"
	"strings"
	"time"
)

const PortDecouverte = 8484

type PCTrouve struct {
	URL       string `json:"url"`
	Empreinte string `json:"empreinte"` // version courte, pour information : la vraie vérification est faite en TLS
	Nom       string `json:"nom"`
	Version   string `json:"version"`
}

func adressesDiffusion() []net.IP {
	r := []net.IP{net.IPv4bcast}
	ifaces, _ := net.Interfaces()
	for _, i := range ifaces {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 || i.Flags&net.FlagBroadcast == 0 {
			continue
		}
		adresses, _ := i.Addrs()
		for _, a := range adresses {
			reseau, ok := a.(*net.IPNet)
			if !ok || reseau.IP.To4() == nil {
				continue
			}
			ip := reseau.IP.To4()
			masque := net.IP(reseau.Mask).To4()
			if masque == nil {
				continue
			}
			b := make(net.IP, 4)
			for k := 0; k < 4; k++ {
				b[k] = ip[k] | ^masque[k]
			}
			r = append(r, b)
		}
	}
	return r
}

// memePC : la nouvelle adresse mène-t-elle au PC dont on a retenu l'empreinte ?
func memePC(url, empreinte string) bool {
	e, err := LireEmpreinte(url)
	return err == nil && empreinte != "" && e == empreinte
}

func pontDocker(url string) bool {
	u := strings.TrimPrefix(strings.TrimPrefix(url, "https://"), "http://")
	if i := strings.IndexByte(u, ':'); i >= 0 {
		u = u[:i]
	}
	ip := net.ParseIP(u)
	_, reseau, _ := net.ParseCIDR("172.16.0.0/12")
	return ip != nil && reseau.Contains(ip)
}

// ChercherPC diffuse la question et rassemble les réponses pendant `duree`.
func ChercherPC(duree time.Duration) []PCTrouve {
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{})
	if err != nil {
		return nil
	}
	defer conn.Close()
	for _, b := range adressesDiffusion() {
		_, _ = conn.WriteToUDP([]byte("EDGESLAB?"), &net.UDPAddr{IP: b, Port: PortDecouverte})
	}
	// un PC répond une fois par carte réseau (Wi-Fi, ponts Docker...) : on garde une réponse
	// par PC, de préférence son adresse du réseau local plutôt qu'un pont Docker (172.16/12)
	vus := map[string]int{}
	var trouves []PCTrouve
	_ = conn.SetReadDeadline(time.Now().Add(duree))
	tampon := make([]byte, 2048)
	for {
		n, _, err := conn.ReadFromUDP(tampon)
		if err != nil {
			break
		}
		var p PCTrouve
		if json.Unmarshal(tampon[:n], &p) != nil || p.URL == "" {
			continue
		}
		cle := p.Nom
		if cle == "" {
			cle = p.URL
		}
		if i, ok := vus[cle]; ok {
			if pontDocker(trouves[i].URL) && !pontDocker(p.URL) {
				trouves[i] = p
			}
			continue
		}
		vus[cle] = len(trouves)
		trouves = append(trouves, p)
	}
	return trouves
}
