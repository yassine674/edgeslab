package main

// Tailscale sur l'appareil, détecté seulement : l'agent ne l'installe ni ne le lance (Tailscale consomme de la mémoire,
// c'est une option du script d'installation : --tailscale). Si l'appareil est dans un tailnet, l'agent annonce son adresse
// (100.x) : le PC peut alors la proposer comme route (SSH par le tailnet, sans adresse publique).

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os/exec"
	"strings"
	"sync"
	"time"
)

type InfoTailscale struct {
	IP       string `json:"ip,omitempty"`
	Nom      string `json:"nom,omitempty"` // nom MagicDNS (ex. jetson.tail1234.ts.net)
	Installe bool   `json:"installe"`      // le programme est sur l'appareil (il peut être éteint)
	Actif    bool   `json:"actif"`         // le service tourne et l'appareil a une adresse dans le tailnet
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
	cacheTS.Installe = true
	ctx, annuler := context.WithTimeout(context.Background(), 4*time.Second)
	defer annuler()
	sortie, err := exec.CommandContext(ctx, bin, "ip", "-4").Output()
	if err != nil {
		return cacheTS
	}
	cacheTS.IP = ipTailscale(string(sortie))
	cacheTS.Actif = cacheTS.IP != ""
	if cacheTS.IP != "" {
		if brut, err := exec.CommandContext(ctx, bin, "status", "--json").Output(); err == nil {
			cacheTS.Nom = nomTailscale(brut)
		}
	}
	return cacheTS
}

// Tailscale occupe de la mémoire tant que son service tourne : EdgesLab l'installe mais le laisse ÉTEINT, et le
// PC le démarre quand une route en a besoin, puis l'arrête quand on passe à une autre route. Les deux commandes
// n'agissent que sur le service « tailscaled » (règle sudo écrite à l'installation, voir install.sh).

func commandeService(action string) error {
	ctx, annuler := context.WithTimeout(context.Background(), 30*time.Second)
	defer annuler()
	sortie, err := exec.CommandContext(ctx, "sudo", "-n", "systemctl", action, "tailscaled").CombinedOutput()
	if err != nil {
		return fmt.Errorf("%v : %s", err, strings.TrimSpace(string(sortie)))
	}
	return nil
}

func invalideCacheTailscale() {
	cacheTSMtx.Lock()
	cacheTSAt = time.Time{}
	cacheTSMtx.Unlock()
}

// DemarrerTailscale lance le service et attend l'adresse du tailnet (jusqu'à 25 s).
func DemarrerTailscale() map[string]any {
	if _, err := exec.LookPath("tailscale"); err != nil {
		return map[string]any{"ok": false, "erreur": "Tailscale n'est pas installé sur cet appareil"}
	}
	if err := commandeService("start"); err != nil {
		return map[string]any{"ok": false, "erreur": "démarrage impossible (règle sudo manquante ?) : " + err.Error()}
	}
	for i := 0; i < 25; i++ {
		invalideCacheTailscale()
		if info := DetecterTailscale(); info.Actif {
			return map[string]any{"ok": true, "ip": info.IP, "nom": info.Nom}
		}
		time.Sleep(time.Second)
	}
	return map[string]any{"ok": false, "erreur": "le service tourne mais l'appareil n'a pas d'adresse dans le tailnet (déconnecté ? clé expirée ?)"}
}

// ArreterTailscale éteint le service pour rendre sa mémoire.
func ArreterTailscale() map[string]any {
	if err := commandeService("stop"); err != nil {
		return map[string]any{"ok": false, "erreur": "arrêt impossible : " + err.Error()}
	}
	invalideCacheTailscale()
	return map[string]any{"ok": true}
}
