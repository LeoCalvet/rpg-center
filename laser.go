package main

import (
	"context"
	"crypto/rand"
	random "math/rand/v2"
	"net/http"
	"sync"
	"time"

	"github.com/calvet/mesa-rpg/internal/mesa"
	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

const laserColors = 8
const laserPointLimit = 96

type laserPoint struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

type laserStroke struct {
	ID     string       `json:"id"`
	Name   string       `json:"name"`
	Color  int          `json:"color"`
	Points []laserPoint `json:"points,omitempty"`
}

type laserEvent struct {
	Type string `json:"type"`
	laserStroke
	Strokes     []laserStroke `json:"strokes,omitempty"`
	FinalPoints []laserPoint  `json:"finalPoints,omitempty"`
}

type laserPeer struct {
	stroke laserStroke
	out    chan laserEvent
	stop   context.CancelFunc
}

type lasers struct {
	mu    sync.Mutex
	rooms map[string]map[string]*laserPeer
}

func (l *lasers) join(table string, peer *laserPeer) laserEvent {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.rooms == nil {
		l.rooms = make(map[string]map[string]*laserPeer)
	}
	room := l.rooms[table]
	if room == nil {
		room = make(map[string]*laserPeer)
		l.rooms[table] = room
	}
	var used [laserColors]int
	ready := laserEvent{Type: "ready"}
	for _, other := range room {
		used[other.stroke.Color]++
		if len(other.stroke.Points) > 0 {
			ready.Strokes = append(ready.Strokes, other.stroke)
		}
	}
	color := random.IntN(laserColors)
	peer.stroke.Color = color
	for offset := 1; offset < laserColors; offset++ {
		if candidate := (color + offset) % laserColors; used[candidate] < used[peer.stroke.Color] {
			peer.stroke.Color = candidate
		}
	}
	room[peer.stroke.ID] = peer
	ready.laserStroke = peer.stroke
	return ready
}

func (l *lasers) update(table string, peer *laserPeer, name string, points []laserPoint, released bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if (released || len(points) == 0) && len(peer.stroke.Points) == 0 {
		return
	}
	peer.stroke.Name = name
	peer.stroke.Points = points
	var finalPoints []laserPoint
	if released {
		finalPoints = points
		peer.stroke.Points = nil
	}
	event := laserEvent{Type: "stroke", laserStroke: peer.stroke, FinalPoints: finalPoints}
	l.broadcast(l.rooms[table], peer, event)
}

func (l *lasers) leave(table string, peer *laserPeer) {
	l.mu.Lock()
	defer l.mu.Unlock()
	room := l.rooms[table]
	delete(room, peer.stroke.ID)
	if len(peer.stroke.Points) > 0 {
		peer.stroke.Points = nil
		l.broadcast(room, peer, laserEvent{Type: "stroke", laserStroke: peer.stroke})
	}
	if len(room) == 0 {
		delete(l.rooms, table)
	}
}

// Caller holds l.mu. Dropping a slow connection also clears any stroke it owns.
func (l *lasers) broadcast(room map[string]*laserPeer, sender *laserPeer, event laserEvent) {
	for _, peer := range room {
		if peer == sender {
			continue
		}
		select {
		case peer.out <- event:
		default:
			peer.stop()
		}
	}
}

func validLaserPoints(points []laserPoint) bool {
	if len(points) > laserPointLimit {
		return false
	}
	for _, point := range points {
		if !mesa.ValidBoardPosition(point.X, point.Y) {
			return false
		}
	}
	return true
}

func (a *api) joinLaser(w http.ResponseWriter, r *http.Request, active session) error {
	conn, err := acceptSocket(w, r)
	if err != nil {
		return nil
	}
	defer conn.CloseNow()
	conn.SetReadLimit(8 << 10)
	helloCtx, cancelHello := context.WithTimeout(r.Context(), 5*time.Second)
	var hello struct{ Session string }
	err = wsjson.Read(helloCtx, conn, &hello)
	cancelHello()
	if err != nil {
		return nil
	}
	validSession := func() (session, bool) {
		current, err := a.sessions.get(r)
		return current, err == nil && current.marker == active.marker
	}
	if _, valid := validSession(); !valid || hello.Session != active.marker {
		_ = conn.Close(websocket.StatusPolicyViolation, "sessão da mesa mudou")
		return nil
	}
	ctx, stop := context.WithCancel(r.Context())
	defer stop()
	peer := &laserPeer{
		stroke: laserStroke{ID: rand.Text(), Name: active.name},
		out:    make(chan laserEvent, 32),
		stop:   stop,
	}
	ready := a.lasers.join(active.Table, peer)
	defer a.lasers.leave(active.Table, peer)
	go func() {
		defer stop()
		write := func(event laserEvent) error {
			writeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			return wsjson.Write(writeCtx, conn, event)
		}
		if write(ready) != nil {
			return
		}
		ticker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case event := <-peer.out:
				if write(event) != nil {
					return
				}
			case <-ticker.C:
				if _, valid := validSession(); !valid {
					return
				}
				pingCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				err := conn.Ping(pingCtx)
				cancel()
				if err != nil {
					return
				}
			}
		}
	}()

	var previous time.Time
	for {
		var input struct {
			Points   []laserPoint
			Released bool
		}
		if err := wsjson.Read(ctx, conn, &input); err != nil {
			return nil
		}
		if !validLaserPoints(input.Points) {
			continue
		}
		if !input.Released && len(input.Points) > 0 && time.Since(previous) < 30*time.Millisecond {
			continue
		}
		current, valid := validSession()
		if !valid {
			return nil
		}
		if input.Released || len(input.Points) == 0 {
			previous = time.Time{}
		} else {
			previous = time.Now()
		}
		a.lasers.update(active.Table, peer, current.name, input.Points, input.Released)
	}
}
