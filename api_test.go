package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestSessionsOnlyReceiveTheirOwnPrivateRollAndEveryPublicRoll(t *testing.T) {
	server, masterCode, playerCode := testServer(t)
	master := testClient(t, server)
	player := testClient(t, server)
	otherMaster := testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Jogador de teste", http.StatusNoContent)
	login(t, otherMaster, server.URL, masterCode, "", http.StatusNoContent)

	playerInitial := readView(t, player, server.URL, "/api/mesa")
	if playerInitial.State == nil || playerInitial.State.Library != nil || playerInitial.Cursor != 0 {
		t.Fatalf("estado inicial do jogador: %+v", playerInitial)
	}
	if masterInitial := readView(t, master, server.URL, "/api/mesa"); masterInitial.State.Library == nil {
		t.Fatalf("biblioteca ausente para o mestre: %+v", masterInitial)
	}
	browsers := []*http.Client{player, otherMaster}
	beforePrivate := make([][]byte, len(browsers))
	for i, browser := range browsers {
		beforePrivate[i] = request(t, browser, server.URL, "GET", "/api/mesa?after=0&revision=1", "", nil, http.StatusOK)
	}
	privateBody := request(t, master, server.URL, "POST", "/api/dados/privados", "application/json",
		strings.NewReader(`{"sides":100}`), http.StatusOK)
	var private mesa.Roll
	if err := json.Unmarshal(privateBody, &private); err != nil || private.Sides != 100 || private.Value < 1 || private.Value > 100 || private.Author != "Mestre" {
		t.Fatalf("rolagem privada inválida: %s (%v)", privateBody, err)
	}
	for i, browser := range browsers {
		// Compare the actual payload: a private roll must not even advance a cursor.
		body := request(t, browser, server.URL, "GET", "/api/mesa?after=0&revision=1", "", nil, http.StatusOK)
		if !bytes.Equal(body, beforePrivate[i]) {
			t.Fatalf("o polling revelou uma rolagem privada: %s", body)
		}
	}
	request(t, player, server.URL, "POST", "/api/dados/privados", "application/json",
		strings.NewReader(`{"sides":100}`), http.StatusForbidden)
	request(t, master, server.URL, "POST", "/api/dados/publicos", "application/json",
		strings.NewReader(`{"sides":4}`), http.StatusNoContent)
	request(t, player, server.URL, "POST", "/api/dados/publicos", "application/json",
		strings.NewReader(`{"sides":20}`), http.StatusNoContent)
	for _, browser := range []*http.Client{master, player, otherMaster} {
		view := readView(t, browser, server.URL, "/api/mesa?after=0&revision=1")
		if view.Cursor != 2 || len(view.Events) != 2 || view.Events[0].Roll.Sides != 4 || view.Events[1].Roll.Sides != 20 {
			t.Fatalf("esperava as duas rolagens públicas em ordem: %+v", view)
		}
		if next := readView(t, browser, server.URL, "/api/mesa?after=2&revision=1"); len(next.Events) != 0 {
			t.Fatalf("o cursor retornou rolagens já entregues: %+v", next)
		}
	}
}

func TestPrivateHistoryIsScopedToTheRollingSession(t *testing.T) {
	server, masterCode, playerCode := testServer(t)
	master := testClient(t, server)
	otherMaster := testClient(t, server)
	player := testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, otherMaster, server.URL, masterCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)

	for range 10 {
		request(t, master, server.URL, "POST", "/api/dados/privados", "application/json",
			strings.NewReader(`{"sides":100}`), http.StatusOK)
	}
	readHistory := func(client *http.Client, after string, cursor uint64, count int) {
		t.Helper()
		body := request(t, client, server.URL, "GET", "/api/mesa?after=0&privateAfter="+after, "", nil, http.StatusOK)
		var view struct {
			mesa.View
			Private *struct {
				Cursor uint64
				Rolls  []mesa.Roll
			}
		}
		if err := json.Unmarshal(body, &view); err != nil {
			t.Fatal(err)
		}
		if view.Cursor != 0 || len(view.Events) != 0 ||
			view.Private == nil || view.Private.Cursor != cursor || len(view.Private.Rolls) != count {
			t.Fatalf("histórico privado inesperado: %s", body)
		}
	}
	readHistory(master, "0", 10, 10)
	readHistory(master, "9", 10, 1)
	readHistory(master, "10", 10, 0)
	readHistory(otherMaster, "0", 0, 0)
	body := request(t, player, server.URL, "GET", "/api/mesa?after=0&privateAfter=0", "", nil, http.StatusOK)
	if bytes.Contains(body, []byte(`"private"`)) || !bytes.Contains(body, []byte(`"events":[]`)) {
		t.Fatalf("rolagem privada enviada ao jogador: %s", body)
	}
	request(t, master, server.URL, "DELETE", "/api/sessao", "", nil, http.StatusNoContent)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	readHistory(master, "0", 0, 0)
}

