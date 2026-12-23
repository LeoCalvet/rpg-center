package main

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

type api struct {
	registry *mesa.Registry
	sessions *sessions
	storesMu sync.Mutex
	stores   map[string]*mesa.Store
	calls    *calls
	lasers   lasers
}

var errPlayerName = errors.New("informe um nome de jogador com até 40 caracteres, em uma única linha")

func newAPI(registry *mesa.Registry) http.Handler {
	a := &api{
		registry: registry,
		sessions: newSessions(registry),
		stores:   make(map[string]*mesa.Store),
		calls:    newCalls(),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/sessao", a.login)
	mux.HandleFunc("PATCH /api/sessao", a.authorized(false, a.changeName))
	mux.HandleFunc("DELETE /api/sessao", a.logout)
	mux.HandleFunc("GET /api/mesa", a.authorized(false, a.view))
	mux.HandleFunc("GET /api/jogadores", a.authorized(true, a.listPlayers))
	mux.HandleFunc("GET /api/mesa-3d", a.authorized(false, a.viewBoard3D))
	mux.HandleFunc("POST /api/mesa-3d", a.authorized(true, a.editBoard3D))
	mux.HandleFunc("PUT /api/mesa-3d", a.authorized(true, a.replaceBoard3D))
	mux.HandleFunc("POST /api/mesa-3d/movimento", a.authorized(true, a.changeBoard3DMovement))
	mux.HandleFunc("POST /api/mesa-3d/entidades", a.authorized(true, a.createBoard3DEntity))
	mux.HandleFunc("POST /api/mesa-3d/entidades/promover", a.authorized(true, a.promoteBoard3DBlock))
	mux.HandleFunc("PATCH /api/mesa-3d/entidades/{id}", a.authorized(true, a.updateBoard3DEntity))
	mux.HandleFunc("POST /api/mesa-3d/entidades/{id}/mover", a.authorized(false, a.moveBoard3DEntity))
	mux.HandleFunc("DELETE /api/mesa-3d/entidades/{id}", a.authorized(true, a.deleteBoard3DEntity))
	mux.HandleFunc("GET /api/mesa-3d/biblioteca", a.authorized(false, viewBoard3DLibrary))
	mux.HandleFunc("POST /api/mesa-3d/pastas", a.authorized(true, changeBoard3DFolder))
	mux.HandleFunc("PATCH /api/mesa-3d/pastas/{id}", a.authorized(true, changeBoard3DFolder))
	mux.HandleFunc("DELETE /api/mesa-3d/pastas/{id}", a.authorized(true, changeBoard3DFolder))
	mux.HandleFunc("POST /api/mesa-3d/modelos", a.authorized(true, uploadBoard3DModel))
	mux.HandleFunc("PATCH /api/mesa-3d/modelos/{id}", a.authorized(true, moveBoard3DModel))
	mux.HandleFunc("GET /api/mesa-3d/modelos/{id}/arquivo", a.authorized(false, serveBoard3DModel))
	mux.HandleFunc("GET /api/itens", a.authorized(false, a.listItems))
	mux.HandleFunc("POST /api/itens", a.authorized(false, a.createItem))
	mux.HandleFunc("PATCH /api/itens/{id}", a.authorized(false, a.updateItem))
	mux.HandleFunc("DELETE /api/itens/{id}", a.authorized(false, a.deleteItem))
	mux.HandleFunc("POST /api/itens/lidos", a.authorized(false, a.markItemsSeen))
	mux.HandleFunc("POST /api/itens/imagem", a.authorized(false, a.uploadItemImage))
	mux.HandleFunc("POST /api/pistas", a.authorized(true, a.createHandout))
	mux.HandleFunc("PATCH /api/pistas/{id}", a.authorized(true, a.setHandoutActive))
	mux.HandleFunc("DELETE /api/pistas/{id}", a.authorized(true, a.deleteHandout))
	mux.HandleFunc("GET /api/chamada", a.authorized(false, a.joinCall))
	mux.HandleFunc("GET /api/laser", a.authorized(false, a.joinLaser))
	mux.HandleFunc("PUT /api/sistema", a.authorized(true, a.saveRPGSettings))
	mux.HandleFunc("GET /api/fichas", a.authorized(false, a.listSheets))
	mux.HandleFunc("GET /api/fichas/regras", a.authorized(false, a.characterRules))
	mux.HandleFunc("POST /api/fichas", a.authorized(false, a.saveSheet))
	mux.HandleFunc("GET /api/fichas/{id}", a.authorized(false, a.getSheet))
	mux.HandleFunc("PUT /api/fichas/{id}", a.authorized(false, a.saveSheet))
	mux.HandleFunc("GET /api/fichas/{id}/retrato", a.authorized(false, a.sheetPortrait))
	mux.HandleFunc("POST /api/fichas/{id}/retrato", a.authorized(false, a.saveSheetPortrait))
	mux.HandleFunc("POST /api/pastas-fichas", a.authorized(true, a.changeSheetFolder))
	mux.HandleFunc("PATCH /api/pastas-fichas/{id}", a.authorized(true, a.changeSheetFolder))
	mux.HandleFunc("DELETE /api/pastas-fichas/{id}", a.authorized(true, a.changeSheetFolder))
	mux.HandleFunc("GET /api/imagens/{id}", a.authorized(false, a.media))
	mux.HandleFunc("POST /api/fundo", a.authorized(true, a.background))
	mux.HandleFunc("POST /api/tabuleiro/movimento", a.authorized(true, a.changePlayerMovement))
	mux.HandleFunc("POST /api/pastas", a.authorized(true, a.createFolder))
	mux.HandleFunc("PATCH /api/pastas/{id}", a.authorized(true, a.renameFolder))
	mux.HandleFunc("DELETE /api/pastas/{id}", a.authorized(true, a.removeFolder))
	mux.HandleFunc("POST /api/tokens", a.authorized(true, a.createToken))
	mux.HandleFunc("POST /api/tokens/{id}/pasta", a.authorized(true, a.changeFolder))
	mux.HandleFunc("POST /api/tokens/{id}/colocar", a.authorized(true, changePosition((*mesa.Store).PlaceToken)))
	mux.HandleFunc("POST /api/tokens/{id}/mover", a.authorized(false, changePosition((*mesa.Store).MoveToken)))
	mux.HandleFunc("POST /api/tokens/{id}/trava", a.authorized(true, a.changeLock))
	mux.HandleFunc("POST /api/tokens/{id}/tamanho", a.authorized(true, a.resizeToken))
	mux.HandleFunc("DELETE /api/tokens/{id}/tabuleiro", a.authorized(true, a.removeToken))
	mux.HandleFunc("POST /api/dados/publicos", a.authorized(false, a.publicRoll))
	mux.HandleFunc("POST /api/dados/privados", a.authorized(true, a.privateRoll))
	mux.HandleFunc("POST /api/dados/assimilacao", a.authorized(false, a.assimilationRoll))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// Browsers cannot send this header cross-origin without CORS approval.
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("X-Mesa-Request") != "1" {
			fail(w, mesa.ErrForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (a *api) storeFor(access mesa.Access) (*mesa.Store, error) {
	path := a.registry.StorePath(access)
	a.storesMu.Lock()
	defer a.storesMu.Unlock()
	store := a.stores[path]
	if store == nil {
		var err error
		store, err = mesa.Open(path)
		if err != nil {
			return nil, err
		}
		store.SetAIModelsDir(a.registry.AIModelsDir())
		store.SetCampaignMapsDir(a.registry.CampaignMapsDir())
		a.stores[path] = store
	}
	return store, nil
}

type endpoint func(http.ResponseWriter, *http.Request, session) error

func (a *api) authorized(masterOnly bool, next endpoint) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		session, err := a.sessions.get(r)
		if err != nil {
			fail(w, err)
			return
		}
		if marker := r.Header.Get(sessionHeader); marker != "" && marker != session.marker {
			fail(w, errSessionExpired)
			return
		}
		if masterOnly && session.Role != mesa.RoleMaster {
			fail(w, mesa.ErrForbidden)
			return
		}
		w.Header().Set(sessionHeader, session.marker)
		if err := next(w, r, session); err != nil {
			fail(w, err)
		}
	}
}

func (a *api) login(w http.ResponseWriter, r *http.Request) {
	input, err := readJSON[struct{ Code, Name string }](w, r)
	if err != nil {
		fail(w, err)
		return
	}
	access, err := a.registry.Authenticate(strings.TrimSpace(input.Code))
	if errors.Is(err, mesa.ErrForbidden) {
		jsonError(w, http.StatusUnauthorized, "código de acesso inválido")
		return
	}
	if err != nil {
		fail(w, err)
		return
	}
	name := "Mestre"
	if access.Role == mesa.RolePlayer {
		name, err = playerName(input.Name)
		if err != nil {
			fail(w, err)
			return
		}
	}
	store, err := a.storeFor(access)
	if err != nil {
		fail(w, err)
		return
	}
	a.sessions.start(w, r, session{Access: access, store: store, name: name})
	w.WriteHeader(http.StatusNoContent)
}

func (a *api) changeName(w http.ResponseWriter, r *http.Request, active session) error {
	if active.Role != mesa.RolePlayer {
		return mesa.ErrForbidden
	}
	input, err := readJSON[struct{ Name string }](w, r)
	if err != nil {
		return err
	}
	name, err := playerName(input.Name)
	if err != nil {
		return err
	}
	return finish(w, a.sessions.update(r, func(current *session) { current.name = name }))
}

func playerName(input string) (string, error) {
	name := strings.TrimSpace(input)
	if name == "" || utf8.RuneCountInString(name) > 40 || strings.ContainsFunc(name, unicode.IsControl) {
		return "", errPlayerName
	}
	return name, nil
}

func (a *api) logout(w http.ResponseWriter, r *http.Request) {
	if err := a.sessions.remove(r, r.Header.Get(sessionHeader)); err != nil {
		fail(w, err)
		return
	}
	http.SetCookie(w, sessionCookie("", -1))
	w.WriteHeader(http.StatusNoContent)
}

func (a *api) view(w http.ResponseWriter, r *http.Request, session session) error {
	var after *uint64
	var revision uint64
	query := r.URL.Query()
	if query.Has("after") {
		value, err := strconv.ParseUint(query.Get("after"), 10, 64)
		if err != nil {
			return mesa.ErrInvalid
		}
		after = &value
	}
	if query.Has("revision") {
		value, err := strconv.ParseUint(query.Get("revision"), 10, 64)
		if err != nil {
			return mesa.ErrInvalid
		}
		revision = value
	}
	view, err := session.store.View(session.Role, after, revision)
	if err != nil {
		return err
	}
	type privateHistory struct {
		Cursor uint64      `json:"cursor"`
		Rolls  []mesa.Roll `json:"rolls"`
	}
	var private *privateHistory
	if session.Role == mesa.RoleMaster && query.Has("privateAfter") {
		afterPrivate, err := strconv.ParseUint(query.Get("privateAfter"), 10, 64)
		if err != nil {
			return mesa.ErrInvalid
		}
		cursor := uint64(len(session.privateRolls))
		private = &privateHistory{cursor, session.privateRolls[min(afterPrivate, cursor):]}
	}
	writeJSON(w, http.StatusOK, struct {
		Role      mesa.Role `json:"role"`
		Name      string    `json:"name"`
		Reference string    `json:"reference"`
		Table     string    `json:"table"`
		MaxDice   int       `json:"maxDice"`
		mesa.View
		Private *privateHistory `json:"private,omitempty"`
	}{Role: session.Role, Name: session.name, Reference: session.Reference, Table: session.Table, MaxDice: mesa.MaxDice, View: view, Private: private})
	return nil
}

func (a *api) media(w http.ResponseWriter, r *http.Request, session session) error {
	id := r.PathValue("id")
	file, err := session.store.OpenMedia(session.Role, id)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	http.ServeContent(w, r, id, info.ModTime(), file)
	return nil
}

func (a *api) background(w http.ResponseWriter, r *http.Request, session session) error {
	contents, err := io.ReadAll(http.MaxBytesReader(w, r.Body, mesa.MaxImageBytes))
	if err != nil {
		return badInput(err)
	}
	return finish(w, session.store.SetBackground(session.Role, contents))
}

func (a *api) createFolder(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ Name string }](w, r)
	if err != nil {
		return err
	}
	return finish(w, session.store.CreateFolder(session.Role, mesa.Folder{ID: rand.Text(), Name: input.Name}))
}

