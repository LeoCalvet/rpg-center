import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js'
import { createBoard3DBlocks } from './board3d-blocks'
import type { Board3D, Board3DBlock, Board3DCell, Board3DEdit, Board3DRotation } from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'

const flightSpeed = 4
const maxFramePixels = 1920 * 1080
const pixelsPerRotationStep = 32
const noRotation = { x: 0, y: 0, z: 0 }
const rotationKeys = new Map<string, keyof Board3DRotation>([
  ['KeyX', 'x'], ['KeyY', 'y'], ['KeyZ', 'z'],
])
const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])

export type Board3DScene = ReturnType<typeof createBoard3DScene>
type RotationPreview = {
  origin: Board3DCell
  modelId: string
  before: Board3DRotation
  angles: Board3DRotation
  selectedAxis: keyof Board3DRotation
  axis: keyof Board3DRotation
  remainder: number
}

export function board3DFlightStep(pressed: ReadonlySet<string>, elapsed: number) {
  const forward = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'))
  const right = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'))
  const descending = pressed.has('ControlLeft') || pressed.has('ControlRight')
  const up = Number(pressed.has('Space')) - Number(descending)
  const length = Math.hypot(forward, right, up)
  if (!length || !elapsed) return

  const sprint = pressed.has('ShiftLeft') || pressed.has('ShiftRight')
  const distance = flightSpeed * (sprint ? 2 : 1) * elapsed / length
  return { forward: forward * distance, right: right * distance, up: up * distance }
}

