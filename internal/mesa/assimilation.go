package mesa

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

var ErrSheetInvalid = errors.New("ficha inválida")

var instincts = []string{"Influência", "Percepção", "Potência", "Reação", "Resolução", "Sagacidade"}
var knowledge = []string{"Biologia", "Erudição", "Engenharia", "Geografia", "Medicina", "Segurança"}
var practices = []string{"Armas", "Atletismo", "Expressão", "Furtividade", "Manufaturas", "Sobrevivência"}
var generations = []string{"Pré-Colapso", "Colapso", "Pós-Colapso"}
var healthLevels = []string{"Saudável", "Escoriação", "Laceração", "Ferimentos", "Debilitação", "Incapacitação"}
var assimilationFaces = []string{"", "", "P", "P", "AP", "S", "SS", "SA", "SAP", "SSP", "SAAP", "PP"}

type Feature struct {
	Name string `json:"name"`
	Cost int    `json:"cost"`
	// Each group is required; only one aptitude within a group must match.
	Requires []map[string]int `json:"requires,omitempty"`
}

var features = []Feature{
	{"Agricultor", 1, []map[string]int{{"Geografia": 1}}},
	{"Cavaleiro", 1, nil}, {"Estágio Avançado", 1, nil},
	{"Investigador da Assimilação", 1, []map[string]int{{"Biologia": 1}}},
	{"Pegada Forte", 1, []map[string]int{{"Potência": 2}}},
	{"Piloto", 1, nil},
	{"Punhos de Ferro", 1, []map[string]int{{"Potência": 2}, {"Resolução": 2}}},
	{"Saque Rápido", 1, []map[string]int{{"Reação": 2}}},
	{"Sono Leve", 1, nil}, {"Trato com Animais", 1, []map[string]int{{"Influência": 2}}}, {"Viajado", 1, nil},
	{"Antecedente Marcante", 2, nil},
	{"Aparência Inofensiva", 2, []map[string]int{{"Influência": 2}}},
	{"Artes Marciais", 2, []map[string]int{{"Atletismo": 2}, {"Reação": 2}}},
	{"Atenção Redobrada", 2, []map[string]int{{"Percepção": 2}}},
	{"Atirador Astuto", 2, []map[string]int{{"Furtividade": 2}}},
	{"Batedor", 2, []map[string]int{{"Geografia": 2}}},
	{"Disciplinado", 2, nil},
	{"Dissimulado", 2, []map[string]int{{"Influência": 2}, {"Expressão": 1, "Furtividade": 1}}},
	{"Escaldado", 2, []map[string]int{{"Sagacidade": 2}}},
	{"Frugal", 2, nil}, {"Intimidador", 2, nil},
	{"Mãos-Leves", 2, []map[string]int{{"Reação": 2}, {"Furtividade": 2}}},
	{"Memória Afiada", 2, []map[string]int{{"Sagacidade": 2}}},
	{"Presença Encantadora", 2, []map[string]int{{"Influência": 3}}},
	{"Relíquia", 2, nil}, {"Sacrifício Heroico", 2, nil},
	{"Sentido Aguçado", 2, []map[string]int{{"Percepção": 2}}},
	{"Companheiro Animal", 3, []map[string]int{{"Sobrevivência": 1}}},
	{"Construtor", 3, []map[string]int{{"Engenharia": 3}}},
	{"Contra-Ataque", 3, []map[string]int{{"Reação": 2}}},
	{"Corpo Grande", 3, []map[string]int{{"Atletismo": 2}}},
	{"Determinação Inabalável", 3, []map[string]int{{"Resolução": 3}}},
	{"Esquiva Precisa", 3, []map[string]int{{"Reação": 2}}},
	{"Gambiarra", 3, []map[string]int{{"Sagacidade": 2}}},
	{"Inabalável", 3, []map[string]int{{"Resolução": 3}}},
	{"Olhar Minucioso", 3, []map[string]int{{"Percepção": 2}}},
	{"Orientação", 3, []map[string]int{{"Geografia": 2, "Sobrevivência": 2}}},
	{"Parkour", 3, []map[string]int{{"Reação": 2}}},
	{"Primeiros Socorros", 3, []map[string]int{{"Medicina": 2}}},
	{"Racional", 3, []map[string]int{{"Erudição": 2}}},
	{"Recuperação Rápida", 3, []map[string]int{{"Resolução": 2}}},
	{"Resiliente", 3, []map[string]int{{"Assimilação": 2}}},
	{"Vaso Ruim", 3, []map[string]int{{"Resolução": 2}}},
	{"Herói Local", 4, []map[string]int{{"Influência": 3}}},
	{"MacGyver", 4, []map[string]int{{"Sagacidade": 2}, {"Manufaturas": 2}}},
	{"Suporte", 4, []map[string]int{{"Influência": 2}, {"Reação": 2}}},
	{"Mira Fatal", 5, []map[string]int{{"Armas": 3}, {"Percepção": 3, "Reação": 3}}},
	{"Motivar Aliado", 5, []map[string]int{{"Expressão": 3}}},
}

