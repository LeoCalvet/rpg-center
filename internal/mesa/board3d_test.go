package mesa

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestBoard3DDoesNotReplaceSavedSceneMissingAnchor(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	const original = `[{"x":1,"y":0,"z":0}]`
	if err := os.WriteFile(store.board3DPath(), []byte(original), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ViewBoard3D(RoleMaster); err == nil {
		t.Fatal("um arquivo existente sem a âncora deveria retornar erro")
	}
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{Action: "remove", Origin: &Board3DCell{X: 1}}); err == nil {
		t.Fatal("uma edição não deveria sobrescrever o cenário inválido")
	}
	contents, err := os.ReadFile(store.board3DPath())
	if err != nil || string(contents) != original {
		t.Fatalf("arquivo original alterado: %q, %v", contents, err)
	}
}

func TestBoard3DCanBuildFromAnchorAfterRemovingFloor(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mesa.json")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	board, err := store.ViewBoard3D(RoleMaster)
	if err != nil {
		t.Fatal(err)
	}
	for _, block := range board.Cells {
		cell := block.Board3DCell
		if cell == board.Anchor {
			continue
		}
		if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{Action: "remove", Origin: &cell}); err != nil {
			t.Fatalf("remover %+v: %v", cell, err)
		}
	}
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{Action: "remove", Origin: &board.Anchor}); !errors.Is(err, ErrBoard3DAnchor) {
		t.Fatalf("a remoção da âncora retornou %v", err)
	}
	fresh, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	saved, err := fresh.ViewBoard3D(RoleMaster)
	if err != nil || !slices.Equal(saved.Cells, []Board3DBlock{{Board3DCell: board.Anchor}}) {
		t.Fatalf("esperava apenas a âncora após reabrir: %+v, %v", saved, err)
	}
	for _, face := range []Board3DCell{{X: 1}, {X: -1}, {Y: 1}, {Y: -1}, {Z: 1}, {Z: -1}} {
		edited, err := fresh.EditBoard3D(RoleMaster, Board3DEdit{Action: "add", Origin: &saved.Anchor, Face: &face})
		if err != nil || edited.blockIndex(face) < 0 {
			t.Fatalf("construir na face %+v: %+v, %v", face, edited, err)
		}
	}
}

func TestBoard3DLibraryAddsSideWallWithoutMovingExistingModels(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	// The original shapes folder can already have been removed after moving its models.
	const previous = `{"folders":[{"id":"geral","name":"Geral"},{"id":"ruinas","name":"Ruínas"}],"models":[{"id":"parede","name":"Parede","folderId":"ruinas"}]}`
	if err := os.WriteFile(store.board3DLibraryPath(), []byte(previous), 0600); err != nil {
		t.Fatal(err)
	}
	library, err := store.ViewBoard3DLibrary(RoleMaster)
	if err != nil {
		t.Fatal(err)
	}
	want := []Board3DModel{
		{ID: "parede", Name: "Parede", FolderID: "ruinas"},
		{ID: "parede-lateral", Name: "Parede lateral", FolderID: "geral"},
	}
	if !slices.Equal(library.Models, want) {
		t.Fatalf("biblioteca antiga após incluir a parede lateral: %+v", library.Models)
	}
}
