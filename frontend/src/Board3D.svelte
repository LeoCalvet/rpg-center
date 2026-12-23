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
  import type { Board3DLibraryModel } from './board3d-blueprint'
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
  let libraryOpen = $state(true)
  let mapJsonOpen = $state(false)
  let selected = $state('')
  let saving = $state(false)
  let error = $state('')
  let graphicsStatus = $state('')
  let replaceBoard: ((board: Board3D) => void) | undefined
  let catalogModels = $state.raw<Board3DLibraryModel[]>([])
  let editor = $state.raw<Board3DEditorState>({
    tool: 'build',
    axis: 'y',
    rotation: { x: 0, y: 0, z: 0 },
    buildY: 0,
    cutAbove: false,
    projection: 'perspective',
    gizmo: null,
    gizmoMode: false,
  })
  let RotationControls = $state.raw<typeof Board3DRotationGizmo>()

  const axes: Board3DAxis[] = ['x', 'y', 'z']
  const tools: { id: Board3DTool; label: string; key: string; icon: string }[] = [
    { id: 'build', label: 'Construir', key: '1', icon: 'M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Zm0 9 8-4.5M12 12v9M12 12 4 7.5' },
    { id: 'rotate', label: 'Girar', key: '2', icon: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5' },
    { id: 'remove', label: 'Remover', key: '3', icon: 'M5 7h14M9 7V5h6v2m-8 0 1 12h8l1-12' },
  ]
  const activeDegrees = $derived(editor.rotation[editor.axis] * 45)
  const hasRotation = $derived(hasBoard3DRotation(editor.rotation))
  const hint = $derived(
    editor.gizmo
      ? 'Arraste um anel ou ←/→ · Botão direito: orbitar · Enter/✓: salvar · Esc/×: cancelar'
      : editor.tool === 'rotate'
        ? 'Clique: girar 90° · Shift+Clique: 45° · G: anéis 3D · Botão direito: orbitar · Roda: zoom'
        : editor.tool === 'remove'
          ? 'Clique ou arraste: remover · Botão direito: orbitar · Meio ou Shift+Direito: mover mapa'
          : 'Clique/arraste: construir na grade ou faces · Botão direito: orbitar · Meio/Shift+Direito: mover · Shift+Roda: andar Y · Duplo clique direito: focar',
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
            onEdit: enqueueEdit,
            onError: (message) => { error = message },
            onState: (next) => { editor = next },
            onGraphicsStatus: (message) => { graphicsStatus = message },
          })
          if (catalogModels.length) {
            scene.setCatalog(new Map(catalogModels.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt }])))
          }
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
        <Board3DLibrary {marker} {selected} open={libraryOpen} onselect={id => { selected = id }} oncatalog={syncCatalog} />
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
              <svg class="tool-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d={item.icon} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span>{item.label}</span>
              <kbd>{item.key}</kbd>
            </button>
          {/each}
        </div>

        <span class="divider" aria-hidden="true"></span>

        <div class="group" role="group" aria-label="Plano de construção e câmera">
          <span class="mini-label">Y</span>
          <button
            type="button"
            class="secondary icon"
            title="Descer andar de construção ([ ou Shift+Roda)"
            aria-label="Descer andar"
            onclick={() => scene?.setBuildY(editor.buildY - 1)}
          >−</button>
          <span class="level-value" title="Andar da grade de construção">{editor.buildY}</span>
          <button
            type="button"
            class="secondary icon"
            title="Subir andar de construção (] ou Shift+Roda)"
            aria-label="Subir andar"
            onclick={() => scene?.setBuildY(editor.buildY + 1)}
          >+</button>
          <button
            type="button"
            class="secondary"
            aria-pressed={editor.cutAbove}
            title="Ocultar blocos acima do andar atual (H)"
            onclick={() => scene?.toggleCutAbove()}
          >Cortar <kbd>H</kbd></button>
          <button
            type="button"
            class="secondary"
            aria-pressed={editor.projection === 'orthographic'}
            title="Alternar câmera Perspectiva / Isométrica (V)"
            onclick={() => scene?.toggleProjection()}
          >{editor.projection === 'orthographic' ? 'Iso' : '3D'} <kbd>V</kbd></button>
          <button
            type="button"
            class="secondary"
            title="Centralizar câmera na origem (Home ou F no bloco)"
            onclick={() => scene?.focusAt()}
          >Focar <kbd>F</kbd></button>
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
    gap: .3rem;
    padding: .3rem .4rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: .7rem;
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .group { display: flex; align-items: center; gap: .22rem; }
  .divider { width: 1px; height: 1.4rem; background: var(--line); margin-inline: .1rem; }
  .mini-label {
    font-size: .74rem;
    font-weight: 700;
    color: var(--muted);
    padding-inline: .2rem;
  }
  .level-value {
    min-width: 1.7rem;
    text-align: center;
    font-size: .82rem;
    font-weight: 700;
    font-family: var(--font-mono);
  }
  .tool-icon { width: .95rem; height: .95rem; flex: none; }
  .toolbar button {
    min-height: 1.9rem;
    padding: .18rem .5rem;
    font-size: .8rem;
    display: inline-flex;
    align-items: center;
    gap: .28rem;
  }
  .toolbar button.icon { padding: .18rem .46rem; font-size: .95rem; }
  .toolbar button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .toolbar button.danger[aria-pressed="true"] { background: var(--danger); color: var(--on-accent); border-color: var(--danger); }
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
    padding: .18rem .6rem;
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
