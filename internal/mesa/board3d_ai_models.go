package mesa

import (
	"bytes"
	"cmp"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
)

const (
	aiModelIDPrefix  = "ia-"
	aiFolderIDPrefix = "ia-pasta-"
	maxAIModelExtent = 16
)

type aiModelSize Board3DSize

func (size *aiModelSize) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		var values []int
		if err := json.Unmarshal(trimmed, &values); err != nil || len(values) != 3 {
			return ErrInvalid
		}
		*size = aiModelSize{X: values[0], Y: values[1], Z: values[2]}
		return nil
	}
	var parsed Board3DSize
	if err := json.Unmarshal(trimmed, &parsed); err != nil {
		return ErrInvalid
	}
	*size = aiModelSize(parsed)
	return nil
}

type aiModelMetadata struct {
	Name        string       `json:"name"`
	Folder      string       `json:"folder"`
	Size        *aiModelSize `json:"size"`
	PixelArt    bool         `json:"pixelArt"`
	Description string       `json:"description"`
}

type discoveredAIModel struct {
	model Board3DModel
	path  string
}

func scanExternalModels(aiRoot, mapsRoot string) ([]Folder, []Board3DModel) {
	folders, discovered := discoverExternalModels(aiRoot, mapsRoot)
	models := make([]Board3DModel, 0, len(discovered))
	for _, entry := range discovered {
		models = append(models, entry.model)
	}
	return folders, models
}

func resolveExternalModelPath(aiRoot, mapsRoot, id string) (string, bool) {
	_, discovered := discoverExternalModels(aiRoot, mapsRoot)
	for _, entry := range discovered {
		if entry.model.ID == id {
			return entry.path, true
		}
	}
	return "", false
}

