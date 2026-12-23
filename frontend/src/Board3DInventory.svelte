<script module lang="ts">
  export type HotbarSlot = {
    modelId: string
    color: string
    label: string
  }

  export const cubeWorldColors = [
    { name: 'Grama', color: '#58a846' },
    { name: 'Folhagem', color: '#3b8c42' },
    { name: 'Terra', color: '#8c5d3c' },
    { name: 'Pedra', color: '#8c96a6' },
    { name: 'Pedra escura', color: '#535d6e' },
    { name: 'Madeira', color: '#b07846' },
    { name: 'Madeira escura', color: '#63412a' },
    { name: 'Areia', color: '#dfc17b' },
    { name: 'Água', color: '#38a6d9' },
    { name: 'Tijolo', color: '#b55245' },
    { name: 'Mármore', color: '#eef2f6' },
    { name: 'Bordô', color: '#9e3445' },
    { name: 'Ouro', color: '#e0ac38' },
    { name: 'Ardósia', color: '#3f5e7d' },
  ] as const

  export const cubeWorldShapes = [
    { id: '', name: 'Cubo' },
    { id: 'escada', name: 'Escada' },
    { id: 'laje', name: 'Laje' },
    { id: 'parede', name: 'Parede' },
    { id: 'parede-lateral', name: 'Parede lateral' },
    { id: 'vazado', name: 'Vazado' },
  ] as const
</script>

