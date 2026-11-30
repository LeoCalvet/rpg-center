<script lang="ts">
  import { imageURL } from './types'
  import type { Board, BoardToken, Point } from './types'

  let { board, isMaster, onmove }: {
    board: Board
    isMaster: boolean
    onmove: (id: string, point: Point) => Promise<boolean>
  } = $props()

  let canvas: HTMLDivElement
  let drag = $state<{ id: string; pointer: number; offset: Point; point: Point }>()
  let preview = $state<{ id: string; point: Point }>()

  function relativePoint(event: PointerEvent): Point {
    const rectangle = canvas.getBoundingClientRect()
    return {
      x: ((event.clientX - rectangle.left) / rectangle.width) * 100,
      y: ((event.clientY - rectangle.top) / rectangle.height) * 100,
    }
  }

  function start(event: PointerEvent, token: BoardToken) {
    if (event.button !== 0 || drag || preview || (token.locked && !isMaster)) return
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
    <span class="muted" id="board-help">Arraste os tokens livres ou use as setas do teclado.</span>
  </div>
  <div class="board-scroll">
    <div class="board" class:no-map={!board.background} bind:this={canvas}>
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
  .board-scroll { overflow: auto; max-height: 76vh; border-radius: .55em; border: 1px solid var(--line); }
  .board { position: relative; overflow: hidden; background: var(--control); }
  .no-map {
    aspect-ratio: 16 / 9;
    min-height: 12rem;
    background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px);
    background-size: 2rem 2rem;
  }
  .map { width: 100%; display: block; pointer-events: none; user-select: none; }
  .empty-map { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: var(--muted); pointer-events: none; }
  button.token {
    position: absolute;
    transform: translate(-50%, -50%);
    width: var(--token-size);
    height: var(--token-size);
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
