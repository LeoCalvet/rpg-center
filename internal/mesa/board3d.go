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

type Board3D struct {
	Anchor Board3DCell    `json:"anchor"`
	Cells  []Board3DBlock `json:"cells"`
}

type Board3DEdit struct {
	Action   string           `json:"action"`
	Origin   *Board3DCell     `json:"origin"`
	Face     *Board3DCell     `json:"face,omitempty"`
	ModelID  string           `json:"modelId,omitempty"`
	Rotation *Board3DRotation `json:"rotation,omitempty"`
}

var board3DFaces = [...]Board3DCell{{X: 1}, {X: -1}, {Y: 1}, {Y: -1}, {Z: 1}, {Z: -1}}

func (cell Board3DCell) representable() bool {
	return min(cell.X, cell.Y, cell.Z) >= -maxBoard3DCoordinate &&
		max(cell.X, cell.Y, cell.Z) <= maxBoard3DCoordinate
}

func (s *Store) ViewBoard3D(role Role) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()
	return readBoard3D(s.board3DPath())
}

func (s *Store) EditBoard3D(role Role, edit Board3DEdit) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}
	if edit.Origin == nil || !edit.Origin.representable() {
		return Board3D{}, ErrInvalid
	}
	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, err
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
		rotation, err := s.validateBlockPlacement(edit.ModelID, edit.Rotation)
		if err != nil {
			return Board3D{}, err
		}
		board.Cells = append(board.Cells, Board3DBlock{Board3DCell: origin, ModelID: edit.ModelID, Rotation: rotation})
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
		rotation, err := s.validateBlockPlacement(edit.ModelID, edit.Rotation)
		if err != nil {
			return Board3D{}, err
		}
		board.Cells = append(board.Cells, Board3DBlock{Board3DCell: destination, ModelID: edit.ModelID, Rotation: rotation})
	default:
		return Board3D{}, ErrInvalid
	}
	data, err := json.Marshal(board.Cells)
	if err != nil {
		return Board3D{}, err
	}
	if err := replaceFile(path, data); err != nil {
		return Board3D{}, err
	}
	return board, nil
}

func (s *Store) validateBlockPlacement(modelID string, rawRotation *Board3DRotation) (*Board3DRotation, error) {
	var rotation *Board3DRotation
	if rawRotation != nil {
		if !rawRotation.valid() {
			return nil, ErrInvalid
		}
		if *rawRotation != (Board3DRotation{}) {
			if modelID == "" {
				return nil, ErrInvalid
			}
			copied := *rawRotation
			rotation = &copied
		}
	}
	if modelID != "" {
		library, err := s.readBoard3DLibrary()
		if err != nil {
			return nil, err
		}
		if library.modelIndex(modelID) < 0 {
			return nil, ErrNotFound
		}
	}
	return rotation, nil
}

func (s *Store) board3DPath() string {
	return filepath.Join(filepath.Dir(s.path), "mesa-3d.json")
}

func (board Board3D) blockIndex(cell Board3DCell) int {
	return slices.IndexFunc(board.Cells, func(block Board3DBlock) bool { return block.Board3DCell == cell })
}

func readBoard3D(path string) (Board3D, error) {
	var board Board3D // The cell at (0, 0, 0) is reserved as the anchor.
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
	if err := json.Unmarshal(data, &board.Cells); err != nil {
		return Board3D{}, fmt.Errorf("ler cenário 3D: %w", err)
	}
	if anchor := board.blockIndex(board.Anchor); anchor < 0 || board.Cells[anchor].ModelID != "" {
		return Board3D{}, errors.New("cenário 3D sem o cubo da origem")
	}
	return board, nil
}
