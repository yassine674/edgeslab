package main

// Copie locale des discussions menées sur cet edge. Elle vit sur l'appareil (un fichier JSON par discussion, dans
// <dossier de l'agent>/discussions) : l'interface de l'edge peut donc les montrer même quand le PC est éteint.
// Les discussions faites depuis EdgesLab y sont recopiées au passage (le PC envoie l'historique avec chaque requête) ;
// celles faites depuis l'interface de l'edge y sont écrites directement.

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type MessageDisc struct {
	Role    string  `json:"role"`
	Contenu string  `json:"contenu"`
	T       float64 `json:"t"`
}

type Discussion struct {
	ID       string        `json:"id"`
	Titre    string        `json:"titre"`
	Modele   string        `json:"modele,omitempty"`
	Source   string        `json:"source"` // "pc" : menée depuis EdgesLab ; "edge" : depuis l'interface de l'edge
	Cree     float64       `json:"cree"`
	Maj      float64       `json:"maj"`
	Messages []MessageDisc `json:"messages"`
}

type ResumeDisc struct {
	ID       string  `json:"id"`
	Titre    string  `json:"titre"`
	Modele   string  `json:"modele,omitempty"`
	Source   string  `json:"source"`
	Maj      float64 `json:"maj"`
	Messages int     `json:"messages"`
}

var reIDDisc = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

const maxDiscussions = 500

type StockDiscussions struct {
	dossier string
	mu      sync.Mutex
}

func NouveauStockDiscussions(c *Config) *StockDiscussions {
	return &StockDiscussions{dossier: filepath.Join(c.Dossier, "discussions")}
}

func (s *StockDiscussions) chemin(id string) (string, error) {
	if !reIDDisc.MatchString(id) {
		return "", errors.New("identifiant de discussion invalide")
	}
	return filepath.Join(s.dossier, id+".json"), nil
}

func (s *StockDiscussions) Lire(id string) (*Discussion, error) {
	p, err := s.chemin(id)
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lire(p)
}

func (s *StockDiscussions) lire(p string) (*Discussion, error) {
	brut, err := os.ReadFile(p)
	if err != nil {
		return nil, err
	}
	var d Discussion
	if err := json.Unmarshal(brut, &d); err != nil {
		return nil, err
	}
	return &d, nil
}

func (s *StockDiscussions) Ecrire(d *Discussion) error {
	p, err := s.chemin(d.ID)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(s.dossier, 0o700); err != nil {
		return err
	}
	brut, _ := json.Marshal(d)
	tmp := p + ".part"
	if err := os.WriteFile(tmp, brut, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, p); err != nil {
		return err
	}
	s.elaguer()
	return nil
}

// elaguer garde les maxDiscussions plus récentes (appelé avec le verrou pris)
func (s *StockDiscussions) elaguer() {
	liste := s.lister()
	for i := maxDiscussions; i < len(liste); i++ {
		_ = os.Remove(filepath.Join(s.dossier, liste[i].ID+".json"))
	}
}

func (s *StockDiscussions) Supprimer(id string) error {
	p, err := s.chemin(id)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return os.Remove(p)
}

func (s *StockDiscussions) Lister() []ResumeDisc {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lister()
}

func (s *StockDiscussions) lister() []ResumeDisc {
	fichiers, _ := filepath.Glob(filepath.Join(s.dossier, "*.json"))
	liste := []ResumeDisc{}
	for _, f := range fichiers {
		d, err := s.lire(f)
		if err != nil || d.ID == "" {
			continue
		}
		liste = append(liste, ResumeDisc{ID: d.ID, Titre: d.Titre, Modele: d.Modele, Source: d.Source, Maj: d.Maj, Messages: len(d.Messages)})
	}
	sort.Slice(liste, func(i, j int) bool { return liste[i].Maj > liste[j].Maj })
	return liste
}

func maintenant() float64 { return float64(time.Now().UnixMilli()) / 1000 }

// titreDe : première ligne du premier message, tronquée
func titreDe(contenu string) string {
	l := strings.TrimSpace(strings.SplitN(strings.TrimSpace(contenu), "\n", 2)[0])
	if r := []rune(l); len(r) > 60 {
		l = string(r[:60])
	}
	return l
}

// texteDuMessage : le texte d'un message de chat (une chaîne, ou une liste de parties dont on garde le texte)
func texteDuMessage(contenu any) string {
	switch v := contenu.(type) {
	case string:
		return v
	case []any:
		var b strings.Builder
		for _, p := range v {
			if m, ok := p.(map[string]any); ok {
				if t, _ := m["text"].(string); t != "" {
					b.WriteString(t)
				}
			}
		}
		return b.String()
	}
	return ""
}

// EnregistrerEchange recopie l'historique envoyé par le PC (messages de la requête) et la réponse obtenue.
func (s *StockDiscussions) EnregistrerEchange(id, titre, modele, source string, messages []any, reponse string) error {
	if !reIDDisc.MatchString(id) {
		return errors.New("identifiant de discussion invalide")
	}
	d, err := s.Lire(id)
	if err != nil {
		d = &Discussion{ID: id, Source: source, Cree: maintenant()}
	}
	if titre != "" {
		d.Titre = titre
	}
	if modele != "" {
		d.Modele = modele
	}
	d.Maj = maintenant()
	anciens := d.Messages
	d.Messages = nil
	for i, m := range messages {
		mm, _ := m.(map[string]any)
		role, _ := mm["role"].(string)
		if role != "user" && role != "assistant" {
			continue
		}
		msg := MessageDisc{Role: role, Contenu: texteDuMessage(mm["content"]), T: d.Maj}
		if i < len(anciens) && anciens[i].Role == role && anciens[i].Contenu == msg.Contenu {
			msg.T = anciens[i].T // message déjà connu : on garde son heure
		}
		d.Messages = append(d.Messages, msg)
	}
	if reponse != "" {
		d.Messages = append(d.Messages, MessageDisc{Role: "assistant", Contenu: reponse, T: d.Maj})
	}
	if d.Titre == "" && len(d.Messages) > 0 {
		d.Titre = titreDe(d.Messages[0].Contenu)
	}
	return s.Ecrire(d)
}
