//go:build !linux

package main

func pagesPresentes(chemin string, debut, fin int64) (int64, int64) { return 0, 0 }
