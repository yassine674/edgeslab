package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"

	"golang.org/x/sys/unix"
)

// oublierCache demande au noyau de retirer de la mémoire les pages du fichier, pour que la lecture vienne du disque.
func oublierCache(f *os.File) {
	_ = unix.Fadvise(int(f.Fd()), 0, 0, unix.FADV_DONTNEED)
}

// supportDe retrouve le disque qui porte le fichier : /sys/dev/block/<majeur>:<mineur> pointe vers son chemin sysfs.
func supportDe(chemin string) string {
	var s syscall.Stat_t
	if syscall.Stat(chemin, &s) != nil {
		return ""
	}
	lien, err := filepath.EvalSymlinks(fmt.Sprintf("/sys/dev/block/%d:%d", unix.Major(uint64(s.Dev)), unix.Minor(uint64(s.Dev))))
	if err != nil {
		return ""
	}
	return classerSupport(lien)
}
