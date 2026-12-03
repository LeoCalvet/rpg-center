<script lang="ts">
  import { onMount } from 'svelte'
  import { boardLaser } from './board-laser.svelte'
  import { imageURL } from './types'
  import type { Board, BoardToken, Point } from './types'

  let { board, margin, marker, isMaster, name, onmove }: {
    board: Board
    margin: number
    marker: string
    isMaster: boolean
    name: string
    onmove: (id: string, point: Point) => Promise<boolean>
  } = $props()

  let stage: HTMLDivElement
  let viewport: HTMLDivElement
  let viewWidth = $state(0)
  let viewHeight = $state(0)
  let mapSize = $state<{ id: string; ratio: number }>()
  const ratio = $derived(mapSize?.id === board.background ? mapSize.ratio : 16 / 9)
  const minZoom = 50
  const maxZoom = 250
  const zoomStep = 25
  let zoom = $state(100)
  const zoomLabel = $derived(Math.round(zoom))
  let center = $state<Point>({ x: 50, y: 50 })
  const scale = $derived(zoom / 100)
  const width = $derived(Math.max(1, Math.min(viewWidth * .86, viewHeight * .86 * ratio)) * scale)
  const height = $derived(width / ratio)
  let pan = $state<{ pointer: number; x: number; y: number; center: Point }>()
  let drag = $state<{ id: string; pointer: number; offset: Point; point: Point }>()
  let preview = $state<{ id: string; point: Point }>()
  let space = $state(false)
  let pinchStart = 100
  let laserMode = $state(false)
  let laserPointer: number | undefined
  const laser = boardLaser(() => marker)

  $effect(() => {
    if (!drag) return
    const token = board.tokens.find(token => token.id === drag?.id)
    if (!token || !canMove(token)) drag = undefined
  })

  onMount(laser.connect)
  onMount(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, passive: false }
    viewport.addEventListener('wheel', wheel, options)
    viewport.addEventListener('gesturestart', startPinch, options)
    viewport.addEventListener('gesturechange', changePinch, options)
    return () => controller.abort()
  })

  function setCenter(x: number, y: number) {
    center = { x: clamp(x), y: clamp(y) }
  }

  function changeZoom(requested: number, anchorX = 0, anchorY = 0) {
    const next = Math.min(maxZoom, Math.max(minZoom, requested))
    if (drag || pan || laserPointer !== undefined || next === zoom) return
    const shift = 100 * (1 - zoom / next)
    setCenter(center.x + anchorX / width * shift, center.y + anchorY / height * shift)
    zoom = next
  }

  function resetView() {
    zoom = 100
    setCenter(50, 50)
  }

  function zoomAt(requested: number, clientX: number, clientY: number) {
    const rectangle = viewport.getBoundingClientRect()
    changeZoom(requested, clientX - rectangle.left - viewWidth / 2, clientY - rectangle.top - viewHeight / 2)
  }

  // Safari exposes trackpad pinch through gesture events instead of Ctrl + wheel.
  function startPinch(event: Event) {
    event.preventDefault()
    pinchStart = zoom
  }

  function changePinch(event: Event) {
    event.preventDefault()
    const gesture = event as MouseEvent & { scale: number }
    zoomAt(pinchStart * gesture.scale, gesture.clientX, gesture.clientY)
  }

  function wheel(event: WheelEvent) {
    event.preventDefault()
    if (drag || pan || laserPointer !== undefined) return
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewHeight : 1
    if (event.ctrlKey || event.metaKey) {
      const delta = Math.max(-120, Math.min(120, event.deltaY * unit))
      zoomAt(zoom * Math.exp(-delta / 300), event.clientX, event.clientY)
    } else if (event.shiftKey) {
      setCenter(center.x + (event.deltaX || event.deltaY) * unit / width * 100, center.y)
    } else {
      setCenter(center.x + event.deltaX * unit / width * 100, center.y + event.deltaY * unit / height * 100)
    }
  }

  function startViewport(event: PointerEvent) {
    if (pan || drag || laserPointer !== undefined || (event.button !== 0 && event.button !== 1)) return
    const draggingView = event.button === 1 || space
    if (!draggingView && !laserMode && (event.target as Element).closest('.token')) return
    event.preventDefault()
    viewport.focus({ preventScroll: true })
    if (!draggingView && laserMode) {
      if (laser.color === undefined) return
      laserPointer = event.pointerId
      laser.start(laserPoint(event))
    } else {
      pan = { pointer: event.pointerId, x: event.clientX, y: event.clientY, center }
    }
    viewport.setPointerCapture(event.pointerId)
  }

  function moveViewport(event: PointerEvent) {
    if (pan?.pointer === event.pointerId) {
      setCenter(pan.center.x + (pan.x - event.clientX) / width * 100, pan.center.y + (pan.y - event.clientY) / height * 100)
    }
    if (laserPointer === event.pointerId) laser.append(laserPoint(event))
  }

  function endViewport(event: PointerEvent) {
    cancel(event)
    if (pan?.pointer === event.pointerId) pan = undefined
    if (laserPointer === event.pointerId) {
      laserPointer = undefined
      if (event.type === 'pointerup') {
        laser.append(laserPoint(event))
        laser.end(`${name} (você)`)
      } else {
        laser.end()
      }
    }
  }

  function viewKey(event: KeyboardEvent) {
    if (event.target !== viewport) return
    if (event.key === ' ') {
      event.preventDefault()
      space = event.type === 'keydown'
    }
    if (event.key === 'Escape' && laserPointer !== undefined) {
      laserPointer = undefined
      laser.end()
    }
    if (event.type === 'keydown' && !drag && !pan && laserPointer === undefined) {
      const delta = arrowDelta(event.key)
      if (!delta) return
      event.preventDefault()
      const pixels = 48
      setCenter(center.x + delta.x * pixels / width * 100, center.y + delta.y * pixels / height * 100)
    }
  }

  function relativePoint(event: PointerEvent): Point {
    const rectangle = stage.getBoundingClientRect()
    return {
      x: (event.clientX - rectangle.left) / rectangle.width * 100,
      y: (event.clientY - rectangle.top) / rectangle.height * 100,
    }
  }

  function laserPoint(event: PointerEvent): Point {
    const { x, y } = relativePoint(event)
    return { x: Math.round(clamp(x) * 100) / 100, y: Math.round(clamp(y) * 100) / 100 }
  }

  function canMove(token: BoardToken) {
    return isMaster || (!token.locked && !board.playerMovementBlocked)
  }

  function start(event: PointerEvent, token: BoardToken) {
    if (event.button !== 0 || space || laserMode || pan || drag || preview || !canMove(token)) return
    event.stopPropagation()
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
    if (canMove(token) && (point.x !== token.x || point.y !== token.y)) void commit(token.id, point)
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
    if (drag || preview || !canMove(token)) return
    const delta = arrowDelta(event.key)
    if (!delta) return
    event.preventDefault()
    void commit(token.id, { x: clamp(token.x + delta.x * 2), y: clamp(token.y + delta.y * 2) })
  }

  function revealToken(event: FocusEvent, token: BoardToken) {
    if (drag || pan || laserPointer !== undefined) return
    const element = event.currentTarget as HTMLButtonElement
    if (!element.matches(':focus-visible')) return
    const button = element.getBoundingClientRect()
    const area = viewport.getBoundingClientRect()
    if (button.left < area.left || button.right > area.right || button.top < area.top || button.bottom > area.bottom) {
      setCenter(token.x, token.y)
    }
  }

  function arrowDelta(key: string) {
    const keys: Record<string, Point> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    }
    return keys[key]
  }

  function clamp(value: number): number {
    return Math.min(100 + margin, Math.max(-margin, value))
  }
