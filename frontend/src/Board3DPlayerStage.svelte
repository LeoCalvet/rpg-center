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
  let pointerLocked = $state(false)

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
        const camera = new PerspectiveCamera(52, 1, 0.08, 220)
        camera.rotation.order = 'YXZ'
        camera.position.set(-9, 8.5, 10)
        camera.lookAt(0, 0, 0)
        let yaw = camera.rotation.y
        let pitch = MathUtils.clamp(camera.rotation.x, -Math.PI * 0.48, Math.PI * 0.48)
        camera.rotation.set(pitch, yaw, 0, 'YXZ')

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
        const lookVec = new Vector3()
        let sprinting = false
        let lastWDownAt = 0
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
          const step = !blocked ? board3DFlightStep(pressed, 1, sprinting) : undefined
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

        document.addEventListener('pointerlockchange', () => {
          pointerLocked = document.pointerLockElement === canvas
          if (!pointerLocked) {
            pressed.clear()
            sprinting = false
          }
        }, opts)

        canvas.addEventListener('pointerdown', (event) => {
          if (blocked || event.button !== 0 || typeof canvas.requestPointerLock !== 'function') return
          event.preventDefault()
          canvas.focus({ preventScroll: true })
          try {
            const result = canvas.requestPointerLock() as unknown as Promise<void> | undefined
            if (result && typeof result.catch === 'function') result.catch(() => undefined)
          } catch {
            // Ignora restrição de Pointer Lock sem gesto válido.
          }
        }, opts)

        window.addEventListener('mousemove', (event) => {
          if (!pointerLocked || blocked) return
          if (Math.abs(event.movementX) > 260 || Math.abs(event.movementY) > 260) return
          yaw -= event.movementX * 0.0026
          pitch = MathUtils.clamp(pitch - event.movementY * 0.0026, -Math.PI * 0.48, Math.PI * 0.48)
          camera.rotation.set(pitch, yaw, 0, 'YXZ')
          requestRender()
        }, opts)

        canvas.addEventListener('wheel', (event) => {
          if (blocked) return
          event.preventDefault()
          camera.getWorldDirection(lookVec)
          const step = 1.4 * Math.max(0.35, Math.min(Math.abs(event.deltaY), 120) / 100)
          camera.position.addScaledVector(lookVec, event.deltaY < 0 ? step : -step)
          requestRender()
        }, { ...opts, passive: false })
        viewport.addEventListener('contextmenu', event => event.preventDefault(), opts)

        window.addEventListener('keydown', (event) => {
          if (blocked || event.metaKey || event.altKey || event.ctrlKey) return
          if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
          if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'].includes(event.code)) return
          if (event.code === 'Space' && !pointerLocked && event.target instanceof Element && event.target.closest('button, a, summary')) return
          event.preventDefault()
          if (event.code === 'KeyW' && !event.repeat) {
            const now = performance.now()
            if (now - lastWDownAt <= 320) sprinting = true
            lastWDownAt = now
          }
          pressed.add(event.code)
          scheduleFrame()
        }, opts)
        window.addEventListener('keyup', (event) => {
          pressed.delete(event.code)
          if (event.code === 'KeyW') sprinting = false
        }, opts)
        window.addEventListener('blur', () => { pressed.clear(); sprinting = false }, opts)

        const resize = new ResizeObserver(([entry]) => {
          const { width, height } = entry.contentRect
          if (!width || !height) return
          camera.aspect = width / height
          camera.updateProjectionMatrix()
          renderer.setSize(width, height, false)
          requestRender()
        })
        resize.observe(viewport)
        buildGrid()
        refresh = buildGrid
        ready = true

        cleanup = () => {
          events.abort()
          resize.disconnect()
          cancelAnimationFrame(frame)
          if (document.pointerLockElement === canvas) document.exitPointerLock?.()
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
        {pointerLocked
          ? 'WASD: mover (W 2x: correr) · Espaço: subir · Shift: descer · Esc: soltar mouse'
          : 'Clique na tela para olhar · WASD + Espaço/Shift: voar'}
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
