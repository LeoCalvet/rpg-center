package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/calvet/mesa-rpg/internal/mesa"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

func TestLaserSharesOnlyTemporaryStrokesWithinTheTable(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	playerCode := issueTestCode(t, registry, "vale", "jogador")
	otherCode := createTestTable(t, registry, "porto")
	server := serveTestRegistry(t, registry)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	url := strings.Replace(server.URL, "https://", "wss://", 1) + "/api/laser"

	anonymous := testClient(t, server)
	conn, response, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: anonymous})
	if conn != nil {
		_ = conn.CloseNow()
	}
	if err == nil || response == nil || response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("laser deveria exigir sessão: %v (%v)", err, response)
	}

	wrongSession := testClient(t, server)
	login(t, wrongSession, server.URL, otherCode, "", http.StatusNoContent)
	conn, _, err = websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: wrongSession})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	if err := wsjson.Write(ctx, conn, map[string]string{"session": "marcador-da-mesa-anterior"}); err != nil {
		t.Fatal(err)
	}
	var rejected json.RawMessage
	if err := wsjson.Read(ctx, conn, &rejected); websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Fatalf("laser aceitou sessão diferente da mesa da aba: %s (%v)", rejected, err)
	}

	join := func(code, name string) (*websocket.Conn, map[string]json.RawMessage) {
		t.Helper()
		client := testClient(t, server)
		login(t, client, server.URL, code, name, http.StatusNoContent)
		view, err := client.Get(server.URL + "/api/mesa")
		if err != nil {
			t.Fatal(err)
		}
		view.Body.Close()
		conn, response, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: client})
		if err != nil {
			t.Fatalf("entrar no laser: %v (%v)", err, response)
		}
		t.Cleanup(func() { _ = conn.CloseNow() })
		if err := wsjson.Write(ctx, conn, map[string]string{"session": view.Header.Get(sessionHeader)}); err != nil {
			t.Fatal(err)
		}
		return conn, receiveCall(t, ctx, conn, "ready")
	}
	send := func(conn *websocket.Conn, message string) {
		t.Helper()
		if err := wsjson.Write(ctx, conn, json.RawMessage(message)); err != nil {
			t.Fatal(err)
		}
	}
	master, masterReady := join(masterCode, "")
	player, playerReady := join(playerCode, "Lia")
	other, otherReady := join(otherCode, "")
	otherViewer, _ := join(otherCode, "")
	if masterReady["color"] == nil || playerReady["color"] == nil || string(masterReady["color"]) == string(playerReady["color"]) {
		t.Fatalf("participantes deveriam ter cores distintas: %v %v", masterReady, playerReady)
	}

	send(other, `{"points":[{"x":5,"y":10}]}`)
	if event := receiveCall(t, ctx, otherViewer, "stroke"); string(event["id"]) != string(otherReady["id"]) {
		t.Fatalf("traço não chegou ao participante da outra mesa: %v", event)
	}
	send(player, `{"points":[{"x":300,"y":22}]}`)
	send(player, `{"points":[{"x":-20,"y":22},{"x":1,"y":25}],"name":"falso","color":99}`)
	stroke := receiveCall(t, ctx, master, "stroke")
	if string(stroke["id"]) != string(playerReady["id"]) || string(stroke["name"]) != `"Lia"` ||
		string(stroke["color"]) != string(playerReady["color"]) ||
		string(stroke["points"]) != `[{"x":-20,"y":22},{"x":1,"y":25}]` {
		t.Fatalf("traço visto pelo mestre: %v", stroke)
	}
	late, ready := join(masterCode, "")
	if string(ready["strokes"]) == "" || !strings.Contains(string(ready["strokes"]), `"Lia"`) {
		t.Fatalf("entrada deveria receber o traço ativo da própria mesa: %v", ready)
	}
	const finalPoints = `[{"x":-20,"y":22},{"x":1,"y":25},{"x":3,"y":27}]`
	send(player, `{"released":true,"points":`+finalPoints+`}`)
	for _, peer := range []*websocket.Conn{master, late} {
		event := receiveCall(t, ctx, peer, "stroke")
		if len(event["points"]) != 0 || string(event["finalPoints"]) != finalPoints ||
			string(event["id"]) != string(playerReady["id"]) {
			t.Fatalf("soltar deveria enviar o traço final e limpar o traço ativo: %v", event)
		}
	}
	_, ready = join(masterCode, "")
	if len(ready["strokes"]) != 0 {
		t.Fatalf("traço já solto não deveria chegar a quem entrou depois: %v", ready)
	}
	send(player, `{"points":[{"x":0,"y":0}]}`)
	receiveCall(t, ctx, master, "stroke")
	_ = player.CloseNow()
	if event := receiveCall(t, ctx, master, "stroke"); len(event["points"]) != 0 {
		t.Fatalf("traço não desapareceu ao sair: %v", event)
	}
}
