<script lang="ts">
  import { board3DRotationStep } from './board3d-blocks'
  import { rotationRingAngle } from './board3d-rotation-gizmo'
  import type { Board3DAxis, RotationGizmo, RotationRing } from './board3d-rotation-gizmo'

  let { gizmo, onAxis, onTurn, onFinish }: {
    gizmo: RotationGizmo
    onAxis: (axis: Board3DAxis) => void
    onTurn: (steps: number) => void
    onFinish: (confirm: boolean) => void
  } = $props()
  let svg: SVGSVGElement
  let drag: {
    pointer: number
    ring: RotationRing
    lastAngle: number
    traveled: number
    steps: number
  } | undefined

  function angleAt(event: PointerEvent, ring: RotationRing) {
    const bounds = svg.getBoundingClientRect()
    return rotationRingAngle(ring, event.clientX - bounds.left - gizmo.x, event.clientY - bounds.top - gizmo.y)
  }

  function start(event: PointerEvent & { currentTarget: SVGGElement }, ring: RotationRing) {
    if (event.button !== 0 || drag) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    onAxis(ring.axis)
    drag = { pointer: event.pointerId, ring, lastAngle: angleAt(event, ring), traveled: 0, steps: 0 }
  }

  function move(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return
    const angle = angleAt(event, drag.ring)
    const delta = angle - drag.lastAngle
    drag.lastAngle = angle
    drag.traveled += Math.atan2(Math.sin(delta), Math.cos(delta))
    const steps = Math.round(drag.traveled / board3DRotationStep)
    if (steps !== drag.steps) {
      // The grabbed ring owns this drag even if an axis shortcut was pressed in the meantime.
      onAxis(drag.ring.axis)
      onTurn(steps - drag.steps)
      drag.steps = steps
    }
  }

  function end(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined
  }
</script>

<svg class="rings" bind:this={svg} aria-label="Controle de rotação">
  <g transform={`translate(${gizmo.x} ${gizmo.y})`}>
    {#each gizmo.rings as ring (ring.axis)}
      <g
        class={`ring ${ring.axis}`}
        class:active={ring.axis === gizmo.axis}
        transform={`rotate(${ring.tilt * 180 / Math.PI})`}
        role="button"
        tabindex="-1"
        aria-label={`Eixo ${ring.axis.toUpperCase()}`}
        aria-pressed={ring.axis === gizmo.axis}
        onpointerdown={(event) => start(event, ring)}
        onpointermove={move}
        onpointerup={end}
        onlostpointercapture={end}
      >
        <ellipse class="halo" rx={ring.radius} ry={ring.thickness} />
        <ellipse class="arc" rx={ring.radius} ry={ring.thickness} />
        <path class="arrow" d={`M ${ring.radius} ${9 * ring.direction} l -6 ${-12 * ring.direction} h 12 Z`} />
        <ellipse class="hit" rx={ring.radius} ry={ring.thickness} />
      </g>
    {/each}
  </g>
</svg>

<div class="actions" style:left={`${gizmo.x}px`} style:top={`${gizmo.y + gizmo.rings[2].radius + 12}px`}>
  <button type="button" class="secondary" aria-label="Girar menos 90 graus" title="Girar -90°" onclick={() => onTurn(-2)}>↺</button>
  <button type="button" class="secondary" aria-label="Girar mais 90 graus" title="Girar +90°" onclick={() => onTurn(2)}>↻</button>
  <button type="button" aria-label="Confirmar rotação" title="Confirmar rotação (Enter)" onclick={() => onFinish(true)}>✓</button>
  <button type="button" class="secondary" aria-label="Cancelar rotação" title="Cancelar rotação (Esc)" onclick={() => onFinish(false)}>×</button>
</div>

<style>
  .rings { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 1; pointer-events: none; }
  .ring { opacity: .7; cursor: grab; touch-action: none; }
  .ring:hover, .ring.active { opacity: 1; }
  .ring:active { cursor: grabbing; }
  .x { color: var(--board3d-axis-x); }
  .y { color: var(--board3d-axis-y); }
  .z { color: var(--board3d-axis-z); }
  ellipse { fill: none; }
  .halo { stroke: var(--background); stroke-width: 6; opacity: .8; }
  .arc { stroke: currentColor; stroke-width: 2.5; }
  .active .halo { stroke-width: 8; }
  .active .arc { stroke-width: 4.5; }
  .arrow { fill: currentColor; stroke: var(--background); stroke-width: 1.5; pointer-events: all; }
  .hit { stroke: transparent; stroke-width: 16; pointer-events: stroke; }
  .actions { position: absolute; z-index: 1; display: flex; gap: .35rem; transform: translateX(-50%); }
  .actions button { width: 2.2rem; padding: 0; font-size: 1.25rem; line-height: 1; }
</style>
