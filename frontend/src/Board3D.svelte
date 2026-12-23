<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DInventory, { cubeWorldColors, cubeWorldShapes } from './Board3DInventory.svelte'
  import type { HotbarSlot } from './Board3DInventory.svelte'
  import {
    applyBoard3DEdit, board3DCellKey, maxBoard3DBatchItems, sameBoard3DCell,
  } from './board3d-blocks'
  import type { Board3D, Board3DBatchItem, Board3DBlock, Board3DEdit } from './board3d-blocks'
  import type { Board3DEditorState, Board3DPickedBlock, Board3DScene } from './board3d-scene'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { System } from './types'

  type HistoryEntry = { undo: Board3DEdit; redo: Board3DEdit }
  const maxHistory = 100

  const defaultHotbar: HotbarSlot[] = [
    { modelId: '', color: '#58a846', label: 'Grama' },
    { modelId: '', color: '#8c96a6', label: 'Pedra' },
    { modelId: '', color: '#b07846', label: 'Madeira' },
    { modelId: '', color: '#8c5d3c', label: 'Terra' },
    { modelId: '', color: '#38a6d9', label: 'Água' },
    { modelId: '', color: '#3b8c42', label: 'Folhagem' },
    { modelId: 'escada', color: '#b07846', label: 'Escada · Madeira' },
    { modelId: 'laje', color: '#8c96a6', label: 'Laje · Pedra' },
    { modelId: 'parede', color: '#8c96a6', label: 'Parede · Pedra' },
  ]

  let {
    blocked = false,
    marker,
    theme = 'light',
    accent = 'blue',
    system = 'generico',
  }: {
    blocked?: boolean
    marker: string | null
    theme?: 'light' | 'dark'
    accent?: string
    system?: System
  } = $props()

  let viewport: HTMLDivElement
  let scene = $state.raw<Board3DScene>()
  let inventoryOpen = $state(false)
  let hotbar = $state<HotbarSlot[]>(defaultHotbar.map(slot => ({ ...slot })))
  let activeSlot = $state(0)
  let saving = $state(false)
  let error = $state('')
  let graphicsStatus = $state('')
  let canUndo = $state(false)
  let canRedo = $state(false)
  let replaceBoard: ((board: Board3D) => void) | undefined
  let undoAction: (() => void) | undefined
  let redoAction: (() => void) | undefined
  let catalogModels = $state.raw<Board3DLibraryModel[]>([])
  let editor = $state.raw<Board3DEditorState>({
    pointerLocked: false,
    sprinting: false,
    selectionMode: false,
    selection: null,
    manualYawOffset: 0,
    manualPitchX: 0,
    manualTiltZ: 0,
    previewRotation: { x: 0, y: 0, z: 0 },
  })

  const currentItem = $derived(hotbar[activeSlot] ?? hotbar[0])
  const isCustomModel = (modelId: string) => Boolean(modelId) && !cubeWorldShapes.some(s => s.id === modelId)

  const rotationBadge = $derived.by(() => {
    if (!currentItem.modelId) return ''
    const parts: string[] = []
    if (editor.manualTiltZ) parts.push(editor.manualTiltZ === 2 || editor.manualTiltZ === 6 ? `Lado Z ${editor.manualTiltZ * 45}°` : `Z ${editor.manualTiltZ * 45}°`)
    if (editor.manualPitchX) parts.push(`X ${editor.manualPitchX * 45}°`)
    if (editor.manualYawOffset) parts.push(`Y +${editor.manualYawOffset * 45}°`)
    if (parts.length) return parts.join(' · ')
    return editor.previewRotation.z === 4 ? 'Auto (topo)' : 'Auto'
  })

  const hint = $derived(
    editor.selectionMode
      ? 'Seleção de área (B): Esquerdo marca 1º/2º canto · Direito marca 2º canto · Enter: preencher · Delete: apagar · Esc: sair'
      : editor.pointerLocked
        ? 'Esquerdo: colocar · Direito: quebrar · Meio: copiar · R/T/Q: girar eixos (T faz quina L, 0: auto) · WASD (W 2x) + Espaço/Shift · E: inventário · B: área'
        : 'Clique no cenário para construir · R/T/Q: girar eixos (0: auto) · E: inventário e Mapa JSON · B: seleção de área · Ctrl+Z: desfazer',
  )

  function syncCatalog(models: Board3DLibraryModel[]) {
    catalogModels = models
    if (!scene) return
    const map = new Map(models.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt, version: m.version }]))
    scene.setCatalog(map)
  }

  function labelForPicked(picked: Board3DPickedBlock) {
    const colorName = cubeWorldColors.find(c => c.color.toLowerCase() === picked.color.toLowerCase())?.name ?? picked.color
    if (!picked.modelId) return colorName
    const builtIn = cubeWorldShapes.find(s => s.id === picked.modelId)
    if (builtIn) return `${builtIn.name} · ${colorName}`
    return catalogModels.find(m => m.id === picked.modelId)?.name ?? picked.modelId
  }

  function handlePickBlock(picked: Board3DPickedBlock) {
    const normalizedColor = picked.color.toLowerCase()
    const existingIndex = hotbar.findIndex(slot =>
      slot.modelId === picked.modelId && slot.color.toLowerCase() === normalizedColor,
    )
    if (existingIndex >= 0) {
      activeSlot = existingIndex
      return
    }
    const next = hotbar.slice()
    next[activeSlot] = {
      modelId: picked.modelId,
      color: picked.color,
      label: labelForPicked(picked),
    }
    hotbar = next
  }

  function toggleInventory() {
    if (blocked) return
    if (inventoryOpen) {
      inventoryOpen = false
    } else {
      scene?.exitLock()
      inventoryOpen = true
    }
  }

  function closeInventory(resumeLock: boolean) {
    inventoryOpen = false
    if (resumeLock && !blocked) scene?.requestLock()
  }

  onMount(() => {
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    const activeMarker = marker
    let confirmedCells: Board3DBlock[] = []
    const pendingEdits: Board3DEdit[] = []
    const undoStack: HistoryEntry[] = []
    const redoStack: HistoryEntry[] = []
    let inFlight = false
    let boardRevision = 0

    function syncHistoryFlags() {
      canUndo = undoStack.length > 0
      canRedo = redoStack.length > 0
    }

    function currentOptimisticCells() {
      let cells = confirmedCells
      for (const edit of pendingEdits) cells = applyBoard3DEdit(cells, edit)
      return cells
    }

    function renderOptimistic() {
      scene?.setCells(currentOptimisticCells())
    }

    function inverseFor(cells: Board3DBlock[], edit: Board3DEdit): HistoryEntry | undefined {
      if (edit.action === 'batch') {
        const beforeMap = new Map(cells.map(cell => [board3DCellKey(cell), cell]))
        const seen = new Set<string>()
        const restoreItems: Board3DBatchItem[] = []
        for (const item of edit.items) {
          const key = board3DCellKey(item)
          if (seen.has(key)) continue
          seen.add(key)
          const existing = beforeMap.get(key)
          if (existing) {
            restoreItems.push({
              x: existing.x,
              y: existing.y,
              z: existing.z,
              modelId: existing.modelId,
              rotation: existing.rotation,
              color: existing.color,
            })
          } else {
            restoreItems.push({ x: item.x, y: item.y, z: item.z, remove: true })
          }
        }
        if (!restoreItems.length) return
        return { undo: { action: 'batch', items: restoreItems }, redo: edit }
      }
      if (edit.action === 'add') {
        const dest = { x: edit.origin.x + edit.face.x, y: edit.origin.y + edit.face.y, z: edit.origin.z + edit.face.z }
        const redo: Board3DEdit = {
          action: 'place',
          origin: dest,
          modelId: edit.modelId,
          rotation: edit.rotation,
          color: edit.color,
        }
        return { undo: { action: 'remove', origin: dest }, redo }
      }
      if (edit.action === 'place') {
        return { undo: { action: 'remove', origin: edit.origin }, redo: edit }
      }
      if (edit.action === 'remove') {
        const existing = cells.find(cell => board3DCellKey(cell) === board3DCellKey(edit.origin))
        if (!existing) return
        const restore: Board3DEdit = {
          action: 'place',
          origin: { x: existing.x, y: existing.y, z: existing.z },
          modelId: existing.modelId,
          rotation: existing.rotation,
          color: existing.color,
        }
        return { undo: restore, redo: edit }
      }
      if (edit.action === 'rotate') {
        const existing = cells.find(cell => board3DCellKey(cell) === board3DCellKey(edit.origin))
        if (!existing?.modelId) return
        const before = existing.rotation ? { ...existing.rotation } : { x: 0, y: 0, z: 0 }
        return { undo: { action: 'rotate', origin: edit.origin, rotation: before }, redo: edit }
      }
    }

    replaceBoard = (nextBoard: Board3D) => {
      if (signal.aborted) return
      boardRevision++
      pendingEdits.length = 0
      undoStack.length = 0
      redoStack.length = 0
      syncHistoryFlags()
      confirmedCells = nextBoard.cells
      error = ''
      scene?.setCells(confirmedCells)
    }

    async function flushEdits() {
      if (inFlight || signal.aborted) return
      inFlight = true
      saving = true
      try {
        while (pendingEdits.length && !signal.aborted) {
          const current = pendingEdits[0]
          const revision = boardRevision
          error = ''
          try {
            const response = await sendJSON('/mesa-3d', current, 'POST', activeMarker)
            const nextBoard: Board3D = await response.json()
            if (signal.aborted || revision !== boardRevision) return
            confirmedCells = nextBoard.cells
            pendingEdits.shift()
            renderOptimistic()
          } catch (cause) {
            if (signal.aborted || revision !== boardRevision) return
            pendingEdits.shift()
            error = errorText(cause)
            renderOptimistic()
          }
        }
      } finally {
        inFlight = false
        if (!signal.aborted) saving = false
      }
    }

    function enqueueEdit(edit: Board3DEdit, recordHistory = true) {
      if (signal.aborted) return
      if (recordHistory) {
        const entry = inverseFor(currentOptimisticCells(), edit)
        if (entry) {
          undoStack.push(entry)
          if (undoStack.length > maxHistory) undoStack.shift()
          redoStack.length = 0
          syncHistoryFlags()
        }
      }
      const tailIndex = pendingEdits.length - 1
      const minCoalesceIndex = inFlight ? 1 : 0
      if (edit.action === 'rotate' && tailIndex >= minCoalesceIndex) {
        const tail = pendingEdits[tailIndex]
        if (tail.action === 'rotate' && sameBoard3DCell(tail.origin, edit.origin)) {
          pendingEdits[tailIndex] = edit
          renderOptimistic()
          return
        }
      }
      pendingEdits.push(edit)
      renderOptimistic()
      void flushEdits()
    }

    undoAction = () => {
      const entry = undoStack.pop()
      if (!entry) return
      redoStack.push(entry)
      syncHistoryFlags()
      enqueueEdit(entry.undo, false)
    }

    redoAction = () => {
      const entry = redoStack.pop()
      if (!entry) return
      undoStack.push(entry)
      syncHistoryFlags()
      enqueueEdit(entry.redo, false)
    }

    window.addEventListener('keydown', (event) => {
      if (blocked) return
      if (inventoryOpen && event.code === 'Escape') {
        event.preventDefault()
        closeInventory(false)
        return
      }
      if (inventoryOpen || !(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      if (event.code === 'KeyZ' && !event.shiftKey) {
        event.preventDefault()
        undoAction?.()
      } else if (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey)) {
        event.preventDefault()
        redoAction?.()
      }
    }, { signal })

    async function setup() {
      let board: Board3D
      try {
        const [boardRes, libRes] = await Promise.all([
          request('/mesa-3d', { signal }, activeMarker),
          request('/mesa-3d/biblioteca', { signal }, activeMarker).catch(() => null),
        ])
        board = await boardRes.json()
        if (libRes) {
          const lib: { models: Board3DLibraryModel[] } = await libRes.json()
          catalogModels = lib.models
        }
      } catch (cause) {
        if (!signal.aborted) error = errorText(cause)
        return
      }
      confirmedCells = board.cells
      try {
        const { createBoard3DScene } = await import('./board3d-scene')
        if (!signal.aborted) {
          scene = createBoard3DScene(viewport, board, activeMarker, {
            canNavigate: () => !blocked && !inventoryOpen,
            canEdit: () => !signal.aborted && !blocked && !inventoryOpen,
            onEdit: (edit) => enqueueEdit(edit, true),
            onError: (message) => { error = message },
            onState: (next) => { editor = next },
            onGraphicsStatus: (message) => { graphicsStatus = message },
            onPickBlock: handlePickBlock,
            onWheelSlot: (delta) => {
              activeSlot = (activeSlot + delta + hotbar.length) % hotbar.length
            },
            onSelectSlot: (index) => {
              if (index >= 0 && index < hotbar.length) activeSlot = index
            },
            onToggleInventory: toggleInventory,
          })
          if (catalogModels.length) {
            scene.setCatalog(new Map(catalogModels.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt, version: m.version }])))
          }
          scene.setSelectedItem(currentItem.modelId, currentItem.color)
        }
      } catch {
        if (!signal.aborted) error = 'Não foi possível abrir o editor 3D. Verifique se o navegador oferece WebGL 2.'
      }
    }
    void setup()
    return () => {
      replaceBoard = undefined
      undoAction = undefined
      redoAction = undefined
      lifecycle.abort()
      scene?.dispose()
    }
  })

  $effect(() => {
    if (blocked) {
      inventoryOpen = false
      scene?.pause()
    }
  })

  $effect(() => {
    scene?.setSelectedItem(currentItem.modelId, currentItem.color)
  })

  $effect(() => {
    if (theme && accent && system) scene?.refreshColors()
  })