func TestMixedRollPublishesOneCompleteEventAndValidatesTheWholeRequest(t *testing.T) {
	server, masterCode, playerCode := testServer(t)
	player := testClient(t, server)
	master := testClient(t, server)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	public := "/api/dados/publicos"
	mixed := `{"dice":[{"sides":6,"count":2},{"sides":8,"count":1}]}`
	for _, invalid := range []string{
		`{"dice":[]}`,
		`{"dice":[{"sides":6,"count":2},{"sides":3,"count":1}]}`,
		`{"dice":[{"sides":6,"count":20},{"sides":8,"count":1}]}`,
		`{"dice":[{"sides":6,"count":0}]}`,
		`{"dice":[{"sides":6,"count":-1}]}`,
		`{"dice":[{"sides":6,"count":1},{"sides":6,"count":1}]}`,
		`{"sides":6,"dice":[{"sides":8,"count":1}]}`,
	} {
		request(t, player, server.URL, "POST", public, "application/json", strings.NewReader(invalid), http.StatusBadRequest)
	}
	request(t, player, server.URL, "POST", public, "application/json", strings.NewReader(mixed), http.StatusNoContent)
	poll := "/api/mesa?after=0&privateAfter=0"
	publicView := readView(t, master, server.URL, poll)
	if publicView.Cursor != 1 || len(publicView.Events) != 1 {
		t.Fatalf("esperava um evento público completo: %+v", publicView)
	}

	checkRoll := func(roll mesa.Roll, author string) {
		t.Helper()
		if roll.Author != author || len(roll.Dice) != 2 ||
			roll.Dice[0].Sides != 6 || len(roll.Dice[0].Values) != 2 ||
			roll.Dice[1].Sides != 8 || len(roll.Dice[1].Values) != 1 {
			t.Fatalf("rolagem mista inválida: %+v", roll)
		}
		total := 0
		for _, group := range roll.Dice {
			for _, value := range group.Values {
				if value < 1 || value > group.Sides {
					t.Fatalf("resultado fora da faixa: %+v", roll)
				}
				total += value
			}
		}
		if roll.Value != total {
			t.Fatalf("soma incorreta: %+v", roll)
		}
	}
	checkRoll(publicView.Events[0].Roll, "Nina")
	request(t, player, server.URL, "POST", "/api/dados/privados", "application/json", strings.NewReader(mixed), http.StatusForbidden)
	private := request(t, master, server.URL, "POST", "/api/dados/privados", "application/json", strings.NewReader(mixed), http.StatusOK)
	var privateRoll mesa.Roll
	if err := json.Unmarshal(private, &privateRoll); err != nil {
		t.Fatal(err)
	}
	checkRoll(privateRoll, "Mestre")
	if view := readView(t, player, server.URL, "/api/mesa?after=1&privateAfter=0"); view.Cursor != 1 || len(view.Events) != 0 {
		t.Fatalf("rolagem mista privada foi publicada: %+v", view)
	}
}

