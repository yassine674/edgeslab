// Couches d'un modèle en mémoire : pour un modèle lu sur le disque (plus gros que la RAM), Linux charge les poids
// au fil du calcul. En croisant la position de chaque couche dans le fichier GGUF avec les pages présentes en
// mémoire (mincore), on voit quelles couches sont en mémoire et lesquelles viennent d'être lues : la « fenêtre »
// qui glisse sur les couches pendant une réponse.
package main

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// plage d'octets d'une couche dans un fichier
type plage struct {
	fichier    string
	debut, fin int64
}

var reBloc = regexp.MustCompile(`^blk\.(\d+)\.`)

// tenseursGGUF : nom et position (absolue dans le fichier) de chaque tenseur, et la taille du fichier
func tenseursGGUF(chemin string) (noms []string, positions []int64, taille int64, err error) {
	f, err := os.Open(chemin)
	if err != nil {
		return nil, nil, 0, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, nil, 0, err
	}
	r := bufio.NewReaderSize(f, 1<<16)
	lus := int64(0)
	lire := func(v any) error {
		e := binary.Read(r, binary.LittleEndian, v)
		lus += int64(binary.Size(v))
		return e
	}
	chaine := func() (string, error) {
		var n uint64
		if e := lire(&n); e != nil {
			return "", e
		}
		if n > 1<<20 {
			return "", errors.New("chaîne GGUF trop longue")
		}
		b := make([]byte, n)
		k, e := io.ReadFull(r, b)
		lus += int64(k)
		return string(b), e
	}
	var magie [4]byte
	var version uint32
	var nT, nKV uint64
	if lire(&magie) != nil || string(magie[:]) != "GGUF" || lire(&version) != nil || lire(&nT) != nil || lire(&nKV) != nil {
		return nil, nil, 0, errors.New("pas un fichier GGUF")
	}
	tailles := map[uint32]int64{0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}
	var sauter func(t uint32) (uint64, error)
	sauter = func(t uint32) (uint64, error) { // rend la valeur entière lue (pour general.alignment)
		if t == 8 {
			_, e := chaine()
			return 0, e
		}
		if t == 9 {
			var et uint32
			var n uint64
			if e := lire(&et); e != nil {
				return 0, e
			}
			if e := lire(&n); e != nil {
				return 0, e
			}
			for i := uint64(0); i < n; i++ {
				if _, e := sauter(et); e != nil {
					return 0, e
				}
			}
			return 0, nil
		}
		s, ok := tailles[t]
		if !ok {
			return 0, fmt.Errorf("type GGUF %d inconnu", t)
		}
		b := make([]byte, s)
		k, e := io.ReadFull(r, b)
		lus += int64(k)
		var v uint64
		for i := len(b) - 1; i >= 0; i-- {
			v = v<<8 | uint64(b[i])
		}
		return v, e
	}
	alignement := int64(32)
	for i := uint64(0); i < nKV; i++ {
		cle, e := chaine()
		if e != nil {
			return nil, nil, 0, e
		}
		var t uint32
		if e := lire(&t); e != nil {
			return nil, nil, 0, e
		}
		v, e := sauter(t)
		if e != nil {
			return nil, nil, 0, e
		}
		if cle == "general.alignment" && v > 0 {
			alignement = int64(v)
		}
	}
	offs := make([]int64, 0, nT)
	for i := uint64(0); i < nT; i++ {
		nom, e := chaine()
		if e != nil {
			return nil, nil, 0, e
		}
		var nd uint32
		if e := lire(&nd); e != nil {
			return nil, nil, 0, e
		}
		dims := make([]uint64, nd)
		if e := lire(dims); e != nil {
			return nil, nil, 0, e
		}
		var typ uint32
		var off uint64
		if lire(&typ) != nil || lire(&off) != nil {
			return nil, nil, 0, errors.New("tenseur GGUF illisible")
		}
		noms = append(noms, nom)
		offs = append(offs, int64(off))
	}
	donnees := (lus + alignement - 1) / alignement * alignement
	for _, o := range offs {
		positions = append(positions, donnees+o)
	}
	return noms, positions, st.Size(), nil
}