func (a *api) renameFolder(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ Name string }](w, r)
	if err != nil {
		return err
	}
	return finish(w, session.store.RenameFolder(session.Role, r.PathValue("id"), input.Name))
}

func (a *api) removeFolder(w http.ResponseWriter, r *http.Request, session session) error {
	return finish(w, session.store.RemoveFolder(session.Role, r.PathValue("id")))
}

func (a *api) createToken(w http.ResponseWriter, r *http.Request, session session) error {
	const maxUpload = mesa.MaxImageBytes + (16 << 10)
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	if err := r.ParseMultipartForm(maxUpload); err != nil {
		return badInput(err)
	}
	defer r.MultipartForm.RemoveAll()
	image, _, err := r.FormFile("image")
	if err != nil {
		return badInput(err)
	}
	defer image.Close()
	contents, err := io.ReadAll(image)
	if err != nil {
		return err
	}
	token := mesa.Token{
		ID:       rand.Text(),
		Name:     r.PostFormValue("name"),
		FolderID: r.PostFormValue("folderId"),
	}
	return finish(w, session.store.CreateToken(session.Role, token, contents))
}

func (a *api) changeFolder(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ FolderID string }](w, r)
	if err != nil {
		return err
	}
	return finish(w, session.store.SetTokenFolder(session.Role, r.PathValue("id"), input.FolderID))
}

