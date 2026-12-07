package main

// Radar de l'appareil : il balaie SES réseaux locaux et dit ce qu'il y voit. Le PC le demande à chaque appareil déjà
// joint, pour trouver les appareils branchés derrière eux (une Pi en RJ45 sur une Jetson, un autre Wi-Fi...), puis les
// atteint à travers eux (route « via », voir routes.py).
//
// Rien n'est modifié sur le réseau : on tente seulement d'ouvrir une connexion TCP (sans rien envoyer), sauf sur le port
// d'appairage d'EdgesLab (47120) où l'on demande « qui es-tu ? ». Un appareil est vu s'il accepte la connexion, s'il la
// refuse (il répond donc), ou si le noyau a appris son adresse MAC en essayant de le joindre (table ARP) : un
// téléphone ou un téléviseur qui ignore tout port est ainsi vu quand même.
//   simple   : ports 47120 (appairage) et 22 (SSH)
//   profond  : en plus quelques ports courants, pour reconnaître le type d'appareil

import (
	"bufio"
	"encoding/json"
	"errors"
	"net"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

const portAppairage = 47120

var (
	portsSimples         = []int{portAppairage, 22}
	portsProfonds        = []int{portAppairage, 22, 80, 443, 445, 5900, 8080, 8000, 53, 1883}
	interfacesVirtuelles = []string{"lo", "docker", "br-", "veth", "virbr", "tailscale", "wg", "tun", "zt"}
)

const (
	maxReseaux = 4 // /24 balayés au plus (une carte a rarement plus de quelques réseaux)
	delaiPort  = 450 * time.Millisecond
)

type HoteRadar struct {
	Adresse   string         `json:"adresse"`
	MAC       string         `json:"mac,omitempty"`
	Interface string         `json:"interface,omitempty"`
	Ports     []int          `json:"ports"`
	EdgesLab  map[string]any `json:"edgeslab,omitempty"` // présentation d'un appareil qui attend d'être appairé
}

// reseauxLocaux : les /24 (ou plus petits) des interfaces réelles privées, et les adresses propres de l'appareil.
func reseauxLocaux() (map[string]string, map[string]bool) {
	hotes, propres := map[string]string{}, map[string]bool{}
	ifs, _ := net.Interfaces()
	nb := 0
	for _, itf := range ifs {
		virtuelle := false
		for _, p := range interfacesVirtuelles {
			if strings.HasPrefix(itf.Name, p) {
				virtuelle = true
			}
		}
		if virtuelle || itf.Flags&net.FlagUp == 0 {
			continue
		}
		adrs, _ := itf.Addrs()
		for _, a := range adrs {
			ipn, ok := a.(*net.IPNet)
			if !ok || ipn.IP.To4() == nil || !ipn.IP.IsPrivate() {
				continue
			}
			propres[ipn.IP.String()] = true
			if nb >= maxReseaux {
				continue
			}
			nb++
			ones, bits := ipn.Mask.Size()
			if ones < 24 {
				ones = 24
			}
			reseau := &net.IPNet{IP: ipn.IP.Mask(net.CIDRMask(ones, bits)), Mask: net.CIDRMask(ones, bits)}
			debut := reseau.IP.To4()
			for i := uint32(1); i < 1<<(bits-ones)-1; i++ {
				ip := net.IPv4(debut[0], debut[1], debut[2], debut[3]).To4()
				v := uint32(ip[0])<<24 | uint32(ip[1])<<16 | uint32(ip[2])<<8 | uint32(ip[3])
				v += i
				h := net.IPv4(byte(v>>24), byte(v>>16), byte(v>>8), byte(v)).String()
				hotes[h] = itf.Name
			}
		}
	}
	for ip := range propres {
		delete(hotes, ip) // l'appareil ne se balaie pas lui-même
	}
	return hotes, propres
}

// vivant : la connexion a abouti ou a été refusée (quelqu'un a répondu)
func essayerPort(ip string, port int) (ouvert, vivant bool) {
	c, err := net.DialTimeout("tcp", net.JoinHostPort(ip, itoa(port)), delaiPort)
	if err == nil {
		_ = c.Close()
		return true, true
	}
	return false, errors.Is(err, syscall.ECONNREFUSED)
}

func itoa(n int) string { return strconv.Itoa(n) }

// presentationAppairage : « qui es-tu ? » sur le port d'appairage ; nil si ce n'est pas un appareil EdgesLab en attente
func presentationAppairage(ip string) map[string]any {
	c, err := net.DialTimeout("tcp", net.JoinHostPort(ip, itoa(portAppairage)), time.Second)
	if err != nil {
		return nil
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(3 * time.Second))
	if _, err := c.Write([]byte(`{"type":"bonjour"}` + "\n")); err != nil {
		return nil
	}
	ligne, err := bufio.NewReader(c).ReadBytes('\n')
	if err != nil {
		return nil
	}
	var r map[string]any
	if json.Unmarshal(ligne, &r) != nil || r["edgeslab"] != true {
		return nil
	}
	return r
}

// macsARP : adresse -> MAC pour chaque entrée complète de la table ARP du noyau
func macsARP() map[string]string {
	r := map[string]string{}
	for _, l := range strings.Split(lireFichier("/proc/net/arp"), "\n")[1:] {
		c := strings.Fields(l)
		if len(c) >= 6 && c[2] != "0x0" && c[3] != "00:00:00:00:00:00" {
			r[c[0]] = c[3]
		}
	}
	return r
}

// Balayer renvoie les hôtes vus sur les réseaux locaux de l'appareil, sans lui-même.
func Balayer(profond bool) []HoteRadar {
	cibles, _ := reseauxLocaux()
	ports := portsSimples
	if profond {
		ports = portsProfonds
	}
	var (
		mu     sync.Mutex
		vus    = map[string]*HoteRadar{}
		wg     sync.WaitGroup
		verrou = make(chan struct{}, 200)
	)
	for ip, itf := range cibles {
		wg.Add(1)
		verrou <- struct{}{}
		go func(ip, itf string) {
			defer wg.Done()
			defer func() { <-verrou }()
			h := &HoteRadar{Adresse: ip, Interface: itf, Ports: []int{}}
			vivant := false
			var m sync.Mutex
			var pw sync.WaitGroup
			for _, p := range ports {
				pw.Add(1)
				go func(p int) {
					defer pw.Done()
					ouvert, v := essayerPort(ip, p)
					m.Lock()
					defer m.Unlock()
					if ouvert {
						h.Ports = append(h.Ports, p)
					}
					vivant = vivant || v
				}(p)
			}
			pw.Wait()
			if !vivant {
				return
			}
			sort.Ints(h.Ports)
			mu.Lock()
			vus[ip] = h
			mu.Unlock()
		}(ip, itf)
	}
	wg.Wait()
	// les appareils qui ignorent tous les ports sont quand même dans la table ARP : le noyau a cherché leur adresse
	macs := macsARP()
	for ip, mac := range macs {
		if itf, ok := cibles[ip]; ok {
			if vus[ip] == nil {
				vus[ip] = &HoteRadar{Adresse: ip, Interface: itf, Ports: []int{}}
			}
			vus[ip].MAC = mac
		}
	}
	liste := make([]HoteRadar, 0, len(vus))
	for _, h := range vus {
		for _, p := range h.Ports {
			if p == portAppairage {
				h.EdgesLab = presentationAppairage(h.Adresse)
			}
		}
		liste = append(liste, *h)
	}
	sort.Slice(liste, func(i, j int) bool { return liste[i].Adresse < liste[j].Adresse })
	return liste
}
