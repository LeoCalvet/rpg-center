package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestLocalAdminCommandsPrintCodesOnlyOnIssuance(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	run := func(args ...string) string {
		t.Helper()
		var output bytes.Buffer
		if err := runAdmin(registry, args, &output); err != nil {
			t.Fatal(err)
		}
		return strings.TrimSpace(output.String())
	}
	masterCode := run("mesa", "criar", "vale")
	playerCode := run("codigo", "emitir", "vale", "convite-1")
	for _, code := range []string{masterCode, playerCode} {
		if _, err := registry.Authenticate(code); err != nil {
			t.Fatal("o comando deve imprimir um código autenticável")
		}
	}
	if listing := run("mesa", "listar"); !strings.Contains(listing, "vale") ||
		!strings.Contains(listing, "convite-1") || !strings.Contains(listing, "mestre") ||
		strings.Contains(listing, masterCode) || strings.Contains(listing, playerCode) {
		t.Fatal("a listagem deve mostrar apenas referências e situação")
	}
	run("codigo", "revogar", "vale", "convite-1")
	if _, err := registry.Authenticate(playerCode); err == nil {
		t.Fatal("o comando não revogou o acesso")
	}
	if listing := run("mesa", "listar"); !strings.Contains(listing, "convite-1 (revogado)") {
		t.Fatalf("listagem omitiu a revogação: %s", listing)
	}
	if _, err := registry.Authenticate(masterCode); err != nil {
		t.Fatal("revogar o jogador afetou o mestre")
	}
}
