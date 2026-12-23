package mesa

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"syscall"
)

const MasterReference = "mestre"

var referencePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

// Access identifies a credential independently of any session display name.
type Access struct {
	Table     string
	Reference string
	Role      Role
	legacy    bool
	digest    string
}

type CodeReference struct {
	Reference string
	Active    bool
}

type TableReference struct {
	ID     string
	Legacy bool
	Codes  []CodeReference
}

type registeredTable struct {
	Legacy bool              `json:"legado,omitempty"`
	Codes  map[string]string `json:"codigos"` // Reference to SHA-256 digest; empty after revocation.
}

// Registry stores credentials separately from the board and its history.
// Reads always see the latest completed CLI write.
type Registry struct {
	dir string
}

func NewRegistry(dir string) *Registry {
	return &Registry{dir: dir}
}

func (r *Registry) Create(id string, legacy bool) (string, error) {
	if !referencePattern.MatchString(id) {
		return "", ErrInvalid
	}
	code := newCode()
	err := r.edit(func(tables map[string]registeredTable) error {
		if _, exists := tables[id]; exists {
			return ErrConflict
		}
		if legacy {
			for _, table := range tables {
				if table.Legacy {
					return fmt.Errorf("a mesa legada já foi registrada: %w", ErrConflict)
				}
			}
			if _, err := readState(filepath.Join(r.dir, "mesa.json")); err != nil {
				return fmt.Errorf("ler mesa legada: %w", err)
			}
		} else if _, err := os.Lstat(filepath.Join(r.dir, "mesas", id)); err == nil {
			return fmt.Errorf("já há dados para essa referência: %w", ErrConflict)
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		tables[id] = registeredTable{Legacy: legacy, Codes: map[string]string{MasterReference: digestCode(code)}}
		return nil
	})
	if err != nil {
		return "", err
	}
	return code, nil
}

func (r *Registry) Issue(table, reference string) (string, error) {
	if !referencePattern.MatchString(reference) {
		return "", ErrInvalid
	}
	code := newCode()
	err := r.edit(func(tables map[string]registeredTable) error {
		registered, exists := tables[table]
		if !exists {
			return ErrNotFound
		}
		if registered.Codes[reference] != "" {
			return fmt.Errorf("o código já está ativo; revogue-o antes de reemitir: %w", ErrConflict)
		}
		registered.Codes[reference] = digestCode(code)
		return nil
	})
	if err != nil {
		return "", err
	}
	return code, nil
}

func (r *Registry) Revoke(table, reference string) error {
	return r.edit(func(tables map[string]registeredTable) error {
		codes := tables[table].Codes
		if _, exists := codes[reference]; !exists {
			return ErrNotFound
		}
		codes[reference] = ""
		return nil
	})
}

func (r *Registry) List() ([]TableReference, error) {
	tables, err := r.read()
	if err != nil {
		return nil, err
	}
	result := make([]TableReference, 0, len(tables))
	for _, id := range slices.Sorted(maps.Keys(tables)) {
		table := tables[id]
		item := TableReference{ID: id, Legacy: table.Legacy}
		for _, reference := range slices.Sorted(maps.Keys(table.Codes)) {
			item.Codes = append(item.Codes, CodeReference{Reference: reference, Active: table.Codes[reference] != ""})
		}
		result = append(result, item)
	}
	return result, nil
}

func (r *Registry) Authenticate(code string) (Access, error) {
	if len(code) != base64.RawURLEncoding.EncodedLen(32) {
		return Access{}, ErrForbidden
	}
	tables, err := r.read()
	if err != nil {
		return Access{}, err
	}
	digest := digestCode(code)
	for id, table := range tables {
		for reference, saved := range table.Codes {
			if subtle.ConstantTimeCompare([]byte(saved), []byte(digest)) == 1 {
				role := RolePlayer
				if reference == MasterReference {
					role = RoleMaster
				}
				return Access{Table: id, Reference: reference, Role: role, legacy: table.Legacy, digest: saved}, nil
			}
		}
	}
	return Access{}, ErrForbidden
}

func (r *Registry) Valid(access Access) (bool, error) {
	tables, err := r.read()
	if err != nil {
		return false, err
	}
	table := tables[access.Table]
	return access.digest != "" && access.legacy == table.Legacy &&
		subtle.ConstantTimeCompare([]byte(table.Codes[access.Reference]), []byte(access.digest)) == 1, nil
}

func (r *Registry) StorePath(access Access) string {
	if access.legacy {
		return filepath.Join(r.dir, "mesa.json")
	}
	return filepath.Join(r.dir, "mesas", access.Table, "mesa.json")
}

func (r *Registry) AIModelsDir() string {
	if configured := os.Getenv("MESA_AI_MODELS_DIR"); configured != "" {
		if info, err := os.Stat(configured); err == nil && info.IsDir() {
			return configured
		}
	}
	local := filepath.Join(r.dir, "modelos-ia")
	if info, err := os.Stat(local); err == nil && info.IsDir() {
		return local
	}
	// Fallback embutido na imagem Docker (útil quando o contêiner é reconstruído via compose watch sem remontar volumes).
	if info, err := os.Stat("/app/modelos-ia"); err == nil && info.IsDir() {
		return "/app/modelos-ia"
	}
	return local
}

func (r *Registry) CampaignMapsDir() string {
	if configured := os.Getenv("MESA_MAPS_DIR"); configured != "" {
		if info, err := os.Stat(configured); err == nil && info.IsDir() {
			return configured
		}
	}
	local := filepath.Join(r.dir, "mapas")
	if info, err := os.Stat(local); err == nil && info.IsDir() {
		return local
	}
	if info, err := os.Stat("/app/mapas"); err == nil && info.IsDir() {
		return "/app/mapas"
	}
	return local
}

func newCode() string {
	var random [32]byte
	rand.Read(random[:])
	return base64.RawURLEncoding.EncodeToString(random[:])
}

func digestCode(code string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(code)))
}

func (r *Registry) read() (map[string]registeredTable, error) {
	contents, err := os.ReadFile(filepath.Join(r.dir, "acessos.json"))
	if errors.Is(err, os.ErrNotExist) {
		return make(map[string]registeredTable), nil
	}
	if err != nil {
		return nil, err
	}
	var tables map[string]registeredTable
	if err := json.Unmarshal(contents, &tables); err != nil {
		return nil, fmt.Errorf("ler registro de acessos: %w", err)
	}
	if tables == nil {
		return nil, errors.New("registro de acessos inválido")
	}
	legacy := false
	for id, table := range tables {
		if !referencePattern.MatchString(id) || table.Codes == nil || (legacy && table.Legacy) {
			return nil, errors.New("registro de acessos inválido")
		}
		legacy = legacy || table.Legacy
	}
	return tables, nil
}

func (r *Registry) edit(change func(map[string]registeredTable) error) error {
	if err := os.MkdirAll(r.dir, 0700); err != nil {
		return err
	}
	// The lock file keeps the same inode across replacements of acessos.json.
	lock, err := os.OpenFile(filepath.Join(r.dir, "acessos.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	for {
		err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX)
		if !errors.Is(err, syscall.EINTR) {
			if err != nil {
				return err
			}
			break
		}
	}
	tables, err := r.read()
	if err != nil {
		return err
	}
	if err := change(tables); err != nil {
		return err
	}
	contents, err := json.Marshal(tables)
	if err != nil {
		return err
	}
	return replaceFile(filepath.Join(r.dir, "acessos.json"), contents)
}
