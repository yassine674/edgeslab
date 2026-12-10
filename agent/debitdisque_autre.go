//go:build !linux

package main

import "os"

func oublierCache(f *os.File)       {}
func supportDe(chemin string) string { return "" }
