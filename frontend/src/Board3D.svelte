<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DLibrary from './Board3DLibrary.svelte'
  import type { Board3D, Board3DEdit, Board3DRotation } from './board3d-blocks'
  import type { Board3DScene } from './board3d-scene'

  let { menuOpen, marker }: { menuOpen: boolean; marker: string | null } = $props()
  let viewport: HTMLDivElement
  let scene = $state.raw<Board3DScene>()
  let captured = $state(false)
  let libraryOpen = $state(false)
  let selected = $state('')
  let saving = $state(false)
  let error = $state('')
  let graphicsStatus = $state('')
  let rotationAxis = $state<keyof Board3DRotation | null>(null)
  const rotationAxes = { x: 'X (plano YZ)', y: 'Y (plano XZ)', z: 'Z (plano XY)' }

  onMount(() => {
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    const activeMarker = marker

    async function save(edit: Board3DEdit) {
      if (saving || signal.aborted) return
      saving = true
      error = ''
      try {
        const placed = edit.action === 'add' && selected ? { ...edit, modelId: selected } : edit
        const response = await sendJSON('/mesa-3d', placed, 'POST', activeMarker)
        const board: Board3D = await response.json()
        if (!signal.aborted) scene?.setCells(board.cells)
      } catch (cause) {
        if (!signal.aborted) error = errorText(cause)
      } finally {
        if (!signal.aborted) saving = false
      }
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
      try {
        const { createBoard3DScene } = await import('./board3d-scene')
        if (!signal.aborted) {
          scene = createBoard3DScene(viewport, board, activeMarker, {
            canCapture: () => !menuOpen,
            canEdit: () => !saving,
            onEdit: save,
            onCapture: (locked) => {
              captured = locked
              if (locked) libraryOpen = false
            },
            onError: (message) => { error = message },
            onRotation: (axis) => { rotationAxis = axis },
            onGraphicsStatus: (message) => { graphicsStatus = message },
          })
        }
      } catch {
        if (!signal.aborted) error = 'Não foi possível abrir o editor 3D. Verifique se o navegador oferece WebGL 2.'
      }
    }
    void setup()
    return () => {
      lifecycle.abort()
      scene?.dispose()
    }
  })

  $effect(() => {
    if (menuOpen) scene?.pause()
  })

</script>

<section class="editor" aria-label="Mesa 3D">
  <div class="viewport" bind:this={viewport}>
    {#if captured}<span class="reticle" aria-hidden="true"></span>{/if}
  </div>
  {#if scene}
    <details class="library" bind:open={libraryOpen} hidden={captured}>
      <summary>Biblioteca 3D</summary>
      <Board3DLibrary {marker} {selected} onselect={id => { selected = id }} />
    </details>
  {/if}
  {#if graphicsStatus || error}<p class="banner notice" role="alert">{graphicsStatus || error}</p>{/if}
  {#if saving || (!scene && !error)}
    <p class="banner notice" role="status">{saving ? 'Salvando…' : 'Carregando…'}</p>
  {/if}
  {#if rotationAxis}
    <p class="banner rotation" role="status">
      Eixo {rotationAxes[rotationAxis]}. Escolha X, Y ou Z e mova o mouse para os lados ou use ← / →.
      Clique esquerdo confirma; direito cancela.
    </p>
  {/if}
</section>

<style>
  .editor { position: relative; display: flex; flex: 1; flex-direction: column; min-height: 0; }
  .library {
    position: absolute;
    inset: .65rem auto auto .65rem;
    z-index: 2;
    max-height: calc(100% - 1.3rem);
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: .5rem;
  }
  .library[open] { width: min(20rem, calc(100% - 1.3rem)); }
  .library > summary { padding: .5rem .75rem; cursor: pointer; font-weight: 650; }
  .notice { position: absolute; z-index: 2; inset: auto .65rem .65rem auto; margin: 0; pointer-events: none; }
  .rotation { position: absolute; z-index: 2; inset: .65rem .65rem auto auto; margin: 0; pointer-events: none; }
  .viewport {
    position: relative;
    flex: 1;
    min-height: 16rem;
    background: var(--board3d-background);
    border: 1px solid var(--line);
    border-radius: .55rem;
  }
  .reticle {
    position: absolute;
    z-index: 1;
    inset: 50% auto auto 50%;
    pointer-events: none;
  }
  .reticle::before, .reticle::after {
    content: '';
    position: absolute;
    transform: translate(-50%, -50%);
    background: var(--text);
    box-shadow: 0 0 2px 1px var(--background);
  }
  .reticle::before { width: 15px; height: 2px; }
  .reticle::after { width: 2px; height: 15px; }
</style>
