package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

const (
	cookieName      = "__Host-mesa"
	sessionHeader   = "X-Mesa-Sessao"
	sessionLifetime = 12 * time.Hour
)

var errSessionExpired = errors.New("entre na mesa para continuar")

type session struct {
	role         mesa.Role
	name         string
	expires      time.Time
	privateRolls []mesa.Roll
	// Separate from the cookie; tabs use this marker to discard stale UI.
	marker string
}

type sessions struct {
	mu     sync.Mutex
	master [sha256.Size]byte
	player [sha256.Size]byte
	active map[string]session
}

func newSessions(masterPassword, playerPassword string) (*sessions, error) {
	if len(masterPassword) < 24 || len(masterPassword) > 256 || len(playerPassword) < 24 ||
		len(playerPassword) > 256 || masterPassword == playerPassword {
		return nil, errors.New("defina MESA_SENHA_MESTRE e MESA_SENHA_JOGADORES com senhas distintas de 24 a 256 bytes")
	}
	return &sessions{
		master: sha256.Sum256([]byte(masterPassword)),
		player: sha256.Sum256([]byte(playerPassword)),
		active: make(map[string]session),
	}, nil
}

func (s *sessions) authenticate(password string) mesa.Role {
	hash := sha256.Sum256([]byte(password))
	master := subtle.ConstantTimeCompare(hash[:], s.master[:])
	player := subtle.ConstantTimeCompare(hash[:], s.player[:])
	if master == 1 {
		return mesa.RoleMaster
	}
	if player == 1 {
		return mesa.RolePlayer
	}
	return ""
}

func (s *sessions) get(r *http.Request) session {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return session{}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	found := s.active[cookie.Value]
	if time.Now().Before(found.expires) {
		return found
	}
	return session{}
}

func (s *sessions) update(r *http.Request, change func(*session)) error {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return errSessionExpired
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.active[cookie.Value]
	if !time.Now().Before(current.expires) {
		return errSessionExpired
	}
	change(&current)
	s.active[cookie.Value] = current
	return nil
}

func (s *sessions) start(w http.ResponseWriter, r *http.Request, role mesa.Role, name string) {
	s.remove(r)
	token := rand.Text()
	now := time.Now()
	s.mu.Lock()
	for id, current := range s.active {
		if !now.Before(current.expires) {
			delete(s.active, id)
		}
	}
	s.active[token] = session{
		role: role, name: name, expires: now.Add(sessionLifetime), marker: rand.Text(),
		privateRolls: []mesa.Roll{},
	}
	s.mu.Unlock()
	http.SetCookie(w, sessionCookie(token, int(sessionLifetime/time.Second)))
}

func (s *sessions) remove(r *http.Request) {
	if cookie, err := r.Cookie(cookieName); err == nil {
		s.mu.Lock()
		delete(s.active, cookie.Value)
		s.mu.Unlock()
	}
}

func sessionCookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: cookieName, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode,
	}
}
