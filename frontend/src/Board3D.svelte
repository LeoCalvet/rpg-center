<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DLibrary from './Board3DLibrary.svelte'
  import Board3DMapJSON from './Board3DMapJSON.svelte'
  import type Board3DRotationGizmo from './Board3DRotationGizmo.svelte'
  import { applyBoard3DEdit, hasBoard3DRotation, sameBoard3DCell } from './board3d-blocks'
  import type { Board3D, Board3DBlock, Board3DEdit } from './board3d-blocks'
  import type { Board3DEditorState, Board3DScene, Board3DTool } from './board3d-scene'
  import type { Board3DAxis } from './board3d-rotation-gizmo'
  import type { System } from './types'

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
  let libraryOpen = $state(false)
  let mapJsonOpen = $state(false)
  let selected = $state('')
  let saving = $state(false)
  let error = $state('')
  let graphicsStatus = $state('')
  let replaceBoard: ((board: Board3D) => void) | undefined
  let editor = $state.raw<Board3DEditorState>({
    tool: 'build',
    axis: 'y',
    rotation: { x: 0, y: 0, z: 0 },
    gizmo: null,
    gizmoMode: false,
  })
  let RotationControls = $state.raw<typeof Board3DRotationGizmo>()

  const axes: Board3DAxis[] = ['x', 'y', 'z']
  const tools: { id: Board3DTool; label: string; key: string }[] = [
    { id: 'build', label: 'Construir', key: '1' },
    { id: 'rotate', label: 'Girar', key: '2' },
    { id: 'remove', label: 'Remover', key: '3' },
  ]
  const activeDegrees = $derived(editor.rotation[editor.axis] * 45)
  const hasRotation = $derived(hasBoard3DRotation(editor.rotation))
  const hint = $derived(
    editor.gizmo
      ? 'Arraste um anel ou use ←/→ · Botão direito: câmera · Enter/✓: salvar · Esc/×: cancelar'
      : editor.tool === 'rotate'
        ? 'Clique na peça: girar 90° · Shift+Clique: 45° · G: anéis 3D · Botão direito: câmera'
        : editor.tool === 'remove'
          ? 'Clique no bloco: remover · Botão direito: câmera · Roda: zoom'
          : 'Clique: colocar · Q/R: girar 90° · Shift: 45° · Alt+Clique ou Del: remover · Botão direito: câmera · WASD/Espaço/C: voar',
  )

  onMount(() => {
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    const activeMarker = marker
    let confirmedCells: Board3DBlock[] = []
    const pendingEdits: Board3DEdit[] = []
    let inFlight = false
    let boardRevision = 0

    function renderOptimistic() {
      let cells = confirmedCells
      for (const edit of pendingEdits) cells = applyBoard3DEdit(cells, edit)
      scene?.setCells(cells)
    }

    replaceBoard = (nextBoard: Board3D) => {
      if (signal.aborted) return
      boardRevision++
      pendingEdits.length = 0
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

    function enqueueEdit(edit: Board3DEdit) {
      if (signal.aborted) return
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

    async function setup() {
      let board: Board3D
      try {
        const response = await request('/mesa-3d', { signal }, activeMarker)
        board = await response.json()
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
            onEdit: enqueueEdit,
            onError: (message) => { error = message },
            onState: (next) => { editor = next },
            onGraphicsStatus: (message) => { graphicsStatus = message },
          })
          scene.setSelectedModel(selected)
        }
      } catch {
        if (!signal.aborted) error = 'Não foi possível abrir o editor 3D. Verifique se o navegador oferece WebGL 2.'
      }
    }
    void setup()
    return () => {
      replaceBoard = undefined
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
        <Board3DLibrary {marker} {selected} onselect={id => { selected = id }} />
      </details>
      <details class="library map-json-panel" bind:open={mapJsonOpen}>
        <summary>Mapa JSON</summary>
        <Board3DMapJSON {marker} disabled={saving} onapplied={board => replaceBoard?.(board)} />
      </details>
    </div>
    <div class="hud-bottom">
      <div class="toolbar" role="toolbar" aria-label="Controles da Mesa 3D">
        <div class="group" role="group" aria-label="Ferramenta">
          {#each tools as item (item.id)}
            <button
              type="button"
              class="secondary"
              class:danger={item.id === 'remove' && editor.tool === 'remove'}
              aria-pressed={editor.tool === item.id}
              title={`${item.label} (${item.key})`}
              onclick={() => scene?.setTool(item.id)}
            >
              {item.label} <kbd>{item.key}</kbd>
            </button>
          {/each}
        </div>
        <span class="divider" aria-hidden="true"></span>
        <div class="group" role="group" aria-label="Eixo e rotação">
          {#each axes as axis (axis)}
            <button
              type="button"
              class={`secondary axis ${axis}`}
              aria-pressed={editor.axis === axis}
              title={`Eixo ${axis.toUpperCase()} (${axis.toUpperCase()})`}
              onclick={() => scene?.chooseRotationAxis(axis)}
            >
              {axis.toUpperCase()}
            </button>
          {/each}
          <button
            type="button"
            class="secondary icon"
            title="Girar -90° (Q · Shift+Q para -45°)"
            aria-label="Girar menos 90 graus"
            onclick={() => scene?.turnRotation(-2)}
          >↺</button>
          <span class="angle" aria-live="polite">{activeDegrees}°</span>
          <button
            type="button"
            class="secondary icon"
            title="Girar +90° (R ou E · Shift para +45°)"
            aria-label="Girar mais 90 graus"
            onclick={() => scene?.turnRotation(2)}
          >↻</button>
          <button
            type="button"
            class="secondary"
            disabled={!hasRotation}
            title="Zerar rotação (0)"
            onclick={() => scene?.resetRotation()}
          >0°</button>
          <button
            type="button"
            class="secondary"
            aria-pressed={Boolean(editor.gizmo || editor.gizmoMode)}
            title="Abrir anéis 3D na peça apontada (G)"
            onclick={() => scene?.toggleGizmoMode()}
          >Anéis <kbd>G</kbd></button>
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
    inset: 4.35rem auto auto .85rem;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: .45rem;
    max-width: calc(100% - 1.7rem);
    max-height: calc(100% - 9.5rem);
    pointer-events: none;
  }
  .library {
    max-height: calc(100dvh - 12rem);
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .library[open] { width: min(21rem, calc(100vw - 1.7rem)); }
  .map-json-panel[open] { width: min(25rem, calc(100vw - 1.7rem)); }
  .library > summary {
    position: sticky;
    top: 0;
    z-index: 1;
    padding: .55rem .8rem;
    cursor: pointer;
    font-weight: 650;
    font-size: .88rem;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
  }
  .hud-bottom {
    position: absolute;
    inset: auto 50% .8rem auto;
    transform: translateX(50%);
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: .3rem;
    max-width: calc(100% - 1.7rem);
    pointer-events: none;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .35rem;
    padding: .35rem .45rem;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    border: 1px solid var(--hud-border);
    border-radius: .75rem;
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .group { display: flex; align-items: center; gap: .25rem; }
  .divider { width: 1px; height: 1.5rem; background: var(--line); margin-inline: .1rem; }
  .toolbar button {
    min-height: 2rem;
    padding: .2rem .55rem;
    font-size: .82rem;
    display: inline-flex;
    align-items: center;
    gap: .3rem;
  }
  .toolbar button.icon { padding: .2rem .5rem; font-size: 1rem; }
  .toolbar button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .toolbar button.danger[aria-pressed="true"] { background: var(--danger); color: var(--on-accent); border-color: var(--danger); }
  .toolbar button.axis.x[aria-pressed="true"] { background: var(--board3d-axis-x); border-color: var(--board3d-axis-x); color: var(--on-accent); }
  .toolbar button.axis.y[aria-pressed="true"] { background: var(--board3d-axis-y); border-color: var(--board3d-axis-y); color: var(--on-accent); }
  .toolbar button.axis.z[aria-pressed="true"] { background: var(--board3d-axis-z); border-color: var(--board3d-axis-z); color: var(--on-accent); }
  .angle {
    min-width: 2.5rem;
    text-align: center;
    font-size: .82rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  kbd {
    font: inherit;
    font-size: .72rem;
    opacity: .75;
    padding: 0 .25rem;
    border-radius: .2rem;
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .hint {
    margin: 0;
    padding: .2rem .6rem;
    font-size: .76rem;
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
    inset: 4.35rem .85rem auto auto;
    max-width: min(22rem, calc(100% - 1.7rem));
    pointer-events: none;
  }
  .status-pill {
    border-inline-start-color: var(--accent);
  }
</style>
