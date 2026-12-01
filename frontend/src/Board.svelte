<script lang="ts">
  import { tick } from 'svelte'
  import { imageURL } from './types'
  import type { Board, BoardToken, Point } from './types'

  let { board, isMaster, onmove }: {
    board: Board
    isMaster: boolean
    onmove: (id: string, point: Point) => Promise<boolean>
  } = $props()

  let canvas: HTMLDivElement
  let viewport: HTMLDivElement
  const minZoom = 50
  const maxZoom = 250
  const zoomStep = 25
  let zoom = $state(100)
  let pan = $state<{ pointer: number; x: number; y: number; left: number; top: number }>()
  let drag = $state<{ id: string; pointer: number; offset: Point; point: Point }>()
  let preview = $state<{ id: string; point: Point }>()

  async function changeZoom(nextZoom: number) {
    if (drag || pan || nextZoom === zoom) return
    const before = canvas.getBoundingClientRect()
    const view = viewport.getBoundingClientRect()
    const centerX = (view.left + viewport.clientWidth / 2 - before.left) / before.width
    const centerY = (view.top + viewport.clientHeight / 2 - before.top) / before.height
    zoom = nextZoom
    await tick()
    const after = canvas.getBoundingClientRect()
    viewport.scrollBy(
      after.left + after.width * centerX - view.left - viewport.clientWidth / 2,
      after.top + after.height * centerY - view.top - viewport.clientHeight / 2,
    )
  }

  function startPan(event: PointerEvent) {
    if (event.target !== canvas || event.button !== 0 || event.pointerType === 'touch' || pan || drag) return
    if (viewport.scrollWidth <= viewport.clientWidth && viewport.scrollHeight <= viewport.clientHeight) return
    pan = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    }
    viewport.setPointerCapture(event.pointerId)
  }

  function movePan(event: PointerEvent) {
    if (pan?.pointer !== event.pointerId) return
    viewport.scrollTo(pan.left + pan.x - event.clientX, pan.top + pan.y - event.clientY)
  }

  function endPan(event: PointerEvent) {
    if (pan?.pointer === event.pointerId) pan = undefined
  }

  function relativePoint(event: PointerEvent): Point {
    const rectangle = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rectangle.left) / rectangle.width) * 100,
      y: ((event.clientY - rectangle.top) / rectangle.height) * 100,
    }
  }

  function start(event: PointerEvent, token: BoardToken) {
    if (event.button !== 0 || pan || drag || preview || (token.locked && !isMaster)) return
    const button = event.currentTarget as HTMLButtonElement
    const point = relativePoint(event)
    drag = {
      id: token.id,
      pointer: event.pointerId,
      offset: { x: point.x - token.x, y: point.y - token.y },
      point: { x: token.x, y: token.y },
    }
    button.setPointerCapture(event.pointerId)
  }

  function update(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return
    const point = relativePoint(event)
    drag.point = { x: clamp(point.x - drag.offset.x), y: clamp(point.y - drag.offset.y) }
  }

  function release(event: PointerEvent, token: BoardToken) {
    if (!drag || drag.pointer !== event.pointerId) return
    update(event)
    const point = drag.point
    drag = undefined
    if (point.x !== token.x || point.y !== token.y) void commit(token.id, point)
  }

  async function commit(id: string, point: Point) {
    preview = { id, point }
    try {
      await onmove(id, point)
    } finally {
      preview = undefined
    }
  }

  function cancel(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined
  }

  function keyboard(event: KeyboardEvent, token: BoardToken) {
    if (drag || preview || (token.locked && !isMaster)) return
    const step = 2
    const keys: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step },
    }
    const delta = keys[event.key]
    if (!delta) return
    event.preventDefault()
    void commit(token.id, { x: clamp(token.x + delta.x), y: clamp(token.y + delta.y) })
  }

  function clamp(value: number): number {
    return Math.min(100, Math.max(0, value))
  }
</script>

