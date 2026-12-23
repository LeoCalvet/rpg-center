package main

import (
	"crypto/rand"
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
	mesa.Access
	store        *mesa.Store
	name         string
	expires      time.Time
	privateRolls []mesa.Roll
	// Separate from the cookie; tabs use this marker to discard stale UI.
	marker string
}

type sessions struct {
	registry *mesa.Registry
	mu       sync.Mutex
	active   map[string]session
}

func newSessions(registry *mesa.Registry) *sessions {
	return &sessions{registry: registry, active: make(map[string]session)}
}

func (s *sessions) get(r *http.Request) (session, error) {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return session{}, errSessionExpired
	}
	s.mu.Lock()
	found := s.active[cookie.Value]
	s.mu.Unlock()
	if !time.Now().Before(found.expires) {
		return session{}, errSessionExpired
	}
	valid, err := s.registry.Valid(found.Access)
	if err != nil {
		return session{}, err
	}
	if !valid {
		_ = s.remove(r, "")
		return session{}, errSessionExpired
	}
	return found, nil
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

func (s *sessions) start(w http.ResponseWriter, r *http.Request, current session) {
	_ = s.remove(r, "")
	token := rand.Text()
	now := time.Now()
	s.mu.Lock()
	for id, current := range s.active {
		if !now.Before(current.expires) {
			delete(s.active, id)
		}
	}
	current.expires = now.Add(sessionLifetime)
	current.marker = rand.Text()
	current.privateRolls = []mesa.Roll{}
	s.active[token] = current
	s.mu.Unlock()
	http.SetCookie(w, sessionCookie(token, int(sessionLifetime/time.Second)))
}

func (s *sessions) remove(r *http.Request, marker string) error {
	if cookie, err := r.Cookie(cookieName); err == nil {
		s.mu.Lock()
		defer s.mu.Unlock()
		if marker != "" && marker != s.active[cookie.Value].marker {
			return errSessionExpired
		}
		delete(s.active, cookie.Value)
	}
	return nil
}

func (s *sessions) activePlayers(table string) map[string]string {
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	online := make(map[string]string)
	for _, current := range s.active {
		if current.Table == table && current.Role == mesa.RolePlayer && now.Before(current.expires) {
			online[current.Reference] = current.name
		}
	}
	return online
}

func sessionCookie(value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: cookieName, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode,
	}
}
