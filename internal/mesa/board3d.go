package mesa

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
)

var ErrBoard3DAnchor = errors.New("o cubo da origem é fixo")

const board3DBaseSize = 8
const maxBoard3DBatchItems = 4096

// The instance buffer uses float32. Keep both faces at x, y, z ± 0.5 representable.
const maxBoard3DCoordinate = 1<<23 - 1

type Board3DCell struct {
	X int `json:"x"`
	Y int `json:"y"`
	Z int `json:"z"`
}

type Board3DBlock struct {
	Board3DCell
	ModelID  string           `json:"modelId,omitempty"`
	Rotation *Board3DRotation `json:"rotation,omitempty"`
	Color    string           `json:"color,omitempty"`
}

// Each component is a number of 45-degree steps, from 0 to 7.
type Board3DRotation struct {
	X int `json:"x"`
	Y int `json:"y"`
	Z int `json:"z"`
}

func (rotation Board3DRotation) valid() bool {
	return min(rotation.X, rotation.Y, rotation.Z) >= 0 && max(rotation.X, rotation.Y, rotation.Z) < 8
}

func board3DBlockExtent(size *Board3DSize, rotation *Board3DRotation) Board3DSize {
	ext := Board3DSize{X: 1, Y: 1, Z: 1}
	if size != nil {
		ext.X = max(1, size.X)
		ext.Y = max(1, size.Y)
		ext.Z = max(1, size.Z)
	}
	if rotation == nil {
		return ext
	}
	if ((rotation.Z%4)+4)%4 == 2 {
		ext.X, ext.Y = ext.Y, ext.X
	}
	if ((rotation.X%4)+4)%4 == 2 {
		ext.Y, ext.Z = ext.Z, ext.Y
	}
	if ((rotation.Y%4)+4)%4 == 2 {
		ext.X, ext.Z = ext.Z, ext.X
	}
	return ext
}

func (s *Store) board3DHasFootprintConflict(board Board3D, excludeBlockIdx int, excludeEntityID string, dest Board3DCell, modelID string, rotation *Board3DRotation) (bool, error) {
	needLibrary := modelID != ""
	if !needLibrary {
		for i, cell := range board.Cells {
			if i != excludeBlockIdx && cell.ModelID != "" {
				needLibrary = true
				break
			}
		}
	}
	if !needLibrary {
		for _, entity := range board.Entities {
			if entity.ID != excludeEntityID && entity.ModelID != "" {
				needLibrary = true
				break
			}
		}
	}
	var sizes map[string]*Board3DSize
	if needLibrary {
		library, err := s.readBoard3DLibrary()
		if err != nil {
			return false, err
		}
		sizes = make(map[string]*Board3DSize, len(library.Models))
		for _, m := range library.Models {
			if m.Size != nil {
				sizes[m.ID] = m.Size
			}
		}
	}

	newExt := Board3DSize{X: 1, Y: 1, Z: 1}
	if modelID != "" {
		newExt = board3DBlockExtent(sizes[modelID], rotation)
	}
	newMaxX := dest.X + newExt.X - 1
	newMaxY := dest.Y + newExt.Y - 1
	newMaxZ := dest.Z + newExt.Z - 1

	for i, existing := range board.Cells {
		if i == excludeBlockIdx {
			continue
		}
		ext := Board3DSize{X: 1, Y: 1, Z: 1}
		if existing.ModelID != "" {
			ext = board3DBlockExtent(sizes[existing.ModelID], existing.Rotation)
		}
		if dest.X <= existing.X+ext.X-1 && newMaxX >= existing.X &&
			dest.Y <= existing.Y+ext.Y-1 && newMaxY >= existing.Y &&
			dest.Z <= existing.Z+ext.Z-1 && newMaxZ >= existing.Z {
			return true, nil
		}
	}
	for _, existing := range board.Entities {
		if existing.ID == excludeEntityID {
			continue
		}
		ext := Board3DSize{X: 1, Y: 1, Z: 1}
		if existing.ModelID != "" {
			ext = board3DBlockExtent(sizes[existing.ModelID], existing.Rotation)
		}
		if dest.X <= existing.X+ext.X-1 && newMaxX >= existing.X &&
			dest.Y <= existing.Y+ext.Y-1 && newMaxY >= existing.Y &&
			dest.Z <= existing.Z+ext.Z-1 && newMaxZ >= existing.Z {
			return true, nil
		}
	}
	return false, nil
}

