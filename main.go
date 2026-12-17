//go:build server

package main

import (
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/calvet/mesa-rpg/internal/mesa"
	"github.com/wailsapp/wails/v3/pkg/application"
)

func main() {
	dataDir := os.Getenv("MESA_DATA_DIR")
	if dataDir == "" {
		config, err := os.UserConfigDir()
		if err != nil {
			log.Fatalf("defina MESA_DATA_DIR: %v", err)
		}
		dataDir = filepath.Join(config, "mesa-rpg", "dados")
	}
	registry := mesa.NewRegistry(dataDir)
	if len(os.Args) > 1 {
		if err := runAdmin(registry, os.Args[1:], os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}

	frontend := os.Getenv("MESA_FRONTEND_DIR")
	if frontend == "" {
		frontend = "frontend/dist"
	}
	if _, err := os.Stat(filepath.Join(frontend, "index.html")); err != nil {
		log.Fatalf("interface não encontrada em %s; compile o frontend: %v", frontend, err)
	}
	api := newAPI(registry)
	app := application.New(application.Options{
		Name:   "Mesa de RPG",
		Server: application.ServerOptions{Host: "127.0.0.1", Port: 8080},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(os.DirFS(frontend)),
			Middleware: func(next http.Handler) http.Handler {
				return routeRequests(api, next)
			},
		},
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func routeRequests(api, assets http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
			api.ServeHTTP(w, r)
			return
		}
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			switch r.URL.Path {
			case "/":
				destination := "/mesa"
				if r.URL.Query().Has("dados") {
					destination = "/dados"
				}
				http.Redirect(w, r, destination, http.StatusFound)
				return
			case "/mesa", "/mesa-3d", "/dados", "/dados/privados", "/chamada", "/ficha", "/configuracoes":
				r = r.Clone(r.Context())
				r.URL.Path = "/"
			}
		}
		assets.ServeHTTP(w, r)
	})
}