export function createBoard3DScene(
  viewport: HTMLDivElement,
  board: Board3D,
  marker: string | null,
  { canCapture, canEdit, onEdit, onCapture, onError, onRotation, onGraphicsStatus }: {
    canCapture: () => boolean
    canEdit: () => boolean
    onEdit: (edit: Board3DEdit) => void | Promise<void>
    onCapture: (captured: boolean) => void
    onError: (message: string) => void
    onRotation: (axis: keyof Board3DRotation | null) => void
    onGraphicsStatus: (message: string) => void
  },
) {
  const renderer = new WebGLRenderer({ alpha: true })
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%;'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const palette = getComputedStyle(viewport)
  const lightColor = palette.getPropertyValue('--board3d-light').trim()
  const daylight = new DirectionalLight(lightColor, 1.45)
  daylight.position.set(-3, 7, 5)
  const blocks = createBoard3DBlocks(board.cells)
  const models = createBoard3DModels(blocks.material, marker, () => {
    if (rotation) models.preview(rotation.origin, rotation.modelId, rotation.angles)
    requestRender()
  }, onError)
  blocks.material.color.set(palette.getPropertyValue('--board3d-block').trim())
  blocks.outline.material.color.set(palette.getPropertyValue('--board3d-highlight').trim())
  scene.add(new AmbientLight(lightColor, 0.8), daylight, blocks.object, models.object)

  const camera = new PerspectiveCamera(65, 1, 0.05, 150)
  const { x, y, z } = board.anchor
  camera.position.set(x - 2.25, y + 3, z - 2.25)
  camera.lookAt(x, y, z)
  const controls = new PointerLockControls(camera, canvas)
  controls.enabled = false

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  let rotation: RotationPreview | undefined
  let wantsCapture = false
  let captureReported = false
  let aimChanged = true
  let needsRender = true
  let disposed = false
  let contextLost = false
  let size: { width: number; height: number } | undefined
  let pendingSize = false
  let lastFrame: number | undefined
  let frame = 0

  function captured() {
    return wantsCapture && document.pointerLockElement === canvas
  }

  function scheduleFrame() {
    if (!frame && !disposed && !contextLost && !document.hidden) frame = requestAnimationFrame(animate)
  }

  function requestRender() {
    needsRender = true
    scheduleFrame()
  }

  function invalidateAim() {
    aimChanged = true
    requestRender()
  }

  function animate(now: number) {
    frame = 0
    const elapsed = Math.min((now - (lastFrame ?? now)) / 1000, 0.05)
    const step = captured() && !rotation ? board3DFlightStep(pressed, 1) : undefined
    lastFrame = step ? now : undefined
    if (step) {
      camera.updateMatrix()
      controls.moveForward(step.forward * elapsed)
      controls.moveRight(step.right * elapsed)
      camera.position.y += step.up * elapsed
      aimChanged = true
      needsRender = true
      scheduleFrame()
    }
    if (pendingSize && size) {
      const { width, height } = size
      const ratio = Math.min(window.devicePixelRatio, 1.25, Math.sqrt(maxFramePixels / (width * height)), 4096 / width, 4096 / height)
      renderer.setDrawingBufferSize(width, height, ratio)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      pendingSize = false
    }
    if (!needsRender || !size) return
    if (captured() && !rotation && aimChanged) {
      blocks.hover(camera)
      aimChanged = false
    }
    needsRender = false
    renderer.render(scene, camera)
  }

  function rotationAxis(event: KeyboardEvent) {
    if (event.ctrlKey) return 'x'
    if (event.shiftKey) return 'z'
    return rotation?.selectedAxis ?? 'y'
  }

  function selectAxis(axis: keyof Board3DRotation) {
    if (!rotation || rotation.axis === axis) return
    rotation.axis = axis
    rotation.remainder = 0
    onRotation(axis)
  }

  function startRotation(event: KeyboardEvent) {
    const block = blocks.pick(camera)?.block
    if (!block?.modelId || !canEdit()) return
    const { x, y, z, modelId } = block
    const before = block.rotation ?? noRotation
    rotation = {
      origin: { x, y, z }, modelId, before, angles: { ...before },
      selectedAxis: 'y', axis: rotationAxis(event), remainder: 0,
    }
    controls.enabled = false
    pressed.clear()
    blocks.hover(camera)
    onRotation(rotation.axis)
    requestRender()
  }

  function rotateBy(steps: number) {
    if (!rotation || !steps) return
    const { axis, angles, origin, modelId } = rotation
    angles[axis] = ((angles[axis] + steps) % 8 + 8) % 8
    models.preview(origin, modelId, angles)
    requestRender()
  }

  function finishRotation(confirm: boolean) {
    if (!rotation) return
    const { origin, modelId, before, angles } = rotation
    rotation = undefined
    onRotation(null)
    controls.enabled = captured()
    pressed.clear()
    const restore = () => {
      if (disposed) return
      models.preview(origin, modelId)
      requestRender()
    }
    const changed = before.x !== angles.x || before.y !== angles.y || before.z !== angles.z
    if (confirm && changed && canEdit()) {
      void Promise.resolve(onEdit({ action: 'rotate', origin, rotation: angles })).finally(restore)
    } else {
      restore()
    }
  }

  function pause() {
    wantsCapture = false
    controls.enabled = false
    if (!disposed) finishRotation(false)
    pressed.clear()
    cancelAnimationFrame(frame)
    frame = 0
    lastFrame = undefined
    if (blocks.outline.visible) {
      blocks.outline.visible = false
      needsRender = true
    }
    if (needsRender) scheduleFrame()
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    if (!disposed && captureReported) {
      captureReported = false
      onCapture(false)
    }
  }

  function captureFailed() {
    if (!wantsCapture) return
    pause()
    onError('O navegador não permitiu capturar o mouse. Tente novamente.')
  }

  function capture() {
    if (wantsCapture || contextLost || !canCapture()) return
    if (!canvas.requestPointerLock) {
      onError('Este navegador não oferece captura do mouse para o editor.')
      return
    }
    wantsCapture = true
    try {
      // Older browsers report failure only via pointerlockerror.
      void canvas.requestPointerLock()?.catch(captureFailed)
    } catch {
      captureFailed()
    }
  }

  controls.addEventListener('change', invalidateAim)
  document.addEventListener('mousemove', (event) => {
    if (!rotation || !captured()) return
    rotation.remainder += event.movementX
    const steps = Math.trunc(rotation.remainder / pixelsPerRotationStep)
    rotation.remainder -= steps * pixelsPerRotationStep
    rotateBy(steps)
  }, options)
  document.addEventListener('pointerlockchange', () => {
    if (!captured() || document.hidden || !document.hasFocus() || contextLost) {
      pause()
      return
    }
    controls.enabled = true
    canvas.focus({ preventScroll: true })
    invalidateAim()
    captureReported = true
    onCapture(true)
  }, options)
  document.addEventListener('pointerlockerror', captureFailed, options)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
    else if (needsRender) scheduleFrame()
  }, options)
  window.addEventListener('blur', pause, options)
  canvas.addEventListener('blur', () => {
    // Svelte can remove the focused canvas before running the scene cleanup.
    queueMicrotask(() => {
      if (!disposed && document.activeElement !== canvas) pause()
    })
  }, options)
  canvas.addEventListener('keydown', (event) => {
    if (!captured() && event.code === 'Enter') {
      event.preventDefault()
      capture()
      return
    }
    if (!captured() || event.metaKey || event.altKey) return
    if (event.code === 'KeyR' || (rotation && event.code === 'Enter')) {
      event.preventDefault()
      if (event.repeat) return
      if (rotation) finishRotation(true)
      else startRotation(event)
      return
    }
    if (rotation) {
      if (event.code === 'Escape') {
        pause()
        return
      }
      const axis = rotationKeys.get(event.code)
      if (axis) rotation.selectedAxis = axis
      selectAxis(rotationAxis(event))
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        event.preventDefault()
        if (!event.repeat) rotateBy(event.code === 'ArrowLeft' ? -1 : 1)
      } else if (axis || movementKeys.has(event.code)) {
        event.preventDefault()
      }
      return
    }
    if (!movementKeys.has(event.code)) return
    event.preventDefault()
    if (!event.repeat) {
      pressed.add(event.code)
      scheduleFrame()
    }
  }, options)
  canvas.addEventListener('keyup', (event) => {
    pressed.delete(event.code)
    if (rotation) selectAxis(rotationAxis(event))
  }, options)
  canvas.addEventListener('click', (event) => {
    if (event.button === 0 && !captured()) capture()
  }, options)
  canvas.addEventListener('mousedown', (event) => {
    if (!captured() || (event.button !== 0 && event.button !== 2)) return
    event.preventDefault()
    if (rotation) {
      finishRotation(event.button === 0)
      return
    }
    if (!canEdit()) return
    const edit = blocks.aimedEdit(camera, event.button === 2 ? 'add' : 'remove')
    if (edit) onEdit(edit)
  }, options)
  canvas.addEventListener('contextmenu', (event) => {
    if (captured()) event.preventDefault()
  }, options)
  canvas.addEventListener('webglcontextlost', () => {
    contextLost = true
    pause()
    onGraphicsStatus('O navegador interrompeu o 3D. Aguardando a recuperação gráfica.')
  }, options)
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false
    onGraphicsStatus('')
    requestRender()
  }, options)

  function resizeTo(width: number, height: number) {
    if (!width || !height || (size?.width === width && size.height === height)) return
    size = { width, height }
    pendingSize = true
    requestRender()
  }
  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    resizeTo(Math.round(width), Math.round(height))
  })
  resize.observe(viewport)

  function setCells(cells: Board3DBlock[]) {
    blocks.setCells(cells)
    models.setCells(cells)
    if (rotation) models.preview(rotation.origin, rotation.modelId, rotation.angles)
    invalidateAim()
  }

  function dispose() {
    disposed = true
    events.abort()
    pause()
    controls.removeEventListener('change', invalidateAim)
    controls.dispose()
    resize.disconnect()
    models.dispose()
    blocks.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  models.setCells(board.cells)
  resizeTo(viewport.clientWidth, viewport.clientHeight)
  return { pause, setCells, dispose }
}
