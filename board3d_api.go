package main

import (
	"net/http"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

func (a *api) viewBoard3D(w http.ResponseWriter, _ *http.Request, session session) error {
	board, err := session.store.ViewBoard3D(session.Role)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}

func (a *api) editBoard3D(w http.ResponseWriter, r *http.Request, session session) error {
	edit, err := readJSON[mesa.Board3DEdit](w, r)
	if err != nil {
		return err
	}
	board, err := session.store.EditBoard3D(session.Role, edit)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, board)
	return nil
}