<script lang="ts">
  import { errorText, request } from './api'
  import Board3DMapJSON from './Board3DMapJSON.svelte'
  import type { Board3D } from './board3d-blocks'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { ThumbTileSpec } from './board3d-thumb-stage'
  import type { Folder } from './types'

  type Library = { folders: Folder[]; models: Board3DLibraryModel[] }

  type InventoryTile = {
    key: string
    modelId: string
    name: string
    categoryId: string
    categoryName: string
    file: boolean
    sizeText: string
    description: string
    color?: string
    meta?: { size?: { x: number; y: number; z: number }; pixelArt?: boolean; version?: number }
  }

  let {
    marker,
    open = false,
    saving = false,
    hotbar,
    activeSlot,
    catalogModels,
    onSelectSlot,
    onAssignSlot,
    onCatalog,
    onAppliedMap,
    onClose,
  }: {
    marker: string | null
    open: boolean
    saving: boolean
    hotbar: HotbarSlot[]
    activeSlot: number
    catalogModels: Board3DLibraryModel[]
    onSelectSlot: (index: number) => void
    onAssignSlot: (index: number, slot: HotbarSlot) => void
    onCatalog: (models: Board3DLibraryModel[]) => void
    onAppliedMap: (board: Board3D) => void
    onClose: (resumeLock: boolean) => void
  } = $props()

  let library = $state.raw<Library>()
  let activeTab = $state('todos')
  let search = $state('')
  let chosenColor = $state<string>(cubeWorldColors[0].color)
  let uploadOpen = $state(false)
  let busy = $state(false)
  let error = $state('')
  let copiedId = $state('')
  let hoveredKey = $state('')
  let stageHost = $state<HTMLDivElement>()
  let thumbStage = $state.raw<Awaited<ReturnType<typeof import('./board3d-thumb-stage')['createBoard3DThumbStage']>>>()
  const tileElements = new Map<string, HTMLElement>()
  let tileMountTick = $state(0)

  const builtInShapeIds = new Set<string>(cubeWorldShapes.map(s => s.id))

  function colorName(hex: string) {
    return cubeWorldColors.find(c => c.color.toLowerCase() === hex.toLowerCase())?.name ?? hex
  }

  function sizeLabel(size?: { x: number; y: number; z: number }) {
    if (!size) return '1×1×1'
    return `${size.x}×${size.y}×${size.z}`
  }

  async function loadLibrary(signal?: AbortSignal) {
    const response = await request('/mesa-3d/biblioteca', { signal }, marker)
    const next: Library = await response.json()
    library = next
    onCatalog(next.models)
  }

  async function refreshNow() {
    if (busy) return
    busy = true
    error = ''
    try {
      await loadLibrary()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function uploadGLB(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    busy = true
    error = ''
    const form = event.currentTarget as HTMLFormElement
    try {
      await request('/mesa-3d/modelos', { method: 'POST', body: new FormData(form) }, marker)
      form.reset()
      uploadOpen = false
      await loadLibrary()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  // Sincroniza cor escolhida com o espaço ativo ao abrir o inventário.
  $effect(() => {
    if (!open) return
    const current = hotbar[activeSlot]
    if (current?.color) chosenColor = current.color
  })

  // Carrega biblioteca imediatamente ao abrir e atualiza a cada 3s para captar novos/editados em modelos-ia/.
  $effect(() => {
    if (!open) return
    const controller = new AbortController()
    void loadLibrary(controller.signal).catch(cause => {
      if (!controller.signal.aborted) error = errorText(cause)
    })
    const timer = window.setInterval(() => {
      if (!busy && !document.hidden) void loadLibrary(controller.signal).catch(() => undefined)
    }, 3000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  })

  // Inicializa o renderizador 3D único enquanto a grade estiver visível.
  $effect(() => {
    if (!open || activeTab === 'json' || !stageHost) {
      thumbStage?.dispose()
      thumbStage = undefined
      return
    }
    let cancelled = false
    let localStage: typeof thumbStage
    const host = stageHost
    void import('./board3d-thumb-stage').then(({ createBoard3DThumbStage }) => {
      if (cancelled) return
      localStage = createBoard3DThumbStage(host, marker)
      thumbStage = localStage
    })
    return () => {
      cancelled = true
      localStage?.dispose()
      if (thumbStage === localStage) thumbStage = undefined
    }
  })

  // Abas de categorias estilo Minecraft 1.19.3: Todos, Formas, categorias com modelos 3D, e Mapa JSON.
  const categories = $derived.by(() => {
    const tabs: { id: string; label: string; count?: number }[] = [
      { id: 'todos', label: 'Todos' },
      { id: 'formas', label: 'Formas', count: cubeWorldShapes.length },
    ]
    const models = library?.models ?? catalogModels
    const folders = library?.folders ?? []
    const folderNames = new Map(folders.map(f => [f.id, f.name]))
    const counts = new Map<string, number>()

    for (const model of models) {
      if (!model.file && builtInShapeIds.has(model.id)) continue
      counts.set(model.folderId, (counts.get(model.folderId) ?? 0) + 1)
    }
    const dynamicTabs: { id: string; label: string; count: number }[] = []
    for (const [folderId, count] of counts) {
      dynamicTabs.push({
        id: folderId,
        label: folderNames.get(folderId) ?? folderId,
        count,
      })
    }
    dynamicTabs.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    tabs.push(...dynamicTabs)
    tabs.push({ id: 'json', label: 'Mapa JSON' })
    return tabs
  })

  // Lista unificada de todos os itens 3D (Formas coloríveis + todos os modelos 3D IA/GLB).
  const allTiles = $derived.by<InventoryTile[]>(() => {
    const items: InventoryTile[] = cubeWorldShapes.map(shape => ({
      key: `shape:${shape.id || 'cubo'}`,
      modelId: shape.id,
      name: shape.name,
      categoryId: 'formas',
      categoryName: 'Formas',
      file: false,
      sizeText: '1×1×1',
      description: `${shape.name} na cor ${colorName(chosenColor)} (rotação automática estilo Minecraft; T faz quina em L).`,
      color: chosenColor,
    }))

    const models = library?.models ?? catalogModels
    const folderNames = new Map((library?.folders ?? []).map(f => [f.id, f.name]))
    for (const model of models) {
      if (!model.file && builtInShapeIds.has(model.id)) continue
      items.push({
        key: `model:${model.id}`,
        modelId: model.id,
        name: model.name,
        categoryId: model.folderId,
        categoryName: folderNames.get(model.folderId) ?? 'Modelos 3D',
        file: Boolean(model.file),
        sizeText: sizeLabel(model.size),
        description: model.description || model.name,
        meta: { size: model.size, pixelArt: model.pixelArt, version: model.version },
      })
    }
    return items
  })

  const visibleTiles = $derived.by(() => {
    const q = search.trim().toLowerCase()
    if (q) {
      return allTiles.filter(tile =>
        tile.name.toLowerCase().includes(q) ||
        tile.modelId.toLowerCase().includes(q) ||
        tile.categoryName.toLowerCase().includes(q) ||
        tile.description.toLowerCase().includes(q),
      )
    }
    if (activeTab === 'todos') return allTiles
    return allTiles.filter(tile => tile.categoryId === activeTab)
  })

  const showColorStrip = $derived(
    activeTab === 'todos' || activeTab === 'formas' || Boolean(search.trim()),
  )

  // Atualiza as miniaturas 3D registradas sempre que a grade, cor ou hover mudar.
  $effect(() => {
    const stage = thumbStage
    const _tick = tileMountTick
    const hovered = hoveredKey
    const color = chosenColor
    if (!stage) return
    const specs: ThumbTileSpec[] = []
    for (const tile of visibleTiles) {
      const el = tileElements.get(tile.key)
      if (!el) continue
      specs.push({
        key: tile.key,
        el,
        modelId: tile.modelId,
        file: tile.file,
        color: tile.file ? undefined : color,
        meta: tile.meta,
        hovered: hovered === tile.key,
      })
    }
    stage.setTiles(specs)
  })

  function registerTileSlot(node: HTMLElement, key: string) {
    tileElements.set(key, node)
    tileMountTick++
    return {
      update(nextKey: string) {
        if (nextKey === key) return
        tileElements.delete(key)
        key = nextKey
        tileElements.set(key, node)
        tileMountTick++
      },
      destroy() {
        tileElements.delete(key)
        tileMountTick++
      },
    }
  }

  function equipTile(tile: InventoryTile) {
    const label = tile.file
      ? tile.name
      : tile.modelId
        ? `${tile.name} · ${colorName(chosenColor)}`
        : colorName(chosenColor)
    onAssignSlot(activeSlot, {
      modelId: tile.modelId,
      color: chosenColor,
      label,
    })
  }

  function pickColor(hex: string) {
    chosenColor = hex
    const current = hotbar[activeSlot]
    if (current && builtInShapeIds.has(current.modelId)) {
      const shape = cubeWorldShapes.find(s => s.id === current.modelId)
      const label = current.modelId && shape ? `${shape.name} · ${colorName(hex)}` : colorName(hex)
      onAssignSlot(activeSlot, { modelId: current.modelId, color: hex, label })
    }
  }

  async function copyTileId(event: MouseEvent, id: string) {
    event.stopPropagation()
    if (!id) return
    try {
      await navigator.clipboard.writeText(id)
      copiedId = id
      window.setTimeout(() => {
        if (copiedId === id) copiedId = ''
      }, 1400)
    } catch {
      copiedId = ''
    }
  }

  function isEquippedOnActive(tile: InventoryTile) {
    const current = hotbar[activeSlot]
    if (!current) return false
    return current.modelId === tile.modelId
  }
</script>

{#if open}
  <div
    class="inventory-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Inventário da Mesa 3D"
    tabindex="-1"
    onclick={(event) => { if (event.target === event.currentTarget) onClose(false) }}
    onkeydown={(event) => { if (event.key === 'Escape') onClose(false) }}
  >
    <div class="inventory-card">
      <header class="inventory-head">
        <div class="tabs" role="tablist" aria-label="Categorias do inventário">
          {#each categories as cat (cat.id)}
            <button
              type="button"
              role="tab"
              class="secondary tab-btn"
              aria-selected={activeTab === cat.id}
              onclick={() => { activeTab = cat.id }}
            >
              <span>{cat.label}</span>
              {#if cat.count !== undefined}<span class="tab-count">{cat.count}</span>{/if}
            </button>
          {/each}
        </div>
        <button type="button" class="close-btn" onclick={() => onClose(true)}>Voltar a construir</button>
      </header>

      {#if activeTab === 'json'}
        <div class="json-body">
          <p class="json-note">
            O JSON é exclusivo para gerar, importar ou exportar mapas inteiros. Qualquer mapa pode referenciar os IDs dos modelos 3D listados no inventário.
          </p>
          <Board3DMapJSON
            {marker}
            disabled={saving}
            onapplied={(board) => {
              onAppliedMap(board)
              onClose(false)
            }}
          />
        </div>
      {:else}
        <div class="controls-strip">
          <div class="search-row">
            <input
              type="search"
              class="search-input"
              placeholder="Pesquisar itens (ex.: cervo, telhado, taco, ponte, árvore, escada)…"
              aria-label="Pesquisar itens do inventário"
              bind:value={search}
            />
            <button
              type="button"
              class="secondary small-btn"
              aria-pressed={uploadOpen}
              onclick={() => { uploadOpen = !uploadOpen }}
            >+ GLB</button>
            <button
              type="button"
              class="secondary small-btn"
              title="Recarregar modelos da pasta modelos-ia/"
              disabled={busy}
              onclick={refreshNow}
            >↻</button>
          </div>

          {#if uploadOpen}
            {@const writableFolders = (library?.folders ?? []).filter(f => !f.id.startsWith('ia-pasta-'))}
            <form class="upload-bar" onsubmit={uploadGLB}>
              <input name="name" placeholder="Nome do modelo" maxlength="120" required />
              <select name="folderId" aria-label="Pasta de destino">
                {#each writableFolders.length ? writableFolders : [{ id: 'geral', name: 'Geral' }] as folder (folder.id)}
                  <option value={folder.id}>{folder.name}</option>
                {/each}
              </select>
              <input type="file" name="model" accept=".glb,model/gltf-binary" required />
              <button disabled={busy}>Enviar</button>
            </form>
          {/if}

          {#if showColorStrip}
            <div class="color-strip" role="group" aria-label="Cor para blocos e formas básicas">
              <span class="color-label">Cor:</span>
              {#each cubeWorldColors as swatch (swatch.color)}
                <button
                  type="button"
                  class="color-dot"
                  style:background={swatch.color}
                  title={swatch.name}
                  aria-label={swatch.name}
                  aria-pressed={chosenColor.toLowerCase() === swatch.color.toLowerCase()}
                  onclick={() => pickColor(swatch.color)}
                ></button>
              {/each}
              <label class="color-free" title="Escolher outra cor">
                <input
                  type="color"
                  value={chosenColor}
                  oninput={(event) => pickColor((event.currentTarget as HTMLInputElement).value)}
                />
              </label>
            </div>
          {/if}

          {#if error}<p class="banner inline-error" role="alert">{error}</p>{/if}
        </div>

        <div class="grid-viewport">
          <div class="grid-canvas-host" bind:this={stageHost} aria-hidden="true"></div>
          <div class="tile-scroll">
            {#if visibleTiles.length}
              <div class="tile-grid">
                {#each visibleTiles as tile (tile.key)}
                  <div
                    class="tile-card"
                    class:equipped={isEquippedOnActive(tile)}
                    role="button"
                    tabindex="0"
                    title={tile.description}
                    onclick={() => equipTile(tile)}
                    ondblclick={() => { equipTile(tile); onClose(true) }}
                    onkeydown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        equipTile(tile)
                      }
                    }}
                    onmouseenter={() => { hoveredKey = tile.key }}
                    onmouseleave={() => { if (hoveredKey === tile.key) hoveredKey = '' }}
                  >
                    <div class="tile-top">
                      <span class="tile-size">{tile.sizeText}</span>
                      {#if tile.modelId}
                        <button
                          type="button"
                          class="copy-id-btn"
                          title={`Copiar ID: ${tile.modelId}`}
                          onclick={(event) => copyTileId(event, tile.modelId)}
                        >{copiedId === tile.modelId ? '✓' : 'ID'}</button>
                      {/if}
                    </div>
                    <div class="tile-3d-slot" use:registerTileSlot={tile.key}></div>
                    <span class="tile-name">{tile.name}</span>
                  </div>
                {/each}
              </div>
            {:else}
              <p class="empty-grid">Nenhum item encontrado para “{search}”.</p>
            {/if}
          </div>
        </div>
      {/if}

      <footer class="inventory-hotbar" aria-label="Barra rápida do inventário">
        <span class="bar-caption">Clique no espaço (1–9) abaixo e depois em qualquer item 3D acima (duplo clique equipa e volta à mesa):</span>
        <div class="mini-slots">
          {#each hotbar as slot, index (index)}
            <button
              type="button"
              class="mini-slot"
              class:active={index === activeSlot}
              aria-pressed={index === activeSlot}
              title={`${index + 1}: ${slot.label}`}
              onclick={() => onSelectSlot(index)}
            >
              <span class="slot-num">{index + 1}</span>
              <span class="slot-swatch" style:background={slot.modelId && !builtInShapeIds.has(slot.modelId) ? 'var(--accent)' : slot.color}>
                {#if slot.modelId && !builtInShapeIds.has(slot.modelId)}3D{/if}
              </span>
              <span class="slot-name">{slot.label}</span>
            </button>
          {/each}
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .inventory-backdrop {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: grid;
    place-items: center;
    padding: 3.6rem .9rem .9rem;
    background: color-mix(in srgb, var(--background) 56%, transparent);
    backdrop-filter: blur(8px);
  }
  .inventory-card {
    width: min(62rem, 100%);
    height: min(44rem, calc(100dvh - 4.6rem));
    display: grid;
    grid-template-rows: auto auto 1fr auto;
    background: var(--surface-elevated);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
    overflow: hidden;
  }
  .inventory-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .45rem;
    padding: .65rem .85rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: .3rem;
  }
  .tab-btn {
    display: inline-flex;
    align-items: center;
    gap: .3rem;
    min-height: 2rem;
    padding: .24rem .62rem;
    font-size: .8rem;
  }
  .tab-btn[aria-selected='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 700;
  }
  .tab-count {
    font-size: .68rem;
    opacity: .72;
  }
  .close-btn {
    min-height: 2rem;
    padding: .24rem .75rem;
    font-size: .8rem;
  }
  .controls-strip {
    display: grid;
    gap: .45rem;
    padding: .55rem .85rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .search-row {
    display: flex;
    align-items: center;
    gap: .35rem;
  }
  .search-input {
    flex: 1;
    min-width: 0;
    min-height: 2.05rem;
    padding: .25rem .65rem;
    font-size: .84rem;
  }
  .small-btn {
    min-height: 2.05rem;
    padding: .2rem .58rem;
    font-size: .78rem;
    flex: none;
  }
  .upload-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .35rem;
    padding: .45rem .55rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--surface-elevated);
  }
  .upload-bar input[name='name'] { flex: 1 1 10rem; min-height: 1.95rem; }
  .upload-bar select { min-height: 1.95rem; }
  .upload-bar input[type='file'] { flex: 1 1 12rem; font-size: .78rem; }
  .color-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .32rem;
  }
  .color-label {
    font-size: .75rem;
    color: var(--muted);
    font-weight: 600;
    margin-inline-end: .15rem;
  }
  .color-dot {
    width: 1.38rem;
    height: 1.38rem;
    min-height: 0;
    padding: 0;
    border-radius: .32rem;
    border: 2px solid color-mix(in srgb, var(--text) 18%, transparent);
    cursor: pointer;
    transition: transform .08s ease;
  }
  .color-dot:hover { transform: scale(1.1); }
  .color-dot[aria-pressed='true'] {
    border-color: var(--text);
    box-shadow: 0 0 0 2px var(--accent);
    transform: scale(1.1);
  }
  .color-free {
    width: 1.38rem;
    height: 1.38rem;
    border-radius: .32rem;
    border: 1px dashed var(--line-strong);
    overflow: hidden;
    display: grid;
    place-items: center;
    cursor: pointer;
  }
  .color-free input[type='color'] {
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  .inline-error {
    margin: 0;
    padding: .35rem .55rem;
    font-size: .78rem;
  }
  .grid-viewport {
    position: relative;
    min-height: 0;
    overflow: hidden;
    background: var(--background);
  }
  .grid-canvas-host {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
  }
  .tile-scroll {
    position: relative;
    z-index: 1;
    height: 100%;
    overflow: auto;
    padding: .75rem .85rem;
  }
  .tile-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7.9rem, 1fr));
    gap: .55rem;
  }
  .tile-card {
    position: relative;
    display: grid;
    grid-template-rows: auto 5.8rem auto;
    padding: .35rem .4rem .45rem;
    border-radius: var(--radius-md);
    background: var(--surface);
    border: 1px solid var(--line);
    cursor: pointer;
    user-select: none;
    transition: border-color .1s ease, background .1s ease, transform .1s ease;
  }
  .tile-card:hover {
    border-color: var(--line-strong);
    background: var(--surface-elevated);
    transform: translateY(-1px);
  }
  .tile-card.equipped {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
    background: color-mix(in srgb, var(--accent-soft) 45%, var(--surface));
  }
  .tile-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .2rem;
    position: relative;
    z-index: 3;
  }
  .tile-size {
    font-size: .64rem;
    font-weight: 700;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    padding: .05rem .3rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--text) 7%, transparent);
  }
  .copy-id-btn {
    min-height: 0;
    padding: .08rem .32rem;
    font-size: .62rem;
    font-weight: 700;
    border-radius: .28rem;
    background: var(--control);
    color: var(--muted);
    border: 1px solid var(--line);
  }
  .copy-id-btn:hover {
    color: var(--text);
    border-color: var(--line-strong);
  }
  .tile-3d-slot {
    width: 100%;
    height: 100%;
  }
  .tile-name {
    font-size: .74rem;
    font-weight: 600;
    line-height: 1.2;
    text-align: center;
    color: var(--text);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    min-height: 1.75rem;
  }
  .empty-grid {
    margin: 2rem auto;
    text-align: center;
    color: var(--muted);
    font-size: .86rem;
  }
  .json-body {
    grid-row: span 2;
    overflow: auto;
    padding: .85rem 1rem;
    display: grid;
    gap: .55rem;
    align-content: start;
  }
  .json-note {
    margin: 0;
    font-size: .8rem;
    color: var(--muted);
  }
  .inventory-hotbar {
    padding: .55rem .85rem .7rem;
    border-top: 1px solid var(--line);
    background: var(--surface);
    display: grid;
    gap: .35rem;
  }
  .bar-caption {
    font-size: .73rem;
    color: var(--muted);
  }
  .mini-slots {
    display: grid;
    grid-template-columns: repeat(9, minmax(0, 1fr));
    gap: .3rem;
  }
  .mini-slot {
    position: relative;
    display: grid;
    justify-items: center;
    gap: .18rem;
    padding: .34rem .2rem .28rem;
    min-height: 3rem;
    background: var(--surface-elevated);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }
  .mini-slot.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .slot-num {
    position: absolute;
    inset: .12rem auto auto .24rem;
    font-size: .64rem;
    color: var(--muted);
    font-weight: 700;
  }
  .slot-swatch {
    width: 1.2rem;
    height: 1.2rem;
    border-radius: .22rem;
    border: 1px solid color-mix(in srgb, var(--text) 20%, transparent);
    display: grid;
    place-items: center;
    font-size: .56rem;
    font-weight: 800;
    color: #fff;
  }
  .slot-name {
    font-size: .64rem;
    line-height: 1.1;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
  }
  @media (max-width: 720px) {
    .mini-slots {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
