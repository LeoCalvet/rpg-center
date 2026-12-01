package main

import (
	"io"
	"net/http"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func (a *api) saveRPGSettings(w http.ResponseWriter, r *http.Request, active session) error {
	settings, err := readJSON[mesa.RPGSettings](w, r)
	if err != nil {
		return err
	}
	return finish(w, active.store.SetRPGSettings(active.Role, settings))
}

func (a *api) listSheets(w http.ResponseWriter, r *http.Request, active session) error {
	library, err := active.store.ListSheets(active.Role, active.Reference)
	if err == nil {
		writeJSON(w, http.StatusOK, library)
	}
	return err
}

func (a *api) characterRules(w http.ResponseWriter, r *http.Request, active session) error {
	if active.store.RPGSettings().System != mesa.Assimilation {
		return mesa.ErrForbidden
	}
	writeJSON(w, http.StatusOK, mesa.CharacterRules())
	return nil
}

func (a *api) getSheet(w http.ResponseWriter, r *http.Request, active session) error {
	sheet, err := active.store.GetSheet(active.Role, active.Reference, r.PathValue("id"))
	if err == nil {
		writeJSON(w, http.StatusOK, sheet)
	}
	return err
}

func (a *api) saveSheet(w http.ResponseWriter, r *http.Request, active session) error {
	input, err := readLimitedJSON[mesa.Sheet](w, r, 2<<20)
	if err != nil {
		return err
	}
	sheet, err := active.store.SaveSheet(active.Role, active.Reference, r.PathValue("id"), input)
	if err == nil {
		writeJSON(w, http.StatusOK, sheet)
	}
	return err
}

func (a *api) sheetPortrait(w http.ResponseWriter, r *http.Request, active session) error {
	file, err := active.store.OpenSheetPortrait(active.Role, active.Reference, r.PathValue("id"))
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	http.ServeContent(w, r, info.Name(), info.ModTime(), file)
	return nil
}

func (a *api) saveSheetPortrait(w http.ResponseWriter, r *http.Request, active session) error {
	image, err := io.ReadAll(http.MaxBytesReader(w, r.Body, mesa.MaxImageBytes))
	if err != nil {
		return badInput(err)
	}
	sheet, err := active.store.SetSheetPortrait(active.Role, active.Reference, r.PathValue("id"), image)
	if err == nil {
		writeJSON(w, http.StatusOK, sheet)
	}
	return err
}

func (a *api) changeSheetFolder(w http.ResponseWriter, r *http.Request, active session) error {
	var name string
	if r.Method != http.MethodDelete {
		input, err := readJSON[struct{ Name string }](w, r)
		if err != nil {
			return err
		}
		name = input.Name
	}
	return finish(w, active.store.ChangeSheetFolder(active.Role, r.PathValue("id"), name, r.Method == http.MethodDelete))
}

func (a *api) assimilationRoll(w http.ResponseWriter, r *http.Request, active session) error {
	groups, err := readRoll(w, r)
	if err != nil {
		return err
	}
	roll, err := active.store.RollAssimilation(groups, active.name)
	if err == nil {
		writeJSON(w, http.StatusOK, roll)
	}
	return err
}