var packages = map[string][]string{
	"Combatente":   {"Bebida", "Corda (15 m)", "Faca", "Arma branca", "Arma branca"},
	"Curandeiro":   {"Álcool", "Curativos", "Faca", "Kit de costura", "Serrote"},
	"Desbravador":  {"Bússola", "Facão", "Mapas úteis", "Saco de dormir", "Tenda desmontável"},
	"Estudioso":    {"Caderno de notas", "Caixa de velas", "Canivete", "Kit de escrita", "Três livros"},
	"Mercador":     {"Ábaco", "Balança", "Caderno de notas", "Kit de escrita", "Mapas úteis"},
	"Nômade":       {"Aljava com 10 flechas", "Arco", "Facão", "Manto camuflado", "Sinalizador"},
	"Infiltrador":  {"Corda (15 m)", "Faca", "Gazuas", "Manto camuflado", "Pé de cabra"},
	"Selvagem":     {"Faca de osso", "Lança", "Pintura ritualística", "Rede de dormir", "Rede de pesca"},
	"Sobrevivente": {"Corda (15 m)", "Faca", "Machado", "Pederneira", "Saco de dormir"},
}

type AssimilationRules struct {
	Instincts   []string            `json:"instincts"`
	Knowledge   []string            `json:"knowledge"`
	Practices   []string            `json:"practices"`
	Generations []string            `json:"generations"`
	Health      []string            `json:"health"`
	Features    []Feature           `json:"features"`
	Packages    map[string][]string `json:"packages"`
}

func CharacterRules() AssimilationRules {
	return AssimilationRules{instincts, knowledge, practices, generations, healthLevels, features, packages}
}

type Equipment struct {
	Name     string `json:"name"`
	Scarcity int    `json:"scarcity"`
	Artifact bool   `json:"artifact"`
}

type Character struct {
	Ready              bool           `json:"ready"`
	Age                int            `json:"age"`
	Generation         string         `json:"generation"`
	Origin             string         `json:"origin"`
	Occupation         string         `json:"occupation"`
	Personal           [2]string      `json:"personal"`
	Collective         string         `json:"collective"`
	AdoptedPurpose     string         `json:"adoptedPurpose"`
	Instincts          map[string]int `json:"instincts"`
	Training           map[string]int `json:"training"`
	Upgrades           map[string]int `json:"upgrades"`
	Features           []string       `json:"features"`
	FeatureNotes       string         `json:"featureNotes"`
	AdvancedApproved   bool           `json:"advancedApproved"`
	Assimilation       int            `json:"assimilation"`
	DeterminationSpent int            `json:"determinationSpent"`
	AssimilationSpent  int            `json:"assimilationSpent"`
	Damage             int            `json:"damage"`
	Mutations          string         `json:"mutations"`
	Package            string         `json:"package"`
	Extras             []Equipment    `json:"extras"`
	Inventory          string         `json:"inventory"`
	Notes              string         `json:"notes"`
}

func sheetIssue(message string) error { return fmt.Errorf("%s: %w", message, ErrSheetInvalid) }

