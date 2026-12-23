package mesa

import (
	"crypto/rand"
	"errors"
	"math/big"
	"os"
	"slices"
	"strings"
	"sync"
)

type Role string

const (
	RoleMaster Role = "mestre"
	RolePlayer Role = "jogador"
)

var (
	ErrForbidden = errors.New("ação não permitida para este papel")
	ErrNotFound  = errors.New("item não encontrado")
	ErrInvalid   = errors.New("dados inválidos")
	ErrConflict  = errors.New("o item já existe")

	ErrDefaultFolder   = errors.New("a pasta Geral não pode ser renomeada ou excluída")
	ErrFolderNotEmpty  = errors.New("mova os tokens para outra pasta antes de excluir esta pasta")
	ErrFolderNameInUse = errors.New("já existe uma pasta com este nome")
)

const defaultFolderID = "geral"
const defaultTokenSizePercent = 100
const MaxDice = 20
const BoardMargin = 25

var tokenSizeOptions = [...]int{50, 75, defaultTokenSizePercent, 125, 150, 175, 200}
var diceSides = [...]int{4, 6, 8, 10, 12, 20, 100}

type Folder struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Token struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	FolderID string `json:"folderId"`
	MediaID  string `json:"mediaId"`
}

type BoardToken struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	MediaID     string  `json:"mediaId"`
	X           float64 `json:"x"`
	Y           float64 `json:"y"`
	Locked      bool    `json:"locked"`
	SizePercent int     `json:"sizePercent"`
}

type Board struct {
	Background            string       `json:"background"`
	Tokens                []BoardToken `json:"tokens"`
	PlayerMovementBlocked bool         `json:"playerMovementBlocked,omitempty"`
}

type Library struct {
	Folders []Folder `json:"folders"`
	Tokens  []Token  `json:"tokens"`
}

type Roll struct {
	Sides        int          `json:"sides,omitempty"`
	Value        int          `json:"value"`
	Author       string       `json:"author,omitempty"`
	Dice         []DiceResult `json:"dice,omitempty"`
	Assimilation bool         `json:"assimilation,omitempty"`
}

type DiceGroup struct {
	Sides int `json:"sides"`
	Count int `json:"count"`
}

type DiceResult struct {
	Sides   int      `json:"sides"`
	Values  []int    `json:"values"`
	Symbols []string `json:"symbols,omitempty"`
}

func (r Roll) clone() Roll {
	r.Dice = slices.Clone(r.Dice)
	for i := range r.Dice {
		r.Dice[i].Values = slices.Clone(r.Dice[i].Values)
		r.Dice[i].Symbols = slices.Clone(r.Dice[i].Symbols)
	}
	return r
}

type Event struct {
	Cursor uint64 `json:"cursor"`
	Roll   Roll   `json:"roll"`
}

type Snapshot struct {
	Revision         uint64   `json:"revision"`
	Board            Board    `json:"board"`
	BoardMargin      int      `json:"boardMargin"`
	Library          *Library `json:"library,omitempty"`
	TokenSizeOptions []int    `json:"tokenSizeOptions,omitempty"`
}

type View struct {
	RPG               RPGSettings `json:"rpg"`
	AssimilationFaces []string    `json:"assimilationFaces,omitempty"`
	State             *Snapshot   `json:"state,omitempty"`
	Cursor            uint64      `json:"cursor"`
	Events            []Event     `json:"events"`
}

type tableState struct {
	Revision     uint64                 `json:"revision"`
	Board        Board                  `json:"board"`
	Library      Library                `json:"library"`
	Rolls        []Roll                 `json:"rolls"`
	RPG          RPGSettings            `json:"rpg"`
	Sheets       []Sheet                `json:"sheets,omitempty"`
	SheetFolders map[RPGSystem][]Folder `json:"sheetFolders,omitempty"`
	Items        []InventoryItem        `json:"items,omitempty"`
	Handouts     []Handout              `json:"handouts,omitempty"`
}

type Store struct {
	mu              sync.RWMutex
	board3DMu       sync.Mutex
	path            string
	mediaDir        string
	aiModelsDir     string
	campaignMapsDir string
	state           tableState
}

func (s *Store) SetAIModelsDir(dir string) {
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	s.aiModelsDir = strings.TrimSpace(dir)
}

func (s *Store) SetCampaignMapsDir(dir string) {
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	s.campaignMapsDir = strings.TrimSpace(dir)
}