</script>

<section class="tabletop" aria-label="Tabuleiro">
  <div class="board-tools" role="group" aria-label="Ferramentas do tabuleiro">
    <button type="button" class="secondary" aria-pressed={!laserMode} onclick={() => { laserMode = false }}>Mover</button>
    <button type="button" class="secondary laser-tool" aria-pressed={laserMode} disabled={laser.color === undefined}
      style:--laser={`var(--laser-${laser.color})`} onclick={() => { laserMode = true }}>
      <span aria-hidden="true"></span> Laser
    </button>
  </div>
  <div class="zoom-controls" role="group" aria-label="Zoom do tabuleiro">
    <button type="button" class="secondary" aria-label="Diminuir zoom" disabled={zoom === minZoom}
      onclick={() => changeZoom(zoom - zoomStep)}>−</button>
    <button type="button" class="secondary zoom-level" aria-label={`Centralizar tabuleiro e redefinir zoom. Atual: ${zoomLabel}%`}
      title="Centralizar e voltar a 100%" onclick={resetView}>{zoomLabel}%</button>
    <button type="button" class="secondary" aria-label="Aumentar zoom" disabled={zoom === maxZoom}
      onclick={() => changeZoom(zoom + zoomStep)}>+</button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (the board needs a focus target for navigation shortcuts) -->
  <div class="board-viewport" class:panning={Boolean(pan) || space} class:laser-mode={laserMode}
    role="region" aria-label="Área do tabuleiro" tabindex="0" bind:this={viewport}
    bind:clientWidth={viewWidth} bind:clientHeight={viewHeight}
    onkeydown={viewKey} onkeyup={viewKey} onblur={() => { space = false }}
    onpointerdown={startViewport} onpointermove={moveViewport} onpointerup={endViewport}
    onpointercancel={endViewport} onlostpointercapture={endViewport}>
    <div class="board-stage" bind:this={stage} style:width={`${width}px`} style:height={`${height}px`}
      style:left={`${viewWidth / 2 - width * center.x / 100}px`} style:top={`${viewHeight / 2 - height * center.y / 100}px`}
      style:--board-zoom={scale}>
      <div class="board-margin" style:inset={`${-margin}%`}></div>
      {#if board.background}
        {#key board.background}
          <img class="map" src={imageURL(board.background)} alt="Mapa do tabuleiro" draggable="false"
            onload={(event) => {
              const image = event.currentTarget as HTMLImageElement
              mapSize = { id: board.background, ratio: image.naturalWidth / image.naturalHeight }
            }} />
        {/key}
      {:else}
        <div class="map no-map">
          {#if board.tokens.length === 0}<p class="empty-map">Nenhum mapa na mesa.</p>{/if}
        </div>
      {/if}
      {#each board.tokens as token (token.id)}
        {@const point = drag?.id === token.id ? drag.point : preview?.id === token.id ? preview.point : token}
        <button type="button" class="token" class:locked={isMaster && token.locked} class:dragging={drag?.id === token.id}
          style:left={`${point.x}%`} style:top={`${point.y}%`}
          style:--token-size={`calc(2.8rem * ${token.sizePercent / 100})`}
          aria-label={token.name} title={isMaster && token.locked ? `${token.name} (bloqueado)` : token.name}
          onpointerdown={(event) => start(event, token)} onpointermove={update} onpointerup={(event) => release(event, token)}
          onpointercancel={cancel} onlostpointercapture={cancel} onkeydown={(event) => keyboard(event, token)}
          onfocus={(event) => revealToken(event, token)}>
          <img src={imageURL(token.mediaId)} alt="" draggable="false" />
          {#if isMaster && token.locked}
            <svg class="lock" width="16" height="16" viewBox="0 0 16 16" fill="none"
              stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="3" y="7" width="10" height="7" rx="1" />
              <path d="M5 7V5a3 3 0 0 1 6 0v2" />
            </svg>
          {/if}
        </button>
      {/each}
      <div class="laser-overlay" aria-hidden="true">
        {#each laser.fading as [id, stroke] (id)}
          <div class="laser-fade" onanimationend={() => laser.fading.delete(id)}>
            {@render trail(stroke.points, stroke.color, stroke.name)}
          </div>
        {/each}
        {#each laser.strokes.values() as stroke (stroke.id)}
          {@render trail(stroke.points ?? [], stroke.color, stroke.name)}
        {/each}
        {#if laser.color !== undefined}
          {@render trail(laser.points, laser.color, `${name} (você)`)}
        {/if}
      </div>
    </div>
  </div>
</section>

{#snippet trail(points: Point[], color: number, author: string)}
  {@const tip = points.at(-1)}
  {#if tip}
    {@const path = [...points, tip].map(point => `${point.x},${point.y}`).join(' ')}
    <svg class="laser-trail" viewBox="0 0 100 100" preserveAspectRatio="none" style:--laser={`var(--laser-${color})`}>
      <polyline class="laser-outline" points={path} vector-effect="non-scaling-stroke" />
      <polyline points={path} vector-effect="non-scaling-stroke" />
    </svg>
    <span class="laser-author" style:left={`${tip.x}%`} style:top={`${tip.y}%`}
      style:--laser={`var(--laser-${color})`}>{author}</span>
  {/if}
{/snippet}

<style>
  .tabletop, .board-viewport { position: absolute; inset: 0; }
  .board-viewport { overflow: clip; touch-action: none; user-select: none; cursor: grab; }
  .board-viewport:focus-visible { outline-offset: -2px; }
  .board-viewport.laser-mode, .laser-mode button.token { cursor: crosshair; }
  .board-viewport.panning, .panning button.token { cursor: grabbing; }
  .board-tools, .zoom-controls {
    position: absolute; z-index: 1; display: flex; align-items: center; gap: .25rem;
    padding: .25rem; background: var(--surface); border: 1px solid var(--line); border-radius: .65rem;
    box-shadow: 0 2px 7px var(--shadow);
  }
  .board-tools { top: 1rem; left: 50%; transform: translateX(-50%); }
  .board-tools button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); }
  .laser-tool { display: inline-flex; align-items: center; gap: .4rem; }
  .laser-tool span { background: var(--laser); border: 1px solid var(--laser-outline); width: .75rem; height: .75rem; border-radius: 50%; }
  .zoom-controls { bottom: 1rem; left: 1rem; }
  .zoom-controls button { min-width: 2.2rem; }
  .zoom-controls .zoom-level { min-width: 4.15rem; }
  .board-stage { position: absolute; isolation: isolate; }
  .board-margin { position: absolute; border: 1px dashed var(--line); background: var(--surface); pointer-events: none; }
  .map { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; box-shadow: 0 2px 12px var(--shadow); }
  .no-map {
    background-color: var(--control);
    background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px);
    background-size: calc(2rem * var(--board-zoom)) calc(2rem * var(--board-zoom));
  }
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
  button.token.dragging { z-index: 1; cursor: grabbing; }
  .lock { position: absolute; right: -.35rem; top: -.4rem; color: var(--danger); background: var(--surface); border-radius: .25rem; }
  .laser-overlay, .laser-trail, .laser-fade { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .laser-overlay { z-index: 2; }
  .laser-fade { animation: laser-fade 2s linear both; }
  @keyframes laser-fade { from { opacity: 1; } to { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .laser-fade { animation-timing-function: step-end; }
  }
  .laser-trail polyline { fill: none; stroke: var(--laser); stroke-width: 4; stroke-linecap: round; stroke-linejoin: round; }
  .laser-trail .laser-outline { stroke: var(--laser-outline); stroke-width: 6; }
  .laser-author {
    position: absolute; transform: translate(.5rem, -.7rem); padding: .12rem .35rem; white-space: nowrap;
    border-radius: .25rem; border: 1px solid var(--laser); color: var(--laser-label-text); background: var(--laser-outline);
    font-size: .75rem;
  }
</style>
