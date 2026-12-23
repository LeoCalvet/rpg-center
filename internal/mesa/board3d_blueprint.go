package mesa

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"slices"
)

const (
	MaxBoard3DImportBytes = 8 << 20
	maxBoard3DImportCells = 100000
	maxBoard3DImportOps   = 5000
	maxBoard3DOpVolume    = 200000
)

var ErrBoard3DBlueprint = errors.New("mapa 3D inválido")

type board3DCoord Board3DCell

func (coord *board3DCoord) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		var values []int
		if err := json.Unmarshal(trimmed, &values); err != nil || len(values) != 3 {
			return errors.New("coordenada deve ter 3 inteiros [x, y, z]")
		}
		*coord = board3DCoord{X: values[0], Y: values[1], Z: values[2]}
		return nil
	}
	var cell Board3DCell
	if err := decodeStrictJSON(trimmed, &cell); err != nil {
		return errors.New("coordenada inválida")
	}
	*coord = board3DCoord(cell)
	return nil
}

type board3DAngles Board3DRotation

func (angles *board3DAngles) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		var values []int
		if err := json.Unmarshal(trimmed, &values); err != nil || len(values) != 3 {
			return errors.New("rotação deve ter 3 inteiros [x, y, z]")
		}
		*angles = board3DAngles{X: values[0], Y: values[1], Z: values[2]}
		return nil
	}
	var rotation Board3DRotation
	if err := decodeStrictJSON(trimmed, &rotation); err != nil {
		return errors.New("rotação inválida")
	}
	*angles = board3DAngles(rotation)
	return nil
}

type board3DBlueprintOp struct {
	Op       string         `json:"op"`
	From     *board3DCoord  `json:"from,omitempty"`
	To       *board3DCoord  `json:"to,omitempty"`
	At       *board3DCoord  `json:"at,omitempty"`
	ModelID  string         `json:"modelId,omitempty"`
	Rotation *board3DAngles `json:"rotation,omitempty"`
	Color    string         `json:"color,omitempty"`
}

type board3DBlueprint struct {
	Revision              uint64               `json:"revision,omitempty"`
	Anchor                *Board3DCell         `json:"anchor,omitempty"`
	Cells                 []Board3DBlock       `json:"cells,omitempty"`
	Entities              []Board3DEntity      `json:"entities,omitempty"`
	PlayerMovementBlocked bool                 `json:"playerMovementBlocked,omitempty"`
	Ops                   []board3DBlueprintOp `json:"ops,omitempty"`
}

func (s *Store) ReplaceBoard3D(role Role, raw []byte) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}
	blueprint, err := parseBoard3DBlueprint(raw)
	if err != nil {
		return Board3D{}, err
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	library, err := s.readBoard3DLibrary()
	if err != nil {
		return Board3D{}, err
	}
	cells, err := compileBoard3DBlueprint(blueprint, library)
	if err != nil {
		return Board3D{}, err
	}
	path := s.board3DPath()
	prev, _ := readBoard3D(path)
	board := Board3D{
		Revision:              prev.Revision,
		Cells:                 cells,
		Entities:              []Board3DEntity{},
		PlayerMovementBlocked: prev.PlayerMovementBlocked,
	}
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, err
	}
	return board, nil
}

func parseBoard3DBlueprint(raw []byte) (board3DBlueprint, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return board3DBlueprint{}, blueprintError("envie um JSON com \"ops\" ou \"cells\"")
	}
	if trimmed[0] == '[' {
		var cells []Board3DBlock
		if err := decodeStrictJSON(trimmed, &cells); err != nil {
			return board3DBlueprint{}, blueprintError("lista de células inválida no JSON")
		}
		return board3DBlueprint{Cells: cells}, nil
	}
	var blueprint board3DBlueprint
	if err := decodeStrictJSON(trimmed, &blueprint); err != nil {
		return board3DBlueprint{}, blueprintError("formato de JSON inválido; use \"ops\" ou \"cells\"")
	}
	if blueprint.Cells == nil && blueprint.Ops == nil {
		return board3DBlueprint{}, blueprintError("informe \"ops\" ou \"cells\" no JSON")
	}
	return blueprint, nil
}