func (s *Store) View(role Role, after *uint64, revision uint64) (View, error) {
	if role != RoleMaster && role != RolePlayer {
		return View{}, ErrForbidden
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	current := s.state
	view := View{RPG: current.RPG.normalized(), Cursor: uint64(len(current.Rolls)), Events: []Event{}}
	if view.RPG.System == Assimilation {
		view.AssimilationFaces = assimilationFaces
	}
	// A first visit starts at the current cursor without replaying past rolls.
	if after != nil && *after <= view.Cursor {
		view.Events = make([]Event, 0, view.Cursor-*after)
		for i, roll := range current.Rolls[*after:] {
			view.Events = append(view.Events, Event{Cursor: *after + uint64(i) + 1, Roll: roll.clone()})
		}
	}
	if after == nil || *after > view.Cursor || revision != current.Revision {
		board := current.Board
		board.Tokens = slices.Clone(board.Tokens)
		view.State = &Snapshot{Revision: current.Revision, Board: board, BoardMargin: BoardMargin}
		if role == RoleMaster {
			view.State.TokenSizeOptions = slices.Clone(tokenSizeOptions[:])
			view.State.Library = &Library{
				Folders: slices.Clone(current.Library.Folders),
				Tokens:  slices.Clone(current.Library.Tokens),
			}
		}
	}
	return view, nil
}

func (s *Store) SetBackground(role Role, image []byte) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(true, func(next *tableState) error {
		id, err := s.saveImage(image)
		if err != nil {
			return err
		}
		next.Board.Background = id
		return nil
	})
}

func (s *Store) CreateFolder(role Role, folder Folder) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	folder.Name = strings.TrimSpace(folder.Name)
	if folder.ID == "" || !validName(folder.Name) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		if hasFolder(next.Library, folder.ID) || folderNameInUse(next.Library, folder.Name, "") {
			return ErrConflict
		}
		next.Library.Folders = append(slices.Clone(next.Library.Folders), folder)
		return nil
	})
}

func (s *Store) RenameFolder(role Role, id, name string) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if id == defaultFolderID {
		return ErrDefaultFolder
	}
	name = strings.TrimSpace(name)
	if !validName(name) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		index := folderIndex(next.Library, id)
		if index < 0 {
			return ErrNotFound
		}
		if folderNameInUse(next.Library, name, id) {
			return ErrFolderNameInUse
		}
		next.Library.Folders = slices.Clone(next.Library.Folders)
		next.Library.Folders[index].Name = name
		return nil
	})
}

func (s *Store) RemoveFolder(role Role, id string) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if id == defaultFolderID {
		return ErrDefaultFolder
	}
	return s.mutate(true, func(next *tableState) error {
		index := folderIndex(next.Library, id)
		if index < 0 {
			return ErrNotFound
		}
		if slices.ContainsFunc(next.Library.Tokens, func(token Token) bool { return token.FolderID == id }) {
			return ErrFolderNotEmpty
		}
		next.Library.Folders = slices.Delete(slices.Clone(next.Library.Folders), index, index+1)
		return nil
	})
}

func (s *Store) CreateToken(role Role, token Token, image []byte) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	token.Name = strings.TrimSpace(token.Name)
	if token.ID == "" || !validName(token.Name) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		if !hasFolder(next.Library, token.FolderID) {
			return ErrNotFound
		}
		if libraryIndex(next.Library, token.ID) >= 0 {
			return ErrConflict
		}
		id, err := s.saveImage(image)
		if err != nil {
			return err
		}
		token.MediaID = id
		next.Library.Tokens = append(slices.Clone(next.Library.Tokens), token)
		return nil
	})
}

func (s *Store) SetTokenFolder(role Role, tokenID, folderID string) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(true, func(next *tableState) error {
		index := libraryIndex(next.Library, tokenID)
		if index < 0 || !hasFolder(next.Library, folderID) {
			return ErrNotFound
		}
		next.Library.Tokens = slices.Clone(next.Library.Tokens)
		next.Library.Tokens[index].FolderID = folderID
		return nil
	})
}

func (s *Store) PlaceToken(role Role, id string, x, y float64) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if !ValidBoardPosition(x, y) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		index := libraryIndex(next.Library, id)
		if index < 0 {
			return ErrNotFound
		}
		if boardIndex(next.Board, id) >= 0 {
			return ErrConflict
		}
		token := next.Library.Tokens[index]
		next.Board.Tokens = append(slices.Clone(next.Board.Tokens), BoardToken{
			ID: token.ID, Name: token.Name, MediaID: token.MediaID, X: x, Y: y,
			SizePercent: defaultTokenSizePercent,
		})
		return nil
	})
}

func (s *Store) RemoveToken(role Role, id string) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(true, func(next *tableState) error {
		index := boardIndex(next.Board, id)
		if index < 0 {
			return ErrNotFound
		}
		next.Board.Tokens = slices.Delete(slices.Clone(next.Board.Tokens), index, index+1)
		return nil
	})
}

