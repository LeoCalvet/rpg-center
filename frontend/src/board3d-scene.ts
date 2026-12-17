import { AmbientLight, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js'
import { createBoard3DBlocks } from './board3d-blocks'

const baseWidth = 8
const baseDepth = 8
const flightSpeed = 4
const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'])

export type Board3DScene = ReturnType<typeof createBoard3DScene>

export function createBoard3DScene(
  viewport: HTMLDivElement,
  onCapture: (captured: boolean) => void,
  onError: (message: string) => void,
) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%;'
  canvas.tabIndex = -1
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const palette = getComputedStyle(viewport)
  const lightColor = palette.getPropertyValue('--board3d-light').trim()
  const daylight = new DirectionalLight(lightColor, 1.45)
  daylight.position.set(-3, 7, 5)
  const blocks = createBoard3DBlocks(baseWidth, baseDepth)
  blocks.material.color.set(palette.getPropertyValue('--board3d-block').trim())
  scene.add(new AmbientLight(lightColor, 0.8), daylight, blocks.object)

  const camera = new PerspectiveCamera(65, 1, 0.05, 150)
  const centerX = Math.floor(baseWidth / 2)
  camera.position.set(centerX, 3, baseDepth + 0.5)
  camera.lookAt(centerX, 0, baseDepth - 2)
  const controls = new PointerLockControls(camera, canvas)

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  let wantsCapture = false
  let lastFrame: number | undefined
  let frame = 0

  function captured() {
    return wantsCapture && document.pointerLockElement === canvas
  }

  function render() {
    renderer.render(scene, camera)
  }

  function animate(now: number) {
    if (!captured()) return
    const elapsed = (now - (lastFrame ?? now)) / 1000
    lastFrame = now
    const forward = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'))
    const right = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'))
    const up = Number(pressed.has('Space')) - Number(pressed.has('ShiftLeft') || pressed.has('ShiftRight'))
    if (forward || right || up) {
      const step = flightSpeed * elapsed / Math.hypot(forward, right, up)
      camera.updateMatrix()
      controls.moveForward(forward * step)
      controls.moveRight(right * step)
      camera.position.y += up * step
    }
    render()
    frame = requestAnimationFrame(animate)
  }

  function pause() {
    wantsCapture = false
    pressed.clear()
    cancelAnimationFrame(frame)
    lastFrame = undefined
    if (document.pointerLockElement === canvas) document.exitPointerLock()
    onCapture(false)
  }

  function captureFailed() {
    if (!wantsCapture) return
    pause()
    onError('O navegador não permitiu capturar o mouse. Tente novamente.')
  }

  function capture() {
    if (wantsCapture) return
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

  document.addEventListener('pointerlockchange', () => {
    if (!captured() || document.hidden || !document.hasFocus()) {
      pause()
      return
    }
    canvas.focus({ preventScroll: true })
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
    if (!captured() || !movementKeys.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    if (!event.repeat) pressed.add(event.code)
  }, options)
  canvas.addEventListener('keyup', (event) => {
    pressed.delete(event.code)
  }, options)
  canvas.addEventListener('mousedown', (event) => {
    if (!captured() || (event.button !== 0 && event.button !== 2)) return
    event.preventDefault()
    blocks.edit(camera, event.button === 2 ? 'add' : 'remove')
    render()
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

  function dispose() {
    events.abort()
    pause()
    controls.dispose()
    resize.disconnect()
    blocks.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  return { capture, pause, dispose }
}
