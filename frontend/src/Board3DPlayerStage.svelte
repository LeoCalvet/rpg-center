<script lang="ts">
  import { onMount } from 'svelte'
  import type { System } from './types'

  let {
    blocked = false,
    theme = 'light',
    accent = 'blue',
    system = 'generico',
  }: {
    blocked?: boolean
    theme?: 'light' | 'dark'
    accent?: string
    system?: System
  } = $props()

  let viewport: HTMLDivElement
  let refresh: (() => void) | undefined
  let ready = $state(false)

  onMount(() => {
    let disposed = false
    let cleanup: (() => void) | undefined

    async function setup() {
      try {
        const [{ GridHelper, MathUtils, PerspectiveCamera, Scene, Vector3, WebGLRenderer }, { board3DFlightStep }] = await Promise.all([
          import('three'),
          import('./board3d-scene'),
        ])
        if (disposed) return

        const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
        const canvas = renderer.domElement
        canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; touch-action:none;'
        canvas.tabIndex = 0
        canvas.setAttribute('aria-label', 'Mesa 3D do jogador')
        viewport.append(canvas)

        const scene = new Scene()
        const camera = new PerspectiveCamera(50, 1, 0.08, 220)
        camera.rotation.order = 'YXZ'
        let yaw = 0
        let pitch = 0

        function resetView() {
          camera.position.set(-10, 9.5, 11)
          camera.lookAt(0, 0, 0)
          yaw = camera.rotation.y
          pitch = MathUtils.clamp(camera.rotation.x, -Math.PI * 0.48, Math.PI * 0.48)
          camera.rotation.set(pitch, yaw, 0, 'YXZ')
        }

        // ponytail: palco 3D do jogador renderiza só a grade com câmera própria; não exibe blocos do mestre; reavaliar ao sincronizar o cenário 3D para jogadores.
        function paletteColor(name: string, fallback: string) {
          if (!getComputedStyle(viewport).getPropertyValue(`--${name}`).trim()) return fallback
          canvas.style.color = `var(--${name})`
          return getComputedStyle(canvas).color || fallback
        }

        let grid: InstanceType<typeof GridHelper> | undefined
        function buildGrid() {
          if (grid) {
            scene.remove(grid)
            grid.geometry.dispose()
            ;(Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(mat => mat.dispose())
          }
          const major = paletteColor('board3d-grid-major', '#475569')
          const minor = paletteColor('board3d-grid', '#2b3446')
          grid = new GridHelper(32, 32, major, minor)
          scene.add(grid)
          requestRender()
        }

        const events = new AbortController()
        const opts = { signal: events.signal }
        const pressed = new Set<string>()
        const rightVec = new Vector3()
        const forwardVec = new Vector3()
        const upVec = new Vector3()
        const lookVec = new Vector3()
        let drag: { mode: 'look' | 'pan'; id: number; x: number; y: number } | undefined
        let frame = 0
        let lastFrame: number | undefined
        let needsRender = true

        function scheduleFrame() {
          if (!frame && !disposed && !document.hidden) frame = requestAnimationFrame(animate)
        }
        function requestRender() {
          needsRender = true
          scheduleFrame()
        }

        function animate(now: number) {
          frame = 0
          const elapsed = Math.min((now - (lastFrame ?? now)) / 1000, 0.05)
          const step = !blocked ? board3DFlightStep(pressed, 1) : undefined
          lastFrame = step ? now : undefined
          if (step) {
            camera.updateMatrix()
            rightVec.setFromMatrixColumn(camera.matrix, 0)
            camera.getWorldDirection(forwardVec)
            forwardVec.y = 0
            if (forwardVec.lengthSq() > 1e-6) forwardVec.normalize()
            else forwardVec.crossVectors(camera.up, rightVec).normalize()
            camera.position.addScaledVector(forwardVec, step.forward * elapsed)
            camera.position.addScaledVector(rightVec, step.right * elapsed)
            camera.position.y += step.up * elapsed
            needsRender = true
            scheduleFrame()
          }
          if (!needsRender) return
          needsRender = false
          renderer.render(scene, camera)
        }

        canvas.addEventListener('pointerdown', (event) => {
          if (blocked) return
          if (event.button !== 2 && event.button !== 1) return
          event.preventDefault()
          canvas.focus({ preventScroll: true })
          drag = { mode: event.button === 2 ? 'look' : 'pan', id: event.pointerId, x: event.clientX, y: event.clientY }
          canvas.setPointerCapture?.(event.pointerId)
          canvas.style.cursor = 'grabbing'
        }, opts)

        canvas.addEventListener('pointermove', (event) => {
          if (!drag || drag.id !== event.pointerId) return
          const dx = event.clientX - drag.x
          const dy = event.clientY - drag.y
          drag.x = event.clientX
          drag.y = event.clientY
          if (drag.mode === 'look') {
            yaw -= dx * 0.0048
            pitch = MathUtils.clamp(pitch - dy * 0.0048, -Math.PI * 0.48, Math.PI * 0.48)
            camera.rotation.set(pitch, yaw, 0, 'YXZ')
          } else {
            camera.updateMatrix()
            rightVec.setFromMatrixColumn(camera.matrix, 0)
            upVec.setFromMatrixColumn(camera.matrix, 1)
            camera.position.addScaledVector(rightVec, -dx * 0.018)
            camera.position.addScaledVector(upVec, dy * 0.018)
          }
          requestRender()
        }, opts)

        const stopDrag = (event: PointerEvent) => {
          if (drag?.id === event.pointerId) {
            drag = undefined
            canvas.style.cursor = ''
          }
        }
        canvas.addEventListener('pointerup', stopDrag, opts)
        canvas.addEventListener('lostpointercapture', stopDrag, opts)
        canvas.addEventListener('wheel', (event) => {
          if (blocked) return
          event.preventDefault()
          camera.getWorldDirection(lookVec)
          const step = (event.shiftKey ? 2.4 : 1.15) * Math.max(0.35, Math.min(Math.abs(event.deltaY), 120) / 100)
          camera.position.addScaledVector(lookVec, event.deltaY < 0 ? step : -step)
          requestRender()
        }, { ...opts, passive: false })
        viewport.addEventListener('contextmenu', event => event.preventDefault(), opts)

        window.addEventListener('keydown', (event) => {
          if (blocked || event.metaKey || event.altKey || event.ctrlKey) return
          if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
          if (event.code === 'KeyF' || event.code === 'Home') {
            event.preventDefault()
            resetView()
            requestRender()
            return
          }
          if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyE', 'KeyQ', 'KeyC', 'Space', 'ShiftLeft', 'ShiftRight'].includes(event.code)) return
          if (event.code === 'Space' && event.target instanceof Element && event.target.closest('button, a, summary')) return
          event.preventDefault()
          pressed.add(event.code)
          scheduleFrame()
        }, opts)
        window.addEventListener('keyup', event => pressed.delete(event.code), opts)
        window.addEventListener('blur', () => { pressed.clear(); drag = undefined; canvas.style.cursor = '' }, opts)

        const resize = new ResizeObserver(([entry]) => {
          const { width, height } = entry.contentRect
          if (!width || !height) return
          camera.aspect = width / height
          camera.updateProjectionMatrix()
          renderer.setSize(width, height, false)
          requestRender()
        })
        resize.observe(viewport)
        resetView()
        buildGrid()
        refresh = buildGrid
        ready = true

        cleanup = () => {
          events.abort()
          resize.disconnect()
          cancelAnimationFrame(frame)
          if (grid) {
            grid.geometry.dispose()
            ;(Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(mat => mat.dispose())
          }
          renderer.dispose()
          renderer.forceContextLoss()
          canvas.remove()
        }
      } catch {
        ready = false
      }
    }

    void setup()
    return () => {
      disposed = true
      cleanup?.()
    }
  })

  $effect(() => {
    if (theme && accent && system) refresh?.()
  })
</script>

<section class="player-stage" aria-label="Mesa 3D">
  <div class="viewport" bind:this={viewport}></div>
  <div class="stage-status">
    <p class="pill">
      {#if ready}
        Mesa 3D · Botão direito: olhar · Meio: mover/subir · Roda: aproximar · WASD + E/Q (ou Espaço/C): voar · F: centralizar
      {:else}
        Mesa 3D · Use os controles no topo para abrir Dados, Ficha e Chamada
      {/if}
    </p>
  </div>
</section>

<style>
  .player-stage { position: relative; width: 100%; height: 100%; overflow: hidden; }
  .viewport { position: absolute; inset: 0; background: var(--board3d-background); }
  .stage-status {
    position: absolute;
    inset: auto 50% .75rem auto;
    transform: translateX(50%);
    z-index: 2;
    max-width: calc(100% - 1.5rem);
    pointer-events: none;
  }
  .pill {
    margin: 0;
    padding: .3rem .75rem;
    font-size: .78rem;
    color: var(--muted);
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    box-shadow: var(--shadow-paper);
    text-align: center;
  }
</style>
