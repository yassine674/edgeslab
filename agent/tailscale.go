package main

// Tailscale sur l'appareil, détecté seulement : l'agent ne l'installe ni ne le lance (Tailscale consomme de la mémoire,
// c'est une option du script d'installation : --tailscale). Si l'appareil est dans un tailnet, l'agent annonce son adresse
// (100.x) : le PC peut alors la proposer comme route (SSH par le tailnet, sans adresse publique).

import (
	"context"
	"encoding/json"
	"net"
	"os/exec"
	"strings"
	"sync"
	"time"
)

type InfoTailscale struct {
	IP  string `json:"ip,omitempty"`
	Nom string `json:"nom,omitempty"` // nom MagicDNS (ex. jetson.tail1234.ts.net)
}

var (
	cacheTS    InfoTailscale
	cacheTSAt  time.Time
	cacheTSMtx sync.Mutex
)

// ipTailscale : la première adresse IPv4 de la plage Tailscale (100.64.0.0/10) trouvée dans la sortie de « tailscale ip -4 »
func ipTailscale(sortie string) string {
	_, plage, _ := net.ParseCIDR("100.64.0.0/10")
	for _, l := range strings.Fields(sortie) {
		if ip := net.ParseIP(l); ip != nil && ip.To4() != nil && plage.Contains(ip) {
			return ip.String()
		}
	}
	return ""
}

// nomTailscale : nom MagicDNS lu dans « tailscale status --json » (champ Self.DNSName, point final retiré)
func nomTailscale(brut []byte) string {
	var s struct {
		Self struct{ DNSName string }
	}
	if json.Unmarshal(brut, &s) != nil {
		return ""
	}
	return strings.TrimSuffix(s.Self.DNSName, ".")
}

// DetecterTailscale renvoie l'adresse de l'appareil dans le tailnet (vide si Tailscale est absent ou déconnecté)
func DetecterTailscale() InfoTailscale {
	cacheTSMtx.Lock()
	defer cacheTSMtx.Unlock()
	if time.Since(cacheTSAt) < 20*time.Second {
		return cacheTS
	}
	cacheTSAt = time.Now()
	cacheTS = InfoTailscale{}
	bin, err := exec.LookPath("tailscale")
	if err != nil {
		return cacheTS
	}
	ctx, annuler := context.WithTimeout(context.Background(), 4*time.Second)
	defer annuler()
	sortie, err := exec.CommandContext(ctx, bin, "ip", "-4").Output()
	if err != nil {
		return cacheTS
	}
	cacheTS.IP = ipTailscale(string(sortie))
	if cacheTS.IP != "" {
		if brut, err := exec.CommandContext(ctx, bin, "status", "--json").Output(); err == nil {
			cacheTS.Nom = nomTailscale(brut)
		}
	}
	return cacheTS
}