func changePosition(move func(*mesa.Store, mesa.Role, string, float64, float64) error) endpoint {
	return func(w http.ResponseWriter, r *http.Request, session session) error {
		input, err := readJSON[struct{ X, Y *float64 }](w, r)
		if err != nil {
			return err
		}
		if input.X == nil || input.Y == nil {
			return mesa.ErrInvalid
		}
		return finish(w, move(session.store, session.Role, r.PathValue("id"), *input.X, *input.Y))
	}
}

func (a *api) changeLock(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ Locked *bool }](w, r)
	if err != nil {
		return err
	}
	if input.Locked == nil {
		return mesa.ErrInvalid
	}
	return finish(w, session.store.SetTokenLocked(session.Role, r.PathValue("id"), *input.Locked))
}

func (a *api) changePlayerMovement(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ Blocked *bool }](w, r)
	if err != nil {
		return err
	}
	if input.Blocked == nil {
		return mesa.ErrInvalid
	}
	return finish(w, session.store.SetPlayerMovementBlocked(session.Role, *input.Blocked))
}

func (a *api) resizeToken(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct{ SizePercent int }](w, r)
	if err != nil {
		return err
	}
	return finish(w, session.store.ResizeToken(session.Role, r.PathValue("id"), input.SizePercent))
}

