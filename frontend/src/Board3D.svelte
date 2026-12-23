<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DLibrary from './Board3DLibrary.svelte'
  import Board3DMapJSON from './Board3DMapJSON.svelte'
  import type Board3DRotationGizmo from './Board3DRotationGizmo.svelte'
  import { applyBoard3DEdit, board3DCellKey, hasBoard3DRotation, sameBoard3DCell } from './board3d-blocks'
  import type { Board3D, Board3DBlock, Board3DEdit } from './board3d-blocks'
  import type { Board3DEditorState, Board3DScene } from './board3d-scene'
  import type { Board3DAxis } from './board3d-rotation-gizmo'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { System } from './types'

  type HistoryEntry = { undo: Board3DEdit; redo: Board3DEdit }
  const maxHistory = 100

  // Paleta de materiais de diorama inspirada em Townscaper / Tiny Glade / TaleSpire.
  const blockSwatches = [
    { name: 'Pedra clara', color: '#8f96a3' },
    { name: 'Ardósia', color: '#4b5563' },
    { name: 'Arenito', color: '#a89b86' },
    { name: 'Tijolo', color: '#9c4f3d' },
    { name: 'Carvalho', color: '#8b5e3c' },
    { name: 'Madeira escura', color: '#563925' },
    { name: 'Grama', color: '#588247' },
    { name: 'Tapete bordô', color: '#8a2f3a' },
    { name: 'Água', color: '#3b7ba8' },
    { name: 'Ouro', color: '#c89b3c' },
  ] as const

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
  let libraryOpen = $state(true)
  let mapJsonOpen = $state(false)
  let selected = $state('')
  let selectedColor = $state<string>(blockSwatches[0].color)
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
    rotateMode: false,
    axis: 'y',
    rotation: { x: 0, y: 0, z: 0 },
    gizmo: null,
  })
  let RotationControls = $state.raw<typeof Board3DRotationGizmo>()

  const axes: Board3DAxis[] = ['x', 'y', 'z']
  const activeDegrees = $derived(editor.rotation[editor.axis] * 45)
  const hasRotation = $derived(hasBoard3DRotation(editor.rotation))
  const hint = $derived(
    editor.gizmo
      ? 'Arraste um anel ou clique ↺/↻ · Enter/✓: salvar · Esc/×: cancelar'
      : editor.rotateMode
        ? 'Clique esquerdo em uma peça no mapa para selecionar e girar · Esc: voltar a construir'
        : 'Esquerdo: colocar · Direito: apagar · Segurar scroll: olhar · Roda: zoom · WASD + E/Q (ou Espaço/C): voar · R: girar prévia',
  )

  function syncCatalog(models: Board3DLibraryModel[]) {
    catalogModels = models
    if (!scene) return
    const map = new Map(models.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt }]))
    scene.setCatalog(map)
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
      if (blocked || !(event.ctrlKey || event.metaKey) || event.altKey) return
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
        const [{ createBoard3DScene }, { default: controls }] = await Promise.all([
          import('./board3d-scene'),
          import('./Board3DRotationGizmo.svelte'),
        ])
        if (!signal.aborted) {
          RotationControls = controls
          scene = createBoard3DScene(viewport, board, activeMarker, {
            canNavigate: () => !blocked,
            canEdit: () => !signal.aborted && !blocked,
            onEdit: (edit) => enqueueEdit(edit, true),
            onError: (message) => { error = message },
            onState: (next) => { editor = next },
            onGraphicsStatus: (message) => { graphicsStatus = message },
          })
          if (catalogModels.length) {
            scene.setCatalog(new Map(catalogModels.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt }])))
          }
          scene.setSelectedModel(selected)
          scene.setSelectedColor(selectedColor)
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
    if (blocked) scene?.pause()
  })

  $effect(() => {
    scene?.setSelectedModel(selected)
  })

  $effect(() => {
    scene?.setSelectedColor(selectedColor)
  })

  $effect(() => {
    if (theme && accent && system) scene?.refreshColors()
  })
</script>

