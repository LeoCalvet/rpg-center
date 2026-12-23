package main

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func TestBoard3DModelLibrary(t *testing.T) {
	const root = "/api/mesa-3d"
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherCode := createTestTable(t, registry, "porto")
	playerCode := issueTestCode(t, registry, "vale", "jogador-1")
	server := serveTestRegistry(t, registry)
	master, player, other := testClient(t, server), testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	login(t, other, server.URL, otherCode, "", http.StatusNoContent)
	send := func(client *http.Client, method, path, content string, status int) []byte {
		t.Helper()
		return request(t, client, server.URL, method, root+path, "application/json", strings.NewReader(content), status)
	}
	catalog := func() mesa.Board3DLibrary {
		t.Helper()
		var library mesa.Board3DLibrary
		if err := json.Unmarshal(send(master, "GET", "/biblioteca", "", http.StatusOK), &library); err != nil {
			t.Fatal(err)
		}
		return library
	}
	upload := func(client *http.Client, folder, name string, data []byte, status int) {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		if err := form.WriteField("name", name); err != nil {
			t.Fatal(err)
		}
		if err := form.WriteField("folderId", folder); err != nil {
			t.Fatal(err)
		}
		file, err := form.CreateFormFile("model", "triangulo.glb")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := file.Write(data); err != nil {
			t.Fatal(err)
		}
		if err := form.Close(); err != nil {
			t.Fatal(err)
		}
		request(t, client, server.URL, "POST", root+"/modelos", form.FormDataContentType(), &body, status)
	}
	send(player, "GET", "/biblioteca", "", http.StatusForbidden)
	if initial := catalog(); len(initial.Models) != 5 ||
		!slices.ContainsFunc(initial.Models, func(model mesa.Board3DModel) bool { return model.ID == "parede-lateral" }) {
		t.Fatalf("formas iniciais: %+v", initial.Models)
	}
	send(master, "POST", "/pastas", `{"name":"Construções"}`, http.StatusNoContent)
	folders := catalog().Folders
	folder := folders[len(folders)-1].ID
	send(master, "PATCH", "/pastas/"+folder, `{"name":"Ruínas"}`, http.StatusNoContent)
	valid := testBoard3DGLB("")
	upload(player, folder, "Intruso", valid, http.StatusForbidden)
	upload(master, folder, "Arquivo inválido", []byte("não é GLB"), http.StatusBadRequest)
	upload(master, folder, "Arquivo remoto", testBoard3DGLB(`,"uri":"https://example.invalid/model.bin"`), http.StatusBadRequest)
	upload(master, folder, "Triângulo", valid, http.StatusNoContent)
	models := catalog().Models
	model := models[len(models)-1]
	if model.Name != "Triângulo" || model.FolderID != folder {
		t.Fatalf("modelo enviado: %+v", model)
	}
	send(master, "DELETE", "/pastas/"+folder, "", http.StatusConflict)
	send(master, "PATCH", "/modelos/"+model.ID, `{"folderId":"geral"}`, http.StatusNoContent)
	send(master, "DELETE", "/pastas/"+folder, "", http.StatusNoContent)

	assetPath := "/modelos/" + model.ID + "/arquivo"
	send(player, "GET", assetPath, "", http.StatusForbidden)
	send(other, "GET", assetPath, "", http.StatusNotFound)
	if downloaded := send(master, "GET", assetPath, "", http.StatusOK); !bytes.Equal(downloaded, valid) {
		t.Fatal("o arquivo baixado não corresponde ao upload")
	}
	edit := `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":1,"z":0},"modelId":`
	send(master, "POST", "", edit+`"fora-da-biblioteca"}`, http.StatusNotFound)
	send(master, "POST", "", edit+`"`+model.ID+`"}`, http.StatusOK)
	saved := send(master, "GET", "", "", http.StatusOK)
	if !bytes.Contains(saved, []byte(`"modelId":"`+model.ID+`"`)) {
		t.Fatal("o cenário não guardou o modelo colocado")
	}

	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	if !slices.ContainsFunc(catalog().Models, func(saved mesa.Board3DModel) bool {
		return saved.ID == model.ID && saved.FolderID == "geral"
	}) {
		t.Fatal("o modelo não foi recuperado na pasta Geral")
	}
	if !bytes.Equal(send(master, "GET", assetPath, "", http.StatusOK), valid) {
		t.Fatal("o arquivo não foi recuperado após reiniciar")
	}
}

