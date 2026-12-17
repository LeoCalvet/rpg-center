//go:build server

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestScreenRoutes(t *testing.T) {
	const index = "<html>Mesa de RPG</html>"
	assets := http.FileServerFS(fstest.MapFS{"index.html": &fstest.MapFile{Data: []byte(index)}})
	handler := routeRequests(http.NotFoundHandler(), assets)

	for _, path := range []string{"/mesa", "/mesa-3d", "/dados", "/dados/privados", "/chamada", "/ficha", "/configuracoes"} {
		t.Run(path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusOK || response.Body.String() != index {
				t.Fatalf("GET %s: status %d, body %q", path, response.Code, response.Body.String())
			}
		})
	}

	for path, destination := range map[string]string{"/": "/mesa", "/?dados": "/dados"} {
		t.Run(path, func(t *testing.T) {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusFound || response.Header().Get("Location") != destination {
				t.Fatalf("GET %s: status %d, location %q", path, response.Code, response.Header().Get("Location"))
			}
		})
	}
}
