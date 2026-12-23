import { AmbientLight, DirectionalLight, MathUtils, PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three'
import {
  createBoard3DBlocks, hasBoard3DRotation, normalizeBoard3DRotation, sameBoard3DCell,
} from './board3d-blocks'
import type {
  Board3D, Board3DBlock, Board3DCell, Board3DEdit, Board3DPointer, Board3DRotation,
} from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'
import { projectRotationGizmo } from './board3d-rotation-gizmo'
import type { Board3DAxis, RotationGizmo } from './board3d-rotation-gizmo'

const flightSpeed = 4
const maxFramePixels = 1920 * 1080
const lookSensitivity = 0.0055
const panSensitivity = 0.012
const maxPitch = Math.PI * 0.48
const noRotation: Board3DRotation = { x: 0, y: 0, z: 0 }
const rotationKeys = new Map<string, Board3DAxis>([
  ['KeyX', 'x'], ['KeyY', 'y'], ['KeyZ', 'z'],
])
const movementKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyC',
  'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
])

export type Board3DTool = 'build' | 'rotate' | 'remove'
export type Board3DEditorState = {
  tool: Board3DTool
  axis: Board3DAxis
  rotation: Board3DRotation
  gizmo: RotationGizmo | null
  gizmoMode: boolean
}
export type Board3DScene = ReturnType<typeof createBoard3DScene>

type GizmoSession = {
  origin: Board3DCell
  modelId: string
  before: Board3DRotation
  angles: Board3DRotation
}

export function board3DFlightStep(pressed: ReadonlySet<string>, elapsed: number) {
  const forward = Number(pressed.has('KeyW')) - Number(pressed.has('KeyS'))
  const right = Number(pressed.has('KeyD')) - Number(pressed.has('KeyA'))
  const descending = pressed.has('KeyC') || pressed.has('ControlLeft') || pressed.has('ControlRight')
  const up = Number(pressed.has('Space')) - Number(descending)
  const length = Math.hypot(forward, right, up)
  if (!length || !elapsed) return

  const sprint = pressed.has('ShiftLeft') || pressed.has('ShiftRight')
  const distance = flightSpeed * (sprint ? 2 : 1) * elapsed / length
  return { forward: forward * distance, right: right * distance, up: up * distance }
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))
}

function isButtonLikeTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) return false
  return Boolean(target.closest('button, a, summary'))
}

