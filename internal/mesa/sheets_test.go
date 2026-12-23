package mesa

import (
	"errors"
	"path/filepath"
	"testing"
)

func TestSheetsFollowSystemAndAccess(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mesa.json")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if store.RPGSettings().System != Assimilation {
		t.Fatal("esperava Assimilação inicialmente")
	}
	sheet := Sheet{Name: "Lia"}
	saved, err := store.SaveSheet(RolePlayer, "lia", "", sheet)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetSheet(RolePlayer, "outro", saved.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("acesso à ficha alheia: %v", err)
	}
	settings := store.RPGSettings()
	settings.Colors[Assimilation] = "green"
	settings.System = Generic
	if err := store.SetRPGSettings(RoleMaster, settings); err != nil {
		t.Fatal(err)
	}
	if _, err := store.GetSheet(RolePlayer, "lia", saved.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ficha do sistema inativo deveria estar isolada: %v", err)
	}
	genericSaved, err := store.SaveSheet(RolePlayer, "lia", "", Sheet{
		Name:    "Lia Genérica",
		Modules: []SheetModule{{Title: "Atributos", Fields: []SheetField{{Label: "Força", Text: "14"}}}},
	})
	if err != nil {
		t.Fatalf("jogador deveria poder criar própria ficha no sistema genérico: %v", err)
	}
	if _, err := store.GetSheet(RolePlayer, "outro", genericSaved.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("jogador não deveria ler ficha genérica de outro jogador: %v", err)
	}
	if _, err := store.RollAssimilation([]DiceGroup{{Sides: 6, Count: 1}}, "Lia"); !errors.Is(err, ErrForbidden) {
		t.Fatalf("rolagem do sistema inativo: %v", err)
	}
	store, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	settings = store.RPGSettings()
	settings.System = Assimilation
	if err := store.SetRPGSettings(RoleMaster, settings); err != nil {
		t.Fatal(err)
	}
	if store.RPGSettings().Colors[Assimilation] != "green" {
		t.Fatal("cor perdida ao trocar de sistema")
	}
	if _, err := store.GetSheet(RolePlayer, "lia", saved.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.RollAssimilation([]DiceGroup{{Sides: 8, Count: 1}}, "Lia"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("d8 em Assimilação: %v", err)
	}
	result, err := store.RollAssimilation([]DiceGroup{{Sides: 12, Count: 1}}, "Lia")
	if err != nil || !result.Assimilation || result.Value != 0 || len(result.Dice) != 1 {
		t.Fatalf("resultado bruto: %+v, %v", result, err)
	}
	if die := result.Dice[0]; len(die.Symbols) != 1 || die.Symbols[0] != assimilationFaces[die.Values[0]-1] {
		t.Fatalf("conversão de face: %+v", die)
	}
	if err := store.SetRPGSettings(RolePlayer, settings); !errors.Is(err, ErrForbidden) {
		t.Fatalf("jogador alterou as configurações: %v", err)
	}
}

func TestCharacterCreationValidatesBudgetsAndStartingResources(t *testing.T) {
	settings := (RPGSettings{}).normalized()
	character := Character{
		Ready: true, Age: 24, Generation: "Pós-Colapso", Origin: "Sobreviveu à enchente",
		Occupation: "Mecânica", Personal: [2]string{"Encontrar o grupo", "Explorar a região"},
		Collective: "Proteger o refúgio",
		Instincts:  map[string]int{"Influência": 1, "Percepção": 1, "Potência": 2, "Reação": 1, "Resolução": 2, "Sagacidade": 2},
		Training:   map[string]int{"Engenharia": 2, "Armas": 2, "Atletismo": 2, "Biologia": 1},
		Upgrades:   map[string]int{"Engenharia": 1}, Features: []string{"Investigador da Assimilação"},
		Mutations: "Teste realizado; sem mutações.", Package: "Sobrevivente",
	}
	if err := validateCharacter(&character, nil, settings, RolePlayer); err != nil {
		t.Fatal(err)
	}
	for name, modify := range map[string]func(*Character){
		"xp excedido": func(c *Character) { c.Features = append(c.Features, "Piloto") },
		"exige aprovação": func(c *Character) {
			c.Features = []string{"Estágio Avançado"}
			c.AdvancedApproved = true
		},
		"extra desabilitado":    func(c *Character) { c.Extras = []Equipment{{Name: "Faca", Scarcity: 1}} },
		"teste inicial ausente": func(c *Character) { c.Mutations = "" },
		"saúde excedida":        func(c *Character) { c.Damage = 31 },
		"requisitos":            func(c *Character) { c.Features, c.Upgrades = []string{"Herói Local"}, nil },
	} {
		t.Run(name, func(t *testing.T) {
			candidate := character
			modify(&candidate)
			if err := validateCharacter(&candidate, nil, settings, RolePlayer); !errors.Is(err, ErrSheetInvalid) {
				t.Fatalf("ficha deveria ser inválida: %v", err)
			}
		})
	}
}