func compileBoard3DBlueprint(blueprint board3DBlueprint, library Board3DLibrary) ([]Board3DBlock, error) {
	if len(blueprint.Ops) > maxBoard3DImportOps {
		return nil, blueprintError("o mapa excede o limite de %d operações", maxBoard3DImportOps)
	}
	grid := make(map[Board3DCell]Board3DBlock, min(len(blueprint.Cells)+1, maxBoard3DImportCells))

	place := func(cell Board3DCell, modelID string, rotation *Board3DRotation, color string) error {
		if _, exists := grid[cell]; !exists && len(grid) >= maxBoard3DImportCells {
			return blueprintError("o mapa excede o limite de %d blocos", maxBoard3DImportCells)
		}
		grid[cell] = Board3DBlock{Board3DCell: cell, ModelID: modelID, Rotation: rotation, Color: color}
		return nil
	}

	for index, block := range blueprint.Cells {
		if !block.Board3DCell.representable() {
			return nil, blueprintError("célula %d: coordenada fora do limite", index+1)
		}
		rotation, color, err := validateBlueprintBlock(block.ModelID, block.Rotation, block.Color, library)
		if err != nil {
			return nil, blueprintError("célula %d: %s", index+1, err)
		}
		if err := place(block.Board3DCell, block.ModelID, rotation, color); err != nil {
			return nil, err
		}
	}

	for index, op := range blueprint.Ops {
		label := fmt.Sprintf("operação %d", index+1)
		switch op.Op {
		case "set":
			if op.At == nil {
				return nil, blueprintError("%s (set): informe \"at\"", label)
			}
			cell := Board3DCell(*op.At)
			if !cell.representable() {
				return nil, blueprintError("%s (set): coordenada fora do limite", label)
			}
			rotation, color, err := validateBlueprintOpStyle(op, library)
			if err != nil {
				return nil, blueprintError("%s (set): %s", label, err)
			}
			if err := place(cell, op.ModelID, rotation, color); err != nil {
				return nil, err
			}
		case "fill":
			minCell, maxCell, err := normalizedBox(op.From, op.To)
			if err != nil {
				return nil, blueprintError("%s (fill): %s", label, err)
			}
			rotation, color, err := validateBlueprintOpStyle(op, library)
			if err != nil {
				return nil, blueprintError("%s (fill): %s", label, err)
			}
			if err := checkVolumeLimit(minCell, maxCell); err != nil {
				return nil, blueprintError("%s (fill): %s", label, err)
			}
			for y := minCell.Y; y <= maxCell.Y; y++ {
				for z := minCell.Z; z <= maxCell.Z; z++ {
					for x := minCell.X; x <= maxCell.X; x++ {
						if err := place(Board3DCell{X: x, Y: y, Z: z}, op.ModelID, rotation, color); err != nil {
							return nil, err
						}
					}
				}
			}
		case "walls":
			minCell, maxCell, err := normalizedBox(op.From, op.To)
			if err != nil {
				return nil, blueprintError("%s (walls): %s", label, err)
			}
			rotation, color, err := validateBlueprintOpStyle(op, library)
			if err != nil {
				return nil, blueprintError("%s (walls): %s", label, err)
			}
			if err := checkWallsLimit(minCell, maxCell); err != nil {
				return nil, blueprintError("%s (walls): %s", label, err)
			}
			for y := minCell.Y; y <= maxCell.Y; y++ {
				for x := minCell.X; x <= maxCell.X; x++ {
					if err := place(Board3DCell{X: x, Y: y, Z: minCell.Z}, op.ModelID, rotation, color); err != nil {
						return nil, err
					}
					if maxCell.Z > minCell.Z {
						if err := place(Board3DCell{X: x, Y: y, Z: maxCell.Z}, op.ModelID, rotation, color); err != nil {
							return nil, err
						}
					}
				}
				for z := minCell.Z + 1; z < maxCell.Z; z++ {
					if err := place(Board3DCell{X: minCell.X, Y: y, Z: z}, op.ModelID, rotation, color); err != nil {
						return nil, err
					}
					if maxCell.X > minCell.X {
						if err := place(Board3DCell{X: maxCell.X, Y: y, Z: z}, op.ModelID, rotation, color); err != nil {
							return nil, err
						}
					}
				}
			}
		case "clear":
			minCell, maxCell, err := normalizedBox(op.From, op.To)
			if err != nil {
				return nil, blueprintError("%s (clear): %s", label, err)
			}
			for cell := range grid {
				if cell.X >= minCell.X && cell.X <= maxCell.X &&
					cell.Y >= minCell.Y && cell.Y <= maxCell.Y &&
					cell.Z >= minCell.Z && cell.Z <= maxCell.Z {
					delete(grid, cell)
				}
			}
		default:
			return nil, blueprintError("%s: operação %q desconhecida; use fill, walls, clear ou set", label, op.Op)
		}
	}

	// Preserve the fixed anchor at (0, 0, 0) as a fundamental cube, keeping its color if set.
	anchor := Board3DCell{}
	anchorColor := ""
	if existing, exists := grid[anchor]; exists {
		anchorColor = existing.Color
	} else if len(grid) >= maxBoard3DImportCells {
		return nil, blueprintError("o mapa excede o limite de %d blocos", maxBoard3DImportCells)
	}
	grid[anchor] = Board3DBlock{Board3DCell: anchor, Color: anchorColor}

	cells := slices.Collect(maps.Values(grid))
	slices.SortFunc(cells, func(a, b Board3DBlock) int {
		return cmp.Or(cmp.Compare(a.Y, b.Y), cmp.Compare(a.Z, b.Z), cmp.Compare(a.X, b.X))
	})
	return cells, nil
}

