package mesa

import (
	"crypto/rand"
	"slices"
	"strings"
)

type InventoryItem struct {
	ID          string `json:"id"`
	Owner       string `json:"owner"`
	Name        string `json:"name"`
	Quantity    int    `json:"quantity"`
	Description string `json:"description,omitempty"`
	ImageID     string `json:"imageId,omitempty"`
	ModelID     string `json:"modelId,omitempty"`
	FromMaster  bool   `json:"fromMaster,omitempty"`
	Seen        bool   `json:"seen,omitempty"`
}

type Handout struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Text    string   `json:"text,omitempty"`
	ImageID string   `json:"imageId,omitempty"`
	ModelID string   `json:"modelId,omitempty"`
	Targets []string `json:"targets,omitempty"`
	Active  bool     `json:"active"`
}

type ItemsState struct {
	Items       []InventoryItem `json:"items"`
	Handouts    []Handout       `json:"handouts"`
	UnreadCount int             `json:"unreadCount"`
}

type ItemInput struct {
	Owner       string   `json:"owner,omitempty"`
	Owners      []string `json:"owners,omitempty"`
	Name        string   `json:"name"`
	Quantity    int      `json:"quantity"`
	Description string   `json:"description,omitempty"`
	ImageID     string   `json:"imageId,omitempty"`
	ModelID     string   `json:"modelId,omitempty"`
}

type ItemUpdate struct {
	Name        *string `json:"name,omitempty"`
	Quantity    *int    `json:"quantity,omitempty"`
	Description *string `json:"description,omitempty"`
}

type HandoutInput struct {
	Title          string   `json:"title"`
	Text           string   `json:"text,omitempty"`
	ImageID        string   `json:"imageId,omitempty"`
	ModelID        string   `json:"modelId,omitempty"`
	Targets        []string `json:"targets,omitempty"`
	Active         bool     `json:"active"`
	AddToInventory bool     `json:"addToInventory,omitempty"`
	InventoryOwners []string `json:"inventoryOwners,omitempty"`
}

func cleanTargets(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	out := make([]string, 0, len(raw))
	for _, ref := range raw {
		trimmed := strings.TrimSpace(ref)
		if trimmed == "" {
			continue
		}
		if !referencePattern.MatchString(trimmed) {
			return nil, ErrInvalid
		}
		if !slices.Contains(out, trimmed) {
			out = append(out, trimmed)
		}
	}
	return out, nil
}

func clampItemText(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) > 2000 {
		return trimmed[:2000]
	}
	return trimmed
}

func handoutVisibleTo(handout Handout, actorRef string) bool {
	if len(handout.Targets) == 0 {
		return true
	}
	return actorRef != "" && slices.Contains(handout.Targets, actorRef)
}