func normalizeBoard3DColor(raw string) (string, bool) {
	if raw == "" {
		return "", true
	}
	if len(raw) != 7 || raw[0] != '#' {
		return "", false
	}
	var out [7]byte
	out[0] = '#'
	for i := 1; i < 7; i++ {
		c := raw[i]
		switch {
		case c >= '0' && c <= '9', c >= 'a' && c <= 'f':
			out[i] = c
		case c >= 'A' && c <= 'F':
			out[i] = c + ('a' - 'A')
		default:
			return "", false
		}
	}
	return string(out[:]), true
}

type Board3D struct {
	Revision              uint64          `json:"revision"`
	Anchor                Board3DCell     `json:"anchor"`
	Cells                 []Board3DBlock  `json:"cells"`
	Entities              []Board3DEntity `json:"entities"`
	PlayerMovementBlocked bool            `json:"playerMovementBlocked,omitempty"`
}

type Board3DBatchItem struct {
	Board3DCell
	Remove   bool             `json:"remove,omitempty"`
	ModelID  string           `json:"modelId,omitempty"`
	Rotation *Board3DRotation `json:"rotation,omitempty"`
	Color    string           `json:"color,omitempty"`
}

type Board3DEdit struct {
	Action   string             `json:"action"`
	Origin   *Board3DCell       `json:"origin,omitempty"`
	Face     *Board3DCell       `json:"face,omitempty"`
	ModelID  string             `json:"modelId,omitempty"`
	Rotation *Board3DRotation   `json:"rotation,omitempty"`
	Color    string             `json:"color,omitempty"`
	Items    []Board3DBatchItem `json:"items,omitempty"`
}

var board3DFaces = [...]Board3DCell{{X: 1}, {X: -1}, {Y: 1}, {Y: -1}, {Z: 1}, {Z: -1}}

func (cell Board3DCell) representable() bool {
	return min(cell.X, cell.Y, cell.Z) >= -maxBoard3DCoordinate &&
		max(cell.X, cell.Y, cell.Z) <= maxBoard3DCoordinate
}

