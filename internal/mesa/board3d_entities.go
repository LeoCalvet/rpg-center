package mesa

import (
	"crypto/rand"
	"slices"
	"strings"
)

type Board3DEntityKind string

const (
	EntityKindCreature Board3DEntityKind = "criatura"
	EntityKindPlayer   Board3DEntityKind = "jogador"
	EntityKindObject   Board3DEntityKind = "objeto"
)

type Board3DEntity struct {
	ID           string            `json:"id"`
	Name         string            `json:"name"`
	Kind         Board3DEntityKind `json:"kind"`
	ModelID      string            `json:"modelId"`
	X            int               `json:"x"`
	Y            int               `json:"y"`
	Z            int               `json:"z"`
	Rotation     *Board3DRotation  `json:"rotation,omitempty"`
	Color        string            `json:"color,omitempty"`
	Owner        string            `json:"owner,omitempty"`
	SheetID      string            `json:"sheetId,omitempty"`
	HP           *int              `json:"hp,omitempty"`
	MaxHP        *int              `json:"maxHp,omitempty"`
	Locked       bool              `json:"locked,omitempty"`
	Hidden       bool              `json:"hidden,omitempty"`
	PublicNotes  string            `json:"publicNotes,omitempty"`
	PrivateNotes string            `json:"privateNotes,omitempty"`
}

type Board3DEntityInput struct {
	Name         string            `json:"name"`
	Kind         Board3DEntityKind `json:"kind"`
	ModelID      string            `json:"modelId"`
	Origin       Board3DCell       `json:"origin"`
	Rotation     *Board3DRotation  `json:"rotation,omitempty"`
	Color        string            `json:"color,omitempty"`
	Owner        string            `json:"owner,omitempty"`
	SheetID      string            `json:"sheetId,omitempty"`
	HP           *int              `json:"hp,omitempty"`
	MaxHP        *int              `json:"maxHp,omitempty"`
	Locked       bool              `json:"locked,omitempty"`
	Hidden       bool              `json:"hidden,omitempty"`
	PublicNotes  string            `json:"publicNotes,omitempty"`
	PrivateNotes string            `json:"privateNotes,omitempty"`
}

type Board3DEntityUpdate struct {
	Name         *string            `json:"name,omitempty"`
	Kind         *Board3DEntityKind `json:"kind,omitempty"`
	Owner        *string            `json:"owner,omitempty"`
	SheetID      *string            `json:"sheetId,omitempty"`
	HP           *int               `json:"hp,omitempty"`
	MaxHP        *int               `json:"maxHp,omitempty"`
	ClearHP      bool               `json:"clearHp,omitempty"`
	Locked       *bool              `json:"locked,omitempty"`
	Hidden       *bool              `json:"hidden,omitempty"`
	PublicNotes  *string            `json:"publicNotes,omitempty"`
	PrivateNotes *string            `json:"privateNotes,omitempty"`
	Rotation     *Board3DRotation   `json:"rotation,omitempty"`
}

type Board3DEntityMove struct {
	Destination Board3DCell      `json:"destination"`
	Rotation    *Board3DRotation `json:"rotation,omitempty"`
}

func validEntityKind(kind Board3DEntityKind) bool {
	return kind == EntityKindCreature || kind == EntityKindPlayer || kind == EntityKindObject
}

func validEntityOwner(owner string) bool {
	return owner == "" || owner == "*" || referencePattern.MatchString(owner)
}

func clampEntityNotes(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) > 2000 {
		return trimmed[:2000]
	}
	return trimmed
}

func normalizeEntityHP(hp, maxHP *int) (*int, *int, error) {
	if hp == nil && maxHP == nil {
		return nil, nil, nil
	}
	var m int
	if maxHP != nil {
		m = *maxHP
	} else if hp != nil {
		m = *hp
	}
	if m < 1 || m > 99999 {
		return nil, nil, ErrInvalid
	}
	c := m
	if hp != nil {
		c = *hp
	}
	if c < 0 || c > 99999 {
		return nil, nil, ErrInvalid
	}
	return &c, &m, nil
}

func (board Board3D) entityIndex(id string) int {
	return slices.IndexFunc(board.Entities, func(e Board3DEntity) bool { return e.ID == id })
}

// filterBoard3DForRole aplica as regras de visibilidade e sigilo do tabuleiro 3D.
// Jogadores nunca recebem entidades ocultas, notas privadas do mestre nem o estado de bloqueio.
func filterBoard3DForRole(board Board3D, role Role) Board3D {
	if role == RoleMaster {
		if board.Entities == nil {
			board.Entities = []Board3DEntity{}
		}
		return board
	}
	visible := make([]Board3DEntity, 0, len(board.Entities))
	for _, entity := range board.Entities {
		if entity.Hidden {
			continue
		}
		entity.PrivateNotes = ""
		entity.Locked = false
		visible = append(visible, entity)
	}
	board.Entities = visible
	board.PlayerMovementBlocked = false
	return board
}

