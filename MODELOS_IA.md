# Guia para IAs: geração de modelos 3D e cenários para o RPG Center

Este documento orienta qualquer IA (OpenAI, OpenRouter, DeepSeek, Kimi/Moonshot, modelos locais no Ollama/LM Studio, ChatGPT ou agentes locais) a gerar modelos 3D hiper-detalhados no estilo **Cube World** e montar cenários usando o catálogo salvo do projeto.

## Fluxo completo (on the fly, sem reiniciar o servidor)

1. O servidor monitora automaticamente duas origens de modelos 3D (montadas no Docker e embutidas no build):
   - Modelos globais: `./modelos-ia/<categoria>/<slug>.glb` (`modelId = ia-<categoria>-<slug>`).
   - Modelos por campanha: `./mapas/<campanha>/modelos/<categoria>/<slug>.glb` (`modelId = ia-<campanha>-<categoria>-<slug>`, com mapa salvo em `./mapas/<campanha>/mapa.json`).
2. Qualquer modelo salvo em qualquer uma dessas pastas aparece automaticamente em **Inventário (`E`)** girando ao vivo em 3D, com atualização a cada 3 segundos (inclusive quando um arquivo existente é editado).
3. A hitbox, o contorno azul de mira e a colisão acompanham automaticamente o tamanho `size = [W, H, D]` (e giram junto com o modelo).
4. O arquivo `./modelos-ia/CATALOGO.json` reúne todos os `modelId` (globais e de campanhas), tamanhos e descrições disponíveis no projeto para que uma IA monte cenários em **Mapa JSON**.

## Como gerar modelos com qualquer IA via CLI (`scripts/modelo-ia.mjs`)

O script `scripts/modelo-ia.mjs` não usa dependências externas (apenas Node 20+) e fala com qualquer API compatível com OpenAI (`/v1/chat/completions`).

### Exemplos prontos por provedor

```bash
# Modelo local (Ollama, ex.: Qwen 32B/35B)
AI_BASE_URL=http://localhost:11434/v1 AI_MODEL=qwen2.5:32b \
  node scripts/modelo-ia.mjs gerar "Cervo infectado com asas de avestruz e chifres de marmore" \
  --pasta criaturas --slug cervo-assimilado --size 1x3x2

# Modelo local (LM Studio)
AI_BASE_URL=http://localhost:1234/v1 AI_MODEL=local-model \
  node scripts/modelo-ia.mjs gerar "Fogueira de acampamento com pedras e lenha" \
  --pasta natureza --slug fogueira --size 1x1x1

# OpenRouter (DeepSeek, Kimi, Claude, GPT, etc.)
AI_BASE_URL=https://openrouter.ai/api/v1 AI_API_KEY=sk-or-... AI_MODEL=deepseek/deepseek-chat \
  node scripts/modelo-ia.mjs gerar "Telhado vermelho americano de fazenda" \
  --pasta construcao --slug telhado-fazenda --size 1x1x1

# DeepSeek direto
AI_BASE_URL=https://api.deepseek.com/v1 AI_API_KEY=sk-... AI_MODEL=deepseek-chat \
  node scripts/modelo-ia.mjs gerar "Chao de taco de madeira" --pasta construcao --slug chao-taco --size 1x1x1

# Kimi / Moonshot
AI_BASE_URL=https://api.moonshot.cn/v1 AI_API_KEY=sk-... AI_MODEL=moonshot-v1-8k \
  node scripts/modelo-ia.mjs gerar "Ponte de madeira com cordas" --pasta construcao --slug ponte-madeira --size 1x1x1

# OpenAI direto
AI_BASE_URL=https://api.openai.com/v1 AI_API_KEY=sk-... AI_MODEL=gpt-4.1 \
  node scripts/modelo-ia.mjs gerar "Arvore frondosa com raizes" --pasta natureza --slug arvore-frondosa --size 2x3x2
```

### Modo sem API (ChatGPT app, agente local ou edição manual)

Qualquer IA pode gravar ou devolver uma receita compacta `*.voxel.json` dentro de `modelos-ia/<pasta>/<slug>.voxel.json`.

- Para compilar um arquivo específico: `node scripts/modelo-ia.mjs compilar modelos-ia/criaturas/cervo-assimilado.voxel.json`
- Para compilar tudo e atualizar `CATALOGO.json`: `node scripts/modelo-ia.mjs compilar-todos`
- Para deixar compilando automaticamente ao salvar qualquer `.voxel.json`: `node scripts/modelo-ia.mjs assistir`