func (s *Store) ViewBoard3D(role Role) (Board3D, error) {
	if role != RoleMaster && role != RolePlayer {
		return Board3D{}, ErrForbidden
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	board, err := readBoard3D(s.board3DPath())
	if err != nil {
		return Board3D{}, err
	}
	return filterBoard3DForRole(board, role), nil
}

func (s *Store) EditBoard3D(role Role, edit Board3DEdit) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}
	if edit.Action != "batch" && (edit.Origin == nil || !edit.Origin.representable()) {
		return Board3D{}, ErrInvalid
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, err
	}
	if edit.Action == "batch" {
		if err := s.applyBoard3DBatch(&board, edit.Items); err != nil {
			return Board3D{}, err
		}
		if err := saveBoard3D(path, &board); err != nil {
			return Board3D{}, err
		}
		return board, nil
	}
	origin := *edit.Origin
	index := board.blockIndex(origin)
	switch edit.Action {
	case "rotate":
		if index < 0 {
			return Board3D{}, ErrNotFound
		}
		if origin == board.Anchor {
			return Board3D{}, ErrBoard3DAnchor
		}
		if board.Cells[index].ModelID == "" || edit.Rotation == nil || !edit.Rotation.valid() {
			return Board3D{}, ErrInvalid
		}
		conflict, err := s.board3DHasFootprintConflict(board, index, "", origin, board.Cells[index].ModelID, edit.Rotation)
		if err != nil {
			return Board3D{}, err
		}
		if conflict {
			return Board3D{}, ErrConflict
		}
		board.Cells[index].Rotation = edit.Rotation
		if *edit.Rotation == (Board3DRotation{}) {
			board.Cells[index].Rotation = nil
		}
	case "remove":
		if index < 0 {
			return Board3D{}, ErrNotFound
		}
		if origin == board.Anchor {
			return Board3D{}, ErrBoard3DAnchor
		}
		board.Cells = slices.Delete(board.Cells, index, index+1)
	case "place":
		if index >= 0 {
			return Board3D{}, ErrConflict
		}
		rotation, color, err := s.validateBlockPlacement(edit.ModelID, edit.Rotation, edit.Color)
		if err != nil {
			return Board3D{}, err
		}
		conflict, err := s.board3DHasFootprintConflict(board, -1, "", origin, edit.ModelID, rotation)
		if err != nil {
			return Board3D{}, err
		}
		if conflict {
			return Board3D{}, ErrConflict
		}
		board.Cells = append(board.Cells, Board3DBlock{Board3DCell: origin, ModelID: edit.ModelID, Rotation: rotation, Color: color})
	case "add":
		if index < 0 {
			return Board3D{}, ErrNotFound
		}
		if edit.Face == nil || !slices.Contains(board3DFaces[:], *edit.Face) {
			return Board3D{}, ErrInvalid
		}
		face := *edit.Face
		destination := Board3DCell{X: origin.X + face.X, Y: origin.Y + face.Y, Z: origin.Z + face.Z}
		if !destination.representable() {
			return Board3D{}, ErrInvalid
		}
		if board.blockIndex(destination) >= 0 {
			return Board3D{}, ErrConflict
		}
		rotation, color, err := s.validateBlockPlacement(edit.ModelID, edit.Rotation, edit.Color)
		if err != nil {
			return Board3D{}, err
		}
		conflict, err := s.board3DHasFootprintConflict(board, -1, "", destination, edit.ModelID, rotation)
		if err != nil {
			return Board3D{}, err
		}
		if conflict {
			return Board3D{}, ErrConflict
		}
		board.Cells = append(board.Cells, Board3DBlock{Board3DCell: destination, ModelID: edit.ModelID, Rotation: rotation, Color: color})
	default:
		return Board3D{}, ErrInvalid
	}
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, err
	}
	return board, nil
}

func (s *Store) applyBoard3DBatch(board *Board3D, items []Board3DBatchItem) error {
	if len(items) == 0 || len(items) > maxBoard3DBatchItems {
		return ErrInvalid
	}
	var library Board3DLibrary
	libraryLoaded := false

	grid := make(map[Board3DCell]Board3DBlock, len(board.Cells))
	order := make([]Board3DCell, 0, len(board.Cells)+len(items))
	for _, block := range board.Cells {
		grid[block.Board3DCell] = block
		order = append(order, block.Board3DCell)
	}

	for _, item := range items {
		if !item.Board3DCell.representable() {
			return ErrInvalid
		}
		if item.Remove {
			if item.Board3DCell == board.Anchor {
				continue
			}
			delete(grid, item.Board3DCell)
			continue
		}
		color, ok := normalizeBoard3DColor(item.Color)
		if !ok {
			return ErrInvalid
		}
		modelID := item.ModelID
		var rotation *Board3DRotation
		if item.Rotation != nil {
			if !item.Rotation.valid() {
				return ErrInvalid
			}
			if *item.Rotation != (Board3DRotation{}) {
				if modelID == "" {
					return ErrInvalid
				}
				copied := *item.Rotation
				rotation = &copied
			}
		}
		if modelID != "" {
			if !libraryLoaded {
				loaded, err := s.readBoard3DLibrary()
				if err != nil {
					return err
				}
				library = loaded
				libraryLoaded = true
			}
			if library.modelIndex(modelID) < 0 {
				return ErrNotFound
			}
		}
		if item.Board3DCell == board.Anchor {
			modelID = ""
			rotation = nil
		}
		if _, exists := grid[item.Board3DCell]; !exists {
			if len(grid) >= maxBoard3DImportCells {
				return ErrInvalid
			}
			order = append(order, item.Board3DCell)
		}
		grid[item.Board3DCell] = Board3DBlock{
			Board3DCell: item.Board3DCell,
			ModelID:     modelID,
			Rotation:    rotation,
			Color:       color,
		}
	}

	next := make([]Board3DBlock, 0, len(grid))
	emitted := make(map[Board3DCell]struct{}, len(grid))
	for _, cell := range order {
		if _, done := emitted[cell]; done {
			continue
		}
		block, exists := grid[cell]
		if !exists {
			continue
		}
		emitted[cell] = struct{}{}
		next = append(next, block)
	}
	board.Cells = next
	return nil
}

