package main

import (
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/calvet/mesa-rpg/internal/mesa"
)

var errAdminUsage = errors.New(`uso:
  mesa-rpg mesa criar MESA
  mesa-rpg mesa importar MESA
  mesa-rpg mesa listar
  mesa-rpg codigo emitir MESA REFERENCIA
  mesa-rpg codigo revogar MESA REFERENCIA
Referências: até 64 letras minúsculas sem acento, algarismos ou hífens; comece com letra ou algarismo.`)

func runAdmin(registry *mesa.Registry, args []string, output io.Writer) error {
	if len(args) < 2 {
		return errAdminUsage
	}
	switch args[0] + " " + args[1] {
	case "mesa criar", "mesa importar":
		if len(args) != 3 {
			return errAdminUsage
		}
		code, err := registry.Create(args[2], args[1] == "importar")
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(output, code)
		return err
	case "mesa listar":
		if len(args) != 2 {
			return errAdminUsage
		}
		tables, err := registry.List()
		if err != nil {
			return err
		}
		var listing strings.Builder
		if len(tables) == 0 {
			listing.WriteString("Nenhuma mesa registrada.\n")
		}
		for _, table := range tables {
			if table.Legacy {
				fmt.Fprintf(&listing, "%s (legado)\n", table.ID)
			} else {
				fmt.Fprintln(&listing, table.ID)
			}
			for _, code := range table.Codes {
				status := "revogado"
				if code.Active {
					status = "ativo"
				}
				fmt.Fprintf(&listing, "  %s (%s)\n", code.Reference, status)
			}
		}
		_, err = io.WriteString(output, listing.String())
		return err
	case "codigo emitir":
		if len(args) != 4 {
			return errAdminUsage
		}
		code, err := registry.Issue(args[2], args[3])
		if err != nil {
			return err
		}
		_, err = fmt.Fprintln(output, code)
		return err
	case "codigo revogar":
		if len(args) != 4 {
			return errAdminUsage
		}
		return registry.Revoke(args[2], args[3])
	default:
		return errAdminUsage
	}
}
