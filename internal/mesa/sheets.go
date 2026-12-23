package mesa

import (
	"crypto/rand"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
)

type RPGSystem string

const (
	Assimilation RPGSystem = "assimilacao"
	Generic      RPGSystem = "generico"
)

var themeColors = []string{"red", "orange", "yellow", "green", "cyan", "blue", "purple", "magenta"}

type RPGSettings struct {
	System              RPGSystem            `json:"system"`
	Colors              map[RPGSystem]string `json:"colors"`
	InitialAssimilation int                  `json:"initialAssimilation"`
	ExtraEquipment      bool                 `json:"extraEquipment"`
	Scarcity            int                  `json:"scarcity"`
}

func (r RPGSettings) normalized() RPGSettings {
	if r.System == "" {
		r.System = Assimilation
		r.InitialAssimilation = 1
	}
	colors := map[RPGSystem]string{Assimilation: "blue", Generic: "blue"}
	for system, color := range r.Colors {
		colors[system] = color
	}
	r.Colors = colors
	return r
}

func (s *Store) RPGSettings() RPGSettings {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.RPG.normalized()
}

func (s *Store) SetRPGSettings(role Role, settings RPGSettings) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if settings.System != Assimilation && settings.System != Generic ||
		settings.InitialAssimilation < 0 || settings.InitialAssimilation > 10 ||
		settings.Scarcity < 0 || settings.Scarcity > 6 {
		return ErrInvalid
	}
	for system, color := range settings.Colors {
		if (system != Assimilation && system != Generic) || !slices.Contains(themeColors, color) {
			return ErrInvalid
		}
	}
	return s.mutate(false, func(next *tableState) error {
		next.RPG = settings.normalized()
		return nil
	})
}

type SheetField struct {
	Label    string `json:"label"`
	Category string `json:"category"`
	Text     string `json:"text"`
}

type SheetModule struct {
	Title  string       `json:"title"`
	Wide   bool         `json:"wide"`
	Fields []SheetField `json:"fields"`
}