func TestBoard3DRotationPersistsOnlyOnMasterModels(t *testing.T) {
	const path = "/api/mesa-3d"
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	playerCode := issueTestCode(t, registry, "vale", "jogador-1")
	server := serveTestRegistry(t, registry)
	master, player := testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	post := func(client *http.Client, body string, status int) {
		t.Helper()
		request(t, client, server.URL, "POST", path, "application/json", strings.NewReader(body), status)
	}
	const rotation = `{"x":2,"y":7,"z":4}`
	edit := func(x, y int, angles string) string {
		return fmt.Sprintf(`{"action":"rotate","origin":{"x":%d,"y":%d,"z":0},"rotation":%s}`, x, y, angles)
	}
	post(master, `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":1,"z":0},"modelId":"escada"}`, http.StatusOK)
	post(player, edit(0, 1, rotation), http.StatusForbidden)
	post(master, edit(0, 0, rotation), http.StatusForbidden)
	post(master, edit(1, 0, rotation), http.StatusBadRequest)
	for _, invalid := range []string{`null`, `{"x":8}`, `{"y":-1}`, `{"z":1.5}`} {
		post(master, edit(0, 1, invalid), http.StatusBadRequest)
	}
	post(master, edit(0, 1, rotation), http.StatusOK)

	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	body := request(t, master, server.URL, "GET", path, "", nil, http.StatusOK)
	if !bytes.Contains(body, []byte(`"x":0,"y":1,"z":0,"modelId":"escada","rotation":`+rotation)) {
		t.Fatalf("rotação e posição não foram recuperadas: %s", body)
	}
	post(master, edit(0, 1, `{}`), http.StatusOK)
	body = request(t, master, server.URL, "GET", path, "", nil, http.StatusOK)
	if bytes.Contains(body, []byte(`"rotation"`)) {
		t.Fatal("a rotação zero deve voltar à representação original")
	}

	// Colocar modelo já rotacionado em uma única operação e rejeitar rotações inválidas no add.
	player = testClient(t, server)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	post(player, `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0},"modelId":"escada","rotation":{"x":0,"y":2,"z":0}}`, http.StatusForbidden)
	post(master, `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0},"rotation":{"x":0,"y":2,"z":0}}`, http.StatusBadRequest)
	post(master, `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0},"modelId":"escada","rotation":{"x":0,"y":8,"z":0}}`, http.StatusBadRequest)
	post(master, `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0},"modelId":"escada","rotation":{"x":0,"y":2,"z":0}}`, http.StatusOK)
	post(master, `{"action":"add","origin":{"x":1,"y":0,"z":0},"face":{"x":0,"y":1,"z":0},"modelId":"parede","rotation":{"x":0,"y":0,"z":0}}`, http.StatusOK)

	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	body = request(t, master, server.URL, "GET", path, "", nil, http.StatusOK)
	if !bytes.Contains(body, []byte(`"x":0,"y":-1,"z":0,"modelId":"escada","rotation":{"x":0,"y":2,"z":0}`)) {
		t.Fatalf("rotação inicial no add não foi persistida: %s", body)
	}
	if !bytes.Contains(body, []byte(`"x":1,"y":1,"z":0,"modelId":"parede"}`)) {
		t.Fatalf("rotação zero no add deveria ser omitida: %s", body)
	}
}

func testBoard3DGLB(bufferProperty string) []byte {
	manifest := `{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],"meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],"accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[1,1,0]}],"bufferViews":[{"buffer":0,"byteLength":36}],"buffers":[{"byteLength":36` + bufferProperty + `}]}`
	for len(manifest)%4 != 0 {
		manifest += " "
	}
	var file bytes.Buffer
	file.WriteString("glTF")
	file.Write(binary.LittleEndian.AppendUint32(nil, 2))
	file.Write(binary.LittleEndian.AppendUint32(nil, uint32(12+8+len(manifest)+8+36)))
	file.Write(binary.LittleEndian.AppendUint32(nil, uint32(len(manifest))))
	file.WriteString("JSON")
	file.WriteString(manifest)
	file.Write(binary.LittleEndian.AppendUint32(nil, 36))
	file.WriteString("BIN\x00")
	binary.Write(&file, binary.LittleEndian, [9]float32{0, 0, 0, 1, 0, 0, 0, 1, 0})
	return file.Bytes()
}

