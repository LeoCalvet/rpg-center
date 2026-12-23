# Guia para IAs: geração de modelos 3D para o RPG Center

Este documento orienta qualquer agente de IA (local ou remoto) a criar modelos `.glb` compatíveis com a Mesa 3D do RPG Center.

## Como a integração funciona

1. O servidor monitora a pasta `./modelos-ia/` (montada em `/dados/modelos-ia` no Docker e configurável por `MESA_AI_MODELS_DIR`).
2. Qualquer arquivo `.glb` válido salvo em `./modelos-ia/` ou em uma subpasta de primeiro nível (por exemplo `./modelos-ia/mobilia/estante-dostoievski.glb`) aparece automaticamente na **Biblioteca 3D** do mestre, sem precisar reiniciar o servidor.
3. Um arquivo `.json` com o mesmo nome ao lado do `.glb` informa nome de exibição, pasta, tamanho em blocos (`size`), modo de textura (`pixelArt`) e descrição.

## Estrutura de pastas e arquivos

```text
modelos-ia/
├── mobilia/
│   ├── estante-dostoievski.glb
│   ├── estante-dostoievski.json
│   ├── mesa-madeira.glb
│   └── mesa-madeira.json
└── plantas/
    ├── planta-vaso-quebrado.glb
    └── planta-vaso-quebrado.json
```

Regras de nomes:
- Use apenas letras minúsculas sem acento, dígitos e hífens (`a-z`, `0-9`, `-`) nos nomes de pastas e arquivos.
- Apenas um nível de subpasta dentro de `modelos-ia/`.
- O `modelId` gerado automaticamente pelo servidor é `ia-<pasta>-<arquivo>` (ou `ia-<arquivo>` na raiz). Exemplo: `modelos-ia/plantas/planta-vaso-quebrado.glb` vira `ia-plantas-planta-vaso-quebrado`.
- Esse `modelId` também funciona em mapas gerados via **Mapa JSON** (`PUT /api/mesa-3d`).

## Contrato do arquivo `.json` de metadados

Salve `<nome>.json` ao lado de `<nome>.glb`:

```json
{
  "name": "Estante de Dostoiévski",
  "folder": "Mobília",
  "size": [1, 1, 1],
  "pixelArt": false,
  "description": "Estante 1x1x1 com lombadas legíveis de Os Irmãos Karamázov e Noites Brancas."
}
```

Campos:
- `name`: nome exibido na Biblioteca 3D (até 120 caracteres).
- `folder`: nome da pasta na Biblioteca 3D (opcional; se omitido, usa o nome da subpasta ou `Modelos IA`).
- `size`: `[larguraX, alturaY, profundidadeZ]` em blocos inteiros de `1` a `16`. Sempre respeite exatamente o tamanho pedido pelo mestre (ex.: `[1, 2, 1]` para uma planta com 2 blocos de altura, `[2, 1, 3]` para uma mesa de 2×3 de área por 1 de altura, `[1, 1, 1]` para uma estante de um bloco).
- `pixelArt`: `true` aplica filtragem `NearestFilter` sem mipmaps para estética voxel/pixel art nítida; `false` mantém filtragem linear + anisotropia para modelos com detalhes finos ou texto legível em alta resolução (como lombadas de livros).
- `description`: resumo curto (até 240 caracteres) do que o modelo contém.

## Regras de escala e riqueza interna

- **Envelope externo obrigatório:** o modelo inteiro deve respeitar a proporção de `size = [W, H, D]` em unidades da grade (1 unidade = 1 bloco, eixo `Y` para cima). O renderer ajusta o bounding box do GLB para caber dentro de `W × H × D` blocos, apoiando a base do modelo exatamente no piso da célula âncora (`y = -0.5`).
- **Centro e orientação frontal:**
  - Base do objeto em `Y = 0` (crescendo até `Y = H`).
  - Centralizado em `X` (`[-W/2, +W/2]`) e `Z` (`[-D/2, +D/2]`).
  - Frente do objeto voltada para `+Z` (assim `rotation: [0, 0, 0]` olha para frente e `rotation: [0, 2, 0]` gira 90°).
- **Detalhamento interno livre (estética Cube World / micro-voxels):** o terreno e a arquitetura do mapa vivem em blocos inteiros de `1 × 1 × 1` (sem subdivisão entre células), mas dentro do envelope `W × H × D` de um modelo o detalhamento vem da granularidade de micro-voxels (sub-cubos limpos de cores vivas e contrastantes, estilo *Cube World*). Quando o pedido exigir detalhes textuais específicos (como lombadas de *Os Irmãos Karamázov* e *Noites Brancas* numa estante `1 × 1 × 1`), combine micro-voxels com uma textura PNG embutida de 512×512 ou 1024×1024 (`pixelArt: false`).
- **Estilo visual:** siga a estética *Cube World*: volumes compostos por micro-cubos limpos, cores saturadas e naturais (grama `#58a846`, madeira `#b07846`, pedra `#8c96a6`, água `#38a6d9`, folhagem `#3b8c42`, ouro `#e0ac38`), sem ruído fotográfico nem texturas sujas.

## Requisitos técnicos do arquivo `.glb`

O backend valida todo arquivo em `internal/mesa/board3d_glb.go`. Para ser aceito, o `.glb` precisa seguir todas as regras abaixo:

1. Formato binário **glTF 2.0** (`magic = "glTF"`, `version = 2`), tamanho máximo de **16 MiB**.
2. Exatamente **2 chunks** alinhados a 4 bytes: chunk `JSON` seguido do chunk `BIN\0`.
3. **Estático:** sem `animations`, sem `skins` e sem `extensionsRequired`.
4. **Autocontido:** `buffers` deve ter exatamente 1 buffer sem `uri`; cada imagem em `images` deve usar `bufferView` com `mimeType` igual a `image/png` ou `image/jpeg` (nunca `uri` externo).
5. **Acessores válidos:** todo `accessor` deve ter `count` entre `1` e `1.048.576` e sem `sparse`.
6. **Gravação segura em tempo real:** escreva primeiro em um arquivo temporário oculto (ex.: `.planta.glb.tmp`) e renomeie para `planta.glb` ao concluir, para o servidor não tentar ler um arquivo pela metade.

## Como criar e validar rapidamente

Veja o gerador de referência em `scripts/gerar-modelos-ia.mjs`, que constrói geometria voxel/box, gera texturas PNG embutidas (incluindo texto legível em alta resolução) e grava arquivos `.glb` + `.json` válidos sem dependências externas:

```bash
node scripts/gerar-modelos-ia.mjs
CGO_ENABLED=0 go test -count=1 -tags server ./internal/mesa/...
```

## Exemplos de pedidos do mestre -> saída esperada

| Pedido do mestre | Pasta / arquivo | `size` | `pixelArt` |
| --- | --- | --- | --- |
| "Planta alaranjada de 2 blocos de altura com vaso quebrado" | `modelos-ia/plantas/planta-vaso-quebrado.glb` | `[1, 2, 1]` | `true` |
| "Estante 1x1x1 com livros detalhados, incluindo Os Irmãos Karamázov e Noites Brancas" | `modelos-ia/mobilia/estante-dostoievski.glb` | `[1, 1, 1]` | `false` |
| "Mesa de madeira de 2 por 3 e 1 de altura com mapa em cima" | `modelos-ia/mobilia/mesa-madeira.glb` | `[2, 1, 3]` | `true` |
