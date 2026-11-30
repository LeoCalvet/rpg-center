package mesa

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
)

func TestPlayersCanMoveUnlockedTokensButCannotMoveLockedTokensOrChangeLocks(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}

	token := Token{
		ID:       "hero",
		Name:     "Heroi",
		FolderID: "geral",
	}
	if err := store.CreateToken(RoleMaster, token, portrait(t)); err != nil {
		t.Fatal(err)
	}
	if err := store.PlaceToken(RoleMaster, token.ID, 20, 30); err != nil {
		t.Fatal(err)
	}
	if err := store.MoveToken(RolePlayer, token.ID, 25, 35); err != nil {
		t.Fatalf("jogador deveria mover token desbloqueado: %v", err)
	}

	if err := store.SetTokenLocked(RoleMaster, token.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := store.MoveToken(RolePlayer, token.ID, 40, 50); !errors.Is(err, ErrForbidden) {
		t.Fatalf("movimento de token bloqueado deveria ser negado, recebeu %v", err)
	}
	if err := store.SetTokenLocked(RolePlayer, token.ID, false); !errors.Is(err, ErrForbidden) {
		t.Fatalf("jogador não deveria alterar bloqueio, recebeu %v", err)
	}

	if err := store.MoveToken(RoleMaster, token.ID, 60, 70); err != nil {
		t.Fatalf("mestre deveria mover token bloqueado: %v", err)
	}
	view, err := store.View(RolePlayer, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got := view.State.Board.Tokens[0]; got.X != 60 || got.Y != 70 || !got.Locked {
		t.Fatalf("estado final inesperado: %+v", got)
	}
}

func TestPublicRollsAreRetainedAndPrivateRollsAreNotPublished(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}

	first, err := store.PublicRoll(RolePlayer, oneDie(20), "Raquel")
	if err != nil {
		t.Fatal(err)
	}
	second, err := store.PublicRoll(RoleMaster, oneDie(6), "Mestre")
	if err != nil {
		t.Fatal(err)
	}
	private, err := store.PrivateRoll(RoleMaster, oneDie(100))
	if err != nil {
		t.Fatal(err)
	}
	if private.Value < 1 || private.Value > 100 {
		t.Fatalf("resultado privado fora do intervalo: %+v", private)
	}

	zero := uint64(0)
	after, err := store.View(RolePlayer, &zero, 0)
	if err != nil {
		t.Fatal(err)
	}
	events := after.Events
	if len(events) != 2 {
		t.Fatalf("esperava as duas rolagens públicas no histórico, recebeu %d", len(events))
	}
	if events[0].Cursor >= events[1].Cursor {
		t.Fatalf("cursores fora de ordem: %d e %d", events[0].Cursor, events[1].Cursor)
	}
	if !reflect.DeepEqual(events[0].Roll, first) {
		t.Fatalf("primeira rolagem não foi publicada: %+v", events[0])
	}
	if !reflect.DeepEqual(events[1].Roll, second) || after.Cursor != 2 {
		t.Fatalf("segunda rolagem não foi publicada: %+v", events[1])
	}
}

func TestBoardAndPublicRollsSurviveReopeningTheStore(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "state.json")
	store, err := Open(statePath)
	if err != nil {
		t.Fatal(err)
	}

	token := Token{
		ID:       "map-token",
		Name:     "Guarda",
		FolderID: "geral",
	}
	if err := store.CreateToken(RoleMaster, token, portrait(t)); err != nil {
		t.Fatal(err)
	}
	if err := store.PlaceToken(RoleMaster, token.ID, 12, 84); err != nil {
		t.Fatal(err)
	}
	roll, err := store.PublicRoll(RolePlayer, []DiceGroup{{Sides: 6, Count: 2}, {Sides: 8, Count: 1}}, "Tiago")
	if err != nil {
		t.Fatal(err)
	}

	reopened, err := Open(statePath)
	if err != nil {
		t.Fatal(err)
	}
	zero := uint64(0)
	restored, err := reopened.View(RolePlayer, &zero, 0)
	if err != nil {
		t.Fatal(err)
	}
	board := restored.State.Board
	if len(board.Tokens) != 1 || board.Tokens[0].X != 12 {
		t.Fatalf("token não foi restaurado: %+v", board)
	}
	img, err := reopened.OpenMedia(RolePlayer, board.Tokens[0].MediaID)
	if err != nil {
		t.Fatal(err)
	}
	img.Close()
	events := restored.Events
	if len(events) != 1 || !reflect.DeepEqual(events[0].Roll, roll) || events[0].Roll.Author != "Tiago" {
		t.Fatalf("rolagem pública não foi restaurada: %+v", events)
	}
}

