package main

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestBoard3DEditsArePrivateAndPersisted(t *testing.T) {
	const path = "/api/mesa-3d"
	const add = `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0}}`
	const removeAnchor = `{"action":"remove","origin":{"x":0,"y":0,"z":0}}`
	const removeFloor = `{"action":"remove","origin":{"x":1,"y":0,"z":0}}`
	anchor := board3DTestCell{}
	added := board3DTestCell{Y: -1}
	removed := board3DTestCell{X: 1}
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherCode := createTestTable(t, registry, "porto")
	playerCode := issueTestCode(t, registry, "vale", "jogador-1")
	server := serveTestRegistry(t, registry)
	master, other, player := testClient(t, server), testClient(t, server), testClient(t, server)

	request(t, player, server.URL, "GET", path, "", nil, http.StatusUnauthorized)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	request(t, player, server.URL, "GET", path, "", nil, http.StatusForbidden)
	request(t, player, server.URL, "POST", path, "application/json", strings.NewReader(add), http.StatusForbidden)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, other, server.URL, otherCode, "", http.StatusNoContent)

	get := func(client *http.Client) board3DTestView {
		t.Helper()
		return decodeBoard3D(t, request(t, client, server.URL, "GET", path, "", nil, http.StatusOK))
	}
	post := func(body string, status int) []byte {
		t.Helper()
		return request(t, master, server.URL, "POST", path, "application/json", strings.NewReader(body), status)
	}
	initial := get(master)
	if initial.Anchor != anchor || len(initial.Cells) != 64 || !slices.Contains(initial.Cells, anchor) {
		t.Fatalf("camada inicial inválida: %+v", initial)
	}
	post(`{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":1}}`, http.StatusBadRequest)
	post(`{"action":"add","origin":{"x":0,"y":-9,"z":0},"face":{"x":0,"y":1,"z":0}}`, http.StatusNotFound)
	if changed := decodeBoard3D(t, post(add, http.StatusOK)); !slices.Contains(changed.Cells, added) {
		t.Fatalf("a resposta não inclui a edição confirmada: %+v", changed)
	}
	post(add, http.StatusConflict)
	post(removeAnchor, http.StatusForbidden)
	post(removeFloor, http.StatusOK)
	if saved := get(master); len(saved.Cells) != 64 || !slices.Contains(saved.Cells, anchor) ||
		!slices.Contains(saved.Cells, added) || slices.Contains(saved.Cells, removed) {
		t.Fatalf("células após reler: %+v", saved)
	}
	if isolated := get(other); !slices.Equal(isolated.Cells, initial.Cells) {
		t.Fatalf("edições de outra mesa: %+v", isolated)
	}

	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	if saved := get(master); !slices.Contains(saved.Cells, added) || slices.Contains(saved.Cells, removed) {
		t.Fatalf("as edições não sobreviveram ao reinício: %+v", saved)
	}
}

type board3DTestCell struct {
	X, Y, Z int
}

type board3DTestView struct {
	Anchor board3DTestCell
	Cells  []board3DTestCell
}

func decodeBoard3D(t *testing.T, body []byte) board3DTestView {
	t.Helper()
	var view board3DTestView
	if err := json.Unmarshal(body, &view); err != nil {
		t.Fatalf("resposta 3D inválida: %s (%v)", body, err)
	}
	return view
}
