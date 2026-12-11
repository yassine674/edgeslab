package main

// Téléchargements de modèles tenus par le service de l'agent : lancés par le PC (action « telechargement »), ils
// continuent si le PC se déconnecte, change de route ou s'éteint, et se reprennent seuls après une coupure réseau.
// Le PC suit l'avancement avec « telechargement.etat » ; si l'agent redémarre, l'état est perdu mais le fichier
// .partiel reste : le PC relance et le téléchargement repart de là.

import (
	"errors"
	"fmt"
	"sync"
	"time"
)

type Telechargement struct {
	Etat   string  `json:"etat"` // en_cours, fini, erreur
	Fait   int64   `json:"fait"`
	Total  int64   `json:"total"`
	Debit  float64 `json:"debit"` // octets par seconde, sur les dernières secondes
	Erreur string  `json:"erreur,omitempty"`
	Essais int     `json:"essais"`
	repere time.Time
	base   int64
}

var telechargements = struct {
	sync.Mutex
	liste map[string]*Telechargement
}{liste: map[string]*Telechargement{}}

const essaisMax = 40

func (a *Agent) lancerTelechargement(p map[string]any) (map[string]any, error) {
	relatif, _ := p["chemin"].(string)
	adresse, _ := p["url"].(string)
	jeton, _ := p["jeton"].(string)
	taille := int64(0)
	if v, ok := p["taille"].(float64); ok {
		taille = int64(v)
	}
	if relatif == "" || adresse == "" || taille <= 0 {
		return nil, errors.New("usage : chemin, taille, url")
	}
	telechargements.Lock()
	defer telechargements.Unlock()
	if t := telechargements.liste[relatif]; t != nil && t.Etat == "en_cours" {
		return vueTelechargement(t), nil
	}
	t := &Telechargement{Etat: "en_cours", Total: taille, repere: time.Now()}
	telechargements.liste[relatif] = t
	go a.telecharger(relatif, adresse, jeton, t)
	return vueTelechargement(t), nil
}

func (a *Agent) telecharger(relatif, adresse, jeton string, t *Telechargement) {
	suivi := func(n int64) {
		telechargements.Lock()
		t.Fait = n
		if d := time.Since(t.repere).Seconds(); d >= 3 {
			t.Debit = float64(n-t.base) / d
			t.repere, t.base = time.Now(), n
		}
		telechargements.Unlock()
	}
	var err error
	depart := t.Fait
	for essai := 1; essai <= essaisMax; essai++ {
		telechargements.Lock()
		t.Essais = essai
		t.repere, t.base = time.Now(), t.Fait
		telechargements.Unlock()
		err = telechargerFichier(a.c, relatif, t.Total, adresse, jeton, suivi)
		var def erreurDefinitive
		// premier essai sans un octet reçu : l'appareil n'a sans doute pas Internet, le PC envoie le fichier à la place
		if err == nil || errors.As(err, &def) || (essai == 1 && t.Fait <= depart) {
			break
		}
		attente := time.Duration(min(30, 2*essai)) * time.Second
		telechargements.Lock()
		t.Erreur, t.Debit = fmt.Sprintf("%v (nouvel essai dans %d s)", err, int(attente.Seconds())), 0
		telechargements.Unlock()
		time.Sleep(attente)
	}
	telechargements.Lock()
	defer telechargements.Unlock()
	if err != nil {
		t.Etat, t.Erreur, t.Debit = "erreur", err.Error(), 0
		return
	}
	t.Etat, t.Erreur, t.Fait, t.Debit = "fini", "", t.Total, 0
	go a.envoyer(map[string]any{"type": "modeles", "modeles": a.modelesLocaux()})
}

func (a *Agent) etatTelechargement(p map[string]any) (map[string]any, error) {
	relatif, _ := p["chemin"].(string)
	telechargements.Lock()
	defer telechargements.Unlock()
	if t := telechargements.liste[relatif]; t != nil {
		return vueTelechargement(t), nil
	}
	return map[string]any{"etat": "absent"}, nil
}

func vueTelechargement(t *Telechargement) map[string]any {
	return map[string]any{"etat": t.Etat, "fait": t.Fait, "total": t.Total, "debit": t.Debit, "erreur": t.Erreur, "essais": t.Essais}
}
