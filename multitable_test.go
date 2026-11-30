package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestCodeSessionsIsolateTablesAndSameNamePlayers(t *testing.T) {
	dir := t.TempDir()
	registry := mesa.NewRegistry(dir)
	masterCode := createTestTable(t, registry, "vale")
	otherMasterCode := createTestTable(t, registry, "porto")
	firstCode := issueTestCode(t, registry, "vale", "jogador-1")
	secondCode := issueTestCode(t, registry, "vale", "jogador-2")
	server := serveTestRegistry(t, registry)
	master, otherMaster := testClient(t, server), testClient(t, server)
	first, second := testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, otherMaster, server.URL, otherMasterCode, "", http.StatusNoContent)
	login(t, first, server.URL, firstCode, "Nina", http.StatusNoContent)
	login(t, second, server.URL, secondCode, "Nina", http.StatusNoContent)
	request(t, first, server.URL, "POST", "/api/sessao", "application/json",
		strings.NewReader(`{"code":"`+firstCode+`","name":"Nina","role":"mestre","table":"porto","reference":"jogador-2"}`),
		http.StatusBadRequest)

	var imageBytes bytes.Buffer
	if err := png.Encode(&imageBytes, image.NewRGBA(image.Rect(0, 0, 3, 3))); err != nil {
		t.Fatal(err)
	}
	request(t, master, server.URL, "POST", "/api/fundo", "image/png", bytes.NewReader(imageBytes.Bytes()), http.StatusNoContent)
	post := func(client *http.Client, path, body string, status int) {
		t.Helper()
		request(t, client, server.URL, "POST", path, "application/json", strings.NewReader(body), status)
	}
	post(first, "/api/pastas", `{"name":"Vale"}`, http.StatusForbidden)
	post(master, "/api/pastas", `{"name":"Vale"}`, http.StatusNoContent)
	home := readView(t, master, server.URL, "/api/mesa")
	if home.State.Board.Background == "" || len(home.State.Library.Folders) != 2 {
		t.Fatalf("mesa do mestre: %+v", home.State)
	}
	folder := home.State.Library.Folders[1].ID
	request(t, otherMaster, server.URL, "PATCH", "/api/pastas/"+folder, "application/json", strings.NewReader(`{"name":"Invasão"}`), http.StatusNotFound)
	asset := "/api/imagens/" + home.State.Board.Background
	request(t, first, server.URL, "GET", asset, "", nil, http.StatusOK)
	request(t, otherMaster, server.URL, "GET", asset, "", nil, http.StatusNotFound)

	const public = "/api/dados/publicos"
	post(first, public, `{"sides":4}`, http.StatusNoContent)
	post(second, public, `{"sides":6}`, http.StatusNoContent)
	request(t, first, server.URL, "PATCH", "/api/sessao", "application/json", strings.NewReader(`{"name":"Lua"}`), http.StatusNoContent)
	post(first, public, `{"sides":8}`, http.StatusNoContent)
	post(otherMaster, public, `{"sides":20}`, http.StatusNoContent)
	post(master, "/api/dados/privados", `{"sides":100}`, http.StatusOK)

	vale := readView(t, second, server.URL, "/api/mesa?after=0")
	if vale.Cursor != 3 || len(vale.Events) != 3 || vale.Events[0].Roll.Author != "Nina" ||
		vale.Events[1].Roll.Author != "Nina" || vale.Events[2].Roll.Author != "Lua" || vale.State.Library != nil {
		t.Fatalf("rolagens e nomes do Vale: %+v", vale)
	}
	porto := readView(t, otherMaster, server.URL, "/api/mesa?after=0&privateAfter=0")
	if porto.Cursor != 1 || len(porto.Events) != 1 || porto.Events[0].Roll.Sides != 20 ||
		porto.State.Board.Background != "" || len(porto.State.Library.Folders) != 1 {
		t.Fatalf("dados de outra mesa no Porto: %+v", porto)
	}
	otherBody := request(t, otherMaster, server.URL, "GET", "/api/mesa?privateAfter=0", "", nil, http.StatusOK)
	if !bytes.Contains(otherBody, []byte(`"private":{"cursor":0,"rolls":[]}`)) {
		t.Fatalf("rolagens privadas em outra mesa: %s", otherBody)
	}

	// Mutate the local registry through a fresh instance while the HTTP server is running.
	fresh := mesa.NewRegistry(dir)
	if err := fresh.Revoke("vale", "jogador-1"); err != nil {
		t.Fatal(err)
	}
	request(t, first, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
	login(t, first, server.URL, firstCode, "Nina", http.StatusUnauthorized)
	request(t, second, server.URL, "GET", "/api/mesa", "", nil, http.StatusOK)

	server.Close()
	server = serveTestRegistry(t, fresh)
	master, otherMaster = testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, otherMaster, server.URL, otherMasterCode, "", http.StatusNoContent)
	saved := request(t, master, server.URL, "GET", "/api/mesa?after=0&privateAfter=0", "", nil, http.StatusOK)
	if !bytes.Contains(saved, []byte(`"private":{"cursor":0,"rolls":[]}`)) {
		t.Fatalf("histórico privado sobreviveu ao reinício: %s", saved)
	}
	resumed := readView(t, master, server.URL, "/api/mesa?after=2")
	if resumed.Cursor != 3 || len(resumed.Events) != 1 || resumed.Events[0].Roll.Author != "Lua" || len(resumed.State.Library.Folders) != 2 ||
		resumed.State.Board.Background != home.State.Board.Background || resumed.State.Library.Folders[1].ID != folder {
		t.Fatalf("dados do Vale após reinício: %+v", resumed)
	}
	request(t, master, server.URL, "GET", asset, "", nil, http.StatusOK)
	request(t, otherMaster, server.URL, "GET", asset, "", nil, http.StatusNotFound)
	if got := readView(t, otherMaster, server.URL, "/api/mesa?after=0"); got.Cursor != 1 || len(got.Events) != 1 || got.Events[0].Roll.Sides != 20 {
		t.Fatalf("dados do Porto após reinício: %+v", got)
	}
}