func validateBlueprintOpStyle(op board3DBlueprintOp, library Board3DLibrary) (*Board3DRotation, string, error) {
	var rotation *Board3DRotation
	if op.Rotation != nil {
		copied := Board3DRotation(*op.Rotation)
		rotation = &copied
	}
	return validateBlueprintBlock(op.ModelID, rotation, op.Color, library)
}

func validateBlueprintBlock(modelID string, rotation *Board3DRotation, rawColor string, library Board3DLibrary) (*Board3DRotation, string, error) {
	color, ok := normalizeBoard3DColor(rawColor)
	if !ok {
		return nil, "", errors.New("cor deve usar formato hexadecimal #rrggbb")
	}
	if modelID != "" && library.modelIndex(modelID) < 0 {
		return nil, "", fmt.Errorf("modelo %q não existe na biblioteca", modelID)
	}
	if rotation == nil {
		return nil, color, nil
	}
	if !rotation.valid() {
		return nil, "", errors.New("rotação deve usar inteiros entre 0 e 7")
	}
	if *rotation == (Board3DRotation{}) {
		return nil, color, nil
	}
	if modelID == "" {
		return nil, "", errors.New("rotação exige um modelId")
	}
	copied := *rotation
	return &copied, color, nil
}

func normalizedBox(from, to *board3DCoord) (Board3DCell, Board3DCell, error) {
	if from == nil || to == nil {
		return Board3DCell{}, Board3DCell{}, errors.New("informe \"from\" e \"to\"")
	}
	a, b := Board3DCell(*from), Board3DCell(*to)
	if !a.representable() || !b.representable() {
		return Board3DCell{}, Board3DCell{}, errors.New("coordenada fora do limite")
	}
	return Board3DCell{X: min(a.X, b.X), Y: min(a.Y, b.Y), Z: min(a.Z, b.Z)},
		Board3DCell{X: max(a.X, b.X), Y: max(a.Y, b.Y), Z: max(a.Z, b.Z)}, nil
}

func checkVolumeLimit(minCell, maxCell Board3DCell) error {
	dx := int64(maxCell.X) - int64(minCell.X) + 1
	dy := int64(maxCell.Y) - int64(minCell.Y) + 1
	dz := int64(maxCell.Z) - int64(minCell.Z) + 1
	if dx > maxBoard3DOpVolume || dy > maxBoard3DOpVolume || dz > maxBoard3DOpVolume ||
		dx*dy > maxBoard3DOpVolume || dx*dy*dz > maxBoard3DOpVolume {
		return fmt.Errorf("volume excede o limite de %d blocos por operação", maxBoard3DOpVolume)
	}
	return nil
}

func checkWallsLimit(minCell, maxCell Board3DCell) error {
	dx := int64(maxCell.X) - int64(minCell.X) + 1
	dy := int64(maxCell.Y) - int64(minCell.Y) + 1
	dz := int64(maxCell.Z) - int64(minCell.Z) + 1
	var perimeter int64
	if dx <= 2 || dz <= 2 {
		if dx > maxBoard3DOpVolume || dz > maxBoard3DOpVolume || dx*dz > maxBoard3DOpVolume {
			return fmt.Errorf("parede excede o limite de %d blocos por operação", maxBoard3DOpVolume)
		}
		perimeter = dx * dz
	} else {
		perimeter = 2*dx + 2*(dz-2)
	}
	if dy > maxBoard3DOpVolume || perimeter > maxBoard3DOpVolume || perimeter*dy > maxBoard3DOpVolume {
		return fmt.Errorf("parede excede o limite de %d blocos por operação", maxBoard3DOpVolume)
	}
	return nil
}

func decodeStrictJSON(data []byte, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return err
	}
	return expectEOF(decoder)
}

func expectEOF(decoder *json.Decoder) error {
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return errors.New("conteúdo extra após o JSON")
	}
	return nil
}

func blueprintError(format string, args ...any) error {
	return fmt.Errorf("%s: %w", fmt.Sprintf(format, args...), ErrBoard3DBlueprint)
}