func TestPublicRollAuthorsComeFromTheirSessions(t *testing.T) {
	server, masterCode, playerCode := testServer(t)
	master := testClient(t, server)
	player := testClient(t, server)
	otherPlayer := testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	for _, entry := range []struct {
		client *http.Client
		name   string
	}{{player, "  Lívia  "}, {otherPlayer, "João"}} {
		login(t, entry.client, server.URL, playerCode, entry.name, http.StatusNoContent)
	}

	request(t, player, server.URL, "POST", "/api/dados/publicos", "application/json",
		strings.NewReader(`{"sides":20,"author":"João"}`), http.StatusBadRequest)
	for _, client := range []*http.Client{player, otherPlayer, master} {
		request(t, client, server.URL, "POST", "/api/dados/publicos", "application/json",
			strings.NewReader(`{"sides":20}`), http.StatusNoContent)
	}
	request(t, master, server.URL, "PATCH", "/api/sessao", "application/json",
		strings.NewReader(`{"name":"Outro mestre"}`), http.StatusForbidden)
	request(t, player, server.URL, "PATCH", "/api/sessao", "application/json",
		strings.NewReader(`{"name":" "}`), http.StatusBadRequest)
	request(t, player, server.URL, "PATCH", "/api/sessao", "application/json",
		strings.NewReader(`{"name":"  Lívia Nova  "}`), http.StatusNoContent)
	for _, client := range []*http.Client{player, otherPlayer} {
		request(t, client, server.URL, "POST", "/api/dados/publicos", "application/json",
			strings.NewReader(`{"sides":4}`), http.StatusNoContent)
	}
	for _, client := range []*http.Client{master, player, otherPlayer} {
		view := readView(t, client, server.URL, "/api/mesa?after=0&revision=1")
		if len(view.Events) != 5 {
			t.Fatalf("esperava cinco rolagens: %+v", view.Events)
		}
		for i, name := range []string{"Lívia", "João", "Mestre", "Lívia Nova", "João"} {
			if got := view.Events[i].Roll.Author; got != name {
				t.Fatalf("autor da rolagem %d: %q, esperava %q", i+1, got, name)
			}
		}
	}
}