type Sheet struct {
	ID          string        `json:"id"`
	System      RPGSystem     `json:"system"`
	Owner       string        `json:"owner,omitempty"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	FolderID    string        `json:"folderId"`
	Portrait    string        `json:"portrait,omitempty"`
	Version     uint64        `json:"version"`
	Character   *Character    `json:"character,omitempty"`
	Modules     []SheetModule `json:"modules,omitempty"`
}

type SheetCard struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Excerpt  string `json:"excerpt"`
	Owner    string `json:"owner,omitempty"`
	FolderID string `json:"folderId"`
	Portrait bool   `json:"portrait"`
}

type SheetLibrary struct {
	System  RPGSystem   `json:"system"`
	Folders []Folder    `json:"folders"`
	Sheets  []SheetCard `json:"sheets"`
}

func sheetFolders(state *tableState, system RPGSystem) []Folder {
	folders := state.SheetFolders[system]
	if len(folders) == 0 {
		return []Folder{{ID: defaultFolderID, Name: "Geral"}}
	}
	return slices.Clone(folders)
}

func canReadSheet(role Role, owner string, system RPGSystem, sheet Sheet) bool {
	return sheet.System == system && (role == RoleMaster ||
		(role == RolePlayer && owner != "" && sheet.Owner == owner))
}

func (s *Store) ListSheets(role Role, owner string) (SheetLibrary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	system := s.state.RPG.normalized().System
	out := SheetLibrary{System: system, Folders: []Folder{}, Sheets: []SheetCard{}}
	if role != RoleMaster && (role != RolePlayer || owner == "") {
		return out, ErrForbidden
	}
	if role == RoleMaster {
		out.Folders = sheetFolders(&s.state, system)
	}
	for _, sheet := range s.state.Sheets {
		if !canReadSheet(role, owner, system, sheet) {
			continue
		}
		words := strings.Fields(sheet.Description)
		excerpt := strings.Join(words[:min(len(words), 18)], " ")
		if len(words) > 18 {
			excerpt += "…"
		}
		out.Sheets = append(out.Sheets, SheetCard{sheet.ID, sheet.Name, excerpt, sheet.Owner, sheet.FolderID, sheet.Portrait != ""})
	}
	return out, nil
}

func (s *Store) GetSheet(role Role, owner, id string) (Sheet, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return findSheet(&s.state, role, owner, id)
}

func findSheet(state *tableState, role Role, owner, id string) (Sheet, error) {
	system := state.RPG.normalized().System
	if role != RoleMaster && (role != RolePlayer || owner == "") {
		return Sheet{}, ErrForbidden
	}
	for _, sheet := range state.Sheets {
		if sheet.ID == id && canReadSheet(role, owner, system, sheet) {
			return sheet, nil
		}
	}
	return Sheet{}, ErrNotFound
}

func (s *Store) SaveSheet(role Role, owner, id string, sheet Sheet) (Sheet, error) {
	sheet.Name = strings.TrimSpace(sheet.Name)
	if !validName(sheet.Name) {
		return Sheet{}, fmt.Errorf("informe o nome do personagem: %w", ErrSheetInvalid)
	}
	requestedOwner := strings.TrimSpace(sheet.Owner)
	err := s.mutate(false, func(next *tableState) error {
		settings := next.RPG.normalized()
		if role != RoleMaster && (role != RolePlayer || owner == "") {
			return ErrForbidden
		}
		if sheet.System != "" && sheet.System != settings.System {
			return ErrConflict
		}
		sheet.System = settings.System
		sheet.ID, sheet.Owner, sheet.Portrait = id, "", ""
		if id != "" {
			current, err := findSheet(next, role, owner, id)
			if err != nil {
				return err
			}
			if sheet.Version != current.Version {
				return ErrConflict
			}
			sheet.Owner, sheet.Portrait = current.Owner, current.Portrait
			if role == RoleMaster && requestedOwner != "" && referencePattern.MatchString(requestedOwner) {
				sheet.Owner = requestedOwner
			}
			if role != RoleMaster {
				sheet.FolderID = current.FolderID
			}
		} else {
			sheet.ID = rand.Text()
			sheet.Version = 0
			if role == RolePlayer {
				for _, previous := range next.Sheets {
					if previous.System == settings.System && previous.Owner == owner {
						return ErrConflict
					}
				}
				sheet.Owner, sheet.FolderID = owner, defaultFolderID
			} else if requestedOwner != "" && referencePattern.MatchString(requestedOwner) {
				sheet.Owner = requestedOwner
			}
		}
		if sheet.FolderID == "" {
			sheet.FolderID = defaultFolderID
		}
		if folderIndex(Library{Folders: sheetFolders(next, settings.System)}, sheet.FolderID) < 0 {
			return ErrNotFound
		}
		if settings.System == Assimilation {
			sheet.Modules = nil
			if sheet.Character == nil {
				sheet.Character = &Character{Assimilation: settings.InitialAssimilation}
			}
			var previous *Character
			if id != "" {
				current, _ := findSheet(next, role, owner, id)
				previous = current.Character
			}
			if err := validateCharacter(sheet.Character, previous, settings, role); err != nil {
				return err
			}
		} else {
			sheet.Character = nil
		}
		sheet.Version++
		next.Sheets = slices.Clone(next.Sheets)
		if index := slices.IndexFunc(next.Sheets, func(item Sheet) bool { return item.ID == id }); index >= 0 {
			next.Sheets[index] = sheet
		} else {
			next.Sheets = append(next.Sheets, sheet)
		}
		return nil
	})
	return sheet, err
}

func (s *Store) SetSheetPortrait(role Role, owner, id string, contents []byte) (Sheet, error) {
	var sheet Sheet
	err := s.mutate(false, func(next *tableState) error {
		current, err := findSheet(next, role, owner, id)
		if err != nil {
			return err
		}
		mediaID, err := s.saveImage(contents)
		if err != nil {
			return err
		}
		current.Portrait = mediaID
		current.Version++
		next.Sheets = slices.Clone(next.Sheets)
		index := slices.IndexFunc(next.Sheets, func(item Sheet) bool { return item.ID == id })
		next.Sheets[index] = current
		sheet = current
		return nil
	})
	return sheet, err
}

func (s *Store) OpenSheetPortrait(role Role, owner, id string) (*os.File, error) {
	sheet, err := s.GetSheet(role, owner, id)
	if err != nil {
		return nil, err
	}
	if sheet.Portrait == "" {
		return nil, ErrNotFound
	}
	return s.openImage(sheet.Portrait)
}

func (s *Store) ChangeSheetFolder(role Role, id, name string, remove bool) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	name = strings.TrimSpace(name)
	if !remove && !validName(name) {
		return ErrInvalid
	}
	if id == defaultFolderID {
		return ErrDefaultFolder
	}
	if remove && id == "" {
		return ErrInvalid
	}
	return s.mutate(false, func(next *tableState) error {
		system := next.RPG.normalized().System
		folders := sheetFolders(next, system)
		index := folderIndex(Library{Folders: folders}, id)
		if id != "" && index < 0 {
			return ErrNotFound
		}
		if remove {
			for _, sheet := range next.Sheets {
				if sheet.System == system && sheet.FolderID == id {
					return fmt.Errorf("mova as fichas para outra pasta antes de excluir esta pasta: %w", ErrSheetInvalid)
				}
			}
			folders = slices.Delete(folders, index, index+1)
		} else {
			if folderNameInUse(Library{Folders: folders}, name, id) {
				return ErrFolderNameInUse
			}
			if id == "" {
				folders = append(folders, Folder{ID: rand.Text(), Name: name})
			} else {
				folders[index].Name = name
			}
		}
		if next.SheetFolders == nil {
			next.SheetFolders = make(map[RPGSystem][]Folder)
		} else {
			next.SheetFolders = maps.Clone(next.SheetFolders)
		}
		next.SheetFolders[system] = folders
		return nil
	})
}
