package main

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
)

// moteur qui meurt en pleine réponse (aide du découpage perdue) : la réponse tronquée ne doit pas passer pour finie
func TestFluxCoupeEstUneErreur(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n"))
		w.(http.Flusher).Flush()
		c, _, _ := w.(http.Hijacker).Hijack()
		c.Close()
	}))
	defer s.Close()
	_, p, _ := net.SplitHostPort(s.Listener.Addr().String())
	port, _ := strconv.Atoi(p)
	a := &Agent{moteur: &Moteur{Port: port, Etat: "pret"}}
	if _, _, err := a.chatLlama(context.Background(), map[string]any{}, func(map[string]any) {}); err == nil {
		t.Fatal("réponse tronquée acceptée comme complète")
	}
}
