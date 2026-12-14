//go:build linux

package main

import (
	"os"
	"sync"
	"unsafe"

	"golang.org/x/sys/unix"
)

// projections des fichiers de modèle (lecture seule, aucune page chargée par la projection elle-même)
var (
	projMu sync.Mutex
	proj   = map[string][]byte{}
)

func projection(chemin string) []byte {
	projMu.Lock()
	defer projMu.Unlock()
	if b, ok := proj[chemin]; ok {
		return b
	}
	f, err := os.Open(chemin)
	if err != nil {
		return nil
	}
	defer f.Close()
	st, err := f.Stat()
	// sur un processeur 32 bits, un modèle de plusieurs Go ne se projette pas d'un bloc : pas de suivi des couches
	if err != nil || st.Size() == 0 || int64(int(st.Size())) != st.Size() {
		return nil
	}
	b, err := unix.Mmap(int(f.Fd()), 0, int(st.Size()), unix.PROT_READ, unix.MAP_SHARED)
	if err != nil {
		return nil
	}
	// une seule projection gardée : celle du modèle en cours
	for k, v := range proj {
		_ = unix.Munmap(v)
		delete(proj, k)
	}
	proj[chemin] = b
	return b
}

// pagesPresentes : nombre de pages de [debut, fin) en mémoire, et nombre total de pages
func pagesPresentes(chemin string, debut, fin int64) (int64, int64) {
	b := projection(chemin)
	if b == nil || debut >= fin || fin > int64(len(b)) {
		return 0, 0
	}
	page := int64(os.Getpagesize())
	d := debut / page * page
	vec := make([]byte, (fin-d+page-1)/page)
	zone := b[d:fin]
	if _, _, e := unix.Syscall(unix.SYS_MINCORE, uintptr(unsafe.Pointer(&zone[0])), uintptr(len(zone)), uintptr(unsafe.Pointer(&vec[0]))); e != 0 {
		return 0, 0
	}
	var n int64
	for _, v := range vec {
		n += int64(v & 1)
	}
	return n, int64(len(vec))
}