// fichiersModele : le fichier donné et, pour un modèle en plusieurs morceaux (-00001-of-0000N), tous ses morceaux
var reMorceau = regexp.MustCompile(`-(\d{5})-of-(\d{5})\.gguf$`)

func fichiersModele(chemin string) []string {
	m := reMorceau.FindStringSubmatch(chemin)
	if m == nil {
		return []string{chemin}
	}
	n, _ := strconv.Atoi(m[2])
	base := strings.TrimSuffix(chemin, m[0])
	var l []string
	for i := 1; i <= n; i++ {
		l = append(l, fmt.Sprintf("%s-%05d-of-%05d.gguf", base, i, n))
	}
	return l
}

// plagesCouches : pour chaque couche (blk.N), les plages d'octets de ses tenseurs, dans tous les morceaux du modèle
func plagesCouches(chemin string) ([][]plage, error) {
	var couches [][]plage
	for _, f := range fichiersModele(chemin) {
		noms, pos, taille, err := tenseursGGUF(f)
		if err != nil {
			return nil, err
		}
		ordre := make([]int, len(pos))
		for i := range ordre {
			ordre[i] = i
		}
		sort.Slice(ordre, func(a, b int) bool { return pos[ordre[a]] < pos[ordre[b]] })
		for k, i := range ordre {
			fin := taille
			if k+1 < len(ordre) {
				fin = pos[ordre[k+1]]
			}
			m := reBloc.FindStringSubmatch(noms[i])
			if m == nil {
				continue
			}
			n, _ := strconv.Atoi(m[1])
			for len(couches) <= n {
				couches = append(couches, nil)
			}
			couches[n] = append(couches[n], plage{f, pos[i], fin})
		}
	}
	if len(couches) == 0 {
		return nil, errors.New("aucune couche blk.N dans le modèle")
	}
	return couches, nil
}

// suiviCouches garde les plages du modèle lancé et la présence en mémoire de la mesure précédente
type suiviCouches struct {
	mu     sync.Mutex
	chemin string
	plages [][]plage
	avant  []int
	echec  string
}

// cheminModele : le fichier passé à llama-server par -m, dans les arguments d'origine ({MODELES} remplacé)
func cheminModele(args []string, dossier string) string {
	for i := 0; i+1 < len(args); i++ {
		if args[i] == "-m" || args[i] == "--model" {
			return strings.ReplaceAll(args[i+1], "{MODELES}", dossier)
		}
	}
	return ""
}

// mesurer : pourcentage en mémoire de chaque couche, et les couches dont la part en mémoire a augmenté depuis la
// mesure précédente (celles que le moteur vient de lire sur le disque)
func (s *suiviCouches) mesurer(args []string, dossier string) (enRAM []int, lues []int) {
	chemin := cheminModele(args, dossier)
	if chemin == "" {
		return nil, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if chemin != s.chemin {
		s.chemin, s.plages, s.avant, s.echec = chemin, nil, nil, ""
		p, err := plagesCouches(filepath.Clean(chemin))
		if err != nil {
			s.echec = err.Error()
			return nil, nil
		}
		s.plages = p
	}
	if s.plages == nil {
		return nil, nil
	}
	enRAM = make([]int, len(s.plages))
	for i, pl := range s.plages {
		var total, present int64
		for _, x := range pl {
			p, t := pagesPresentes(x.fichier, x.debut, x.fin)
			present += p
			total += t
		}
		if total > 0 {
			enRAM[i] = int(present * 100 / total)
		}
		if s.avant != nil && i < len(s.avant) && enRAM[i] > s.avant[i]+2 {
			lues = append(lues, i)
		}
	}
	s.avant = enRAM
	return enRAM, lues
}