func validateCharacter(c, previous *Character, settings RPGSettings, role Role) error {
	advanced := slices.Contains(c.Features, "Estágio Avançado")
	if role == RolePlayer {
		c.AdvancedApproved = previous != nil && previous.AdvancedApproved
	}
	if previous != nil && previous.Ready && !c.Ready {
		return sheetIssue("uma ficha concluída não pode voltar a ser rascunho")
	}
	creating := previous == nil || !previous.Ready
	if creating {
		c.Assimilation = settings.InitialAssimilation
		if advanced && c.AdvancedApproved && c.Assimilation < 10 {
			c.Assimilation++
		}
	}
	if !c.Ready {
		return nil
	}
	if c.Age <= 0 || !slices.Contains(generations, c.Generation) || strings.TrimSpace(c.Origin) == "" ||
		strings.TrimSpace(c.Occupation) == "" || strings.TrimSpace(c.Personal[0]) == "" ||
		strings.TrimSpace(c.Personal[1]) == "" || strings.TrimSpace(c.Collective) == "" {
		return sheetIssue("complete idade, geração, origens e propósitos")
	}
	if !creating && role == RolePlayer {
		// The creation budget and starting equipment remain historical after creation.
		c.Instincts, c.Training, c.Upgrades = previous.Instincts, previous.Training, previous.Upgrades
		c.Features, c.FeatureNotes, c.AdvancedApproved = previous.Features, previous.FeatureNotes, previous.AdvancedApproved
		c.Package, c.Extras = previous.Package, previous.Extras
	}
	health := 1 + c.Instincts["Potência"] + c.Instincts["Resolução"]
	if health < 1 || c.Assimilation < 0 || c.Assimilation > 10 ||
		c.DeterminationSpent < 0 || c.DeterminationSpent > 10-c.Assimilation ||
		c.AssimilationSpent < 0 || c.AssimilationSpent > c.Assimilation ||
		c.Damage < 0 || c.Damage > health*6 {
		return sheetIssue("confira Saúde e os pontos gastos no Cabo de Guerra")
	}
	if !creating {
		return nil
	}
	if advanced && (!c.AdvancedApproved || settings.InitialAssimilation == 10) {
		return sheetIssue("Estágio Avançado precisa de aprovação do mestre e espaço no Cabo de Guerra")
	}
	if c.Assimilation > 0 && strings.TrimSpace(c.Mutations) == "" {
		return sheetIssue("registre o resultado do Teste de Assimilação inicial, mesmo se não houver mutações")
	}
	training := append(slices.Clone(knowledge), practices...)
	validBudget := func(values map[string]int, names []string, minimum, maximum, budget int) bool {
		total := 0
		for key := range values {
			if !slices.Contains(names, key) {
				return false
			}
		}
		for _, name := range names {
			value := values[name]
			if value < minimum || value > maximum {
				return false
			}
			total += value
		}
		return total == budget
	}
	if !validBudget(c.Instincts, instincts, 1, 3, 9) || !validBudget(c.Training, training, 0, 2, 7) {
		return sheetIssue("distribua 9 pontos em Instintos e 7 em Conhecimentos e Práticas")
	}
	xp := 0
	for name, bonus := range c.Upgrades {
		if !slices.Contains(training, name) || bonus < 0 || bonus > 3 {
			return sheetIssue("melhoria de aptidão inválida")
		}
		for level := 1; level <= bonus; level++ {
			xp += 2 * (c.Training[name] + level)
		}
	}
	seen := make(map[string]bool)
	for _, name := range c.Features {
		i := slices.IndexFunc(features, func(feature Feature) bool { return feature.Name == name })
		if i < 0 || seen[name] {
			return sheetIssue("Característica inválida ou repetida")
		}
		seen[name] = true
		xp += features[i].Cost
		for _, group := range features[i].Requires {
			matches := false
			for aptitude, minimum := range group {
				value := c.Instincts[aptitude] + c.Training[aptitude] + c.Upgrades[aptitude]
				if aptitude == "Assimilação" {
					value = c.Assimilation
				}
				matches = matches || value >= minimum
			}
			if !matches {
				return sheetIssue("pré-requisito não atendido: " + name)
			}
		}
	}
	if xp > 7 {
		return sheetIssue("o orçamento inicial é de 7 pontos de Experiência")
	}
	if _, ok := packages[c.Package]; !ok && c.Package != "Sem equipamento" {
		return sheetIssue("escolha um pacote inicial")
	}
	if len(c.Extras) > 0 && !settings.ExtraEquipment || len(c.Extras) > 3 {
		return sheetIssue("equipamentos extras não permitidos")
	}
	for _, item := range c.Extras {
		if strings.TrimSpace(item.Name) == "" || item.Scarcity < 0 || item.Scarcity > settings.Scarcity ||
			(item.Artifact && len(c.Extras) != 1) {
			return sheetIssue("confira os equipamentos extras e o teto de Escassez")
		}
	}
	return nil
}

func (s *Store) RollAssimilation(groups []DiceGroup, author string) (Roll, error) {
	var result Roll
	err := s.mutate(false, func(next *tableState) error {
		if next.RPG.normalized().System != Assimilation {
			return ErrForbidden
		}
		for _, group := range groups {
			if group.Sides != 6 && group.Sides != 10 && group.Sides != 12 {
				return ErrInvalid
			}
		}
		rolled, err := rollDice(groups)
		if err != nil {
			return err
		}
		if rolled.Sides != 0 {
			rolled.Dice = []DiceResult{{Sides: rolled.Sides, Values: []int{rolled.Value}}}
		}
		for i := range rolled.Dice {
			for _, face := range rolled.Dice[i].Values {
				rolled.Dice[i].Symbols = append(rolled.Dice[i].Symbols, assimilationFaces[face-1])
			}
		}
		result = Roll{Author: author, Dice: rolled.Dice, Assimilation: true}
		next.Rolls = append(next.Rolls, result)
		return nil
	})
	return result, err
}