func (a *api) removeToken(w http.ResponseWriter, r *http.Request, session session) error {
	return finish(w, session.store.RemoveToken(session.Role, r.PathValue("id")))
}

func (a *api) publicRoll(w http.ResponseWriter, r *http.Request, session session) error {
	groups, err := readRoll(w, r)
	if err != nil {
		return err
	}
	_, err = session.store.PublicRoll(session.Role, groups, session.name)
	return finish(w, err)
}

func (a *api) privateRoll(w http.ResponseWriter, r *http.Request, active session) error {
	groups, err := readRoll(w, r)
	if err != nil {
		return err
	}
	roll, err := active.store.PrivateRoll(active.Role, groups)
	if err != nil {
		return err
	}
	roll.Author = active.name
	err = a.sessions.update(r, func(current *session) {
		// Readers can keep a snapshot of the slice: existing rolls are immutable.
		current.privateRolls = append(current.privateRolls, roll)
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, roll)
	return nil
}

func readRoll(w http.ResponseWriter, r *http.Request) ([]mesa.DiceGroup, error) {
	input, err := readJSON[struct {
		Sides *int
		Dice  []mesa.DiceGroup
	}](w, r)
	if err != nil {
		return nil, err
	}
	if input.Sides == nil {
		return input.Dice, nil
	}
	if input.Dice != nil {
		return nil, mesa.ErrInvalid
	}
	return []mesa.DiceGroup{{Sides: *input.Sides, Count: 1}}, nil
}

func readJSON[T any](w http.ResponseWriter, r *http.Request) (T, error) {
	return readLimitedJSON[T](w, r, 4096)
}

func readLimitedJSON[T any](w http.ResponseWriter, r *http.Request, maximum int64) (T, error) {
	var input T
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maximum))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil {
		return input, badInput(err)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return input, badInput(err)
	}
	return input, nil
}