func (s *Store) CreateBoard3DEntity(role Role, input Board3DEntityInput) (Board3D, Board3DEntity, error) {
	if role != RoleMaster {
		return Board3D{}, Board3DEntity{}, ErrForbidden
	}
	if !input.Origin.representable() {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}
	name := strings.TrimSpace(input.Name)
	if !validName(name) {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}
	kind := input.Kind
	if kind == "" {
		kind = EntityKindCreature
	}
	if !validEntityKind(kind) {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}
	owner := strings.TrimSpace(input.Owner)
	if !validEntityOwner(owner) {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}
	hp, maxHP, err := normalizeEntityHP(input.HP, input.MaxHP)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	rotation, color, err := s.validateBlockPlacement(input.ModelID, input.Rotation, input.Color)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	conflict, err := s.board3DHasFootprintConflict(board, -1, "", input.Origin, input.ModelID, rotation)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	if conflict {
		return Board3D{}, Board3DEntity{}, ErrConflict
	}

	entity := Board3DEntity{
		ID:           rand.Text(),
		Name:         name,
		Kind:         kind,
		ModelID:      input.ModelID,
		X:            input.Origin.X,
		Y:            input.Origin.Y,
		Z:            input.Origin.Z,
		Rotation:     rotation,
		Color:        color,
		Owner:        owner,
		SheetID:      strings.TrimSpace(input.SheetID),
		HP:           hp,
		MaxHP:        maxHP,
		Locked:       input.Locked,
		Hidden:       input.Hidden,
		PublicNotes:  clampEntityNotes(input.PublicNotes),
		PrivateNotes: clampEntityNotes(input.PrivateNotes),
	}
	board.Entities = append(board.Entities, entity)
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	return board, entity, nil
}