<section class="editor" aria-label="Mesa 3D">
  <div class="viewport" bind:this={viewport}>
    {#if editor.gizmo && scene && RotationControls}
      <RotationControls
        gizmo={editor.gizmo}
        onAxis={scene.chooseRotationAxis}
        onTurn={scene.turnRotation}
        onFinish={scene.finishRotation}
      />
    {/if}
  </div>
  {#if scene}
    <div class="left-panels">
      <details class="library" bind:open={libraryOpen}>
        <summary>Biblioteca 3D</summary>
        <Board3DLibrary {marker} {selected} open={libraryOpen} onselect={id => { selected = id }} oncatalog={syncCatalog} />
      </details>
      <details class="library map-json-panel" bind:open={mapJsonOpen}>
        <summary>Mapa JSON</summary>
        <Board3DMapJSON {marker} disabled={saving} onapplied={board => replaceBoard?.(board)} />
      </details>
    </div>

    <div class="hud-bottom">
      <div class="toolbar" role="toolbar" aria-label="Controles da Mesa 3D">
        <div class="swatches" role="group" aria-label="Material do bloco">
          {#each blockSwatches as swatch (swatch.color)}
            <button
              type="button"
              class="swatch"
              style:--swatch={swatch.color}
              aria-label={swatch.name}
              aria-pressed={selectedColor === swatch.color}
              title={swatch.name}
              onclick={() => {
                selectedColor = swatch.color
                if (editor.rotateMode) scene?.setRotateMode(false)
              }}
            ></button>
          {/each}
        </div>

        <span class="divider" aria-hidden="true"></span>

        <div class="group" role="group" aria-label="Girar peças">
          <button
            type="button"
            class="secondary"
            aria-pressed={editor.rotateMode}
            title="Ativar seleção para clicar e girar uma peça no mapa (G)"
            onclick={() => scene?.toggleRotateMode()}
          >
            <svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>{editor.rotateMode ? 'Selecionando peça' : 'Girar peça'}</span>
            <kbd>G</kbd>
          </button>
          {#if editor.gizmo}
            {#each axes as axis (axis)}
              <button
                type="button"
                class={`secondary axis ${axis}`}
                aria-pressed={editor.axis === axis}
                onclick={() => scene?.chooseRotationAxis(axis)}
              >{axis.toUpperCase()}</button>
            {/each}
          {/if}
          {#if hasRotation || editor.gizmo}
            <span class="angle" aria-live="polite">{activeDegrees}°</span>
            <button
              type="button"
              class="secondary"
              title="Zerar rotação (0)"
              onclick={() => scene?.resetRotation()}
            >0°</button>
          {/if}
        </div>

        <span class="divider" aria-hidden="true"></span>

        <div class="group" role="group" aria-label="Desfazer e refazer">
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
  .left-panels {
    position: absolute;
    inset: 3.9rem auto auto .75rem;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: .4rem;
    max-width: calc(100% - 1.5rem);
    max-height: calc(100% - 9.5rem);
    pointer-events: none;
  }
  .library {
    max-height: calc(100dvh - 12rem);
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .library[open] { width: min(19.5rem, calc(100vw - 1.5rem)); }
  .map-json-panel[open] { width: min(24rem, calc(100vw - 1.5rem)); }
  .library > summary {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: .48rem .75rem;
    cursor: pointer;
    font-weight: 650;
    font-size: .84rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
  }
  .hud-bottom {
    position: absolute;
    inset: auto 50% .7rem auto;
    transform: translateX(50%);
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: .28rem;
    max-width: calc(100% - 1.5rem);
    pointer-events: none;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .35rem;
    padding: .34rem .5rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: .75rem;
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .swatches {
    display: flex;
    align-items: center;
    gap: .28rem;
  }
  .swatch {
    width: 1.5rem;
    height: 1.5rem;
    min-height: 0;
    padding: 0;
    border-radius: 50%;
    background: var(--swatch);
    border: 2px solid color-mix(in srgb, var(--text) 18%, transparent);
    box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.25);
  }
  .swatch:hover:not(:disabled) {
    background: var(--swatch);
    transform: scale(1.12);
  }
  .swatch[aria-pressed="true"] {
    background: var(--swatch);
    border-color: var(--text);
    box-shadow: 0 0 0 2px var(--accent);
    transform: scale(1.12);
  }
  .group { display: flex; align-items: center; gap: .22rem; }
  .divider { width: 1px; height: 1.4rem; background: var(--line); margin-inline: .08rem; }
  .tool-icon { width: .95rem; height: .95rem; flex: none; }
  .toolbar button:not(.swatch) {
    min-height: 1.9rem;
    padding: .18rem .52rem;
    font-size: .8rem;
    display: inline-flex;
    align-items: center;
    gap: .28rem;
  }
  .toolbar button.icon { padding: .18rem .48rem; font-size: 1rem; }
  .toolbar button:not(.swatch)[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .toolbar button.axis.x[aria-pressed="true"] { background: var(--board3d-axis-x); border-color: var(--board3d-axis-x); color: #fff; }
  .toolbar button.axis.y[aria-pressed="true"] { background: var(--board3d-axis-y); border-color: var(--board3d-axis-y); color: #09130c; }
  .toolbar button.axis.z[aria-pressed="true"] { background: var(--board3d-axis-z); border-color: var(--board3d-axis-z); color: #fff; }
  .angle {
    min-width: 2.3rem;
    text-align: center;
    font-size: .78rem;
    font-weight: 700;
    font-family: var(--font-mono);
  }
  kbd {
    font: inherit;
    font-size: .68rem;
    opacity: .72;
    padding: 0 .22rem;
    border-radius: .2rem;
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .hint {
    margin: 0;
    padding: .18rem .65rem;
    font-size: .74rem;
    color: var(--muted);
    background: var(--hud-bg);
    backdrop-filter: blur(8px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    text-align: center;
  }
  .notice {
    position: absolute;
    z-index: 3;
    inset: 3.9rem .75rem auto auto;
    max-width: min(22rem, calc(100% - 1.5rem));
    pointer-events: none;
  }
  .status-pill {
    border-inline-start-color: var(--accent);
  }
</style>
