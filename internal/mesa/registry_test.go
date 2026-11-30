package mesa

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRegistryIssuesDistinctReusableCodesAndRevokesIndependently(t *testing.T) {
	dir := t.TempDir()
	registry := NewRegistry(dir)
	master, err := registry.Create("vale", false)
	if err != nil {
		t.Fatal(err)
	}
	first, err := registry.Issue("vale", "convite-1")
	if err != nil {
		t.Fatal(err)
	}
	second, err := registry.Issue("vale", "convite-2")
	if err != nil {
		t.Fatal(err)
	}
	otherMaster, err := registry.Create("porto", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := registry.Issue("vale", "convite-1"); !errors.Is(err, ErrConflict) {
		t.Fatalf("emissão duplicada: %v", err)
	}

	saved, err := os.ReadFile(filepath.Join(dir, "acessos.json"))
	if err != nil {
		t.Fatal(err)
	}
	seen := make(map[string]bool)
	reopened := NewRegistry(dir)
	for _, test := range []struct {
		code, table, ref string
		role             Role
	}{{master, "vale", "mestre", RoleMaster}, {first, "vale", "convite-1", RolePlayer},
		{second, "vale", "convite-2", RolePlayer}, {otherMaster, "porto", "mestre", RoleMaster}} {
		raw, err := base64.RawURLEncoding.DecodeString(test.code)
		if err != nil || len(raw) != 32 || seen[test.code] || bytes.Contains(saved, []byte(test.code)) {
			t.Fatal("esperava um código distinto de 32 bytes, ausente do disco")
		}
		seen[test.code] = true
		for range 2 {
			access, err := reopened.Authenticate(test.code)
			if err != nil || access.Table != test.table || access.Reference != test.ref || access.Role != test.role {
				t.Fatalf("acesso incorreto para %s/%s", test.table, test.ref)
			}
		}
	}
	if _, err := reopened.Authenticate(strings.Repeat("A", 43)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("código inválido: %v", err)
	}
	old, err := reopened.Authenticate(first)
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Revoke("vale", "convite-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := reopened.Authenticate(first); !errors.Is(err, ErrForbidden) {
		t.Fatalf("código ainda válido: %v", err)
	}
	tables, err := reopened.List()
	if err != nil || len(tables) != 2 || tables[1].ID != "vale" || len(tables[1].Codes) != 3 ||
		tables[1].Codes[0].Reference != "convite-1" || tables[1].Codes[0].Active || !tables[1].Codes[1].Active {
		t.Fatalf("referências após revogação: %+v (%v)", tables, err)
	}
	replacement, err := registry.Issue("vale", "convite-1")
	if err != nil {
		t.Fatal(err)
	}
	fresh, err := reopened.Authenticate(replacement)
	if err != nil || fresh.Reference != old.Reference || fresh.Table != old.Table {
		t.Fatal("reemitir deve preservar a identidade")
	}
	if valid, err := reopened.Valid(old); err != nil || valid {
		t.Fatalf("a sessão antiga voltou a ser aceita: %v (%v)", valid, err)
	}
	if _, err := reopened.Authenticate(second); err != nil {
		t.Fatalf("outro jogador perdeu o acesso: %v", err)
	}
}

func TestRegistrySerializesConcurrentIssuance(t *testing.T) {
	dir := t.TempDir()
	registry := NewRegistry(dir)
	if _, err := registry.Create("vale", false); err != nil {
		t.Fatal(err)
	}
	const invites = "abcdefghijklmnop"
	results := make(chan error, len(invites))
	for _, ref := range invites {
		go func() {
			_, err := NewRegistry(dir).Issue("vale", string(ref))
			results <- err
		}()
	}
	for range invites {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	tables, err := registry.List()
	if err != nil || len(tables) != 1 || len(tables[0].Codes) != 1+len(invites) {
		t.Fatalf("emissões concorrentes perdidas: %+v (%v)", tables, err)
	}
}

func TestRegistryRegistersLegacyFilesInPlaceOnlyOnce(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mesa.json")
	legacy, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	imageBytes := portrait(t)
	if err := legacy.SetBackground(RoleMaster, imageBytes); err != nil {
		t.Fatal(err)
	}
	if err := legacy.CreateToken(RoleMaster, Token{ID: "veterano", Name: "Veterano", FolderID: "geral"}, imageBytes); err != nil {
		t.Fatal(err)
	}
	if err := legacy.PlaceToken(RoleMaster, "veterano", 7, 8); err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.PublicRoll(RoleMaster, []DiceGroup{{Sides: 6, Count: 1}}, "Mestre antigo"); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	registry := NewRegistry(dir)
	regular, err := registry.Create("nova", false)
	if err != nil {
		t.Fatal(err)
	}
	code, err := registry.Create("original", true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := registry.Create("copia", true); !errors.Is(err, ErrConflict) {
		t.Fatalf("registrou o legado duas vezes: %v", err)
	}
	original, err := registry.Authenticate(code)
	if err != nil || registry.StorePath(original) != path {
		t.Fatal("registro não abriu o arquivo legado")
	}
	other, err := registry.Authenticate(regular)
	if err != nil || registry.StorePath(other) != filepath.Join(dir, "mesas", "nova", "mesa.json") {
		t.Fatal("nova mesa não ganhou um arquivo separado")
	}
	after, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("registrar a mesa alterou o arquivo legado")
	}
	reopened, err := Open(registry.StorePath(original))
	if err != nil {
		t.Fatal(err)
	}
	start := uint64(0)
	view, err := reopened.View(RoleMaster, &start, 0)
	if err != nil || view.Cursor != 1 || view.Events[0].Roll.Author != "Mestre antigo" ||
		view.State.Board.Tokens[0].X != 7 || view.State.Library.Tokens[0].ID != "veterano" {
		t.Fatalf("estado legado não preservado: %+v (%v)", view, err)
	}
	file, err := reopened.OpenMedia(RolePlayer, view.State.Board.Background)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	image, err := io.ReadAll(file)
	if err != nil || !bytes.Equal(image, imageBytes) {
		t.Fatal("imagem legada mudou")
	}
}

func TestRegistryRejectsMissingLegacyAndUnsafeReferences(t *testing.T) {
	registry := NewRegistry(t.TempDir())
	if _, err := registry.Create("legado", true); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("esperava um arquivo legado existente: %v", err)
	}
	if _, err := registry.Create("../legado", false); !errors.Is(err, ErrInvalid) {
		t.Fatalf("referência insegura: %v", err)
	}
	if tables, err := registry.List(); err != nil || len(tables) > 0 {
		t.Fatalf("registros inesperados: %+v (%v)", tables, err)
	}
}
