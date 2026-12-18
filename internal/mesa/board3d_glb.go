package mesa

import (
	"encoding/binary"
	"encoding/json"
	"errors"
)

const MaxBoard3DModelBytes = 16 << 20

var ErrBoard3DModelFormat = errors.New("use um GLB 2.0 estático de até 16 MiB com os recursos incluídos no arquivo")

func validBoard3DGLB(contents []byte) bool {
	if len(contents) < 28 || len(contents) > MaxBoard3DModelBytes || string(contents[:4]) != "glTF" ||
		binary.LittleEndian.Uint32(contents[4:8]) != 2 ||
		binary.LittleEndian.Uint32(contents[8:12]) != uint32(len(contents)) {
		return false
	}
	jsonSize := binary.LittleEndian.Uint32(contents[12:16])
	if jsonSize%4 != 0 || jsonSize > uint32(len(contents)-28) || string(contents[16:20]) != "JSON" {
		return false
	}
	manifestEnd := 20 + int(jsonSize)
	binarySize := binary.LittleEndian.Uint32(contents[manifestEnd : manifestEnd+4])
	if binarySize%4 != 0 || int(binarySize) != len(contents)-manifestEnd-8 ||
		string(contents[manifestEnd+4:manifestEnd+8]) != "BIN\x00" {
		return false
	}
	var document struct {
		Asset                             struct{ Version string }
		Scenes, Meshes, Skins, Animations []json.RawMessage
		ExtensionsRequired                []string
		Buffers                           []struct {
			URI        string
			ByteLength uint32
		}
		Images []struct {
			URI        string
			BufferView *int
			MimeType   string
		}
		Accessors []struct {
			Count  int
			Sparse json.RawMessage
		}
	}
	if json.Unmarshal(contents[20:manifestEnd], &document) != nil || document.Asset.Version != "2.0" ||
		len(document.Scenes) == 0 || len(document.Meshes) == 0 || len(document.Buffers) != 1 ||
		len(document.ExtensionsRequired) != 0 || len(document.Skins) != 0 || len(document.Animations) != 0 {
		return false
	}
	buffer := document.Buffers[0]
	if buffer.URI != "" || buffer.ByteLength == 0 || buffer.ByteLength > binarySize {
		return false
	}
	for _, image := range document.Images {
		if image.URI != "" || image.BufferView == nil || (image.MimeType != "image/png" && image.MimeType != "image/jpeg") {
			return false
		}
	}
	for _, accessor := range document.Accessors {
		if accessor.Count <= 0 || accessor.Count > 1<<20 || len(accessor.Sparse) != 0 {
			return false
		}
	}
	return true
}