export function createBoard3DScene(
  viewport: HTMLDivElement,
  board: Board3D,
  marker: string | null,
  { canNavigate, canEdit, onEdit, onError, onState, onGraphicsStatus }: {
    canNavigate: () => boolean
    canEdit: () => boolean
    onEdit: (edit: Board3DEdit) => void | Promise<void>
    onError: (message: string) => void
    onState: (state: Board3DEditorState) => void
    onGraphicsStatus: (message: string) => void
  },
) {
  const renderer = new WebGLRenderer({ alpha: true })
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; touch-action:none;'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const ambient = new AmbientLight('#fffcf0', 0.85)
  const daylight = new DirectionalLight('#fffcf0', 1.45)
  daylight.position.set(-3, 7, 5)
  let highlightColor = '#4385be'
  let dangerColor = '#af3029'
  const blocks = createBoard3DBlocks(board.cells)
  const models = createBoard3DModels(blocks.material, marker, () => {
    if (gizmoSession) models.preview(gizmoSession.origin, gizmoSession.modelId, gizmoSession.angles)
    requestRender()
  }, onError)
  scene.add(ambient, daylight, blocks.object, models.object)

  function paletteColor(name: string, fallback: string) {
    if (!getComputedStyle(viewport).getPropertyValue(`--${name}`).trim()) return fallback
    canvas.style.color = `var(--${name})`
    return getComputedStyle(canvas).color || fallback
  }

  function refreshColors() {
    const lightColor = paletteColor('board3d-light', '#fffcf0')
    highlightColor = paletteColor('board3d-highlight', '#4385be')
    dangerColor = paletteColor('danger', '#af3029')
    const blockColor = paletteColor('board3d-block', '#878580')
    ambient.color.set(lightColor)
    daylight.color.set(lightColor)
    blocks.material.color.set(blockColor)
    models.ghostMaterial.color.set(highlightColor)
    blocks.outline.material.color.set(tool === 'remove' ? dangerColor : highlightColor)
    requestRender()
  }

  const camera = new PerspectiveCamera(65, 1, 0.05, 150)
  camera.rotation.order = 'YXZ'
  const { x, y, z } = board.anchor
  camera.position.set(x - 2.25, y + 3, z - 2.25)
  camera.lookAt(x, y, z)
  let yaw = camera.rotation.y
  let pitch = camera.rotation.x

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  const rightVec = new Vector3()
  const forwardVec = new Vector3()
  const upVec = new Vector3()
  const lookVec = new Vector3()

  let tool: Board3DTool = 'build'
  let selectedModel = ''
  let selectedAxis: Board3DAxis = 'y'
  let placementRotation: Board3DRotation = { ...noRotation }
  let gizmoMode = false
  let gizmoSession: GizmoSession | undefined
  let pointer: Board3DPointer | undefined
  let drag: { mode: 'look' | 'pan'; pointerId: number; lastX: number; lastY: number } | undefined
  let hoverDirty = true
  let needsRender = true
  let disposed = false
  let contextLost = false
  let size: { width: number; height: number } | undefined
  let pendingSize = false
  let lastFrame: number | undefined
  let frame = 0

  function scheduleFrame() {
    if (!frame && !disposed && !contextLost && !document.hidden) frame = requestAnimationFrame(animate)
  }

  function requestRender() {
    needsRender = true
    scheduleFrame()
  }

  function emitState() {
    const activeRotation = gizmoSession ? gizmoSession.angles : placementRotation
    const gizmo = gizmoSession && size
      ? projectRotationGizmo(camera, gizmoSession.origin, gizmoSession.angles, selectedAxis, size.width, size.height)
      : null
    onState({
      tool,
      axis: selectedAxis,
      rotation: { ...activeRotation },
      gizmo,
      gizmoMode,
    })
  }

  function updateHoverVisuals() {
    hoverDirty = false
    if (gizmoSession) {
      models.setGhost()
      blocks.outline.position.set(gizmoSession.origin.x, gizmoSession.origin.y, gizmoSession.origin.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
      return
    }
    if (!pointer || drag) {
      blocks.outline.visible = false
      models.setGhost()
      return
    }
    const hit = blocks.pick(camera, pointer)
    if (!hit) {
      blocks.outline.visible = false
      models.setGhost()
      return
    }
    if (tool === 'build') {
      const target: Board3DCell = {
        x: hit.block.x + hit.normal.x,
        y: hit.block.y + hit.normal.y,
        z: hit.block.z + hit.normal.z,
      }
      blocks.outline.position.set(hit.block.x, hit.block.y, hit.block.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
      if (!blocks.hasCell(target)) {
        models.setGhost(target, selectedModel, placementRotation)
      } else {
        models.setGhost()
      }
      return
    }
    models.setGhost()
    if (tool === 'rotate') {
      if (!hit.block.modelId || sameBoard3DCell(hit.block, board.anchor)) {
        blocks.outline.visible = false
        return
      }
      blocks.outline.position.set(hit.block.x, hit.block.y, hit.block.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
      return
    }
    if (sameBoard3DCell(hit.block, board.anchor)) {
      blocks.outline.visible = false
      return
    }
    blocks.outline.position.set(hit.block.x, hit.block.y, hit.block.z)
    blocks.outline.material.color.set(dangerColor)
    blocks.outline.visible = true
  }

  function markHoverDirty() {
    hoverDirty = true
    requestRender()
  }

  function animate(now: number) {
    frame = 0
    const elapsed = Math.min((now - (lastFrame ?? now)) / 1000, 0.05)
    const step = canNavigate() ? board3DFlightStep(pressed, 1) : undefined
    lastFrame = step ? now : undefined
    if (step) {
      camera.updateMatrix()
      rightVec.setFromMatrixColumn(camera.matrix, 0)
      forwardVec.crossVectors(camera.up, rightVec)
      camera.position.addScaledVector(forwardVec, step.forward * elapsed)
      camera.position.addScaledVector(rightVec, step.right * elapsed)
      camera.position.y += step.up * elapsed
      hoverDirty = true
      needsRender = true
      if (gizmoSession) emitState()
      scheduleFrame()
    }
    if (pendingSize && size) {
      const { width, height } = size
      const ratio = Math.min(window.devicePixelRatio, 1.25, Math.sqrt(maxFramePixels / (width * height)), 4096 / width, 4096 / height)
      renderer.setDrawingBufferSize(width, height, ratio)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      pendingSize = false
      if (gizmoSession) emitState()
    }
    if (!needsRender || !size) return
    if (hoverDirty) updateHoverVisuals()
    needsRender = false
    renderer.render(scene, camera)
  }

  function updatePointer(event: MouseEvent | PointerEvent | WheelEvent) {
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    pointer = {
      x: ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      y: -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    }
  }

  function rotateBlockBy(block: Board3DBlock, axis: Board3DAxis, steps: number) {
    if (!block.modelId || sameBoard3DCell(block, board.anchor) || !canEdit()) return
    const current = block.rotation ?? noRotation
    const next = normalizeBoard3DRotation({ ...current, [axis]: current[axis] + steps })
    onEdit({ action: 'rotate', origin: { x: block.x, y: block.y, z: block.z }, rotation: next })
  }

  function openGizmoOn(block: Board3DBlock) {
    if (!size || !block.modelId || sameBoard3DCell(block, board.anchor) || !canEdit()) return
    if (gizmoSession) finishRotation(true)
    const before = block.rotation ? { ...block.rotation } : { ...noRotation }
    gizmoSession = {
      origin: { x: block.x, y: block.y, z: block.z },
      modelId: block.modelId,
      before,
      angles: { ...before },
    }
    hoverDirty = true
    emitState()
    requestRender()
  }

  function finishRotation(confirm: boolean) {
    if (!gizmoSession) return
    const { origin, modelId, before, angles } = gizmoSession
    gizmoSession = undefined
    hoverDirty = true
    emitState()
    const restore = () => {
      if (disposed) return
      models.preview(origin, modelId)
      requestRender()
    }
    const changed = before.x !== angles.x || before.y !== angles.y || before.z !== angles.z
    if (confirm && changed && canEdit()) {
      void Promise.resolve(onEdit({ action: 'rotate', origin, rotation: { ...angles } })).finally(restore)
    } else {
      restore()
    }
  }

  function chooseRotationAxis(axis: Board3DAxis) {
    if (selectedAxis === axis) return
    selectedAxis = axis
    emitState()
  }

  function turnRotation(steps: number, axis = selectedAxis) {
    if (!steps) return
    if (gizmoSession) {
      gizmoSession.angles = normalizeBoard3DRotation({
        ...gizmoSession.angles,
        [axis]: gizmoSession.angles[axis] + steps,
      })
      models.preview(gizmoSession.origin, gizmoSession.modelId, gizmoSession.angles)
      emitState()
      requestRender()
      return
    }
    if ((tool === 'rotate' || (tool === 'build' && !selectedModel)) && pointer) {
      const hit = blocks.pick(camera, pointer)
      if (hit?.block.modelId) {
        rotateBlockBy(hit.block, axis, steps)
        return
      }
    }
    placementRotation = normalizeBoard3DRotation({
      ...placementRotation,
      [axis]: placementRotation[axis] + steps,
    })
    hoverDirty = true
    emitState()
    requestRender()
  }

  function resetRotation() {
    if (gizmoSession) {
      gizmoSession.angles = { ...noRotation }
      models.preview(gizmoSession.origin, gizmoSession.modelId, gizmoSession.angles)
      emitState()
      requestRender()
      return
    }
    placementRotation = { ...noRotation }
    hoverDirty = true
    emitState()
    requestRender()
  }

  function setTool(next: Board3DTool) {
    if (gizmoSession) finishRotation(true)
    if (tool === next) return
    tool = next
    hoverDirty = true
    emitState()
    requestRender()
  }

  function toggleGizmoMode() {
    if (gizmoSession) {
      finishRotation(true)
      return
    }
    if (pointer) {
      const hit = blocks.pick(camera, pointer)
      if (hit?.block.modelId && !sameBoard3DCell(hit.block, board.anchor)) {
        openGizmoOn(hit.block)
        return
      }
    }
    gizmoMode = !gizmoMode
    emitState()
  }

  function setSelectedModel(modelId: string) {
    if (selectedModel === modelId) return
    selectedModel = modelId
    markHoverDirty()
  }

  function pause() {
    drag = undefined
    canvas.style.cursor = ''
    pressed.clear()
    if (!disposed && gizmoSession) finishRotation(false)
    cancelAnimationFrame(frame)
    frame = 0
    lastFrame = undefined
  }

  function removeHovered() {
    if (!pointer || !canEdit()) return
    const hit = blocks.pick(camera, pointer)
    if (!hit || sameBoard3DCell(hit.block, board.anchor)) return
    onEdit({ action: 'remove', origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z } })
  }

  function endDrag(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return
    drag = undefined
    canvas.style.cursor = ''
    markHoverDirty()
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (contextLost || !canNavigate()) return
    canvas.focus({ preventScroll: true })
    updatePointer(event)
    if (event.button === 2 || event.button === 1) {
      event.preventDefault()
      drag = {
        mode: event.button === 2 ? 'look' : 'pan',
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
      }
      canvas.setPointerCapture?.(event.pointerId)
      canvas.style.cursor = 'grabbing'
      markHoverDirty()
      return
    }
    if (event.button !== 0) return
    if (gizmoSession) {
      finishRotation(true)
      return
    }
    if (!canEdit()) return
    const hit = blocks.pick(camera, pointer)
    if (!hit) return
    if (event.altKey || tool === 'remove') {
      if (!sameBoard3DCell(hit.block, board.anchor)) {
        onEdit({ action: 'remove', origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z } })
      }
      return
    }
    if (tool === 'rotate') {
      if (!hit.block.modelId || sameBoard3DCell(hit.block, board.anchor)) return
      if (gizmoMode) {
        openGizmoOn(hit.block)
      } else {
        rotateBlockBy(hit.block, selectedAxis, event.shiftKey ? 1 : 2)
      }
      return
    }
    const target: Board3DCell = {
      x: hit.block.x + hit.normal.x,
      y: hit.block.y + hit.normal.y,
      z: hit.block.z + hit.normal.z,
    }
    if (blocks.hasCell(target)) return
    const edit: Board3DEdit = {
      action: 'add',
      origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z },
      face: hit.normal,
    }
    if (selectedModel) {
      edit.modelId = selectedModel
      if (hasBoard3DRotation(placementRotation)) edit.rotation = { ...placementRotation }
    }
    onEdit(edit)
  }, options)

  canvas.addEventListener('pointermove', (event) => {
    updatePointer(event)
    if (drag && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.lastX
      const dy = event.clientY - drag.lastY
      drag.lastX = event.clientX
      drag.lastY = event.clientY
      if (drag.mode === 'look') {
        yaw -= dx * lookSensitivity
        pitch = MathUtils.clamp(pitch - dy * lookSensitivity, -maxPitch, maxPitch)
        camera.rotation.set(pitch, yaw, 0, 'YXZ')
      } else {
        camera.updateMatrix()
        rightVec.setFromMatrixColumn(camera.matrix, 0)
        upVec.setFromMatrixColumn(camera.matrix, 1)
        camera.position.addScaledVector(rightVec, -dx * panSensitivity)
        camera.position.addScaledVector(upVec, dy * panSensitivity)
      }
      if (gizmoSession) emitState()
      requestRender()
      return
    }
    markHoverDirty()
  }, options)

  canvas.addEventListener('pointerup', endDrag, options)
  canvas.addEventListener('lostpointercapture', endDrag, options)
  canvas.addEventListener('pointerleave', () => {
    if (drag) return
    pointer = undefined
    markHoverDirty()
  }, options)

  canvas.addEventListener('wheel', (event) => {
    if (contextLost || !canNavigate()) return
    event.preventDefault()
    updatePointer(event)
    if (event.altKey) {
      const stepSize = event.shiftKey ? 1 : 2
      turnRotation(event.deltaY > 0 ? stepSize : -stepSize)
      return
    }
    camera.getWorldDirection(lookVec)
    const magnitude = Math.min(Math.abs(event.deltaY), 120) / 100
    const zoomDistance = (event.shiftKey ? 1.8 : 0.95) * Math.max(0.35, magnitude)
    camera.position.addScaledVector(lookVec, event.deltaY < 0 ? zoomDistance : -zoomDistance)
    if (gizmoSession) emitState()
    markHoverDirty()
  }, { ...options, passive: false })

  viewport.addEventListener('contextmenu', (event) => {
    event.preventDefault()
  }, options)

  window.addEventListener('keydown', (event) => {
    if (contextLost || !canNavigate() || event.metaKey) return
    if (isEditableTarget(event.target)) return
    if (event.code === 'Escape' && gizmoSession) {
      event.preventDefault()
      finishRotation(false)
      return
    }
    if (event.code === 'Enter' && gizmoSession && !isButtonLikeTarget(event.target)) {
      event.preventDefault()
      finishRotation(true)
      return
    }
    if (!event.ctrlKey && !event.altKey) {
      if (event.code === 'Digit1') { event.preventDefault(); setTool('build'); return }
      if (event.code === 'Digit2') { event.preventDefault(); setTool('rotate'); return }
      if (event.code === 'Digit3') { event.preventDefault(); setTool('remove'); return }
      if (event.code === 'KeyG' && !event.repeat) { event.preventDefault(); toggleGizmoMode(); return }
      if ((event.code === 'Delete' || event.code === 'Backspace') && !event.repeat) {
        event.preventDefault()
        removeHovered()
        return
      }
      if (event.code === 'Digit0' && !event.repeat) {
        event.preventDefault()
        resetRotation()
        return
      }
      const axis = rotationKeys.get(event.code)
      if (axis) {
        event.preventDefault()
        chooseRotationAxis(axis)
        return
      }
      if (event.code === 'KeyQ' || event.code === 'KeyE' || event.code === 'KeyR') {
        event.preventDefault()
        if (event.repeat) return
        const stepSize = event.shiftKey ? 1 : 2
        turnRotation(event.code === 'KeyQ' ? -stepSize : stepSize)
        return
      }
      if (gizmoSession && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) {
        event.preventDefault()
        if (!event.repeat) turnRotation(event.code === 'ArrowLeft' ? -1 : 1)
        return
      }
    }
    if (!movementKeys.has(event.code)) return
    if (event.code === 'Space' && isButtonLikeTarget(event.target)) return
    if (event.ctrlKey && event.code !== 'ControlLeft' && event.code !== 'ControlRight') return
    event.preventDefault()
    if (!event.repeat) {
      pressed.add(event.code)
      scheduleFrame()
    }
  }, options)

  window.addEventListener('keyup', (event) => {
    pressed.delete(event.code)
  }, options)

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
    else if (needsRender) scheduleFrame()
  }, options)
  window.addEventListener('blur', pause, options)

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
    if (gizmoSession) {
      const stillExists = blocks.getCell(gizmoSession.origin)
      if (!stillExists?.modelId) {
        gizmoSession = undefined
        emitState()
      } else {
        models.preview(gizmoSession.origin, gizmoSession.modelId, gizmoSession.angles)
      }
    }
    markHoverDirty()
  }

  function dispose() {
    disposed = true
    events.abort()
    pause()
    resize.disconnect()
    models.dispose()
    blocks.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  refreshColors()
  models.setCells(board.cells)
  resizeTo(viewport.clientWidth, viewport.clientHeight)
  emitState()
  return {
    pause,
    setCells,
    setSelectedModel,
    setTool,
    chooseRotationAxis,
    turnRotation,
    resetRotation,
    toggleGizmoMode,
    finishRotation,
    refreshColors,
    dispose,
  }
}