<section class="panel">
  <div class="section-title">
    <h2>Tabuleiro</h2>
    <span class="muted" id="board-help">Arraste o fundo para navegar. Use o mouse ou as setas do teclado para mover tokens livres.</span>
    <div class="zoom-controls" role="group" aria-label="Zoom do tabuleiro">
      <button type="button" class="secondary" aria-label="Diminuir zoom" disabled={zoom === minZoom || Boolean(drag || pan)}
        onclick={() => changeZoom(zoom - zoomStep)}>−</button>
      <button type="button" class="secondary zoom-level" aria-label={`Redefinir zoom para 100%. Atual: ${zoom}%`}
        title="Voltar a 100%" disabled={Boolean(drag || pan)} onclick={() => changeZoom(100)}>{zoom}%</button>
      <button type="button" class="secondary" aria-label="Aumentar zoom" disabled={zoom === maxZoom || Boolean(drag || pan)}
        onclick={() => changeZoom(zoom + zoomStep)}>+</button>
    </div>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need focus to scroll the zoomed board) -->
  <div class="board-scroll" class:panning={Boolean(pan)} role="region" aria-label="Área do tabuleiro" tabindex="0" bind:this={viewport}
    onpointerdown={startPan} onpointermove={movePan} onpointerup={endPan}
    onpointercancel={endPan} onlostpointercapture={endPan}>
      <div class="board" class:no-map={!board.background} class:zoomed={zoom > 100}
        style:--board-zoom={zoom / 100} bind:this={canvas}>
        {#if board.background}
          <img class="map" src={imageURL(board.background)} alt="Mapa do tabuleiro" draggable="false" />
        {:else if board.tokens.length === 0}
          <p class="empty-map">O mestre ainda não colocou um mapa.</p>
        {/if}
        {#each board.tokens as token (token.id)}
          {@const point = drag?.id === token.id ? drag.point : preview?.id === token.id ? preview.point : token}
          <button type="button" class="token" class:locked={token.locked} class:dragging={drag?.id === token.id}
            style:left={`${point.x}%`} style:top={`${point.y}%`}
            style:--token-size={`calc(2.8rem * ${token.sizePercent / 100})`}
            aria-label={token.name} aria-describedby="board-help" title={token.locked ? `${token.name} (bloqueado)` : token.name}
            disabled={token.locked && !isMaster}
            onpointerdown={(event) => start(event, token)}
            onpointermove={update}
            onpointerup={(event) => release(event, token)}
            onpointercancel={cancel}
            onlostpointercapture={cancel}
            onkeydown={(event) => keyboard(event, token)}>
            <img src={imageURL(token.mediaId)} alt="" draggable="false" />
            {#if token.locked}
              <svg class="lock" width="16" height="16" viewBox="0 0 16 16" fill="none"
                stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" rx="1" />
                <path d="M5 7V5a3 3 0 0 1 6 0v2" />
              </svg>
            {/if}
          </button>
        {/each}
      </div>
  </div>
</section>

<style>
  .zoom-controls { display: flex; align-items: center; gap: .25rem; }
  .zoom-controls button { min-width: 2.2rem; }
  .zoom-controls .zoom-level { min-width: 4.15rem; }
  .board-scroll { overflow: auto; max-height: 76vh; border-radius: .55em; border: 1px solid var(--line); }
  .board {
    position: relative;
    overflow: hidden;
    width: calc(100% * var(--board-zoom));
    margin-inline: auto;
    background: var(--control);
  }
  .board.zoomed { cursor: grab; }
  .board-scroll.panning, .board-scroll.panning .board { cursor: grabbing; }
  .no-map {
    aspect-ratio: 16 / 9;
    min-height: calc(12rem * var(--board-zoom));
    background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px);
    background-size: calc(2rem * var(--board-zoom)) calc(2rem * var(--board-zoom));
  }
  .map { width: 100%; display: block; pointer-events: none; user-select: none; }
  .empty-map { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: var(--muted); pointer-events: none; }
  button.token {
    position: absolute;
    transform: translate(-50%, -50%);
    width: calc(var(--token-size) * var(--board-zoom));
    height: calc(var(--token-size) * var(--board-zoom));
    min-height: 0;
    padding: 0;
    border-radius: 50%;
    border: 2px solid var(--accent);
    box-shadow: 0 2px 7px var(--shadow);
    background: var(--surface);
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  button.token img { width: 100%; height: 100%; display: block; object-fit: cover; border-radius: inherit; pointer-events: none; }
  button.token.locked { border-color: var(--danger); }
  button.token:disabled { cursor: not-allowed; opacity: 1; }
  button.token.dragging { z-index: 1; cursor: grabbing; }
  .lock { position: absolute; right: -.35rem; top: -.4rem; color: var(--danger); background: var(--surface); border-radius: .25rem; }
</style>