func TestPlayerLoginValidatesName(t *testing.T) {
	server, _, playerCode := testServer(t)
	player := testClient(t, server)
	for _, name := range []string{"", " \t ", "Ana\nLuísa", strings.Repeat("界", 41)} {
		response := login(t, player, server.URL, playerCode, name, http.StatusBadRequest)
		if !bytes.Contains(response, []byte("nome")) {
			t.Fatalf("resposta não explica o campo inválido: %s", response)
		}
	}
	request(t, player, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
	login(t, player, server.URL, playerCode, strings.Repeat("界", 40), http.StatusNoContent)
}

func TestMasterManagesBoardAndPlayerOnlyMovesUnlockedTokens(t *testing.T) {
	server, masterCode, playerCode := testServer(t)
	master := testClient(t, server)
	player := testClient(t, server)
	request(t, player, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Jogador de teste", http.StatusNoContent)

	send := func(client *http.Client, path, body string, status int) {
		t.Helper()
		request(t, client, server.URL, "POST", path, "application/json", strings.NewReader(body), status)
	}
	var portrait bytes.Buffer
	if err := png.Encode(&portrait, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}

	send(player, "/api/pastas", `{"name":"Segredo"}`, http.StatusForbidden)
	request(t, player, server.URL, "POST", "/api/fundo", "image/png", bytes.NewReader(portrait.Bytes()), http.StatusForbidden)
	request(t, player, server.URL, "POST", "/api/tokens", "", nil, http.StatusForbidden)
	send(master, "/api/pastas", `{"name":"Encontros"}`, http.StatusNoContent)
	folders := readView(t, master, server.URL, "/api/mesa").State.Library.Folders
	folder := folders[len(folders)-1]
	var upload bytes.Buffer
	form := multipart.NewWriter(&upload)
	if err := form.WriteField("name", "Guarda"); err != nil {
		t.Fatal(err)
	}
	if err := form.WriteField("folderId", folder.ID); err != nil {
		t.Fatal(err)
	}
	file, err := form.CreateFormFile("image", "guarda.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.Write(portrait.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := form.Close(); err != nil {
		t.Fatal(err)
	}
	request(t, master, server.URL, "POST", "/api/tokens", form.FormDataContentType(), &upload, http.StatusNoContent)
	token := readView(t, master, server.URL, "/api/mesa").State.Library.Tokens[0]
	assetPath := "/api/imagens/" + token.MediaID
	request(t, player, server.URL, "GET", assetPath, "", nil, http.StatusNotFound)
	request(t, master, server.URL, "GET", assetPath, "", nil, http.StatusOK)
	request(t, master, server.URL, "POST", "/api/fundo", "image/png", bytes.NewReader(portrait.Bytes()), http.StatusNoContent)
	path := "/api/tokens/" + token.ID
	send(player, path+"/pasta", `{"folderId":"geral"}`, http.StatusForbidden)
	send(master, path+"/pasta", `{"folderId":"geral"}`, http.StatusNoContent)
	send(player, path+"/colocar", `{"x":20,"y":30}`, http.StatusForbidden)
	send(master, path+"/colocar", `{"x":20,"y":30}`, http.StatusNoContent)
	send(master, path+"/pasta", `{"folderId":"`+folder.ID+`"}`, http.StatusNoContent)
	folderPath := "/api/pastas/" + folder.ID
	request(t, player, server.URL, "DELETE", folderPath, "", nil, http.StatusForbidden)
	request(t, player, server.URL, "PATCH", folderPath, "application/json",
		strings.NewReader(`{"name":"Outro nome"}`), http.StatusForbidden)
	request(t, master, server.URL, "DELETE", "/api/pastas/geral", "", nil, http.StatusForbidden)
	request(t, master, server.URL, "PATCH", "/api/pastas/geral", "application/json",
		strings.NewReader(`{"name":"Outro nome"}`), http.StatusForbidden)
	request(t, master, server.URL, "PATCH", folderPath, "application/json",
		strings.NewReader(`{"name":"gErAl"}`), http.StatusConflict)
	request(t, master, server.URL, "PATCH", folderPath, "application/json",
		strings.NewReader(`{"name":"  ENCONTROS  "}`), http.StatusNoContent)
	request(t, master, server.URL, "PATCH", folderPath, "application/json",
		strings.NewReader(`{"name":"  Personagens  "}`), http.StatusNoContent)
	busyFolder := request(t, master, server.URL, "DELETE", folderPath, "", nil, http.StatusConflict)
	if !bytes.Contains(busyFolder, []byte("mova os tokens")) {
		t.Fatalf("conflito de pasta não explica como resolver: %s", busyFolder)
	}
	state := readView(t, master, server.URL, "/api/mesa").State
	if got := state.Library.Folders[1]; got.ID != folder.ID || got.Name != "Personagens" {
		t.Fatalf("pasta renomeada não foi preservada: %+v", got)
	}
	if got := state.Library.Tokens[0]; got.FolderID != folder.ID || state.Board.Tokens[0].ID != got.ID {
		t.Fatalf("token não foi preservado após alterar a pasta: %+v", state)
	}
	send(master, path+"/pasta", `{"folderId":"geral"}`, http.StatusNoContent)
	request(t, master, server.URL, "DELETE", folderPath, "", nil, http.StatusNoContent)
	request(t, master, server.URL, "DELETE", folderPath, "", nil, http.StatusNotFound)
	if got := readView(t, master, server.URL, "/api/mesa").State.Library.Folders; len(got) != 1 || got[0].ID != "geral" {
		t.Fatalf("pasta vazia não foi excluída: %+v", got)
	}
	send(player, path+"/tamanho", `{"sizePercent":150}`, http.StatusForbidden)
	request(t, player, server.URL, "GET", assetPath, "", nil, http.StatusOK)
	send(player, path+"/mover", `{"x":30,"y":40}`, http.StatusNoContent)
	if got := readView(t, master, server.URL, "/api/mesa").State.Board.Tokens[0]; got.X != 30 || got.Y != 40 {
		t.Fatalf("movimento do jogador não apareceu para o mestre: %+v", got)
	}
	send(player, path+"/trava", `{"locked":true}`, http.StatusForbidden)
	send(master, path+"/trava", `{"locked":true}`, http.StatusNoContent)
	send(player, path+"/mover", `{"x":50,"y":60}`, http.StatusForbidden)
	send(master, path+"/mover", `{"x":50,"y":60}`, http.StatusNoContent)
	beforeResize := readView(t, player, server.URL, "/api/mesa").State
	if got := beforeResize.Board.Tokens[0].SizePercent; got != 100 {
		t.Fatalf("tamanho inicial: %d%%, esperava 100%%", got)
	}
	pollPath := "/api/mesa?after=0&revision=" + strconv.FormatUint(beforeResize.Revision, 10)
	for _, body := range []string{`{}`, `{"sizePercent":49}`, `{"sizePercent":110}`, `{"sizePercent":201}`} {
		send(master, path+"/tamanho", body, http.StatusBadRequest)
	}
	send(master, "/api/tokens/ausente/tamanho", `{"sizePercent":150}`, http.StatusNotFound)
	if got := readView(t, player, server.URL, pollPath); got.State != nil {
		t.Fatalf("redimensionamento inválido alterou a revisão: %+v", got.State)
	}
	send(master, path+"/tamanho", `{"sizePercent":150}`, http.StatusNoContent)
	resized := readView(t, player, server.URL, pollPath).State
	if resized == nil || resized.Revision != beforeResize.Revision+1 {
		t.Fatalf("jogador não recebeu uma nova revisão: %+v", resized)
	}
	board := resized.Board
	if got := board.Tokens[0]; got.SizePercent != 150 || got.X != 50 || got.Y != 60 || !got.Locked || board.Background == "" {
		t.Fatalf("tabuleiro do jogador não refletiu mudanças do mestre: %+v", board)
	}
	request(t, player, server.URL, "DELETE", path+"/tabuleiro", "", nil, http.StatusForbidden)
	request(t, master, server.URL, "DELETE", path+"/tabuleiro", "", nil, http.StatusNoContent)
	if got := readView(t, player, server.URL, "/api/mesa").State.Board.Tokens; len(got) != 0 {
		t.Fatalf("token retirado ainda no mapa: %+v", got)
	}
	send(master, path+"/tamanho", `{"sizePercent":150}`, http.StatusNotFound)
	send(master, path+"/colocar", `{"x":50,"y":50}`, http.StatusNoContent)
	if got := readView(t, player, server.URL, "/api/mesa").State.Board.Tokens[0]; got.SizePercent != 100 {
		t.Fatalf("token recolocado não voltou ao tamanho padrão: %+v", got)
	}
	send(player, "/api/tabuleiro/movimento", `{"blocked":true}`, http.StatusForbidden)
	send(master, "/api/tabuleiro/movimento", `{"blocked":true}`, http.StatusNoContent)
	send(player, path+"/mover", `{"x":70,"y":80}`, http.StatusForbidden)
	send(master, path+"/mover", `{"x":-25,"y":125}`, http.StatusNoContent)
	send(master, path+"/mover", `{"x":-26,"y":125}`, http.StatusBadRequest)
	send(master, "/api/tabuleiro/movimento", `{"blocked":false}`, http.StatusNoContent)
	send(player, path+"/mover", `{"x":125,"y":-25}`, http.StatusNoContent)
	if got := readView(t, player, server.URL, "/api/mesa").State.Board.Tokens[0]; got.X != 125 || got.Y != -25 {
		t.Fatalf("movimento na margem não apareceu para o jogador: %+v", got)
	}
	request(t, player, server.URL, "DELETE", "/api/sessao", "", nil, http.StatusNoContent)
	request(t, player, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
}

func TestAuthenticationRejectsInvalidCodesAndUnmarkedWrites(t *testing.T) {
	server, masterCode, _ := testServer(t)
	client := testClient(t, server)
	res, err := client.Post(server.URL+"/api/sessao", "application/json", strings.NewReader(`{"code":"`+masterCode+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("escrita sem cabeçalho de mesma origem: %s", res.Status)
	}
	request(t, client, server.URL, "POST", "/api/sessao", "application/json",
		strings.NewReader(`{"password":"senha-obsoleta"}`), http.StatusBadRequest)
	login(t, client, server.URL, strings.Repeat("A", 43), "", http.StatusUnauthorized)
	request(t, client, server.URL, "GET", "/api/mesa", "", nil, http.StatusUnauthorized)
}

func testServer(t *testing.T) (*httptest.Server, string, string) {
	t.Helper()
	registry := mesa.NewRegistry(t.TempDir())
	master := createTestTable(t, registry, "teste")
	player := issueTestCode(t, registry, "teste", "convite-1")
	return serveTestRegistry(t, registry), master, player
}

func testClient(t *testing.T, server *httptest.Server) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := *server.Client()
	client.Jar = jar
	return &client
}

func login(t *testing.T, client *http.Client, base, code, name string, status int) []byte {
	t.Helper()
	body, err := json.Marshal(struct {
		Code string `json:"code"`
		Name string `json:"name,omitempty"`
	}{code, name})
	if err != nil {
		t.Fatal(err)
	}
	return request(t, client, base, "POST", "/api/sessao", "application/json", bytes.NewReader(body), status)
}

func readView(t *testing.T, client *http.Client, base, path string) mesa.View {
	t.Helper()
	body := request(t, client, base, "GET", path, "", nil, http.StatusOK)
	var view mesa.View
	if err := json.Unmarshal(body, &view); err != nil {
		t.Fatalf("resposta inválida: %s (%v)", body, err)
	}
	return view
}

func request(t *testing.T, client *http.Client, base, method, path, contentType string, contents io.Reader, status int) []byte {
	t.Helper()
	req, err := http.NewRequest(method, base+path, contents)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Mesa-Request", "1")
	req.Header.Set("Content-Type", contentType)
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil || res.StatusCode != status {
		t.Fatalf("%s %s: recebeu %s (%s, %v), esperava %d", method, path, res.Status, body, err, status)
	}
	return body
}
