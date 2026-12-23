<script lang="ts">
  import { onMount } from 'svelte'
  import { request } from './api'
  import type { Board3DLibraryModel } from './board3d-blueprint'

  let {
    marker,
    model = null,
    onEquip,
  }: {
    marker: string | null
    model: Board3DLibraryModel | null
    onEquip?: (id: string) => void
  } = $props()

  let host: HTMLDivElement
  let loading = $state(false)
  let previewError = $state('')
  let copied = $state(false)
  let loadModelFn = $state.raw<(target: Board3DLibraryModel | null) => void>()

  const sizeText = $derived(
    model?.size ? `${model.size.x} × ${model.size.y} × ${model.size.z} blocos` : '1 × 1 × 1 bloco',
  )

  async function copyModelId() {
    if (!model) return
    try {
      await navigator.clipboard.writeText(model.id)
      copied = true
      window.setTimeout(() => { copied = false }, 1600)
    } catch {
      copied = false
    }
  }

  onMount(() => {
    let disposed = false
    let cleanup: (() => void) | undefined

    async function init() {
      try {
        const [
          {
            ACESFilmicToneMapping, Box3, Color, DirectionalLight, GridHelper, Group,
            HemisphereLight, MathUtils, MeshLambertMaterial, PerspectiveCamera, Scene,
            Vector3, WebGLRenderer,
          },
          { createBoard3DShape, disposeModel, fitGLB },
        ] = await Promise.all([
          import('three'),
          import('./board3d-models'),
        ])
        if (disposed) return

        const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
        renderer.toneMapping = ACESFilmicToneMapping
        renderer.toneMappingExposure = 1.08
        const canvas = renderer.domElement
        canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; cursor:grab; touch-action:none;'
        host.append(canvas)

        const scene = new Scene()
        const hemi = new HemisphereLight('#d2e8ff', '#6c5f50', 1.15)
        const sun = new DirectionalLight('#fff4de', 1.75)
        sun.position.set(5, 9, 7)
        const rim = new DirectionalLight('#93c5fd', 0.45)
        rim.position.set(-6, 4, -5)
        scene.add(hemi, sun, rim)

        const turntable = new Group()
        scene.add(turntable)
        const baseMaterial = new MeshLambertMaterial({ color: '#8c96a6' })

        const camera = new PerspectiveCamera(40, 1, 0.05, 100)
        let yaw = 0.6
        let pitch = 0.36
        let radius = 3.2
        let centerY = 0.5
        let dragging: { id: number; x: number; y: number } | undefined
        let currentObject: InstanceType<typeof Group> | undefined
        let currentGrid: InstanceType<typeof GridHelper> | undefined
        let activeLoad: AbortController | undefined
        let raf = 0
        let lastTime = performance.now()

        function syncCamera() {
          const cosP = Math.cos(pitch)
          camera.position.set(
            Math.sin(yaw) * cosP * radius,
            centerY + Math.sin(pitch) * radius,
            Math.cos(yaw) * cosP * radius,
          )
          camera.lookAt(0, centerY, 0)
        }

        function clearCurrent() {
          if (currentObject) {
            turntable.remove(currentObject)
            disposeModel(currentObject, baseMaterial)
            currentObject = undefined
          }
          if (currentGrid) {
            turntable.remove(currentGrid)
            currentGrid.geometry.dispose()
            ;(Array.isArray(currentGrid.material) ? currentGrid.material : [currentGrid.material]).forEach(m => m.dispose())
            currentGrid = undefined
          }
        }

        async function loadTarget(target: Board3DLibraryModel | null) {
          activeLoad?.abort()
          clearCurrent()
          previewError = ''
          if (!target) {
            loading = false
            return
          }
          const controller = new AbortController()
          activeLoad = controller
          loading = true
          try {
            const wrapper = new Group()
            const sx = Math.max(1, target.size?.x ?? 1)
            const sy = Math.max(1, target.size?.y ?? 1)
            const sz = Math.max(1, target.size?.z ?? 1)

            if (target.file) {
              const query = target.version ? `?v=${target.version}` : ''
              const res = await request(
                `/mesa-3d/modelos/${encodeURIComponent(target.id)}/arquivo${query}`,
                { signal: controller.signal },
                marker,
              )
              const fitted = await fitGLB(await res.arrayBuffer(), controller.signal, {
                size: target.size,
                pixelArt: target.pixelArt,
                version: target.version,
              })
              // Centraliza o footprint multi-bloco em torno de (0, 0) no palco de pré-visualização.
              fitted.position.set(-(sx - 1) / 2, 0.5, -(sz - 1) / 2)
              wrapper.add(fitted)
            } else {
              const shape = createBoard3DShape(target.id, baseMaterial)
              if (shape) {
                shape.position.y += 0.5
                wrapper.add(shape)
              }
            }
            if (controller.signal.aborted || disposed) {
              disposeModel(wrapper, baseMaterial)
              return
            }
            const gridSpan = Math.max(2, Math.max(sx, sz) + 1)
            const grid = new GridHelper(gridSpan, gridSpan, new Color('#64748b'), new Color('#475569'))
            for (const mat of Array.isArray(grid.material) ? grid.material : [grid.material]) {
              mat.transparent = true
              mat.opacity = 0.32
            }
            currentGrid = grid
            currentObject = wrapper
            turntable.add(grid, wrapper)

            const bounds = new Box3().setFromObject(wrapper)
            const dims = bounds.getSize(new Vector3())
            centerY = Math.max(0.4, dims.y * 0.48)
            radius = Math.max(2.3, Math.hypot(dims.x, dims.y, dims.z) * 1.48)
            yaw = 0.62
            pitch = 0.34
            syncCamera()
          } catch {
            if (!controller.signal.aborted && !disposed) {
              previewError = 'Não foi possível renderizar a prévia 3D deste modelo.'
            }
          } finally {
            if (!controller.signal.aborted && !disposed) loading = false
          }
        }

        const events = new AbortController()
        const opts = { signal: events.signal }

        canvas.addEventListener('pointerdown', (event) => {
          if (event.button !== 0) return
          dragging = { id: event.pointerId, x: event.clientX, y: event.clientY }
          canvas.setPointerCapture?.(event.pointerId)
          canvas.style.cursor = 'grabbing'
        }, opts)

        canvas.addEventListener('pointermove', (event) => {
          if (!dragging || dragging.id !== event.pointerId) return
          const dx = event.clientX - dragging.x
          const dy = event.clientY - dragging.y
          dragging.x = event.clientX
          dragging.y = event.clientY
          yaw -= dx * 0.011
          pitch = MathUtils.clamp(pitch + dy * 0.009, -0.35, 1.25)
          syncCamera()
        }, opts)

        const endDrag = (event: PointerEvent) => {
          if (dragging?.id === event.pointerId) {
            dragging = undefined
            canvas.style.cursor = 'grab'
          }
        }
        canvas.addEventListener('pointerup', endDrag, opts)
        canvas.addEventListener('lostpointercapture', endDrag, opts)

        canvas.addEventListener('wheel', (event) => {
          event.preventDefault()
          radius = MathUtils.clamp(radius * (event.deltaY > 0 ? 1.1 : 0.9), 1.4, 24)
          syncCamera()
        }, { ...opts, passive: false })

        const resize = new ResizeObserver(([entry]) => {
          const { width, height } = entry.contentRect
          if (!width || !height) return
          camera.aspect = width / height
          camera.updateProjectionMatrix()
          renderer.setSize(width, height, false)
        })
        resize.observe(host)

        function frame(now: number) {
          if (disposed) return
          const dt = Math.min((now - lastTime) / 1000, 0.05)
          lastTime = now
          if (!dragging && currentObject) {
            yaw += dt * 0.55
            syncCamera()
          }
          renderer.render(scene, camera)
          raf = requestAnimationFrame(frame)
        }
        raf = requestAnimationFrame(frame)

        loadModelFn = (target) => { void loadTarget(target) }

        cleanup = () => {
          loadModelFn = undefined
          activeLoad?.abort()
          events.abort()
          resize.disconnect()
          cancelAnimationFrame(raf)
          clearCurrent()
          baseMaterial.dispose()
          renderer.dispose()
          renderer.forceContextLoss()
          canvas.remove()
        }
      } catch {
        if (!disposed) previewError = 'Prévia 3D indisponível sem WebGL 2.'
      }
    }

    void init()

    return () => {
      disposed = true
      cleanup?.()
    }
  })

  $effect(() => {
    const loader = loadModelFn
    const snapshot = model ? { ...model } : null
    if (loader) loader(snapshot)
  })
