package main

import (
	"io"
	"net/http"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

type tablePlayerInfo struct {
	Reference string `json:"reference"`
	Name      string `json:"name"`
	Online    bool   `json:"online"`
}

func (a *api) listPlayers(w http.ResponseWriter, _ *http.Request, session session) error {
	if session.Role != mesa.RoleMaster {
		return mesa.ErrForbidden
	}
	tables, err := a.registry.List()
	if err != nil {
		return err
	}
	online := a.sessions.activePlayers(session.Table)
	players := []tablePlayerInfo{}
	for _, table := range tables {
		if table.ID != session.Table {
			continue
		}
		for _, code := range table.Codes {
			if code.Reference == mesa.MasterReference || !code.Active {
				continue
			}
			displayName, isOnline := online[code.Reference]
			if displayName == "" {
				displayName = code.Reference
			}
			players = append(players, tablePlayerInfo{
				Reference: code.Reference,
				Name:      displayName,
				Online:    isOnline,
			})
		}
	}
	writeJSON(w, http.StatusOK, struct {
		Players []tablePlayerInfo `json:"players"`
	}{players})
	return nil
}

func (a *api) listItems(w http.ResponseWriter, _ *http.Request, session session) error {
	state, err := session.store.ListItemsState(session.Role, session.Reference)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, state)
	return nil
}

func (a *api) createItem(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readLimitedJSON[mesa.ItemInput](w, r, 16<<10)
	if err != nil {
		return err
	}
	items, err := session.store.CreateItem(session.Role, session.Reference, input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		Items []mesa.InventoryItem `json:"items"`
	}{items})
	return nil
}

func (a *api) updateItem(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readLimitedJSON[mesa.ItemUpdate](w, r, 16<<10)
	if err != nil {
		return err
	}
	item, err := session.store.UpdateItem(session.Role, session.Reference, r.PathValue("id"), input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, item)
	return nil
}

func (a *api) deleteItem(w http.ResponseWriter, r *http.Request, session session) error {
	return finish(w, session.store.DeleteItem(session.Role, session.Reference, r.PathValue("id")))
}

func (a *api) markItemsSeen(w http.ResponseWriter, _ *http.Request, session session) error {
	return finish(w, session.store.MarkItemsSeen(session.Role, session.Reference))
}

func (a *api) uploadItemImage(w http.ResponseWriter, r *http.Request, session session) error {
	contents, err := io.ReadAll(http.MaxBytesReader(w, r.Body, mesa.MaxImageBytes))
	if err != nil {
		return err
	}
	mediaID, err := session.store.SaveItemImage(session.Role, contents)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, struct {
		ImageID string `json:"imageId"`
	}{mediaID})
	return nil
}

func (a *api) createHandout(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readLimitedJSON[mesa.HandoutInput](w, r, 16<<10)
	if err != nil {
		return err
	}
	handout, err := session.store.CreateHandout(session.Role, input)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, handout)
	return nil
}

func (a *api) setHandoutActive(w http.ResponseWriter, r *http.Request, session session) error {
	input, err := readJSON[struct {
		Active *bool `json:"active"`
	}](w, r)
	if err != nil {
		return err
	}
	if input.Active == nil {
		return mesa.ErrInvalid
	}
	handout, err := session.store.SetHandoutActive(session.Role, r.PathValue("id"), *input.Active)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, handout)
	return nil
}

func (a *api) deleteHandout(w http.ResponseWriter, r *http.Request, session session) error {
	return finish(w, session.store.DeleteHandout(session.Role, r.PathValue("id")))
}