func TestSwitchingTablesRejectsActionsFromStaleTabs(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	firstCode := createTestTable(t, registry, "vale")
	secondCode := createTestTable(t, registry, "porto")
	server := serveTestRegistry(t, registry)
	client := testClient(t, server)
	login(t, client, server.URL, firstCode, "", http.StatusNoContent)
	marker := readMarker(t, client, server.URL, "vale")
	request(t, client, server.URL, "POST", "/api/dados/privados", "application/json",
		strings.NewReader(`{"sides":4}`), http.StatusOK)
	login(t, client, server.URL, secondCode, "", http.StatusNoContent)
	if got := readMarker(t, client, server.URL, "porto"); got == marker {
		t.Fatal("a nova mesa reutilizou o marcador da sessão anterior")
	}
	for _, action := range [][2]string{{"POST", "/api/dados/publicos"}, {"DELETE", "/api/sessao"}} {
		req, err := http.NewRequest(action[0], server.URL+action[1], strings.NewReader(`{"sides":4}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("X-Mesa-Request", "1")
		req.Header.Set(sessionHeader, marker)
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("ação %s da aba antiga afetou a nova mesa: %s", action[0], res.Status)
		}
	}
	current := request(t, client, server.URL, "GET", "/api/mesa?after=0&privateAfter=0", "", nil, http.StatusOK)
	if !bytes.Contains(current, []byte(`"cursor":0,"events":[],"private":{"cursor":0,"rolls":[]}`)) {
		t.Fatalf("a troca reaproveitou rolagens da sessão anterior: %s", current)
	}
	if err := registry.Revoke("porto", mesa.MasterReference); err != nil {
		t.Fatal(err)
	}
	request(t, client, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
}

func readMarker(t *testing.T, client *http.Client, base, expectedTable string) string {
	t.Helper()
	res, err := client.Get(base + "/api/mesa")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var view struct{ Table string }
	marker := res.Header.Get(sessionHeader)
	if err := json.NewDecoder(res.Body).Decode(&view); err != nil || res.StatusCode != http.StatusOK || marker == "" || view.Table != expectedTable {
		t.Fatalf("esperava sessão com marcador para %s: %s %+v (%v)", expectedTable, res.Status, view, err)
	}
	return marker
}

func serveTestRegistry(t *testing.T, registry *mesa.Registry) *httptest.Server {
	t.Helper()
	server := httptest.NewTLSServer(newAPI(registry))
	t.Cleanup(server.Close)
	return server
}

func createTestTable(t *testing.T, registry *mesa.Registry, id string) string {
	t.Helper()
	code, err := registry.Create(id, false)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

func issueTestCode(t *testing.T, registry *mesa.Registry, table, player string) string {
	t.Helper()
	code, err := registry.Issue(table, player)
	if err != nil {
		t.Fatal(err)
	}
	return code
}
