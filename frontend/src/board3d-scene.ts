import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js'
import { createBoard3DBlocks } from './board3d-blocks'
import type { Board3D, Board3DBlock, Board3DEdit } from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'

const flightSpeed = 4
const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])

export type Board3DScene = ReturnType<typeof createBoard3DScene>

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
  canCapture: () => boolean,
  onEdit: (edit: Board3DEdit) => void,
  onCapture: (captured: boolean) => void,
  onError: (message: string) => void,
) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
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
  const models = createBoard3DModels(blocks.material, marker, render, onError)
  blocks.material.color.set(palette.getPropertyValue('--board3d-block').trim())
  blocks.outline.material.color.set(palette.getPropertyValue('--board3d-highlight').trim())
  scene.add(new AmbientLight(lightColor, 0.8), daylight, blocks.object, models.object)

  const camera = new PerspectiveCamera(65, 1, 0.05, 150)
  const { x, y, z } = board.anchor
  camera.position.set(x - 2.25, y + 3, z - 2.25)
  camera.lookAt(x, y, z)
  const controls = new PointerLockControls(camera, canvas)

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  let wantsCapture = false
  let aimChanged = true
  let lastFrame: number | undefined
  let frame = 0

  function captured() {
    return wantsCapture && document.pointerLockElement === canvas
  }

  function render() {
    if (captured() && aimChanged) {
      blocks.hover(camera)
      aimChanged = false
    }
    renderer.render(scene, camera)
  }

  function invalidateAim() {
    aimChanged = true
  }

  function animate(now: number) {
    if (!captured()) return
    const elapsed = (now - (lastFrame ?? now)) / 1000
    lastFrame = now
    const step = board3DFlightStep(pressed, elapsed)
    if (step) {
      camera.updateMatrix()
      controls.moveForward(step.forward)
      controls.moveRight(step.right)
      camera.position.y += step.up
      invalidateAim()
    }
    if (aimChanged) render()
    frame = requestAnimationFrame(animate)
  }

  function pause() {
    wantsCapture = false
    pressed.clear()
    cancelAnimationFrame(frame)
    lastFrame = undefined
    if (blocks.outline.visible) {
      blocks.outline.visible = false
      render()
    }
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    onCapture(false)
  }

  function captureFailed() {
    if (!wantsCapture) return
    pause()
    onError('O navegador não permitiu capturar o mouse. Tente novamente.')
  }

  function capture() {
    if (wantsCapture || !canCapture()) return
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
  document.addEventListener('pointerlockchange', () => {
    if (!captured() || document.hidden || !document.hasFocus()) {
      pause()
      return
    }
    canvas.focus({ preventScroll: true })
    invalidateAim()
    onCapture(true)
    frame = requestAnimationFrame(animate)
  }, options)
  document.addEventListener('pointerlockerror', captureFailed, options)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
  }, options)
  window.addEventListener('blur', pause, options)
  canvas.addEventListener('blur', pause, options)
  canvas.addEventListener('keydown', (event) => {
    if (!captured() && event.code === 'Enter') {
      event.preventDefault()
      capture()
      return
    }
    // Control pode ser combinado com WASD para descer na diagonal.
    if (!captured() || !movementKeys.has(event.code) || event.metaKey || event.altKey) return
    event.preventDefault()
    if (!event.repeat) pressed.add(event.code)
  }, options)
  canvas.addEventListener('keyup', (event) => {
    pressed.delete(event.code)
  }, options)
  canvas.addEventListener('click', (event) => {
    if (event.button === 0 && !captured()) capture()
  }, options)
  canvas.addEventListener('mousedown', (event) => {
    if (!captured() || (event.button !== 0 && event.button !== 2)) return
    event.preventDefault()
    const edit = blocks.aimedEdit(camera, event.button === 2 ? 'add' : 'remove')
    if (edit) onEdit(edit)
  }, options)
  canvas.addEventListener('contextmenu', (event) => {
    if (captured()) event.preventDefault()
  }, options)

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    render()
  })
  resize.observe(viewport)

  function setCells(cells: Board3DBlock[]) {
    blocks.setCells(cells)
    models.setCells(cells)
    invalidateAim()
    render()
  }

  function dispose() {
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
  return { pause, setCells, dispose }
}
