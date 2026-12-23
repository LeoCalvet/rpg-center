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

func TestBoard3DReplaceBlueprintAndRoundTrip(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mesa.json")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := store.ReplaceBoard3D(RolePlayer, []byte(`{"ops":[]}`)); !errors.Is(err, ErrForbidden) {
		t.Fatalf("jogador deveria receber ErrForbidden: %v", err)
	}

	const blueprint = `{
		"ops": [
			{"op": "fill", "from": [2, 0, 2], "to": [-2, 0, -2]},
			{"op": "walls", "from": [-2, 1, -2], "to": [2, 2, 2]},
			{"op": "clear", "from": [0, 1, 2], "to": [0, 2, 2]},
			{"op": "set", "at": [0, 1, -1], "modelId": "escada", "rotation": [0, 4, 0]},
			{"op": "set", "at": [1, 1, 0], "modelId": "laje", "rotation": {"x": 0, "y": 0, "z": 0}},
			{"op": "clear", "from": [-1, 0, -1], "to": [1, 0, 1]}
		]
	}`

	board, err := store.ReplaceBoard3D(RoleMaster, []byte(blueprint))
	if err != nil {
		t.Fatalf("importar blueprint válido: %v", err)
	}

	// Origem (0,0,0) precisa estar garantida como cubo fundamental mesmo após o clear.
	anchorIdx := board.blockIndex(Board3DCell{})
	if anchorIdx < 0 || board.Cells[anchorIdx].ModelID != "" || board.Cells[anchorIdx].Rotation != nil {
		t.Fatalf("origem não foi preservada como cubo fundamental: %+v", board.Cells)
	}
	// Porta em (0, 1..2, 2) deve estar vazia.
	if board.blockIndex(Board3DCell{X: 0, Y: 1, Z: 2}) >= 0 || board.blockIndex(Board3DCell{X: 0, Y: 2, Z: 2}) >= 0 {
		t.Fatal("clear deveria ter aberto a porta na parede")
	}
	// Interior das paredes (0, 1, 0) deve estar vazio.
	if board.blockIndex(Board3DCell{X: 0, Y: 1, Z: 0}) >= 0 {
		t.Fatal("walls não deveria preencher o miolo")
	}
	// Escada com rotação [0, 4, 0] e laje com rotação zero omitida.
	stairsIdx := board.blockIndex(Board3DCell{X: 0, Y: 1, Z: -1})
	if stairsIdx < 0 || board.Cells[stairsIdx].ModelID != "escada" ||
		board.Cells[stairsIdx].Rotation == nil || *board.Cells[stairsIdx].Rotation != (Board3DRotation{Y: 4}) {
		t.Fatalf("escada inesperada: %+v", board.Cells[stairsIdx])
	}
	slabIdx := board.blockIndex(Board3DCell{X: 1, Y: 1, Z: 0})
	if slabIdx < 0 || board.Cells[slabIdx].ModelID != "laje" || board.Cells[slabIdx].Rotation != nil {
		t.Fatalf("laje deveria omitir rotação zero: %+v", board.Cells[slabIdx])
	}

	// Round-trip: importar a lista crua de células e o formato {anchor, cells} exportado.
	rawBoard, err := os.ReadFile(store.board3DPath())
	if err != nil {
		t.Fatal(err)
	}
	reloaded, err := store.ReplaceBoard3D(RoleMaster, rawBoard)
	if err != nil {
		t.Fatalf("reimportar array cru de células: %v", err)
	}
	if len(reloaded.Cells) != len(board.Cells) {
		t.Fatalf("esperava %d células após reimportar, obteve %d", len(board.Cells), len(reloaded.Cells))
	}
	// Origem substituída por modelo na entrada também é normalizada para cubo fundamental.
	normalized, err := store.ReplaceBoard3D(RoleMaster, []byte(`{"cells":[{"x":0,"y":0,"z":0,"modelId":"escada"}]}`))
	if err != nil {
		t.Fatalf("importar cells substituindo origem: %v", err)
	}
	if len(normalized.Cells) != 1 || normalized.Cells[0] != (Board3DBlock{}) {
		t.Fatalf("origem deveria voltar a cubo fundamental: %+v", normalized.Cells)
	}
}