func (s *Store) validateBlockPlacement(modelID string, rawRotation *Board3DRotation, rawColor string) (*Board3DRotation, string, error) {
	color, ok := normalizeBoard3DColor(rawColor)
	if !ok {
		return nil, "", ErrInvalid
	}
	var rotation *Board3DRotation
	if rawRotation != nil {
		if !rawRotation.valid() {
			return nil, "", ErrInvalid
		}
		if *rawRotation != (Board3DRotation{}) {
			if modelID == "" {
				return nil, "", ErrInvalid
			}
			copied := *rawRotation
			rotation = &copied
		}
	}
	if modelID != "" {
		library, err := s.readBoard3DLibrary()
		if err != nil {
			return nil, "", err
		}
		if library.modelIndex(modelID) < 0 {
			return nil, "", ErrNotFound
		}
	}
	return rotation, color, nil
}

func (s *Store) board3DPath() string {
	return filepath.Join(filepath.Dir(s.path), "mesa-3d.json")
}

func (board Board3D) blockIndex(cell Board3DCell) int {
	return slices.IndexFunc(board.Cells, func(block Board3DBlock) bool { return block.Board3DCell == cell })
}

func saveBoard3D(path string, board *Board3D) error {
	board.Revision++
	if board.Entities == nil {
		board.Entities = []Board3DEntity{}
	}
	data, err := json.Marshal(board)
	if err != nil {
		return err
	}
	return replaceFile(path, data)
}

func readBoard3D(path string) (Board3D, error) {
	var board Board3D // The cell at (0, 0, 0) is reserved as the anchor.
	board.Entities = []Board3DEntity{}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		board.Cells = make([]Board3DBlock, 0, board3DBaseSize*board3DBaseSize)
		for x := 0; x < board3DBaseSize; x++ {
			for z := 0; z < board3DBaseSize; z++ {
				board.Cells = append(board.Cells, Board3DBlock{Board3DCell: Board3DCell{X: x, Z: z}})
			}
		}
		return board, nil
	}
	if err != nil {
		return Board3D{}, err
	}
	// Compatibilidade com mesa-3d.json legado salvo como array direto de células.
	trimmed := data
	for len(trimmed) > 0 && (trimmed[0] == ' ' || trimmed[0] == '\n' || trimmed[0] == '\r' || trimmed[0] == '\t') {
		trimmed = trimmed[1:]
	}
	if len(trimmed) > 0 && trimmed[0] == '[' {
		if err := json.Unmarshal(trimmed, &board.Cells); err != nil {
			return Board3D{}, fmt.Errorf("ler cenário 3D: %w", err)
		}
	} else {
		if err := json.Unmarshal(trimmed, &board); err != nil {
			return Board3D{}, fmt.Errorf("ler cenário 3D: %w", err)
		}
		if board.Entities == nil {
			board.Entities = []Board3DEntity{}
		}
	}
	if anchor := board.blockIndex(board.Anchor); anchor < 0 || board.Cells[anchor].ModelID != "" {
		return Board3D{}, errors.New("cenário 3D sem o cubo da origem")
	}
	return board, nil
}
