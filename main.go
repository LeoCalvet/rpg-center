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
	frontend := os.Getenv("MESA_FRONTEND_DIR")
	if frontend == "" {
		frontend = "frontend/dist"
	}
	if _, err := os.Stat(filepath.Join(frontend, "index.html")); err != nil {
		log.Fatalf("interface não encontrada em %s; compile o frontend: %v", frontend, err)
	}
	dataDir := os.Getenv("MESA_DATA_DIR")
	if dataDir == "" {
		config, err := os.UserConfigDir()
		if err != nil {
			log.Fatalf("defina MESA_DATA_DIR: %v", err)
		}
		dataDir = filepath.Join(config, "mesa-rpg", "dados")
	}
	store, err := mesa.Open(filepath.Join(dataDir, "mesa.json"))
	if err != nil {
		log.Fatal(err)
	}
	api, err := newAPI(store, os.Getenv("MESA_SENHA_MESTRE"), os.Getenv("MESA_SENHA_JOGADORES"))
	if err != nil {
		log.Fatal(err)
	}

	app := application.New(application.Options{
		Name:   "Mesa de RPG",
		Server: application.ServerOptions{Host: "127.0.0.1", Port: 8080},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(os.DirFS(frontend)),
			Middleware: func(next http.Handler) http.Handler {
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/api/") {
						api.ServeHTTP(w, r)
						return
					}
					next.ServeHTTP(w, r)
				})
			},
		},
	})
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