func TestBoard3DReplaceRejectsInvalidBlueprintsAtomically(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	initial, err := store.ReplaceBoard3D(RoleMaster, []byte(`{"ops":[{"op":"set","at":[1,0,0]}]}`))
	if err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name string
		json string
	}{
		{"vazio", ``},
		{"sem ops nem cells", `{}`},
		{"op desconhecida", `{"ops":[{"op":"sphere","at":[1,0,0]}]}`},
		{"modelo inexistente", `{"ops":[{"op":"set","at":[1,0,0],"modelId":"inexistente"}]}`},
		{"rotação sem modelo", `{"ops":[{"op":"set","at":[1,0,0],"rotation":[0,2,0]}]}`},
		{"rotação fora da faixa", `{"ops":[{"op":"set","at":[1,0,0],"modelId":"escada","rotation":[0,8,0]}]}`},
		{"cor inválida", `{"ops":[{"op":"set","at":[1,0,0],"color":"vermelho"}]}`},
		{"excede limite de blocos", `{"ops":[{"op":"fill","from":[0,0,0],"to":[50,50,50]}]}`},
		{"fill sem to", `{"ops":[{"op":"fill","from":[0,0,0]}]}`},
	}
	for _, tc := range cases {
		if _, err := store.ReplaceBoard3D(RoleMaster, []byte(tc.json)); !errors.Is(err, ErrBoard3DBlueprint) {
			t.Errorf("%s: esperava ErrBoard3DBlueprint, obteve %v", tc.name, err)
		}
	}

	after, err := store.ViewBoard3D(RoleMaster)
	if err != nil || len(after.Cells) != len(initial.Cells) {
		t.Fatalf("cenário anterior deveria permanecer intacto após erros: %+v, %v", after, err)
	}
}

func TestBoard3DSampleJSONFileCompiles(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "exemplos", "salao-mezanino.json"))
	if err != nil {
		t.Fatal(err)
	}
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	board, err := store.ReplaceBoard3D(RoleMaster, raw)
	if err != nil {
		t.Fatalf("exemplo de mapa inválido: %v", err)
	}
	if len(board.Cells) != 531 || board.blockIndex(Board3DCell{}) < 0 {
		t.Fatalf("esperava 531 blocos com a origem preservada, obteve %d", len(board.Cells))
	}

	rawVillage, err := os.ReadFile(filepath.Join("..", "..", "exemplos", "vila-rio-floresta.json"))
	if err != nil {
		t.Fatal(err)
	}
	village, err := store.ReplaceBoard3D(RoleMaster, rawVillage)
	if err != nil {
		t.Fatalf("exemplo vila-rio-floresta.json inválido: %v", err)
	}
	if len(village.Cells) < 2000 || village.blockIndex(Board3DCell{}) < 0 {
		t.Fatalf("esperava cenário completo com origem preservada, obteve %d blocos", len(village.Cells))
	}
	if cornerIdx := village.blockIndex(Board3DCell{X: -16, Y: 2, Z: 4}); cornerIdx < 0 || village.Cells[cornerIdx].ModelID != "escada" {
		t.Fatalf("quina em L da cerca deveria estar posicionada em (-16,2,4): %d", cornerIdx)
	}
}

