package mesa

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type Board3DSize struct {
	X int `json:"x"`
	Y int `json:"y"`
	Z int `json:"z"`
}

type Board3DModel struct {
	ID          string       `json:"id"`
	Name        string       `json:"name"`
	FolderID    string       `json:"folderId"`
	File        bool         `json:"file,omitempty"`
	Size        *Board3DSize `json:"size,omitempty"`
	PixelArt    bool         `json:"pixelArt,omitempty"`
	Description string       `json:"description,omitempty"`
	Source      string       `json:"source,omitempty"`
	Version     int64        `json:"version,omitempty"`
}

type Board3DLibrary struct {
	Folders []Folder       `json:"folders"`
	Models  []Board3DModel `json:"models"`
}

func (s *Store) ViewBoard3DLibrary(role Role) (Board3DLibrary, error) {
	if role != RoleMaster && role != RolePlayer {
		return Board3DLibrary{}, ErrForbidden
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	return s.readBoard3DLibrary()
}

func (s *Store) ChangeBoard3DFolder(role Role, folder Folder, create, remove bool) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if folder.ID == defaultFolderID || strings.HasPrefix(folder.ID, aiFolderIDPrefix) {
		return ErrDefaultFolder
	}
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.ID == "" || (!remove && !validName(folder.Name)) {
		return ErrInvalid
	}
	return s.changeBoard3DLibrary(role, func(library *Board3DLibrary) error {
		index := library.folderIndex(folder.ID)
		if create && index >= 0 {
			return ErrConflict
		}
		if !create && index < 0 {
			return ErrNotFound
		}
		if remove {
			if slices.ContainsFunc(library.Models, func(model Board3DModel) bool { return model.FolderID == folder.ID }) {
				return ErrFolderNotEmpty
			}
			library.Folders = slices.Delete(library.Folders, index, index+1)
			return nil
		}
		for _, existing := range library.Folders {
			if existing.ID != folder.ID && strings.EqualFold(existing.Name, folder.Name) {
				return ErrFolderNameInUse
			}
		}
		if create {
			library.Folders = append(library.Folders, folder)
		} else {
			library.Folders[index].Name = folder.Name
		}
		return nil
	})
}

func (s *Store) MoveBoard3DModel(role Role, id, folderID string) error {
	return s.UpdateBoard3DModel(role, id, folderID, nil)
}

func (s *Store) UpdateBoard3DModel(role Role, id, folderID string, size *Board3DSize) error {
	if strings.HasPrefix(id, aiModelIDPrefix) || strings.HasPrefix(folderID, aiFolderIDPrefix) {
		return ErrForbidden
	}
	if folderID == "" && size == nil {
		return ErrInvalid
	}
	if size != nil && !validAIModelSize(*size) {
		return ErrInvalid
	}
	return s.changeBoard3DLibrary(role, func(library *Board3DLibrary) error {
		index := library.modelIndex(id)
		if index < 0 {
			return ErrNotFound
		}
		if folderID != "" {
			if library.folderIndex(folderID) < 0 {
				return ErrNotFound
			}
			library.Models[index].FolderID = folderID
		}
		if size != nil {
			if !library.Models[index].File {
				return ErrInvalid
			}
			copied := *size
			library.Models[index].Size = &copied
			library.Models[index].Version = time.Now().UnixMilli()
		}
		return nil
	})
}

func (s *Store) UploadBoard3DModel(role Role, model Board3DModel, contents []byte) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	model.Name = strings.TrimSpace(model.Name)
	if !validName(model.Name) || !localModelID(model.ID) {
		return ErrInvalid
	}
	if model.Size != nil && !validAIModelSize(*model.Size) {
		return ErrInvalid
	}
	if !validBoard3DGLB(contents) {
		return ErrBoard3DModelFormat
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	library, err := s.readLocalBoard3DLibrary()
	if err != nil {
		return err
	}
	if library.folderIndex(model.FolderID) < 0 {
		return ErrNotFound
	}
	if library.modelIndex(model.ID) >= 0 {
		return ErrConflict
	}
	if err := os.MkdirAll(s.board3DModelsDir(), 0700); err != nil {
		return err
	}
	path := filepath.Join(s.board3DModelsDir(), model.ID+".glb")
	if err := replaceFile(path, contents); err != nil {
		return err
	}
	model.File = true
	if model.Size != nil {
		copied := *model.Size
		model.Size = &copied
	}
	model.Version = time.Now().UnixMilli()
	library.Models = append(library.Models, model)
	if err := s.saveBoard3DLibrary(library); err != nil {
		_ = os.Remove(path)
		return err
	}
	return nil
}