</script>

<div class="preview-card" aria-label="Pré-visualização 3D do modelo">
  <div class="stage" bind:this={host}>
    {#if !model}
      <p class="empty-msg">Clique em um modelo ao lado para inspecionar em 3D.</p>
    {:else if loading}
      <p class="stage-badge" role="status">Carregando 3D…</p>
    {:else if previewError}
      <p class="stage-badge error" role="alert">{previewError}</p>
    {:else}
      <span class="drag-tip">Arraste para girar · roda dá zoom</span>
    {/if}
  </div>

  {#if model}
    <div class="meta">
      <div class="title-row">
        <strong>{model.name}</strong>
        <span class="size-pill">{sizeText}</span>
      </div>
      {#if model.description}
        <p class="desc">{model.description}</p>
      {/if}
      <div class="id-row">
        <code title={model.id}>{model.id}</code>
        <button type="button" class="secondary small" onclick={copyModelId}>
          {copied ? 'Copiado!' : 'Copiar ID'}
        </button>
      </div>
      {#if onEquip}
        <button type="button" class="equip-btn" onclick={() => onEquip(model.id)}>
          Equipar na barra rápida
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .preview-card {
    display: grid;
    grid-template-rows: 15.5rem auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface-elevated);
    overflow: hidden;
  }
  .stage {
    position: relative;
    background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--board3d-background) 85%, white 15%), var(--board3d-background));
    border-bottom: 1px solid var(--line);
    display: grid;
    place-items: center;
  }
  .empty-msg {
    margin: 0;
    padding: 1rem;
    text-align: center;
    font-size: .8rem;
    color: var(--muted);
  }
  .stage-badge {
    position: relative;
    z-index: 1;
    margin: 0;
    padding: .3rem .65rem;
    border-radius: 999px;
    background: var(--hud-bg);
    font-size: .76rem;
    color: var(--text);
  }
  .stage-badge.error { color: var(--danger); }
  .drag-tip {
    position: absolute;
    inset: auto auto .4rem .5rem;
    z-index: 1;
    font-size: .68rem;
    padding: .1rem .45rem;
    border-radius: 999px;
    background: var(--hud-bg);
    color: var(--muted);
    pointer-events: none;
  }
  .meta {
    padding: .65rem .75rem;
    display: grid;
    gap: .45rem;
  }
  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .4rem;
  }
  .title-row strong {
    font-size: .88rem;
    line-height: 1.2;
  }
  .size-pill {
    flex: none;
    font-size: .7rem;
    font-weight: 700;
    padding: .1rem .42rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .desc {
    margin: 0;
    font-size: .76rem;
    color: var(--muted);
    line-height: 1.35;
  }
  .id-row {
    display: flex;
    align-items: center;
    gap: .35rem;
  }
  .id-row code {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: .72rem;
    padding: .22rem .4rem;
    border-radius: var(--radius-sm);
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--muted);
  }
  .small {
    min-height: 1.75rem;
    padding: .15rem .5rem;
    font-size: .72rem;
    flex: none;
  }
  .equip-btn {
    width: 100%;
    min-height: 2rem;
    font-size: .8rem;
  }
</style>