func (s *Store) ListItemsState(role Role, actorRef string) (ItemsState, error) {
	if role != RoleMaster && role != RolePlayer {
		return ItemsState{}, ErrForbidden
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := ItemsState{
		Items:    []InventoryItem{},
		Handouts: []Handout{},
	}
	for _, item := range s.state.Items {
		if role == RoleMaster || (actorRef != "" && item.Owner == actorRef) {
			out.Items = append(out.Items, item)
			if role == RolePlayer && item.FromMaster && !item.Seen {
				out.UnreadCount++
			}
		}
	}
	for _, handout := range s.state.Handouts {
		if role == RoleMaster {
			out.Handouts = append(out.Handouts, handout)
		} else if handout.Active && handoutVisibleTo(handout, actorRef) {
			// Jogador não recebe a lista completa de destinatários de outros jogadores.
			clean := handout
			clean.Targets = nil
			out.Handouts = append(out.Handouts, clean)
		}
	}
	return out, nil
}

func (s *Store) SaveItemImage(role Role, contents []byte) (string, error) {
	if role != RoleMaster && role != RolePlayer {
		return "", ErrForbidden
	}
	return s.saveImage(contents)
}

func (s *Store) CreateItem(role Role, actorRef string, input ItemInput) ([]InventoryItem, error) {
	if role != RoleMaster && role != RolePlayer {
		return nil, ErrForbidden
	}
	name := strings.TrimSpace(input.Name)
	if !validName(name) {
		return nil, ErrInvalid
	}
	qty := input.Quantity
	if qty == 0 {
		qty = 1
	}
	if qty < 1 || qty > 9999 {
		return nil, ErrInvalid
	}

	var owners []string
	if role == RolePlayer {
		if actorRef == "" {
			return nil, ErrForbidden
		}
		owners = []string{actorRef}
	} else {
		var err error
		owners, err = cleanTargets(input.Owners)
		if err != nil {
			return nil, err
		}
		if single := strings.TrimSpace(input.Owner); single != "" {
			if !referencePattern.MatchString(single) {
				return nil, ErrInvalid
			}
			if !slices.Contains(owners, single) {
				owners = append(owners, single)
			}
		}
		if len(owners) == 0 {
			owners = []string{""}
		}
	}

	var created []InventoryItem
	err := s.mutate(false, func(next *tableState) error {
		next.Items = slices.Clone(next.Items)
		for _, owner := range owners {
			item := InventoryItem{
				ID:          rand.Text(),
				Owner:       owner,
				Name:        name,
				Quantity:    qty,
				Description: clampItemText(input.Description),
				ImageID:     strings.TrimSpace(input.ImageID),
				ModelID:     strings.TrimSpace(input.ModelID),
				FromMaster:  role == RoleMaster && owner != "",
				Seen:        role != RoleMaster || owner == "",
			}
			next.Items = append(next.Items, item)
			created = append(created, item)
		}
		return nil
	})
	return created, err
}

func (s *Store) UpdateItem(role Role, actorRef, id string, update ItemUpdate) (InventoryItem, error) {
	if role != RoleMaster && role != RolePlayer {
		return InventoryItem{}, ErrForbidden
	}
	var updated InventoryItem
	err := s.mutate(false, func(next *tableState) error {
		idx := slices.IndexFunc(next.Items, func(it InventoryItem) bool { return it.ID == id })
		if idx < 0 {
			return ErrNotFound
		}
		item := next.Items[idx]
		if role == RolePlayer && (actorRef == "" || item.Owner != actorRef) {
			return ErrForbidden
		}
		if update.Name != nil {
			name := strings.TrimSpace(*update.Name)
			if !validName(name) {
				return ErrInvalid
			}
			item.Name = name
		}
		if update.Quantity != nil {
			if *update.Quantity < 1 || *update.Quantity > 9999 {
				return ErrInvalid
			}
			item.Quantity = *update.Quantity
		}
		if update.Description != nil {
			item.Description = clampItemText(*update.Description)
		}
		next.Items = slices.Clone(next.Items)
		next.Items[idx] = item
		updated = item
		return nil
	})
	return updated, err
}

func (s *Store) DeleteItem(role Role, actorRef, id string) error {
	if role != RoleMaster && role != RolePlayer {
		return ErrForbidden
	}
	return s.mutate(false, func(next *tableState) error {
		idx := slices.IndexFunc(next.Items, func(it InventoryItem) bool { return it.ID == id })
		if idx < 0 {
			return ErrNotFound
		}
		if role == RolePlayer && (actorRef == "" || next.Items[idx].Owner != actorRef) {
			return ErrForbidden
		}
		next.Items = slices.Delete(slices.Clone(next.Items), idx, idx+1)
		return nil
	})
}

func (s *Store) MarkItemsSeen(role Role, actorRef string) error {
	if role != RolePlayer || actorRef == "" {
		return nil
	}
	return s.mutate(false, func(next *tableState) error {
		changed := false
		cloned := slices.Clone(next.Items)
		for i := range cloned {
			if cloned[i].Owner == actorRef && !cloned[i].Seen {
				cloned[i].Seen = true
				changed = true
			}
		}
		if changed {
			next.Items = cloned
		}
		return nil
	})
}

func (s *Store) CreateHandout(role Role, input HandoutInput) (Handout, error) {
	if role != RoleMaster {
		return Handout{}, ErrForbidden
	}
	title := strings.TrimSpace(input.Title)
	if !validName(title) {
		return Handout{}, ErrInvalid
	}
	targets, err := cleanTargets(input.Targets)
	if err != nil {
		return Handout{}, err
	}
	invOwners, err := cleanTargets(input.InventoryOwners)
	if err != nil {
		return Handout{}, err
	}

	handout := Handout{
		ID:      rand.Text(),
		Title:   title,
		Text:    clampItemText(input.Text),
		ImageID: strings.TrimSpace(input.ImageID),
		ModelID: strings.TrimSpace(input.ModelID),
		Targets: targets,
		Active:  input.Active,
	}

	err = s.mutate(false, func(next *tableState) error {
		next.Handouts = append(slices.Clone(next.Handouts), handout)
		if input.AddToInventory {
			recipients := targets
			if len(recipients) == 0 {
				recipients = invOwners
			}
			if len(recipients) > 0 {
				next.Items = slices.Clone(next.Items)
				for _, owner := range recipients {
					next.Items = append(next.Items, InventoryItem{
						ID:          rand.Text(),
						Owner:       owner,
						Name:        handout.Title,
						Quantity:    1,
						Description: handout.Text,
						ImageID:     handout.ImageID,
						ModelID:     handout.ModelID,
						FromMaster:  true,
						Seen:        false,
					})
				}
			}
		}
		return nil
	})
	return handout, err
}

func (s *Store) SetHandoutActive(role Role, id string, active bool) (Handout, error) {
	if role != RoleMaster {
		return Handout{}, ErrForbidden
	}
	var updated Handout
	err := s.mutate(false, func(next *tableState) error {
		idx := slices.IndexFunc(next.Handouts, func(h Handout) bool { return h.ID == id })
		if idx < 0 {
			return ErrNotFound
		}
		next.Handouts = slices.Clone(next.Handouts)
		next.Handouts[idx].Active = active
		updated = next.Handouts[idx]
		return nil
	})
	return updated, err
}

func (s *Store) DeleteHandout(role Role, id string) error {
	if role != RoleMaster {
		return ErrForbidden
	}
	return s.mutate(false, func(next *tableState) error {
		idx := slices.IndexFunc(next.Handouts, func(h Handout) bool { return h.ID == id })
		if idx < 0 {
			return ErrNotFound
		}
		next.Handouts = slices.Delete(slices.Clone(next.Handouts), idx, idx+1)
		return nil
	})
}