func (s *Store) OpenBoard3DModel(role Role, id string) (*os.File, error) {
	if !localModelID(id) {
		return nil, ErrNotFound
	}
	if role != RoleMaster && role != RolePlayer {
		return nil, ErrForbidden
	}
	s.board3DMu.Lock()
	aiDir := s.aiModelsDir
	mapsDir := s.campaignMapsDir
	s.board3DMu.Unlock()
	if strings.HasPrefix(id, aiModelIDPrefix) && (aiDir != "" || mapsDir != "") {
		if aiPath, ok := resolveExternalModelPath(aiDir, mapsDir, id); ok {
			file, err := os.Open(aiPath)
			if errors.Is(err, os.ErrNotExist) {
				return nil, ErrNotFound
			}
			return file, err
		}
		return nil, ErrNotFound
	}
	library, err := s.ViewBoard3DLibrary(role)
	if err != nil {
		return nil, err
	}
	index := library.modelIndex(id)
	if index < 0 || !library.Models[index].File {
		return nil, ErrNotFound
	}
	file, err := os.Open(filepath.Join(s.board3DModelsDir(), id+".glb"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return file, err
}

func (s *Store) changeBoard3DLibrary(role Role, change func(*Board3DLibrary) error) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	library, err := s.readLocalBoard3DLibrary()
	if err != nil {
		return err
	}
	if err := change(&library); err != nil {
		return err
	}
	return s.saveBoard3DLibrary(library)
}

func (s *Store) readBoard3DLibrary() (Board3DLibrary, error) {
	library, err := s.readLocalBoard3DLibrary()
	if err != nil {
		return Board3DLibrary{}, err
	}
	if s.aiModelsDir != "" || s.campaignMapsDir != "" {
		aiFolders, aiModels := scanExternalModels(s.aiModelsDir, s.campaignMapsDir)
		for _, folder := range aiFolders {
			if library.folderIndex(folder.ID) < 0 {
				library.Folders = append(library.Folders, folder)
			}
		}
		for _, model := range aiModels {
			if library.modelIndex(model.ID) < 0 {
				library.Models = append(library.Models, model)
			}
		}
	}
	return library, nil
}

func (s *Store) readLocalBoard3DLibrary() (Board3DLibrary, error) {
	const shapes = "formas-basicas"
	sideWall := Board3DModel{ID: "parede-lateral", Name: "Parede lateral", FolderID: shapes}
	data, err := os.ReadFile(s.board3DLibraryPath())
	if errors.Is(err, os.ErrNotExist) {
		return Board3DLibrary{
			Folders: []Folder{{ID: defaultFolderID, Name: "Geral"}, {ID: shapes, Name: "Formas básicas"}},
			Models: []Board3DModel{
				{ID: "parede", Name: "Parede", FolderID: shapes},
				{ID: "escada", Name: "Escada", FolderID: shapes},
				{ID: "laje", Name: "Slab", FolderID: shapes},
				{ID: "vazado", Name: "Bloco vazado", FolderID: shapes},
				sideWall,
			},
		}, nil
	}
	if err != nil {
		return Board3DLibrary{}, err
	}
	var library Board3DLibrary
	if err := json.Unmarshal(data, &library); err != nil {
		return Board3DLibrary{}, err
	}
	if library.modelIndex(sideWall.ID) < 0 {
		if library.folderIndex(shapes) < 0 {
			sideWall.FolderID = defaultFolderID
		}
		library.Models = append(library.Models, sideWall)
	}
	return library, nil
}

func (s *Store) saveBoard3DLibrary(library Board3DLibrary) error {
	data, err := json.Marshal(library)
	if err != nil {
		return err
	}
	return replaceFile(s.board3DLibraryPath(), data)
}

func (s *Store) board3DLibraryPath() string {
	return filepath.Join(filepath.Dir(s.path), "biblioteca-3d.json")
}

func (s *Store) board3DModelsDir() string {
	return filepath.Join(filepath.Dir(s.path), "modelos-3d")
}

func (library Board3DLibrary) folderIndex(id string) int {
	return slices.IndexFunc(library.Folders, func(folder Folder) bool { return folder.ID == id })
}

func (library Board3DLibrary) modelIndex(id string) int {
	return slices.IndexFunc(library.Models, func(model Board3DModel) bool { return model.ID == id })
}

func localModelID(id string) bool {
	return filepath.IsLocal(id) && filepath.Base(id) == id && id != "."
}
