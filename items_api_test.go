package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestBoard3DEntitiesVisibilityLockAndMovement(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherMasterCode := createTestTable(t, registry, "porto")
	p1Code := issueTestCode(t, registry, "vale", "ana")
	p2Code := issueTestCode(t, registry, "vale", "bruno")

	server := serveTestRegistry(t, registry)
	master, otherMaster := testClient(t, server), testClient(t, server)
	p1, p2 := testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, otherMaster, server.URL, otherMasterCode, "", http.StatusNoContent)
	login(t, p1, server.URL, p1Code, "Ana", http.StatusNoContent)
	login(t, p2, server.URL, p2Code, "Bruno", http.StatusNoContent)

	send := func(c *http.Client, method, path, body string, status int) []byte {
		t.Helper()
		return request(t, c, server.URL, method, path, "application/json", strings.NewReader(body), status)
	}

	// Mestre lista jogadores ativos da mesa; jogador recebe 403.
	send(p1, "GET", "/api/jogadores", "", http.StatusForbidden)
	playersBody := send(master, "GET", "/api/jogadores", "", http.StatusOK)
	if !bytes.Contains(playersBody, []byte(`"reference":"ana"`)) || !bytes.Contains(playersBody, []byte(`"name":"Ana"`)) {
		t.Fatalf("lista de jogadores inesperada: %s", playersBody)
	}

	// Mestre cria entidade visível de Ana, entidade oculta (emboscada) e promove um bloco de cenário a objeto com PV.
	send(p1, "POST", "/api/mesa-3d/entidades", `{"name":"Hack","kind":"jogador","modelId":"","origin":{"x":2,"y":1,"z":2}}`, http.StatusForbidden)

	heroResp := send(master, "POST", "/api/mesa-3d/entidades",
		`{"name":"Ana","kind":"jogador","modelId":"","origin":{"x":2,"y":1,"z":2},"owner":"ana","hp":12,"maxHp":12,"publicNotes":"Exploradora","privateNotes":"Segredo do mestre"}`,
		http.StatusOK)
	var created struct {
		Entity mesa.Board3DEntity `json:"entity"`
	}
	if err := json.Unmarshal(heroResp, &created); err != nil {
		t.Fatal(err)
	}
	heroID := created.Entity.ID

	send(master, "POST", "/api/mesa-3d/entidades",
		`{"name":"Emboscador","kind":"criatura","modelId":"","origin":{"x":5,"y":1,"z":5},"hidden":true,"privateNotes":"Ataca no turno 2"}`,
		http.StatusOK)

	// Promover um bloco de cenário (3,0,3) em objeto interativo (ponte) com PV.
	promoteResp := send(master, "POST", "/api/mesa-3d/entidades/promover",
		`{"origin":{"x":3,"y":0,"z":3},"name":"Ponte Antiga","kind":"objeto"}`,
		http.StatusOK)
	var promoted struct {
		Entity mesa.Board3DEntity `json:"entity"`
	}
	if err := json.Unmarshal(promoteResp, &promoted); err != nil {
		t.Fatal(err)
	}
	send(master, "PATCH", "/api/mesa-3d/entidades/"+promoted.Entity.ID, `{"hp":30,"maxHp":30}`, http.StatusOK)

	// Jogador lê GET /api/mesa-3d: vê Ana e Ponte Antiga, mas NUNCA vê Emboscador oculto nem notas privadas.
	playerBoardRaw := send(p1, "GET", "/api/mesa-3d", "", http.StatusOK)
	if bytes.Contains(playerBoardRaw, []byte("Emboscador")) || bytes.Contains(playerBoardRaw, []byte("Segredo do mestre")) {
		t.Fatalf("dados privados ou ocultos vazaram para o jogador: %s", playerBoardRaw)
	}
	if !bytes.Contains(playerBoardRaw, []byte("Ponte Antiga")) || !bytes.Contains(playerBoardRaw, []byte("Exploradora")) {
		t.Fatalf("entidades visíveis ausentes para o jogador: %s", playerBoardRaw)
	}

	// Outra mesa não vê nenhuma entidade de vale.
	otherBoardRaw := send(otherMaster, "GET", "/api/mesa-3d", "", http.StatusOK)
	if bytes.Contains(otherBoardRaw, []byte("Ponte Antiga")) || bytes.Contains(otherBoardRaw, []byte("Emboscador")) {
		t.Fatalf("vazamento entre mesas: %s", otherBoardRaw)
	}

	// Ana pode mover seu boneco; Bruno não pode mover o boneco de Ana.
	send(p2, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":3,"y":1,"z":2}}`, http.StatusForbidden)
	send(p1, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":3,"y":1,"z":2}}`, http.StatusOK)

	// Trava individual: bloqueia Ana sem revelar o estado de trava na visualização do jogador; mestre ainda move.
	send(master, "PATCH", "/api/mesa-3d/entidades/"+heroID, `{"locked":true}`, http.StatusOK)
	if raw := send(p1, "GET", "/api/mesa-3d", "", http.StatusOK); bytes.Contains(raw, []byte(`"locked":true`)) {
		t.Fatalf("bloqueio individual não deve mudar a visualização do jogador: %s", raw)
	}
	send(p1, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":4,"y":1,"z":2}}`, http.StatusForbidden)
	send(master, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":4,"y":1,"z":2}}`, http.StatusOK)
	send(master, "PATCH", "/api/mesa-3d/entidades/"+heroID, `{"locked":false}`, http.StatusOK)

	// Trava geral da mesa: bloqueia jogadores sem vazar flag, mestre continua movendo.
	send(p1, "POST", "/api/mesa-3d/movimento", `{"blocked":true}`, http.StatusForbidden)
	send(master, "POST", "/api/mesa-3d/movimento", `{"blocked":true}`, http.StatusOK)
	if raw := send(p1, "GET", "/api/mesa-3d", "", http.StatusOK); bytes.Contains(raw, []byte(`"playerMovementBlocked":true`)) {
		t.Fatalf("bloqueio geral não deve vazar para o jogador: %s", raw)
	}
	send(p1, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":4,"y":1,"z":3}}`, http.StatusForbidden)
	send(master, "POST", "/api/mesa-3d/movimento", `{"blocked":false}`, http.StatusOK)
	send(p1, "POST", "/api/mesa-3d/entidades/"+heroID+"/mover", `{"destination":{"x":4,"y":1,"z":3}}`, http.StatusOK)
}

func TestItemsAndHandoutsIsolation(t *testing.T) {
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	p1Code := issueTestCode(t, registry, "vale", "ana")
	p2Code := issueTestCode(t, registry, "vale", "bruno")

	server := serveTestRegistry(t, registry)
	master, p1, p2 := testClient(t, server), testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, p1, server.URL, p1Code, "Ana", http.StatusNoContent)
	login(t, p2, server.URL, p2Code, "Bruno", http.StatusNoContent)

	send := func(c *http.Client, method, path, body string, status int) []byte {
		t.Helper()
		return request(t, c, server.URL, method, path, "application/json", strings.NewReader(body), status)
	}

	// Jogador não pode enviar pista/handout.
	send(p1, "POST", "/api/pistas", `{"title":"Mapa Secreto","active":true}`, http.StatusForbidden)

	// Mestre envia mapa secreto encontrado na estante APENAS para Ana (com cópia na mochila).
	handoutRaw := send(master, "POST", "/api/pistas",
		`{"title":"Mapa da Estante","text":"Passagem sob o altar","targets":["ana"],"active":true,"addToInventory":true}`,
		http.StatusOK)
	var handout mesa.Handout
	if err := json.Unmarshal(handoutRaw, &handout); err != nil {
		t.Fatal(err)
	}

	var anaState, brunoState mesa.ItemsState
	if err := json.Unmarshal(send(p1, "GET", "/api/itens", "", http.StatusOK), &anaState); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(send(p2, "GET", "/api/itens", "", http.StatusOK), &brunoState); err != nil {
		t.Fatal(err)
	}
	if len(anaState.Handouts) != 1 || len(anaState.Items) != 1 || anaState.UnreadCount != 1 {
		t.Fatalf("Ana deveria receber pista + item não lido: %+v", anaState)
	}
	if len(brunoState.Handouts) != 0 || len(brunoState.Items) != 0 {
		t.Fatalf("Bruno não deveria ver pista/item secreto de Ana: %+v", brunoState)
	}

	// Ana marca como lido e ajusta quantidade; Bruno não consegue alterar nem apagar item de Ana.
	send(p1, "POST", "/api/itens/lidos", "", http.StatusNoContent)
	itemID := anaState.Items[0].ID
	send(p2, "PATCH", "/api/itens/"+itemID, `{"quantity":9}`, http.StatusForbidden)
	send(p2, "DELETE", "/api/itens/"+itemID, "", http.StatusForbidden)
	send(p1, "PATCH", "/api/itens/"+itemID, `{"quantity":2}`, http.StatusOK)

	// Mestre desativa a pista da tela: some dos handouts ativos de Ana, mas continua na mochila dela.
	send(master, "PATCH", "/api/pistas/"+handout.ID, `{"active":false}`, http.StatusOK)
	if err := json.Unmarshal(send(p1, "GET", "/api/itens", "", http.StatusOK), &anaState); err != nil {
		t.Fatal(err)
	}
	if len(anaState.Handouts) != 0 || len(anaState.Items) != 1 || anaState.Items[0].Quantity != 2 || anaState.UnreadCount != 0 {
		t.Fatalf("estado final inesperado para Ana: %+v", anaState)
	}
}