func badInput(err error) error {
	if err == nil {
		return mesa.ErrInvalid
	}
	return fmt.Errorf("%w: %w", mesa.ErrInvalid, err)
}

func finish(w http.ResponseWriter, err error) error {
	if err == nil {
		w.WriteHeader(http.StatusNoContent)
	}
	return err
}

func fail(w http.ResponseWriter, err error) {
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		jsonError(w, http.StatusRequestEntityTooLarge, "arquivo ou requisição acima do limite")
	case errors.Is(err, errSessionExpired):
		jsonError(w, http.StatusUnauthorized, errSessionExpired.Error())
	case errors.Is(err, errPlayerName):
		jsonError(w, http.StatusBadRequest, errPlayerName.Error())
	case errors.Is(err, mesa.ErrForbidden):
		jsonError(w, http.StatusForbidden, mesa.ErrForbidden.Error())
	case errors.Is(err, mesa.ErrDefaultFolder):
		jsonError(w, http.StatusForbidden, mesa.ErrDefaultFolder.Error())
	case errors.Is(err, mesa.ErrBoard3DAnchor):
		jsonError(w, http.StatusForbidden, mesa.ErrBoard3DAnchor.Error())
	case errors.Is(err, mesa.ErrBoard3DModelFormat):
		jsonError(w, http.StatusBadRequest, mesa.ErrBoard3DModelFormat.Error())
	case errors.Is(err, mesa.ErrNotFound):
		jsonError(w, http.StatusNotFound, mesa.ErrNotFound.Error())
	case errors.Is(err, mesa.ErrConflict):
		jsonError(w, http.StatusConflict, mesa.ErrConflict.Error())
	case errors.Is(err, mesa.ErrFolderNotEmpty), errors.Is(err, mesa.ErrFolderNameInUse):
		jsonError(w, http.StatusConflict, err.Error())
	case errors.Is(err, mesa.ErrSheetInvalid):
		jsonError(w, http.StatusBadRequest, strings.TrimSuffix(err.Error(), ": "+mesa.ErrSheetInvalid.Error()))
	case errors.Is(err, mesa.ErrBoard3DBlueprint):
		jsonError(w, http.StatusBadRequest, strings.TrimSuffix(err.Error(), ": "+mesa.ErrBoard3DBlueprint.Error()))
	case errors.Is(err, mesa.ErrInvalid):
		// Decode errors may quote arbitrary client input. Only expose domain messages.
		jsonError(w, http.StatusBadRequest, "dados inválidos; confira os campos ou o formato e tamanho da imagem")
	default:
		log.Printf("erro na mesa: %v", err)
		jsonError(w, http.StatusInternalServerError, "não foi possível concluir a ação")
	}
}

func jsonError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func writeJSON(w http.ResponseWriter, status int, contents any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(contents)
}