</script>

<section class="editor" aria-label="Mesa 3D">
  <div class="viewport" bind:this={viewport}></div>

  {#if scene && editor.pointerLocked && !inventoryOpen}
    <div class="crosshair" class:selection-aim={editor.selectionMode} aria-hidden="true"></div>
  {/if}

  {#if scene && !inventoryOpen}
    {#if editor.selectionMode}
      <div class="selection-bar" role="region" aria-label="Seleção de área">
        {#if editor.selection}
          {@const overLimit = editor.selection.count > maxBoard3DBatchItems}
          <span class="sel-meta" class:over={overLimit}>
            {editor.selection.size.x} × {editor.selection.size.y} × {editor.selection.size.z} · {editor.selection.count} blocos
          </span>
          <div class="sel-actions">
            <button type="button" class="secondary" title="Reduzir altura em 1 bloco" onclick={() => scene?.adjustSelectionHeight(-1)}>-Y</button>
            <button type="button" class="secondary" title="Aumentar altura em 1 bloco" onclick={() => scene?.adjustSelectionHeight(1)}>+Y</button>
            <button type="button" disabled={overLimit} onclick={() => scene?.runSelectionAction('fill')}>Preencher</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('walls')}>Paredes</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('paint')}>Pintar cor</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('clear')}>Apagar</button>
            <button type="button" class="secondary" onclick={() => scene?.clearSelection()}>Limpar</button>
          </div>
        {:else}
          <span class="sel-meta">Seleção de área: clique no cenário e marque o 1º e o 2º canto</span>
          <button type="button" class="secondary" onclick={() => scene?.setSelectionMode(false)}>Sair</button>
        {/if}
      </div>
    {:else if !editor.pointerLocked && !blocked}
      <button type="button" class="play-pill" onclick={() => scene?.requestLock()}>
        Clique no cenário para construir · <kbd>E</kbd> inventário
      </button>
    {/if}

    <div class="hud-bottom">
      <div class="active-readout">
        <span class="active-label">{currentItem.label}</span>
        {#if rotationBadge}<span class="meta-chip">{rotationBadge}</span>{/if}
        {#if editor.sprinting}<span class="meta-chip accent">Correndo</span>{/if}
      </div>

      <div class="dock" role="toolbar" aria-label="Barra rápida da Mesa 3D">
        <div class="hotbar" role="group" aria-label="Espaços 1 a 9">
          {#each hotbar as slot, index (index)}
            <button
              type="button"
              class="slot"
              class:active={index === activeSlot}
              aria-pressed={index === activeSlot}
              title={`${index + 1}: ${slot.label}`}
              onclick={() => { activeSlot = index }}
            >
              <span class="slot-key">{index + 1}</span>
              {#if isCustomModel(slot.modelId)}
                <span class="voxel-glyph model-badge">3D</span>
              {:else}
                <span
                  class="voxel-glyph"
                  style:--tile={slot.color}
                  data-shape={slot.modelId || 'cubo'}
                ></span>
              {/if}
            </button>
          {/each}
        </div>

        <span class="divider" aria-hidden="true"></span>

        <div class="dock-tools">
          <button
            type="button"
            class="secondary"
            title="Abrir inventário de blocos, formas, modelos IA e Mapa JSON (E)"
            onclick={toggleInventory}
          >
            <span>Inventário</span>
            <kbd>E</kbd>
          </button>
          <button
            type="button"
            class="secondary"
            aria-pressed={editor.selectionMode}
            title="Selecionar área multi-bloco para preencher, levantar paredes ou apagar (B)"
            onclick={() => scene?.setSelectionMode(!editor.selectionMode)}
          >
            <span>Área</span>
            <kbd>B</kbd>
          </button>
          <button
            type="button"
            class="secondary icon"
            disabled={!canUndo}
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
            onclick={() => undoAction?.()}
          >↶</button>
          <button
            type="button"
            class="secondary icon"
            disabled={!canRedo}
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
            onclick={() => redoAction?.()}
          >↷</button>
        </div>
      </div>

      <p class="hint">{hint}</p>
    </div>
  {/if}

  <Board3DInventory
    {marker}
    open={inventoryOpen}
    {saving}
    {hotbar}
    {activeSlot}
    {catalogModels}
    onSelectSlot={(index) => { activeSlot = index }}
    onAssignSlot={(index, slot) => {
      const next = hotbar.slice()
      next[index] = slot
      hotbar = next
    }}
    onCatalog={syncCatalog}
    onAppliedMap={(board) => replaceBoard?.(board)}
    onClose={closeInventory}
  />

  {#if graphicsStatus || error}<p class="banner notice" role="alert">{graphicsStatus || error}</p>{/if}
  {#if saving || (!scene && !error)}
    <p class="banner notice status-pill" role="status">{saving ? 'Salvando…' : 'Carregando cenário 3D…'}</p>
  {/if}
</section>

<style>
  .editor { position: relative; width: 100%; height: 100%; overflow: hidden; }
  .viewport {
    position: absolute;
    inset: 0;
    background: var(--board3d-background);
  }
  .crosshair {
    position: absolute;
    inset: 50% auto auto 50%;
    width: 18px;
    height: 18px;
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 3;
  }
  .crosshair::before,
  .crosshair::after {
    content: '';
    position: absolute;
    background: #ffffff;
    box-shadow: 0 0 2px rgba(0, 0, 0, .85);
  }
  .crosshair::before {
    inset: 8px 0;
    height: 2px;
  }
  .crosshair::after {
    inset: 0 8px;
    width: 2px;
  }
  .crosshair.selection-aim::before,
  .crosshair.selection-aim::after {
    background: var(--accent);
  }
  .play-pill,
  .selection-bar {
    position: absolute;
    inset: 3.9rem auto auto 50%;
    transform: translateX(-50%);
    z-index: 3;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .4rem;
    max-width: calc(100% - 1.5rem);
    padding: .4rem .8rem;
    background: var(--hud-bg);
    color: var(--text);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    box-shadow: var(--shadow-lifted);
    font-size: .8rem;
    font-weight: 600;
  }
  .selection-bar {
    border-radius: var(--radius-md);
    padding: .45rem .65rem;
  }
  .sel-meta {
    font-size: .78rem;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .sel-meta.over { color: var(--danger); }
  .sel-actions {
    display: flex;
    flex-wrap: wrap;
    gap: .28rem;
    align-items: center;
  }
  .sel-actions button {
    min-height: 1.8rem;
    padding: .2rem .55rem;
    font-size: .76rem;
  }
  .hud-bottom {
    position: absolute;
    inset: auto 50% .65rem auto;
    transform: translateX(50%);
    z-index: 3;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: .28rem;
    max-width: calc(100% - 1.2rem);
    pointer-events: none;
  }
  .active-readout {
    display: flex;
    align-items: center;
    gap: .35rem;
    padding: .16rem .6rem;
    background: var(--hud-bg);
    backdrop-filter: blur(10px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    font-size: .76rem;
    font-weight: 650;
    color: var(--text);
  }
  .meta-chip {
    font-size: .68rem;
    padding: .04rem .38rem;
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-weight: 600;
  }
  .meta-chip.accent {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .dock {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .35rem;
    padding: .34rem .45rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: .8rem;
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .hotbar {
    display: flex;
    align-items: center;
    gap: .25rem;
  }
  .slot {
    position: relative;
    width: 2.65rem;
    height: 2.65rem;
    min-height: 0;
    padding: 0;
    display: grid;
    place-items: center;
    border-radius: .48rem;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
    transition: transform .1s ease, border-color .1s ease;
  }
  .slot:hover {
    border-color: var(--line-strong);
  }
  .slot.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
    transform: translateY(-2px);
  }
  .slot-key {
    position: absolute;
    inset: .12rem auto auto .22rem;
    font-size: .62rem;
    font-weight: 750;
    color: var(--muted);
    line-height: 1;
  }
  .voxel-glyph {
    width: 1.45rem;
    height: 1.45rem;
    border-radius: .24rem;
    background: var(--tile);
    border: 1px solid rgba(0, 0, 0, .24);
    box-shadow: inset 2px 2px 0 rgba(255, 255, 255, .28), inset -2px -2px 0 rgba(0, 0, 0, .2);
  }
  .voxel-glyph[data-shape='laje'] {
    background: linear-gradient(to bottom, transparent 48%, var(--tile) 48%);
    box-shadow: none;
  }
  .voxel-glyph[data-shape='escada'] {
    background: linear-gradient(to top right, var(--tile) 55%, transparent 56%);
    box-shadow: none;
  }
  .voxel-glyph[data-shape='parede'] {
    background: linear-gradient(to right, transparent 28%, var(--tile) 28%, var(--tile) 72%, transparent 72%);
    box-shadow: none;
  }
  .voxel-glyph[data-shape='parede-lateral'] {
    background: linear-gradient(to right, transparent 55%, var(--tile) 55%);
    box-shadow: none;
  }
  .voxel-glyph[data-shape='vazado'] {
    background: radial-gradient(circle, transparent 36%, var(--tile) 38%);
    box-shadow: none;
  }
  .model-badge {
    background: var(--accent);
    color: #fff;
    display: grid;
    place-items: center;
    font-size: .64rem;
    font-weight: 800;
    box-shadow: none;
  }
  .divider {
    width: 1px;
    height: 1.65rem;
    background: var(--line);
    margin-inline: .08rem;
  }
  .dock-tools {
    display: flex;
    align-items: center;
    gap: .26rem;
  }
  .dock-tools button {
    display: inline-flex;
    align-items: center;
    gap: .3rem;
    min-height: 2.15rem;
    padding: .25rem .55rem;
    font-size: .78rem;
    white-space: nowrap;
  }
  .dock-tools button.icon {
    min-width: 2.15rem;
    padding-inline: .35rem;
    justify-content: center;
    font-size: .95rem;
  }
  .dock-tools button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  kbd {
    font-family: inherit;
    font-size: .67rem;
    font-weight: 700;
    padding: .05rem .3rem;
    border-radius: .28rem;
    background: color-mix(in srgb, var(--text) 10%, transparent);
    color: var(--muted);
  }
  .hint {
    margin: 0;
    padding: .16rem .62rem;
    border-radius: 999px;
    background: var(--hud-bg);
    backdrop-filter: blur(10px);
    font-size: .71rem;
    color: var(--muted);
    text-align: center;
  }
  .notice {
    position: absolute;
    inset: 6.8rem auto auto 50%;
    transform: translateX(-50%);
    z-index: 4;
    margin: 0;
    padding: .42rem .75rem;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    box-shadow: var(--shadow-lifted);
  }
  .status-pill {
    inset: 3.9rem .75rem auto auto;
    transform: none;
  }
  @media (max-width: 760px) {
    .hint { display: none; }
    .slot { width: 2.2rem; height: 2.2rem; }
  }
</style>
