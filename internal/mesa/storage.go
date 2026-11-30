package mesa

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
)

const MaxImageBytes = 10 << 20

func Open(path string) (*Store, error) {
	store := &Store{
		path:     path,
		mediaDir: filepath.Join(filepath.Dir(path), "imagens"),
		state: tableState{
			Revision: 1,
			Board:    Board{Tokens: []BoardToken{}},
			Library:  Library{Folders: []Folder{{ID: defaultFolderID, Name: "Geral"}}, Tokens: []Token{}},
		},
	}
	if err := os.MkdirAll(store.mediaDir, 0700); err != nil {
		return nil, err
	}
	saved, err := readState(path)
	if errors.Is(err, os.ErrNotExist) {
		return store, nil
	}
	if err != nil {
		return nil, err
	}
	store.state = saved
	return store, nil
}

func readState(path string) (tableState, error) {
	var saved tableState
	contents, err := os.ReadFile(path)
	if err != nil {
		return saved, err
	}
	if err := json.Unmarshal(contents, &saved); err != nil {
		return tableState{}, fmt.Errorf("ler estado da mesa: %w", err)
	}
	if saved.Revision == 0 || !hasFolder(saved.Library, defaultFolderID) {
		return tableState{}, errors.New("estado da mesa inválido")
	}
	for i, token := range saved.Board.Tokens {
		// Older saves do not have a size. Zero is not a valid size.
		if token.SizePercent == 0 {
			saved.Board.Tokens[i].SizePercent = defaultTokenSizePercent
		}
	}
	for i, roll := range saved.Rolls {
		if roll.Author == "" {
			saved.Rolls[i].Author = "Autor desconhecido"
		}
	}
	return saved, nil
}

// Mutations clone any slice they change before committing. The in-memory view
// advances only once the replacement file is ready and visible.
func (s *Store) mutate(boardChanged bool, apply func(*tableState) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.state
	if err := apply(&next); err != nil {
		return err
	}
	if boardChanged {
		next.Revision++
	}
	data, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if err := replaceFile(s.path, data); err != nil {
		return err
	}
	s.state = next
	return nil
}

func (s *Store) saveImage(contents []byte) (string, error) {
	if len(contents) > MaxImageBytes {
		return "", fmt.Errorf("%w: imagem acima de 10 MB", ErrInvalid)
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(contents))
	if err != nil || config.Width <= 0 || config.Height <= 0 ||
		config.Width > 8192 || config.Height > 8192 || config.Width*config.Height > 24_000_000 {
		return "", fmt.Errorf("%w: use PNG, JPEG ou GIF de até 8192 px por lado e 24 megapixels", ErrInvalid)
	}
	id := fmt.Sprintf("%x.%s", sha256.Sum256(contents), format)
	path := filepath.Join(s.mediaDir, id)
	if _, err := os.Stat(path); err == nil {
		return id, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if _, _, err := image.Decode(bytes.NewReader(contents)); err != nil {
		return "", fmt.Errorf("%w: a imagem está incompleta ou corrompida", ErrInvalid)
	}
	return id, replaceFile(path, contents)
}

func (s *Store) openImage(id string) (*os.File, error) {
	if !filepath.IsLocal(id) || filepath.Base(id) != id {
		return nil, ErrNotFound
	}
	file, err := os.Open(filepath.Join(s.mediaDir, id))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return file, err
}

func replaceFile(path string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".mesa-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, writeErr := tmp.Write(data)
	syncErr := tmp.Sync()
	closeErr := tmp.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}
