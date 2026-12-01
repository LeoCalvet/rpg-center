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

func TestCallRequiresMasterSession(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	createTestTable(t, registry, "vale")
	playerCode := issueTestCode(t, registry, "vale", "jogador")
	server := serveTestRegistry(t, registry)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	url := strings.Replace(server.URL, "https://", "wss://", 1) + "/api/chamada"

	denied := func(t *testing.T, client *http.Client, status int) {
		t.Helper()
		conn, response, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: client})
		if conn != nil {
			_ = conn.CloseNow()
		}
		if err == nil || response == nil || response.StatusCode != status {
			t.Fatalf("esperava status %d na chamada: %v (%v)", status, err, response)
		}
	}
	t.Run("sem sessão", func(t *testing.T) {
		denied(t, testClient(t, server), http.StatusUnauthorized)
	})
	t.Run("jogador autenticado", func(t *testing.T) {
		player := testClient(t, server)
		login(t, player, server.URL, playerCode, "Lia", http.StatusNoContent)
		denied(t, player, http.StatusForbidden)
	})
}

func TestCallIsolatesTablesAndLetsParticipantsReenableMedia(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherCode := createTestTable(t, registry, "porto")
	server := serveTestRegistry(t, registry)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	url := strings.Replace(server.URL, "https://", "wss://", 1) + "/api/chamada"

	connect := func(code string) (*websocket.Conn, map[string]json.RawMessage) {
		t.Helper()
		client := testClient(t, server)
		login(t, client, server.URL, code, "", http.StatusNoContent)
		conn, response, err := websocket.Dial(ctx, url, &websocket.DialOptions{HTTPClient: client})
		if err != nil {
			t.Fatalf("conectar à chamada: %v (%v)", err, response)
		}
		t.Cleanup(func() { _ = conn.CloseNow() })
		return conn, receiveCall(t, ctx, conn, "ready")
	}
	master, _ := connect(masterCode)
	peer, ready := connect(masterCode)
	var peerID string
	if err := json.Unmarshal(ready["id"], &peerID); err != nil || peerID == "" {
		t.Fatalf("identidade da chamada: %s", ready["id"])
	}
	joined := receiveCall(t, ctx, master, "joined")
	var joinedPeer struct {
		ID   string
		Name string
		Role mesa.Role
	}
	if err := json.Unmarshal(joined["participant"], &joinedPeer); err != nil ||
		joinedPeer.ID != peerID || joinedPeer.Name != "Mestre" || joinedPeer.Role != mesa.RoleMaster {
		t.Fatalf("participante que entrou: %s", joined["participant"])
	}
	other, otherReady := connect(otherCode)
	var roster []json.RawMessage
	if err := json.Unmarshal(otherReady["participants"], &roster); err != nil || len(roster) != 0 {
		t.Fatalf("participantes de outra mesa: %s", otherReady["participants"])
	}
	send := func(conn *websocket.Conn, message map[string]any) {
		t.Helper()
		if err := wsjson.Write(ctx, conn, message); err != nil {
			t.Fatal(err)
		}
	}
	send(master, map[string]any{"type": "signal", "target": peerID, "signal": map[string]any{"candidate": "ice"}})
	if event := receiveCall(t, ctx, peer, "signal"); string(event["signal"]) != `{"candidate":"ice"}` {
		t.Fatalf("sinalização inesperada: %s", event["signal"])
	}
	send(other, map[string]any{"type": "signal", "target": peerID, "signal": map[string]any{"candidate": "externo"}})
	send(other, map[string]any{"type": "chat", "text": "Porto"})
	if event := receiveCall(t, ctx, other, "chat"); string(event["text"]) != `"Porto"` {
		t.Fatalf("chat de outra mesa: %s", event["text"])
	}
	send(peer, map[string]any{"type": "moderate", "target": peerID, "device": "camera"})
	receiveCall(t, ctx, peer, "error")
	send(other, map[string]any{"type": "moderate", "target": peerID, "device": "camera"})
	receiveCall(t, ctx, other, "error")
	send(master, map[string]any{"type": "moderate", "target": peerID, "device": "camera"})
	event := receiveCall(t, ctx, peer, "moderate")
	if string(event["device"]) != `"camera"` {
		t.Fatalf("moderação inesperada: %s", event["device"])
	}
	send(peer, map[string]any{"type": "media", "camera": true, "mic": true})
	event = receiveCall(t, ctx, master, "media")
	if string(event["camera"]) != "true" || string(event["mic"]) != "true" {
		t.Fatalf("participante não conseguiu religar: %v", event)
	}
	receiveCall(t, ctx, peer, "media")
	send(peer, map[string]any{"type": "chat", "text": "Ainda estou ouvindo."})
	event = receiveCall(t, ctx, master, "chat")
	if string(event["text"]) != `"Ainda estou ouvindo."` || string(event["name"]) != `"Mestre"` {
		t.Fatalf("mensagem inesperada: %v", event)
	}
	receiveCall(t, ctx, peer, "chat")
}

func receiveCall(t *testing.T, ctx context.Context, conn *websocket.Conn, kind string) map[string]json.RawMessage {
	t.Helper()
	var event map[string]json.RawMessage
	if err := wsjson.Read(ctx, conn, &event); err != nil {
		t.Fatalf("ler evento %s: %v", kind, err)
	}
	if string(event["type"]) != `"`+kind+`"` {
		t.Fatalf("esperava %s, recebeu %s", kind, event["type"])
	}
	return event
}
