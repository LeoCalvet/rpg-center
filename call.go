package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/calvet/mesa-rpg/internal/mesa"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type callParticipant struct {
	ID     string    `json:"id"`
	Name   string    `json:"name"`
	Role   mesa.Role `json:"role"`
	Mic    bool      `json:"mic"`
	Camera bool      `json:"camera"`
}

type callEvent struct {
	Type         string            `json:"type"`
	ID           string            `json:"id,omitempty"`
	Name         string            `json:"name,omitempty"`
	Target       string            `json:"target,omitempty"`
	Device       string            `json:"device,omitempty"`
	Text         string            `json:"text,omitempty"`
	Mic          bool              `json:"mic"`
	Camera       bool              `json:"camera"`
	Signal       json.RawMessage   `json:"signal,omitempty"`
	Participant  *callParticipant  `json:"participant,omitempty"`
	Participants []callParticipant `json:"participants"`
	ICEServers   []callICEServer   `json:"iceServers,omitempty"`
}

type callICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type callPeer struct {
	participant callParticipant
	table       string
	out         chan callEvent
	cancel      context.CancelFunc
}

type calls struct {
	mu         sync.Mutex
	rooms      map[string]map[string]*callPeer
	iceServers []callICEServer
}

func newCalls() *calls {
	servers := []callICEServer{{URLs: []string{"stun:stun.l.google.com:19302"}}}
	if config := os.Getenv("MESA_ICE_SERVERS"); config != "" {
		var configured []callICEServer
		if err := json.Unmarshal([]byte(config), &configured); err == nil && len(configured) > 0 {
			servers = configured
		} else {
			log.Print("MESA_ICE_SERVERS inválido; usando o servidor STUN padrão")
		}
	}
	return &calls{rooms: make(map[string]map[string]*callPeer), iceServers: servers}
}

func (p *callPeer) send(event callEvent) {
	select {
	case p.out <- event:
	default:
		p.cancel()
	}
}

func (c *calls) join(peer *callPeer) {
	c.mu.Lock()
	defer c.mu.Unlock()
	room := c.rooms[peer.table]
	if room == nil {
		room = make(map[string]*callPeer)
		c.rooms[peer.table] = room
	}
	roster := make([]callParticipant, 0, len(room))
	member := peer.participant
	for _, other := range room {
		roster = append(roster, other.participant)
		other.send(callEvent{Type: "joined", Participant: &member})
	}
	room[member.ID] = peer
	peer.send(callEvent{Type: "ready", ID: member.ID, Participants: roster, ICEServers: c.iceServers})
}

func (c *calls) leave(peer *callPeer) {
	c.mu.Lock()
	defer c.mu.Unlock()
	room := c.rooms[peer.table]
	delete(room, peer.participant.ID)
	if len(room) == 0 {
		delete(c.rooms, peer.table)
	}
	for _, other := range room {
		other.send(callEvent{Type: "left", ID: peer.participant.ID})
	}
}

func (c *calls) handle(peer *callPeer, name string, event callEvent) {
	c.mu.Lock()
	defer c.mu.Unlock()
	room := c.rooms[peer.table]
	target := room[event.Target]
	peer.participant.Name = name
	id := peer.participant.ID
	var result callEvent
	switch event.Type {
	case "media":
		peer.participant.Mic = event.Mic
		peer.participant.Camera = event.Camera
		result = callEvent{Type: "media", ID: id, Name: name, Mic: event.Mic, Camera: event.Camera}
	case "chat":
		text := strings.TrimSpace(event.Text)
		if text == "" || utf8.RuneCountInString(text) > 500 {
			peer.send(callEvent{Type: "error", Text: "Escreva uma mensagem de até 500 caracteres."})
			return
		}
		result = callEvent{Type: "chat", ID: id, Name: name, Text: text}
	case "signal":
		if target != nil && target != peer && len(event.Signal) > 0 && event.Signal[0] == '{' {
			target.send(callEvent{Type: "signal", ID: id, Signal: event.Signal})
		}
		return
	case "moderate":
		if peer.participant.Role != mesa.RoleMaster || target == nil || target == peer ||
			(event.Device != "mic" && event.Device != "camera") {
			peer.send(callEvent{Type: "error", Text: "Não foi possível moderar esse participante."})
			return
		}
		target.send(callEvent{Type: "moderate", Device: event.Device})
		return
	default:
		return
	}
	for _, other := range room {
		other.send(result)
	}
}

func acceptSocket(w http.ResponseWriter, r *http.Request) (*websocket.Conn, error) {
	// Wails' asset writer buffers headers until it can detect a content type.
	// A WebSocket upgrade has no body and needs to write 101 before hijacking.
	if wrapped, ok := w.(interface{ Unwrap() http.ResponseWriter }); ok {
		w = wrapped.Unwrap()
	}
	return websocket.Accept(w, r, nil)
}

func (a *api) joinCall(w http.ResponseWriter, r *http.Request, active session) error {
	conn, err := acceptSocket(w, r)
	if err != nil {
		return nil // Accept wrote the HTTP error response.
	}
	defer conn.CloseNow()
	conn.SetReadLimit(64 << 10)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	validSession := func() (session, bool) {
		current, err := a.sessions.get(r)
		return current, err == nil && current.marker == active.marker
	}
	peer := &callPeer{
		participant: callParticipant{ID: rand.Text(), Name: active.name, Role: active.Role},
		table:       active.Table, out: make(chan callEvent, 128), cancel: cancel,
	}
	a.calls.join(peer)
	defer a.calls.leave(peer)
	go func() {
		defer cancel()
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if _, valid := validSession(); !valid {
					return
				}
				pingCtx, stop := context.WithTimeout(ctx, 5*time.Second)
				err := conn.Ping(pingCtx)
				stop()
				if err != nil {
					return
				}
			case event := <-peer.out:
				writeCtx, stop := context.WithTimeout(ctx, 5*time.Second)
				err := wsjson.Write(writeCtx, conn, event)
				stop()
				if err != nil {
					return
				}
			}
		}
	}()
	for {
		var event callEvent
		if err := wsjson.Read(ctx, conn, &event); err != nil {
			return nil
		}
		current, valid := validSession()
		if !valid {
			return nil
		}
		a.calls.handle(peer, current.name, event)
	}
}