func TestBoard3DAIModelsExamplesAreValidGLBs(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	store.SetAIModelsDir(filepath.Join("..", "..", "modelos-ia"))
	library, err := store.ViewBoard3DLibrary(RoleMaster)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]Board3DSize{
		"ia-mobilia-estante-dostoievski":  {X: 1, Y: 1, Z: 1},
		"ia-plantas-planta-vaso-quebrado": {X: 1, Y: 2, Z: 1},
		"ia-mobilia-mesa-madeira":         {X: 2, Y: 1, Z: 3},
		"ia-mobilia-mesa-cadeiras":        {X: 2, Y: 2, Z: 3},
		"ia-criaturas-cervo-assimilado":   {X: 1, Y: 3, Z: 2},
		"ia-construcao-telhado-fazenda":   {X: 1, Y: 1, Z: 1},
		"ia-construcao-chao-taco":         {X: 1, Y: 1, Z: 1},
		"ia-construcao-tabua-madeira":     {X: 1, Y: 1, Z: 1},
		"ia-construcao-ponte-madeira":     {X: 1, Y: 1, Z: 1},
		"ia-natureza-agua-corrente":       {X: 1, Y: 1, Z: 1},
		"ia-natureza-tronco-arvore":       {X: 1, Y: 1, Z: 1},
		"ia-natureza-arvore-frondosa":     {X: 4, Y: 6, Z: 4},
	}
	for id, wantSize := range want {
		idx := library.modelIndex(id)
		if idx < 0 {
			t.Fatalf("modelo de exemplo %q não encontrado em modelos-ia/: %+v", id, library.Models)
		}
		got := library.Models[idx]
		if got.Size == nil || *got.Size != wantSize {
			t.Fatalf("modelo %q tem tamanho %+v; esperado %+v", id, got.Size, wantSize)
		}
		if got.Version <= 0 {
			t.Fatalf("modelo %q deveria expor Version > 0 para hot-reload", id)
		}
		file, err := store.OpenBoard3DModel(RoleMaster, id)
		if err != nil {
			t.Fatalf("abrir modelo %q: %v", id, err)
		}
		file.Close()
	}

	rawFurnished, err := os.ReadFile(filepath.Join("..", "..", "exemplos", "salao-mobiliado-ia.json"))
	if err != nil {
		t.Fatal(err)
	}
	furnished, err := store.ReplaceBoard3D(RoleMaster, rawFurnished)
	if err != nil {
		t.Fatalf("exemplo mobiliado com modelos IA inválido: %v", err)
	}
	if furnished.blockIndex(Board3DCell{X: -1, Y: 4, Z: -5}) < 0 {
		t.Fatal("exemplo mobiliado deveria posicionar a estante de Dostoiévski no mezanino")
	}

	rawEncounter, err := os.ReadFile(filepath.Join("..", "..", "exemplos", "encontro-cervo-fazenda.json"))
	if err != nil {
		t.Fatal(err)
	}
	encounter, err := store.ReplaceBoard3D(RoleMaster, rawEncounter)
	if err != nil {
		t.Fatalf("exemplo encontro-cervo-fazenda.json inválido: %v", err)
	}
	deerIdx := encounter.blockIndex(Board3DCell{X: -1, Y: 2, Z: 0})
	if deerIdx < 0 || encounter.Cells[deerIdx].ModelID != "ia-criaturas-cervo-assimilado" {
		t.Fatalf("cervo assimilado deveria estar posicionado em (-1,2,0): %d", deerIdx)
	}
}

func TestBoard3DBatchEditFillPaintRemoveAndPreserveAnchor(t *testing.T) {
	store, err := Open(filepath.Join(t.TempDir(), "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}

	if _, err := store.EditBoard3D(RolePlayer, Board3DEdit{
		Action: "batch",
		Items:  []Board3DBatchItem{{Board3DCell: Board3DCell{X: 1, Y: 1, Z: 1}, Color: "#58a846"}},
	}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("jogador deveria receber ErrForbidden no batch: %v", err)
	}

	// Batch inválido não pode mutar parcialmente o tabuleiro.
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action: "batch",
		Items: []Board3DBatchItem{
			{Board3DCell: Board3DCell{X: 1, Y: 1, Z: 1}, Color: "#58a846"},
			{Board3DCell: Board3DCell{X: 2, Y: 1, Z: 1}, Color: "cor-invalida"},
		},
	}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("batch com cor inválida deveria falhar: %v", err)
	}
	untouched, err := store.ViewBoard3D(RoleMaster)
	if err != nil || untouched.blockIndex(Board3DCell{X: 1, Y: 1, Z: 1}) >= 0 {
		t.Fatalf("batch inválido não deveria gravar bloco parcial: %v", err)
	}

	// Preencher, sobrescrever âncora mantendo-a cubo e remover área preservando (0,0,0).
	board, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action: "batch",
		Items: []Board3DBatchItem{
			{Board3DCell: Board3DCell{X: 0, Y: 0, Z: 0}, ModelID: "escada", Color: "#58A846"},
			{Board3DCell: Board3DCell{X: 1, Y: 1, Z: 1}, ModelID: "escada", Rotation: &Board3DRotation{Y: 2, Z: 4}, Color: "#B07846"},
			{Board3DCell: Board3DCell{X: 2, Y: 1, Z: 1}, Color: "#38a6d9"},
		},
	})
	if err != nil {
		t.Fatalf("batch válido falhou: %v", err)
	}
	anchor := board.Cells[board.blockIndex(Board3DCell{})]
	if anchor.ModelID != "" || anchor.Rotation != nil || anchor.Color != "#58a846" {
		t.Fatalf("âncora deveria permanecer cubo simples com a cor normalizada: %+v", anchor)
	}
	stair := board.Cells[board.blockIndex(Board3DCell{X: 1, Y: 1, Z: 1})]
	if stair.ModelID != "escada" || stair.Rotation == nil || *stair.Rotation != (Board3DRotation{Y: 2, Z: 4}) || stair.Color != "#b07846" {
		t.Fatalf("escada invertida inesperada: %+v", stair)
	}

	cleared, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action: "batch",
		Items: []Board3DBatchItem{
			{Board3DCell: Board3DCell{X: 0, Y: 0, Z: 0}, Remove: true},
			{Board3DCell: Board3DCell{X: 1, Y: 1, Z: 1}, Remove: true},
			{Board3DCell: Board3DCell{X: 2, Y: 1, Z: 1}, Remove: true},
		},
	})
	if err != nil {
		t.Fatalf("batch de remoção falhou: %v", err)
	}
	if cleared.blockIndex(Board3DCell{}) < 0 {
		t.Fatal("batch de remoção não pode apagar a origem (0,0,0)")
	}
	if cleared.blockIndex(Board3DCell{X: 1, Y: 1, Z: 1}) >= 0 || cleared.blockIndex(Board3DCell{X: 2, Y: 1, Z: 1}) >= 0 {
		t.Fatal("blocos da área deveriam ter sido removidos")
	}
}

