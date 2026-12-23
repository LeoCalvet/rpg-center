package main

import (
	"crypto/rand"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func (a *api) viewBoard3D(w http.ResponseWriter, r *http.Request, session session) error {
	board, err := session.store.ViewBoard3D(session.Role)
	if err != nil {
		return err
	}
	if rawRev := r.URL.Query().Get("revision"); rawRev != "" {
		if rev, err := strconv.ParseUint(rawRev, 10, 64); err == nil && rev == board.Revision {
			w.WriteHeader(http.StatusNotModified)
			return nil
		}
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func (a *api) createBoard3DEntity(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readLimitedJSON[mesa.Board3DEntityInput](w, r, 16<<10)
	if err != nil {
		return err
	}
	board, entity, err := session.store.CreateBoard3DEntity(session.Role, input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		Board  mesa.Board3D       `json:"board"`
		Entity mesa.Board3DEntity `json:"entity"`
	}{board, entity})
	return nil
}

func (a *api) promoteBoard3DBlock(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct {
		Origin mesa.Board3DCell       `json:"origin"`
		Name   string                 `json:"name"`
		Kind   mesa.Board3DEntityKind `json:"kind"`
	}](w, r)
	if err != nil {
		return err
	}
	board, entity, err := session.store.PromoteBoard3DBlock(session.Role, input.Origin, input.Name, input.Kind)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		Board  mesa.Board3D       `json:"board"`
		Entity mesa.Board3DEntity `json:"entity"`
	}{board, entity})
	return nil
}

func (a *api) updateBoard3DEntity(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readLimitedJSON[mesa.Board3DEntityUpdate](w, r, 16<<10)
	if err != nil {
		return err
	}
	board, entity, err := session.store.UpdateBoard3DEntity(session.Role, r.PathValue("id"), input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		Board  mesa.Board3D       `json:"board"`
		Entity mesa.Board3DEntity `json:"entity"`
	}{board, entity})
	return nil
}

func (a *api) moveBoard3DEntity(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[mesa.Board3DEntityMove](w, r)
	if err != nil {
		return err
	}
	board, entity, err := session.store.MoveBoard3DEntity(session.Role, session.Reference, r.PathValue("id"), input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		Board  mesa.Board3D       `json:"board"`
		Entity mesa.Board3DEntity `json:"entity"`
	}{board, entity})
	return nil
}

func (a *api) deleteBoard3DEntity(w http.ResponseWriter, r *http.Request, session session) error {
	keepAsBlock := r.URL.Query().Get("manterBloco") == "1"
	board, err := session.store.DeleteBoard3DEntity(session.Role, r.PathValue("id"), keepAsBlock)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func (a *api) changeBoard3DMovement(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct {
		Blocked *bool `json:"blocked"`
	}](w, r)
	if err != nil {
		return err
	}
	if input.Blocked == nil {
		return mesa.ErrInvalid
	}
	board, err := session.store.SetBoard3DMovementBlocked(session.Role, *input.Blocked)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func (a *api) editBoard3D(w http.ResponseWriter, r *http.Request, session session) error {
	edit, err := readLimitedJSON[mesa.Board3DEdit](w, r, 1<<20)
	if err != nil {
		return err
	}
	board, err := session.store.EditBoard3D(session.Role, edit)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func (a *api) replaceBoard3D(w http.ResponseWriter, r *http.Request, session session) error {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, mesa.MaxBoard3DImportBytes))
	if err != nil {
		return err
	}
	board, err := session.store.ReplaceBoard3D(session.Role, raw)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func viewBoard3DLibrary(w http.ResponseWriter, _ *http.Request, session session) error {
	library, err := session.store.ViewBoard3DLibrary(session.Role)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, library)
	return nil
}

func changeBoard3DFolder(w http.ResponseWriter, r *http.Request, session session) error {
	id := r.PathValue("id")
	if r.Method == http.MethodDelete {
		return finish(w, session.store.ChangeBoard3DFolder(session.Role, mesa.Folder{ID: id}, false, true))
	}
	input, err := readJSON[struct{ Name string }](w, r)
	if err != nil {
		return err
	}
	create := r.Method == http.MethodPost
	if create {
		id = rand.Text()
	}
	return finish(w, session.store.ChangeBoard3DFolder(session.Role, mesa.Folder{ID: id, Name: input.Name}, create, false))
}

func moveBoard3DModel(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct {
		FolderID string            `json:"folderId"`
		Size     *mesa.Board3DSize `json:"size"`
	}](w, r)
	if err != nil {
		return err
	}
	return finish(w, session.store.UpdateBoard3DModel(session.Role, r.PathValue("id"), input.FolderID, input.Size))
}

func parseOptionalBoard3DSize(r *http.Request) (*mesa.Board3DSize, error) {
	rawX := strings.TrimSpace(r.PostFormValue("sizeX"))
	rawY := strings.TrimSpace(r.PostFormValue("sizeY"))
	rawZ := strings.TrimSpace(r.PostFormValue("sizeZ"))
	if rawX == "" && rawY == "" && rawZ == "" {
		return nil, nil
	}
	parseAxis := func(raw string) (int, error) {
		if raw == "" {
			return 1, nil
		}
		v, err := strconv.Atoi(raw)
		if err != nil || v < 1 || v > 16 {
			return 0, mesa.ErrInvalid
		}
		return v, nil
	}
	x, err := parseAxis(rawX)
	if err != nil {
		return nil, err
	}
	y, err := parseAxis(rawY)
	if err != nil {
		return nil, err
	}
	z, err := parseAxis(rawZ)
	if err != nil {
		return nil, err
	}
	return &mesa.Board3DSize{X: x, Y: y, Z: z}, nil
}

func uploadBoard3DModel(w http.ResponseWriter, r *http.Request, session session) error {
	const maxUpload = mesa.MaxBoard3DModelBytes + (16 << 10)
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	if err := r.ParseMultipartForm(maxUpload); err != nil {
		return badInput(err)
	}
	defer r.MultipartForm.RemoveAll()
	size, err := parseOptionalBoard3DSize(r)
	if err != nil {
		return err
	}
	file, _, err := r.FormFile("model")
	if err != nil {
		return badInput(err)
	}
	defer file.Close()
	contents, err := io.ReadAll(file)
	if err != nil {
		return err
	}
	model := mesa.Board3DModel{
		ID: rand.Text(), Name: r.PostFormValue("name"), FolderID: r.PostFormValue("folderId"), Size: size,
	}
	return finish(w, session.store.UploadBoard3DModel(session.Role, model, contents))
}

func serveBoard3DModel(w http.ResponseWriter, r *http.Request, session session) error {
	id := r.PathValue("id")
	file, err := session.store.OpenBoard3DModel(session.Role, id)
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	w.Header().Set("Content-Type", "model/gltf-binary")
	http.ServeContent(w, r, id+".glb", info.ModTime(), file)
	return nil
}