## Formato da receita micro-voxel (`*.voxel.json`)

Em vez de gerar binário `.glb` na mão, a IA escreve uma receita de micro-voxels (padrão `res: 16` micro-cubos por bloco, ou `12` em modelos maiores). O compilador remove faces internas e assa **Ambient Occlusion real por vértice** dentro do `.glb` (estilo *Cube World*):

```json
{
  "name": "Cervo Assimilado",
  "folder": "Criaturas",
  "size": [1, 3, 2],
  "res": 16,
  "description": "Cervo infectado de 1x3x2 blocos com asas de avestruz e chifres de marmore.",
  "ops": [
    { "tube": [[5, 0, 7], [5, 16, 9], [5, 23, 8]], "r": 1.35, "rEnd": 1.85, "color": "#7c6553", "mirrorX": true },
    { "ellipsoid": [7.5, 25, 14, 3.8, 4.6, 8.6], "color": "#8c745f", "jitter": 0.03 },
    { "box": [4, 0, 6, 6, 2, 8], "color": "#242020", "mirrorX": true },
    { "voxel": [5, 40, 28], "color": "#efc24d", "mirrorX": true },
    { "clear": [0, 3, 0, 15, 3, 0] }
  ]
}
```

Operações aceitas em `ops`:
- `box`: `[x1, y1, z1, x2, y2, z2]` com `color`, `altColor`, `altColor2`, `pattern` (`solid`, `checker`, `stripeX`, `stripeY`, `stripeZ`, `parquet`, `bark`, `shingles`, `water`), `jitter` e `mirrorX`.
- `ellipsoid`: `[cx, cy, cz, rx, ry, rz]` para volumes orgânicos (corpos, copas de árvores, pedras).
- `tube`: lista de pontos `[[x,y,z], ...]` com `r` e `rEnd` opcionais para pernas, galhos, asas, chifres e caudas.
- `voxel`: `[x, y, z]` para detalhes pontuais (olhos, pregos, esporos).
- `clear` / `clearEllipsoid`: escava frisos, janelas e sulcos reais em 3D.
- `mirrorX: true`: espelha automaticamente a operação no eixo `X`.

## Como uma IA de cenário usa os modelos já criados

Rode o comando abaixo para atualizar `modelos-ia/CATALOGO.json` e gerar o prompt pronto com todos os `modelId` da pasta:

```bash
node scripts/modelo-ia.mjs catalogo --prompt
```

Cole esse prompt (ou aponte a IA para `modelos-ia/CATALOGO.json`) junto com o pedido do cenário (ex.: *"faça um encontro perto de uma fazenda com rio, ponte, árvores e o cervo assimilado na clareira"*). O JSON resultante é importado em **Inventário (`E`) -> Mapa JSON** (suporta até 5.000 operações e 100.000 blocos, cobrindo mapas de 100×100+).

Veja o exemplo completo já montado com os modelos atuais em `exemplos/encontro-cervo-fazenda.json`.

## Regras de escala e validação técnica do `.glb`

- **Envelope inteiro (`size = [W, H, D]`):** cada unidade é 1 bloco da mesa (até `16×16×16`). A escala narrativa depende do tamanho em blocos (ex.: `1×3×2` para o Cervo Assimilado com traseira em ~2 blocos e chifres chegando a 3; `2×3×2` para uma árvore grande; `1×1×1` para pisos, telhados e troncos).
- **Frente e chão:** base apoiada em `Y = 0` e frente voltada para `+Z`.
- **Regras do validador (`internal/mesa/board3d_glb.go`):** glTF 2.0 binário de até 16 MiB, 2 chunks (`JSON` + `BIN\0`) alinhados a 4 bytes, 1 buffer embutido sem `uri`, imagens PNG/JPEG apenas por `bufferView`, sem `animations`, `skins`, `extensionsRequired` ou `sparse`, até 1.048.576 vértices/índices por accessor.
- **Modelos com texto legível em alta resolução:** quando precisar de lombadas de livros ou placas legíveis, use textura PNG embutida (`pixelArt: false`), como em `scripts/gerar-modelos-ia.mjs` (`estante-dostoievski`).