func TestBoard3DMultiBlockHitboxBlocksOverlapAndDiscoversCampaignModels(t *testing.T) {
	dir := t.TempDir()
	store, err := Open(filepath.Join(dir, "mesa.json"))
	if err != nil {
		t.Fatal(err)
	}
	store.SetAIModelsDir(filepath.Join("..", "..", "modelos-ia"))

	// Coloca a árvore 4x6x4 em (2, 1, 2): ocupa X=2..5, Y=1..6, Z=2..5.
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action:  "place",
		Origin:  &Board3DCell{X: 2, Y: 1, Z: 2},
		ModelID: "ia-natureza-arvore-frondosa",
	}); err != nil {
		t.Fatalf("posicionar árvore 4x6x4: %v", err)
	}
	// Tentar colocar um cubo ou outra árvore dentro da caixa 4x6x4 deve retornar ErrConflict.
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action: "place",
		Origin: &Board3DCell{X: 4, Y: 3, Z: 4},
	}); !errors.Is(err, ErrConflict) {
		t.Fatalf("bloco dentro da hitbox da árvore deveria falhar com ErrConflict, obteve %v", err)
	}
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action:  "place",
		Origin:  &Board3DCell{X: 0, Y: 1, Z: 0},
		ModelID: "ia-natureza-arvore-frondosa",
	}); !errors.Is(err, ErrConflict) {
		t.Fatalf("segunda árvore sobrepondo a primeira deveria falhar com ErrConflict, obteve %v", err)
	}
	// Posicionar fora da hitbox (X=6, Y=1, Z=2) funciona normalmente.
	if _, err := store.EditBoard3D(RoleMaster, Board3DEdit{
		Action: "place",
		Origin: &Board3DCell{X: 6, Y: 1, Z: 2},
	}); err != nil {
		t.Fatalf("bloco fora da hitbox deveria ser permitido: %v", err)
	}

	// Testa também a descoberta automática em mapas/<campanha>/modelos/<categoria>/.
	mapsDir := filepath.Join(dir, "mapas")
	campaignModels := filepath.Join(mapsDir, "recomeco", "modelos", "criaturas")
	if err := os.MkdirAll(campaignModels, 0755); err != nil {
		t.Fatal(err)
	}
	sampleGLB, err := os.ReadFile(filepath.Join("..", "..", "modelos-ia", "criaturas", "cervo-assimilado.glb"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(campaignModels, "espreitador.glb"), sampleGLB, 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(campaignModels, "espreitador.json"), []byte(`{"name":"Espreitador","size":[1,2,1]}`), 0644); err != nil {
		t.Fatal(err)
	}
	store.SetCampaignMapsDir(mapsDir)

	lib, err := store.ViewBoard3DLibrary(RoleMaster)
	if err != nil {
		t.Fatal(err)
	}
	idx := lib.modelIndex("ia-recomeco-criaturas-espreitador")
	if idx < 0 {
		t.Fatalf("modelo de campanha em mapas/recomeco/modelos/ não descoberto: %+v", lib.Models)
	}
	if lib.Models[idx].Size == nil || *lib.Models[idx].Size != (Board3DSize{X: 1, Y: 2, Z: 1}) {
		t.Fatalf("tamanho inesperado para modelo de campanha: %+v", lib.Models[idx].Size)
	}
	f, err := store.OpenBoard3DModel(RoleMaster, "ia-recomeco-criaturas-espreitador")
	if err != nil {
		t.Fatalf("abrir GLB de campanha: %v", err)
	}
	f.Close()
}
