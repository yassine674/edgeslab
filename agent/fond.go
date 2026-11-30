package main

// Le fond d'écran de l'appareil, en miniature : EdgesLab l'affiche dans le cadre de
// l'appareil (comme les Paramètres de Windows montrent le fond d'écran du PC).
// On cherche le fond choisi par l'utilisateur, puis ceux livrés avec le système.

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const largeurFond = 480

func cheminFond() string {
	home, _ := os.UserHomeDir()
	// Raspberry Pi OS (pcmanfm, sous labwc, wayfire ou LXDE)
	confs, _ := filepath.Glob(filepath.Join(home, ".config", "pcmanfm", "*", "desktop-items-*.conf"))
	for _, c := range confs {
		f, err := os.Open(c)
		if err != nil {
			continue
		}
		s := bufio.NewScanner(f)
		for s.Scan() {
			if v, ok := strings.CutPrefix(strings.TrimSpace(s.Text()), "wallpaper="); ok && fichierExiste(v) {
				f.Close()
				return v
			}
		}
		f.Close()
	}
	// GNOME / Ubuntu (Jetson) : gsettings, avec le bus de la session de l'utilisateur
	env := append(os.Environ(), fmt.Sprintf("DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/%d/bus", os.Getuid()))
	for _, cle := range []string{"picture-uri-dark", "picture-uri"} {
		cmd := exec.Command("gsettings", "get", "org.gnome.desktop.background", cle)
		cmd.Env = env
		sortie, err := sortieAvecDelai(cmd, 3*time.Second)
		if err != nil {
			continue
		}
		v := strings.Trim(strings.TrimSpace(string(sortie)), "'")
		if u, err := url.Parse(v); err == nil && u.Scheme == "file" && fichierExiste(u.Path) {
			return u.Path
		}
	}
	// fonds livrés avec le système
	for _, motif := range []string{"/usr/share/backgrounds/NVIDIA*", "/usr/share/rpd-wallpaper/*.jpg", "/usr/share/rpd-wallpaper/*.png",
		"/usr/share/backgrounds/warty-final-ubuntu.png", "/usr/share/backgrounds/*.jpg", "/usr/share/backgrounds/*.png"} {
		if l, _ := filepath.Glob(motif); len(l) > 0 {
			return l[0]
		}
	}
	return ""
}

func fichierExiste(p string) bool {
	s, err := os.Stat(p)
	return err == nil && !s.IsDir()
}

func sortieAvecDelai(cmd *exec.Cmd, delai time.Duration) ([]byte, error) {
	var b bytes.Buffer
	cmd.Stdout = &b
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	fini := make(chan error, 1)
	go func() { fini <- cmd.Wait() }()
	select {
	case err := <-fini:
		return b.Bytes(), err
	case <-time.After(delai):
		_ = cmd.Process.Kill()
		return nil, errors.New("délai dépassé")
	}
}

// miniature : réduction par moyenne de blocs (propre, sans dépendance), puis JPEG
func miniatureFond(chemin string) ([]byte, error) {
	f, err := os.Open(chemin)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	src, _, err := image.Decode(f)
	if err != nil {
		return nil, fmt.Errorf("image illisible : %w", err)
	}
	b := src.Bounds()
	if b.Dx() == 0 || b.Dy() == 0 {
		return nil, errors.New("image vide")
	}
	l := largeurFond
	if b.Dx() < l {
		l = b.Dx()
	}
	h := b.Dy() * l / b.Dx()
	dst := image.NewRGBA(image.Rect(0, 0, l, h))
	for y := 0; y < h; y++ {
		y0, y1 := b.Min.Y+y*b.Dy()/h, b.Min.Y+(y+1)*b.Dy()/h
		if y1 <= y0 {
			y1 = y0 + 1
		}
		for x := 0; x < l; x++ {
			x0, x1 := b.Min.X+x*b.Dx()/l, b.Min.X+(x+1)*b.Dx()/l
			if x1 <= x0 {
				x1 = x0 + 1
			}
			var r, g, bl, n uint64
			// au plus 4×4 échantillons par bloc : rapide, et assez lisse pour une miniature
			py := max(1, (y1-y0)/4)
			px := max(1, (x1-x0)/4)
			for yy := y0; yy < y1; yy += py {
				for xx := x0; xx < x1; xx += px {
					cr, cg, cb, _ := src.At(xx, yy).RGBA()
					r, g, bl, n = r+uint64(cr), g+uint64(cg), bl+uint64(cb), n+1
				}
			}
			dst.Set(x, y, color.RGBA{uint8(r / n >> 8), uint8(g / n >> 8), uint8(bl / n >> 8), 255})
		}
	}
	var sortie bytes.Buffer
	if err := jpeg.Encode(&sortie, dst, &jpeg.Options{Quality: 82}); err != nil {
		return nil, err
	}
	return sortie.Bytes(), nil
}

func fondEcran() map[string]any {
	chemin := cheminFond()
	if chemin == "" {
		return map[string]any{"absent": true}
	}
	donnees, err := miniatureFond(chemin)
	if err != nil {
		return map[string]any{"absent": true, "raison": err.Error()}
	}
	return map[string]any{"type": "image/jpeg", "donnees": base64.StdEncoding.EncodeToString(donnees), "source": chemin}
}