func TestBoard3DEditsArePrivateAndPersisted(t *testing.T) {
	const path = "/api/mesa-3d"
	const add = `{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":0}}`
	const removeAnchor = `{"action":"remove","origin":{"x":0,"y":0,"z":0}}`
	const removeFloor = `{"action":"remove","origin":{"x":1,"y":0,"z":0}}`
	anchor := board3DTestCell{}
	added := board3DTestCell{Y: -1}
	removed := board3DTestCell{X: 1}
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherCode := createTestTable(t, registry, "porto")
	playerCode := issueTestCode(t, registry, "vale", "jogador-1")
	server := serveTestRegistry(t, registry)
	master, other, player := testClient(t, server), testClient(t, server), testClient(t, server)

	request(t, player, server.URL, "GET", path, "", nil, http.StatusUnauthorized)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)
	request(t, player, server.URL, "GET", path, "", nil, http.StatusForbidden)
	request(t, player, server.URL, "POST", path, "application/json", strings.NewReader(add), http.StatusForbidden)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, other, server.URL, otherCode, "", http.StatusNoContent)

	get := func(client *http.Client) board3DTestView {
		t.Helper()
		return decodeBoard3D(t, request(t, client, server.URL, "GET", path, "", nil, http.StatusOK))
	}
	post := func(body string, status int) []byte {
		t.Helper()
		return request(t, master, server.URL, "POST", path, "application/json", strings.NewReader(body), status)
	}
	initial := get(master)
	if initial.Anchor != anchor || len(initial.Cells) != 64 || !slices.Contains(initial.Cells, anchor) {
		t.Fatalf("camada inicial inválida: %+v", initial)
	}
	post(`{"action":"add","origin":{"x":0,"y":0,"z":0},"face":{"x":0,"y":-1,"z":1}}`, http.StatusBadRequest)
	post(`{"action":"add","origin":{"x":0,"y":-9,"z":0},"face":{"x":0,"y":1,"z":0}}`, http.StatusNotFound)
	if changed := decodeBoard3D(t, post(add, http.StatusOK)); !slices.Contains(changed.Cells, added) {
		t.Fatalf("a resposta não inclui a edição confirmada: %+v", changed)
	}
	post(add, http.StatusConflict)
	post(removeAnchor, http.StatusForbidden)
	post(removeFloor, http.StatusOK)
	if saved := get(master); len(saved.Cells) != 64 || !slices.Contains(saved.Cells, anchor) ||
		!slices.Contains(saved.Cells, added) || slices.Contains(saved.Cells, removed) {
		t.Fatalf("células após reler: %+v", saved)
	}
	if isolated := get(other); !slices.Equal(isolated.Cells, initial.Cells) {
		t.Fatalf("edições de outra mesa: %+v", isolated)
	}

	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	if saved := get(master); !slices.Contains(saved.Cells, added) || slices.Contains(saved.Cells, removed) {
		t.Fatalf("as edições não sobreviveram ao reinício: %+v", saved)
	}
}

func TestBoard3DReplaceViaJSONIsMasterOnlyAndIsolated(t *testing.T) {
	const path = "/api/mesa-3d"
	registry := mesa.NewRegistry(t.TempDir())
	masterCode := createTestTable(t, registry, "vale")
	otherCode := createTestTable(t, registry, "porto")
	playerCode := issueTestCode(t, registry, "vale", "jogador-1")
	server := serveTestRegistry(t, registry)
	master, other, player := testClient(t, server), testClient(t, server), testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	login(t, other, server.URL, otherCode, "", http.StatusNoContent)
	login(t, player, server.URL, playerCode, "Nina", http.StatusNoContent)

	const blueprint = `{"ops":[{"op":"fill","from":[-1,0,-1],"to":[1,0,1]},{"op":"set","at":[0,1,0],"modelId":"escada","rotation":[0,4,0]}]}`
	request(t, player, server.URL, "PUT", path, "application/json", strings.NewReader(blueprint), http.StatusForbidden)
	bad := request(t, master, server.URL, "PUT", path, "application/json", strings.NewReader(`{"ops":[{"op":"set","at":[1,0,0],"modelId":"desconhecido"}]}`), http.StatusBadRequest)
	if !bytes.Contains(bad, []byte(`desconhecido`)) {
		t.Fatalf("erro de blueprint deveria indicar o modelo inválido: %s", bad)
	}

	replaced := request(t, master, server.URL, "PUT", path, "application/json", strings.NewReader(blueprint), http.StatusOK)
	if !bytes.Contains(replaced, []byte(`"x":0,"y":1,"z":0,"modelId":"escada","rotation":{"x":0,"y":4,"z":0}`)) {
		t.Fatalf("cenário importado não retornou a escada: %s", replaced)
	}
	// Outra mesa não pode ser afetada.
	if isolated := decodeBoard3D(t, request(t, other, server.URL, "GET", path, "", nil, http.StatusOK)); len(isolated.Cells) != 64 {
		t.Fatalf("importação vazou para outra mesa: %d células", len(isolated.Cells))
	}

	// Sobrevive ao reinício do servidor e permite edição incremental posterior.
	server.Close()
	server = serveTestRegistry(t, registry)
	master = testClient(t, server)
	login(t, master, server.URL, masterCode, "", http.StatusNoContent)
	saved := request(t, master, server.URL, "GET", path, "", nil, http.StatusOK)
	if !bytes.Contains(saved, []byte(`"x":0,"y":1,"z":0,"modelId":"escada","rotation":{"x":0,"y":4,"z":0}`)) {
		t.Fatalf("cenário importado não sobreviveu ao reinício: %s", saved)
	}
	request(t, master, server.URL, "POST", path, "application/json", strings.NewReader(`{"action":"add","origin":{"x":1,"y":0,"z":1},"face":{"x":0,"y":1,"z":0}}`), http.StatusOK)
}

type board3DTestCell struct {
	X, Y, Z int
}

type board3DTestView struct {
	Anchor board3DTestCell
	Cells  []board3DTestCell
}

func decodeBoard3D(t *testing.T, body []byte) board3DTestView {
	t.Helper()
	var view board3DTestView
	if err := json.Unmarshal(body, &view); err != nil {
		t.Fatalf("resposta 3D inválida: %s (%v)", body, err)
	}
	return view
}