func TestLegacyTokenHasDefaultSizeAndResizeSurvivesReopening(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	legacy := `{
		"revision": 7,
		"board": {"tokens": [{"id": "guard", "name": "Guarda", "x": 12, "y": 84, "locked": true}]},
		"library": {"folders": [{"id": "geral", "name": "Geral"}], "tokens": []},
		"rolls": [{"sides": 6, "value": 4}]
	}`
	if err := os.WriteFile(path, []byte(legacy), 0600); err != nil {
		t.Fatal(err)
	}
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	view, err := store.View(RolePlayer, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	token := view.State.Board.Tokens[0]
	if token.SizePercent != 100 {
		t.Fatalf("token antigo sem tamanho padrão: %+v", token)
	}
	if err := store.ResizeToken(RolePlayer, token.ID, 75); !errors.Is(err, ErrForbidden) {
		t.Fatalf("jogador não deveria redimensionar, recebeu %v", err)
	}
	if err := store.ResizeToken(RoleMaster, token.ID, 75); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	zero := uint64(0)
	restored, err := reopened.View(RolePlayer, &zero, 0)
	if err != nil {
		t.Fatal(err)
	}
	token.SizePercent = 75
	if got := restored.State.Board.Tokens[0]; got != token {
		t.Fatalf("token redimensionado não foi restaurado: %+v, esperava %+v", got, token)
	}
	if got := restored.Events[0].Roll.Author; got != "Autor desconhecido" {
		t.Fatalf("rolagem antiga sem rótulo de autor: %q", got)
	}
}

func TestOnlyPlacedImagesAndBackgroundAreVisibleToPlayers(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.CreateFolder(RoleMaster, Folder{ID: "npc", Name: "NPCs"}); err != nil {
		t.Fatal(err)
	}
	token := Token{ID: "guard", Name: "Guarda", FolderID: "geral"}
	if err := store.CreateToken(RoleMaster, token, portrait(t)); err != nil {
		t.Fatal(err)
	}
	if err := store.SetTokenFolder(RoleMaster, token.ID, "npc"); err != nil {
		t.Fatal(err)
	}
	master, err := store.View(RoleMaster, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	item := master.State.Library.Tokens[0]
	if item.FolderID != "npc" {
		t.Fatalf("pasta não atualizada: %+v", item)
	}
	if img, err := store.OpenMedia(RolePlayer, item.MediaID); !errors.Is(err, ErrNotFound) {
		if img != nil {
			img.Close()
		}
		t.Fatalf("imagem fora do tabuleiro disponível ao jogador: %v", err)
	}
	player, err := store.View(RolePlayer, nil, 0)
	if err != nil || player.State.Library != nil {
		t.Fatalf("biblioteca vazou: %+v, %v", player.State, err)
	}
	if err := store.SetBackground(RoleMaster, portrait(t)); err != nil {
		t.Fatal(err)
	}
	img, err := store.OpenMedia(RolePlayer, item.MediaID)
	if err != nil {
		t.Fatal(err)
	}
	img.Close()
}

func TestConcurrentPublicRollsAreAllPersisted(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	const count = 16
	var requests sync.WaitGroup
	for range count {
		requests.Go(func() {
			if _, err := store.PublicRoll(RolePlayer, oneDie(6), "Raquel"); err != nil {
				t.Error(err)
			}
		})
	}
	requests.Wait()
	reopened, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	zero := uint64(0)
	got, err := reopened.View(RolePlayer, &zero, 0)
	if err != nil || got.Cursor != count || len(got.Events) != count {
		t.Fatalf("rolagens perdidas: %+v (%v)", got, err)
	}
	for i, event := range got.Events {
		if event.Cursor != uint64(i+1) || event.Roll.Sides != 6 || event.Roll.Value < 1 || event.Roll.Value > 6 {
			t.Fatalf("evento inválido: %+v", event)
		}
	}
}

func TestFailedWriteDoesNotPublishAChange(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := store.PublicRoll(RolePlayer, oneDie(6), "Raquel"); err == nil {
		t.Fatal("gravação deveria falhar")
	}
	got, err := store.View(RolePlayer, nil, 0)
	if err != nil || got.Cursor != 0 {
		t.Fatalf("gravação falha apareceu na mesa: %+v (%v)", got, err)
	}
}

func oneDie(sides int) []DiceGroup {
	return []DiceGroup{{Sides: sides, Count: 1}}
}

func portrait(t *testing.T) []byte {
	t.Helper()
	var contents bytes.Buffer
	if err := png.Encode(&contents, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return contents.Bytes()
}