// ponytail: escaneia modelos-ia e mapas/*/modelos a cada leitura da biblioteca; custo cresce com a quantidade de arquivos GLB; reavalie com cache por mtime se passar de dezenas de modelos grandes.
func discoverExternalModels(aiRoot, mapsRoot string) ([]Folder, []discoveredAIModel) {
	folderNames := map[string]string{}
	seenIDs := map[string]bool{}
	var discovered []discoveredAIModel

	register := func(dirPath, prefixSlug, defaultFolder, fileName string) {
		if !strings.EqualFold(filepath.Ext(fileName), ".glb") {
			return
		}
		fullPath := filepath.Join(dirPath, fileName)
		info, err := os.Stat(fullPath)
		if err != nil || info.IsDir() || info.Size() <= 0 || info.Size() > MaxBoard3DModelBytes {
			return
		}
		contents, err := os.ReadFile(fullPath)
		if err != nil || !validBoard3DGLB(contents) {
			return
		}

		base := strings.TrimSuffix(fileName, filepath.Ext(fileName))
		stem := slugifyAI(base)
		if stem == "" {
			return
		}
		id := aiModelIDPrefix + stem
		if prefixSlug != "" {
			id = aiModelIDPrefix + prefixSlug + "-" + stem
		}
		if !localModelID(id) || seenIDs[id] {
			return
		}

		meta := readAIModelMetadata(filepath.Join(dirPath, base+".json"))
		name := strings.TrimSpace(meta.Name)
		if name == "" || !validName(name) {
			name = humanizeSlug(base)
		}
		folderName := strings.TrimSpace(meta.Folder)
		if folderName == "" || !validName(folderName) {
			if defaultFolder != "" {
				folderName = defaultFolder
			} else {
				folderName = "Modelos IA"
			}
		}
		folderSlug := slugifyAI(folderName)
		if folderSlug == "" {
			folderSlug = "modelos-ia"
		}
		folderID := aiFolderIDPrefix + folderSlug
		folderNames[folderID] = folderName

		size := Board3DSize{X: 1, Y: 1, Z: 1}
		if meta.Size != nil && validAIModelSize(Board3DSize(*meta.Size)) {
			size = Board3DSize(*meta.Size)
		}
		description := strings.TrimSpace(meta.Description)
		if len(description) > 240 {
			description = description[:240]
		}

		seenIDs[id] = true
		version := info.ModTime().UnixMilli()
		if metaInfo, err := os.Stat(filepath.Join(dirPath, base+".json")); err == nil && metaInfo.ModTime().UnixMilli() > version {
			version = metaInfo.ModTime().UnixMilli()
		}
		discovered = append(discovered, discoveredAIModel{
			path: fullPath,
			model: Board3DModel{
				ID:          id,
				Name:        name,
				FolderID:    folderID,
				File:        true,
				Size:        &size,
				PixelArt:    meta.PixelArt,
				Description: description,
				Source:      "ia",
				Version:     version,
			},
		})
	}

	scanRoot := func(root, campaignSlug, campaignLabel string) {
		if root == "" {
			return
		}
		entries, err := os.ReadDir(root)
		if err != nil {
			return
		}
		for _, entry := range entries {
			name := entry.Name()
			if strings.HasPrefix(name, ".") {
				continue
			}
			if !entry.IsDir() {
				register(root, campaignSlug, campaignLabel, name)
				continue
			}
			subSlug := slugifyAI(name)
			if subSlug == "" {
				continue
			}
			prefix := subSlug
			label := humanizeSlug(name)
			if campaignSlug != "" {
				prefix = campaignSlug + "-" + subSlug
				label = campaignLabel + " · " + label
			}
			subPath := filepath.Join(root, name)
			subEntries, err := os.ReadDir(subPath)
			if err != nil {
				continue
			}
			for _, sub := range subEntries {
				if sub.IsDir() || strings.HasPrefix(sub.Name(), ".") {
					continue
				}
				register(subPath, prefix, label, sub.Name())
			}
		}
	}

	scanRoot(aiRoot, "", "")

	// Escaneia também campanhas organizadas em mapas/<campanha>/modelos/<categoria>/*.glb.
	if mapsRoot != "" {
		if campaigns, err := os.ReadDir(mapsRoot); err == nil {
			for _, campaign := range campaigns {
				if !campaign.IsDir() || strings.HasPrefix(campaign.Name(), ".") {
					continue
				}
				cSlug := slugifyAI(campaign.Name())
				if cSlug == "" {
					continue
				}
				modelsPath := filepath.Join(mapsRoot, campaign.Name(), "modelos")
				scanRoot(modelsPath, cSlug, humanizeSlug(campaign.Name()))
			}
		}
	}

	folders := make([]Folder, 0, len(folderNames))
	for id, name := range folderNames {
		folders = append(folders, Folder{ID: id, Name: name})
	}
	slices.SortFunc(folders, func(a, b Folder) int {
		return cmp.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	slices.SortFunc(discovered, func(a, b discoveredAIModel) int {
		return cmp.Or(
			cmp.Compare(strings.ToLower(a.model.Name), strings.ToLower(b.model.Name)),
			cmp.Compare(a.model.ID, b.model.ID),
		)
	})
	return folders, discovered
}

func readAIModelMetadata(path string) aiModelMetadata {
	data, err := os.ReadFile(path)
	if err != nil || len(data) > 32<<10 {
		return aiModelMetadata{}
	}
	var meta aiModelMetadata
	if json.Unmarshal(data, &meta) != nil {
		return aiModelMetadata{}
	}
	return meta
}

func validAIModelSize(size Board3DSize) bool {
	return min(size.X, size.Y, size.Z) >= 1 && max(size.X, size.Y, size.Z) <= maxAIModelExtent
}

func slugifyAI(input string) string {
	var out strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(input) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			out.WriteRune(r)
			lastDash = false
		case r == '-' || r == '_' || unicode.IsSpace(r):
			if out.Len() > 0 && !lastDash {
				out.WriteByte('-')
				lastDash = true
			}
		}
	}
	return strings.Trim(out.String(), "-")
}

func humanizeSlug(input string) string {
	parts := strings.FieldsFunc(input, func(r rune) bool {
		return r == '-' || r == '_' || unicode.IsSpace(r)
	})
	if len(parts) == 0 {
		return "Modelo IA"
	}
	for i, part := range parts {
		runes := []rune(part)
		if len(runes) > 0 {
			runes[0] = unicode.ToUpper(runes[0])
			parts[i] = string(runes)
		}
	}
	return strings.Join(parts, " ")
}