func (s *Store) MoveToken(role Role, id string, x, y float64) error {
	if role != RoleMaster && role != RolePlayer {
		return ErrForbidden
	}
	if !ValidBoardPosition(x, y) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		index := boardIndex(next.Board, id)
		if index < 0 {
			return ErrNotFound
		}
		if role != RoleMaster && (next.Board.PlayerMovementBlocked || next.Board.Tokens[index].Locked) {
			return ErrForbidden
		}
		next.Board.Tokens = slices.Clone(next.Board.Tokens)
		next.Board.Tokens[index].X = x
		next.Board.Tokens[index].Y = y
		return nil
	})
}

func (s *Store) SetPlayerMovementBlocked(role Role, blocked bool) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(true, func(next *tableState) error {
		next.Board.PlayerMovementBlocked = blocked
		return nil
	})
}

func (s *Store) SetTokenLocked(role Role, id string, locked bool) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(true, func(next *tableState) error {
		index := boardIndex(next.Board, id)
		if index < 0 {
			return ErrNotFound
		}
		next.Board.Tokens = slices.Clone(next.Board.Tokens)
		next.Board.Tokens[index].Locked = locked
		return nil
	})
}

func (s *Store) ResizeToken(role Role, id string, sizePercent int) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	if !slices.Contains(tokenSizeOptions[:], sizePercent) {
		return ErrInvalid
	}
	return s.mutate(true, func(next *tableState) error {
		index := boardIndex(next.Board, id)
		if index < 0 {
			return ErrNotFound
		}
		next.Board.Tokens = slices.Clone(next.Board.Tokens)
		next.Board.Tokens[index].SizePercent = sizePercent
		return nil
	})
}

func (s *Store) OpenMedia(role Role, id string) (*os.File, error) {
	if role != RoleMaster && role != RolePlayer {
		return nil, ErrForbidden
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if id != "" && (id == s.state.Board.Background ||
		slices.ContainsFunc(s.state.Board.Tokens, func(token BoardToken) bool { return token.MediaID == id }) ||
		(role == RoleMaster && slices.ContainsFunc(s.state.Library.Tokens, func(token Token) bool { return token.MediaID == id }))) {
		return s.openImage(id)
	}
	return nil, ErrNotFound
}

func (s *Store) PublicRoll(role Role, groups []DiceGroup, author string) (Roll, error) {
	if role != RoleMaster && role != RolePlayer {
		return Roll{}, ErrForbidden
	}
	roll, err := rollDice(groups)
	if err != nil {
		return Roll{}, err
	}
	roll.Author = author
	err = s.mutate(false, func(next *tableState) error {
		next.Rolls = append(slices.Clone(next.Rolls), roll.clone())
		return nil
	})
	return roll, err
}

func (s *Store) PrivateRoll(role Role, groups []DiceGroup) (Roll, error) {
	if role != RoleMaster {
		return Roll{}, ErrForbidden
	}
	return rollDice(groups)
}

func rollDice(groups []DiceGroup) (Roll, error) {
	if len(groups) == 0 || len(groups) > len(diceSides) {
		return Roll{}, ErrInvalid
	}
	seen := make(map[int]bool, len(groups))
	count := 0
	for _, group := range groups {
		if !slices.Contains(diceSides[:], group.Sides) || seen[group.Sides] ||
			group.Count < 1 || group.Count > MaxDice-count {
			return Roll{}, ErrInvalid
		}
		seen[group.Sides] = true
		count += group.Count
	}

	var roll Roll
	for _, group := range groups {
		result := DiceResult{Sides: group.Sides, Values: make([]int, group.Count)}
		sides := big.NewInt(int64(group.Sides))
		for i := range result.Values {
			value, err := rand.Int(rand.Reader, sides)
			if err != nil {
				return Roll{}, err
			}
			result.Values[i] = int(value.Int64()) + 1
			roll.Value += result.Values[i]
		}
		roll.Dice = append(roll.Dice, result)
	}
	if count == 1 {
		return Roll{Sides: groups[0].Sides, Value: roll.Value}, nil
	}
	return roll, nil
}

func validName(name string) bool { return name != "" && len(name) <= 120 }

func ValidBoardPosition(x, y float64) bool {
	return x >= -BoardMargin && x <= 100+BoardMargin && y >= -BoardMargin && y <= 100+BoardMargin
}

func hasFolder(library Library, id string) bool {
	return folderIndex(library, id) >= 0
}

func folderIndex(library Library, id string) int {
	return slices.IndexFunc(library.Folders, func(folder Folder) bool { return folder.ID == id })
}

func folderNameInUse(library Library, name, exceptID string) bool {
	return slices.ContainsFunc(library.Folders, func(folder Folder) bool {
		return folder.ID != exceptID && strings.EqualFold(folder.Name, name)
	})
}

func libraryIndex(library Library, id string) int {
	return slices.IndexFunc(library.Tokens, func(token Token) bool { return token.ID == id })
}

func boardIndex(board Board, id string) int {
	return slices.IndexFunc(board.Tokens, func(token BoardToken) bool { return token.ID == id })
}
