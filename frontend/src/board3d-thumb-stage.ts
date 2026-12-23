import {
  ACESFilmicToneMapping, Box3, BoxGeometry, DirectionalLight, Group, HemisphereLight,
  Mesh, MeshLambertMaterial, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import type { Object3D } from 'three'
import { request } from './api'
import { createBoard3DShape, disposeModel, fitGLB } from './board3d-models'
import type { Board3DModelMeta } from './board3d-models'

export type ThumbTileSpec = {
  key: string
  el: HTMLElement
  modelId: string
  file?: boolean
  color?: string
  meta?: Board3DModelMeta
  hovered?: boolean
}

type CachedThumb = {
  object?: Object3D
  centerY: number
  radius: number
  loading?: AbortController
  builtIn: boolean
}

// Renderiza todas as miniaturas 3D girando ao vivo em um único contexto WebGL usando scissor/viewport.
export function createBoard3DThumbStage(host: HTMLDivElement, marker: string | null) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; pointer-events:none; display:block;'
  host.append(canvas)

  const scene = new Scene()
  const hemi = new HemisphereLight('#d6ebff', '#6c5f50', 1.18)
  const sun = new DirectionalLight('#fff4de', 1.75)
  sun.position.set(5, 9, 7)
  const rim = new DirectionalLight('#93c5fd', 0.48)
  rim.position.set(-6, 4, -5)
  const pivot = new Group()
  scene.add(hemi, sun, rim, pivot)

  const camera = new PerspectiveCamera(38, 1, 0.05, 100)
  const shapeMaterial = new MeshLambertMaterial({ color: '#8c96a6' })
  const cache = new Map<string, CachedThumb>()

  let tiles: ThumbTileSpec[] = []
  let loadQueue = Promise.resolve()
  let disposed = false
  let raf = 0
  let angle = 0.55
  let lastTime = performance.now()
  let width = host.clientWidth
  let height = host.clientHeight
  if (width && height) renderer.setSize(width, height, false)

  function frameMetrics(obj: Object3D) {
    obj.updateMatrixWorld(true)
    const bounds = new Box3().setFromObject(obj)
    const dims = bounds.getSize(new Vector3())
    const center = bounds.getCenter(new Vector3())
    const wrapper = new Group()
    obj.position.x -= center.x
    obj.position.y -= bounds.min.y
    obj.position.z -= center.z
    wrapper.add(obj)
    return {
      object: wrapper,
      centerY: Math.max(0.25, dims.y * 0.5),
      radius: Math.max(1.85, Math.hypot(dims.x, dims.y, dims.z) * 1.38),
    }
  }

  function ensureAsset(tile: ThumbTileSpec): CachedThumb {
    const assetKey = tile.file
      ? `glb:${tile.modelId}:${tile.meta?.version ?? 0}`
      : `shape:${tile.modelId || 'cubo'}`
    let entry = cache.get(assetKey)
    if (entry) return entry

    if (!tile.file) {
      const shape = tile.modelId
        ? createBoard3DShape(tile.modelId, shapeMaterial)
        : new Mesh(new BoxGeometry(1, 1, 1), shapeMaterial)
      const built = shape ? frameMetrics(shape) : { object: undefined, centerY: 0.5, radius: 2.2 }
      entry = { ...built, builtIn: true }
      cache.set(assetKey, entry)
      return entry
    }

    const controller = new AbortController()
    entry = { centerY: 0.5, radius: 2.4, loading: controller, builtIn: false }
    cache.set(assetKey, entry)

    const target = entry
    loadQueue = loadQueue.then(async () => {
      if (disposed || controller.signal.aborted) return
      try {
        const query = tile.meta?.version ? `?v=${tile.meta.version}` : ''
        const res = await request(
          `/mesa-3d/modelos/${encodeURIComponent(tile.modelId)}/arquivo${query}`,
          { signal: controller.signal },
          marker,
        )
        const fitted = await fitGLB(await res.arrayBuffer(), controller.signal, tile.meta)
        if (disposed || controller.signal.aborted) {
          disposeModel(fitted, shapeMaterial)
          return
        }
        const metrics = frameMetrics(fitted)
        target.object = metrics.object
        target.centerY = metrics.centerY
        target.radius = metrics.radius
        target.loading = undefined
      } catch {
        target.loading = undefined
      }
    })
    return entry
  }

  function renderFrame(now: number) {
    if (disposed) return
    raf = requestAnimationFrame(renderFrame)
    const dt = Math.min((now - lastTime) / 1000, 0.05)
    lastTime = now
    angle += dt * 0.72

    if (!width || !height || !tiles.length) {
      renderer.setScissorTest(false)
      renderer.clear()
      return
    }

    const canvasRect = canvas.getBoundingClientRect()
    if (!canvasRect.width || !canvasRect.height) return

    renderer.setScissorTest(false)
    renderer.clear()
    renderer.setScissorTest(true)

    const pitch = 0.42
    const cosP = Math.cos(pitch)
    const sinP = Math.sin(pitch)

    for (let index = 0; index < tiles.length; index++) {
      const tile = tiles[index]
      const rect = tile.el.getBoundingClientRect()
      const clipLeft = Math.max(rect.left, canvasRect.left)
      const clipRight = Math.min(rect.right, canvasRect.right)
      const clipTop = Math.max(rect.top, canvasRect.top)
      const clipBottom = Math.min(rect.bottom, canvasRect.bottom)
      const clipW = clipRight - clipLeft
      const clipH = clipBottom - clipTop
      if (clipW < 2 || clipH < 2 || rect.width < 2 || rect.height < 2) continue

      const asset = ensureAsset(tile)
      if (!asset.object) continue

      if (asset.builtIn && tile.color) {
        shapeMaterial.color.set(tile.color)
      }

      const vpLeft = rect.left - canvasRect.left
      const vpBottom = canvasRect.bottom - rect.bottom
      const scLeft = clipLeft - canvasRect.left
      const scBottom = canvasRect.bottom - clipBottom

      renderer.setViewport(vpLeft, vpBottom, rect.width, rect.height)
      renderer.setScissor(scLeft, scBottom, clipW, clipH)
      camera.aspect = rect.width / rect.height
      camera.updateProjectionMatrix()

      const tileYaw = angle * (tile.hovered ? 1.8 : 1) + (index % 5) * 0.25
      camera.position.set(
        Math.sin(tileYaw) * cosP * asset.radius,
        asset.centerY + sinP * asset.radius,
        Math.cos(tileYaw) * cosP * asset.radius,
      )
      camera.lookAt(0, asset.centerY, 0)

      pivot.add(asset.object)
      renderer.render(scene, camera)
      pivot.remove(asset.object)
    }
  }

  const resize = new ResizeObserver(([entry]) => {
    const nextW = Math.round(entry.contentRect.width)
    const nextH = Math.round(entry.contentRect.height)
    if (!nextW || !nextH) return
    width = nextW
    height = nextH
    renderer.setSize(width, height, false)
  })
  resize.observe(host)

  raf = requestAnimationFrame(renderFrame)

  function setTiles(next: ThumbTileSpec[]) {
    tiles = next
    // Limpa versões antigas de GLBs que foram atualizados no disco (hot-reload).
    const activeGLBKeys = new Set(
      next.filter(t => t.file).map(t => `glb:${t.modelId}:${t.meta?.version ?? 0}`),
    )
    for (const [key, entry] of cache) {
      if (!entry.builtIn && !activeGLBKeys.has(key)) {
        const prefix = key.slice(0, key.lastIndexOf(':') + 1)
        const hasNewerVersion = Array.from(activeGLBKeys).some(k => k.startsWith(prefix))
        if (hasNewerVersion) {
          entry.loading?.abort()
          if (entry.object) disposeModel(entry.object, shapeMaterial)
          cache.delete(key)
        }
      }
    }
  }

  function dispose() {
    disposed = true
    cancelAnimationFrame(raf)
    resize.disconnect()
    for (const entry of cache.values()) {
      entry.loading?.abort()
      if (entry.object) disposeModel(entry.object, shapeMaterial)
    }
    cache.clear()
    shapeMaterial.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  return { setTiles, dispose }
}