func (s *Store) PromoteBoard3DBlock(role Role, origin Board3DCell, name string, kind Board3DEntityKind) (Board3D, Board3DEntity, error) {
	if role != RoleMaster {
		return Board3D{}, Board3DEntity{}, ErrForbidden
	}
	if !origin.representable() {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}
	if kind == "" {
		kind = EntityKindObject
	}
	if !validEntityKind(kind) {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	if origin == board.Anchor {
		return Board3D{}, Board3DEntity{}, ErrBoard3DAnchor
	}
	idx := board.blockIndex(origin)
	if idx < 0 {
		return Board3D{}, Board3DEntity{}, ErrNotFound
	}
	block := board.Cells[idx]

	resolvedName := strings.TrimSpace(name)
	if resolvedName == "" {
		if block.ModelID != "" {
			if library, err := s.readBoard3DLibrary(); err == nil {
				if mIdx := library.modelIndex(block.ModelID); mIdx >= 0 {
					resolvedName = library.Models[mIdx].Name
				}
			}
		}
		if resolvedName == "" {
			resolvedName = "Objeto"
		}
	}
	if !validName(resolvedName) {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}

	board.Cells = slices.Delete(board.Cells, idx, idx+1)
	entity := Board3DEntity{
		ID:       rand.Text(),
		Name:     resolvedName,
		Kind:     kind,
		ModelID:  block.ModelID,
		X:        block.X,
		Y:        block.Y,
		Z:        block.Z,
		Rotation: block.Rotation,
		Color:    block.Color,
	}
	board.Entities = append(board.Entities, entity)
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	return board, entity, nil
}

func (s *Store) UpdateBoard3DEntity(role Role, id string, update Board3DEntityUpdate) (Board3D, Board3DEntity, error) {
	if role != RoleMaster {
		return Board3D{}, Board3DEntity{}, ErrForbidden
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	idx := board.entityIndex(id)
	if idx < 0 {
		return Board3D{}, Board3DEntity{}, ErrNotFound
	}
	entity := board.Entities[idx]

	if update.Name != nil {
		name := strings.TrimSpace(*update.Name)
		if !validName(name) {
			return Board3D{}, Board3DEntity{}, ErrInvalid
		}
		entity.Name = name
	}
	if update.Kind != nil {
		if !validEntityKind(*update.Kind) {
			return Board3D{}, Board3DEntity{}, ErrInvalid
		}
		entity.Kind = *update.Kind
	}
	if update.Owner != nil {
		owner := strings.TrimSpace(*update.Owner)
		if !validEntityOwner(owner) {
			return Board3D{}, Board3DEntity{}, ErrInvalid
		}
		entity.Owner = owner
	}
	if update.SheetID != nil {
		entity.SheetID = strings.TrimSpace(*update.SheetID)
	}
	if update.ClearHP {
		entity.HP = nil
		entity.MaxHP = nil
	} else if update.HP != nil || update.MaxHP != nil {
		hp := entity.HP
		maxHP := entity.MaxHP
		if update.HP != nil {
			hp = update.HP
		}
		if update.MaxHP != nil {
			maxHP = update.MaxHP
		}
		nextHP, nextMax, err := normalizeEntityHP(hp, maxHP)
		if err != nil {
			return Board3D{}, Board3DEntity{}, err
		}
		entity.HP = nextHP
		entity.MaxHP = nextMax
	}
	if update.Locked != nil {
		entity.Locked = *update.Locked
	}
	if update.Hidden != nil {
		entity.Hidden = *update.Hidden
	}
	if update.PublicNotes != nil {
		entity.PublicNotes = clampEntityNotes(*update.PublicNotes)
	}
	if update.PrivateNotes != nil {
		entity.PrivateNotes = clampEntityNotes(*update.PrivateNotes)
	}
	if update.Rotation != nil {
		if !update.Rotation.valid() {
			return Board3D{}, Board3DEntity{}, ErrInvalid
		}
		var nextRot *Board3DRotation
		if *update.Rotation != (Board3DRotation{}) {
			if entity.ModelID == "" {
				return Board3D{}, Board3DEntity{}, ErrInvalid
			}
			copied := *update.Rotation
			nextRot = &copied
		}
		conflict, err := s.board3DHasFootprintConflict(board, -1, entity.ID, Board3DCell{X: entity.X, Y: entity.Y, Z: entity.Z}, entity.ModelID, nextRot)
		if err != nil {
			return Board3D{}, Board3DEntity{}, err
		}
		if conflict {
			return Board3D{}, Board3DEntity{}, ErrConflict
		}
		entity.Rotation = nextRot
	}

	board.Entities[idx] = entity
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	return board, entity, nil
}

func (s *Store) MoveBoard3DEntity(role Role, actorRef, id string, move Board3DEntityMove) (Board3D, Board3DEntity, error) {
	if role != RoleMaster && role != RolePlayer {
		return Board3D{}, Board3DEntity{}, ErrForbidden
	}
	if !move.Destination.representable() {
		return Board3D{}, Board3DEntity{}, ErrInvalid
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	idx := board.entityIndex(id)
	if idx < 0 {
		return Board3D{}, Board3DEntity{}, ErrNotFound
	}
	entity := board.Entities[idx]

	if role == RolePlayer {
		if entity.Hidden {
			return Board3D{}, Board3DEntity{}, ErrNotFound
		}
		if board.PlayerMovementBlocked || entity.Locked {
			return Board3D{}, Board3DEntity{}, ErrForbidden
		}
		if entity.Owner == "" || (entity.Owner != "*" && entity.Owner != actorRef) {
			return Board3D{}, Board3DEntity{}, ErrForbidden
		}
	}

	nextRot := entity.Rotation
	if move.Rotation != nil {
		if !move.Rotation.valid() {
			return Board3D{}, Board3DEntity{}, ErrInvalid
		}
		if *move.Rotation == (Board3DRotation{}) {
			nextRot = nil
		} else {
			if entity.ModelID == "" {
				return Board3D{}, Board3DEntity{}, ErrInvalid
			}
			copied := *move.Rotation
			nextRot = &copied
		}
	}

	conflict, err := s.board3DHasFootprintConflict(board, -1, entity.ID, move.Destination, entity.ModelID, nextRot)
	if err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	if conflict {
		return Board3D{}, Board3DEntity{}, ErrConflict
	}

	entity.X = move.Destination.X
	entity.Y = move.Destination.Y
	entity.Z = move.Destination.Z
	entity.Rotation = nextRot
	board.Entities[idx] = entity

	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, Board3DEntity{}, err
	}
	filtered := filterBoard3DForRole(board, role)
	if role == RolePlayer {
		entity.PrivateNotes = ""
		entity.Locked = false
	}
	return filtered, entity, nil
}

func (s *Store) DeleteBoard3DEntity(role Role, id string, keepAsBlock bool) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, err
	}
	idx := board.entityIndex(id)
	if idx < 0 {
		return Board3D{}, ErrNotFound
	}
	entity := board.Entities[idx]
	board.Entities = slices.Delete(board.Entities, idx, idx+1)
	if keepAsBlock {
		cell := Board3DCell{X: entity.X, Y: entity.Y, Z: entity.Z}
		if cell != board.Anchor && board.blockIndex(cell) < 0 {
			board.Cells = append(board.Cells, Board3DBlock{
				Board3DCell: cell,
				ModelID:     entity.ModelID,
				Rotation:    entity.Rotation,
				Color:       entity.Color,
			})
		}
	}
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, err
	}
	return board, nil
}

func (s *Store) SetBoard3DMovementBlocked(role Role, blocked bool) (Board3D, error) {
	if role != RoleMaster {
		return Board3D{}, ErrForbidden
	}

	s.board3DMu.Lock()
	defer s.board3DMu.Unlock()

	path := s.board3DPath()
	board, err := readBoard3D(path)
	if err != nil {
		return Board3D{}, err
	}
	board.PlayerMovementBlocked = blocked
	if err := saveBoard3D(path, &board); err != nil {
		return Board3D{}, err
	}
	return board, nil
}
