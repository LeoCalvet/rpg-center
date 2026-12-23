import {
  ACESFilmicToneMapping, Color, DirectionalLight, FogExp2, GridHelper, HemisphereLight,
  MathUtils, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import {
  createBoard3DBlocks, hasBoard3DRotation, normalizeBoard3DRotation, sameBoard3DCell,
} from './board3d-blocks'
import type {
  Board3D, Board3DBlock, Board3DCell, Board3DEdit, Board3DPointer, Board3DRotation,
} from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'
import type { Board3DModelMeta } from './board3d-models'
import { projectRotationGizmo } from './board3d-rotation-gizmo'
import type { Board3DAxis, RotationGizmo } from './board3d-rotation-gizmo'

const flightSpeed = 7
const maxFramePixels = 1920 * 1080
const lookSensitivity = 0.0048
const maxPitch = Math.PI * 0.48
const noRotation: Board3DRotation = { x: 0, y: 0, z: 0 }
const rotationKeys = new Map<string, Board3DAxis>([
  ['KeyX', 'x'], ['KeyY', 'y'], ['KeyZ', 'z'],
])
const flightKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyE', 'KeyQ', 'KeyC', 'Space',
  'ShiftLeft', 'ShiftRight',
])

export type Board3DEditorState = {
  rotateMode: boolean
  axis: Board3DAxis
  rotation: Board3DRotation
  gizmo: RotationGizmo | null
}
export type Board3DScene = ReturnType<typeof createBoard3DScene>

type GizmoSession = {
  origin: Board3DCell
  modelId: string
  before: Board3DRotation
  angles: Board3DRotation
}

export function board3DFlightStep(pressed: ReadonlySet<string>, elapsed: number) {
  const forward = Number(pressed.has('KeyW') || pressed.has('ArrowUp')) -
    Number(pressed.has('KeyS') || pressed.has('ArrowDown'))
  const right = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) -
    Number(pressed.has('KeyA') || pressed.has('ArrowLeft'))
  const up = Number(pressed.has('KeyE') || pressed.has('Space')) -
    Number(pressed.has('KeyQ') || pressed.has('KeyC'))
  const length = Math.hypot(forward, right, up)
  if (!length || !elapsed) return
  const sprint = pressed.has('ShiftLeft') || pressed.has('ShiftRight')
  const distance = flightSpeed * (sprint ? 2.2 : 1) * elapsed / length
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
  const renderer = new WebGLRenderer({ antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; touch-action:none;'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const sceneBg = new Color('#1b2230')
  scene.background = sceneBg
  scene.fog = new FogExp2(sceneBg, 0.012)

  // Iluminação estilo diorama (Tiny Glade / Townscaper): sol dourado quente + céu azulado + preenchimento frio.
  const hemi = new HemisphereLight('#b8d8ff', '#524438', 0.95)
  const sun = new DirectionalLight('#fff1d6', 1.85)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.left = -26
  sun.shadow.camera.right = 26
  sun.shadow.camera.top = 26
  sun.shadow.camera.bottom = -26
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 110
  sun.shadow.bias = -0.0006
  const rim = new DirectionalLight('#8cb8f0', 0.42)
  rim.position.set(18, 12, -20)
  scene.add(hemi, sun, sun.target, rim)

  let highlightColor = '#60a5fa'
  let grid: GridHelper | undefined

  const blocks = createBoard3DBlocks(board.cells)
  const models = createBoard3DModels(blocks.material, marker, () => {
    if (gizmoSession) models.preview(gizmoSession.origin, gizmoSession.modelId, gizmoSession.angles)
    requestRender()
  }, onError)
  scene.add(blocks.object, models.object)

  function paletteColor(name: string, fallback: string) {
    if (!getComputedStyle(viewport).getPropertyValue(`--${name}`).trim()) return fallback
    canvas.style.color = `var(--${name})`
    return getComputedStyle(canvas).color || fallback
  }

  function rebuildGrid() {
    if (grid) {
      scene.remove(grid)
      grid.geometry.dispose()
      ;(Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(mat => mat.dispose())
    }
    const major = paletteColor('board3d-grid-major', '#475569')
    const minor = paletteColor('board3d-grid', '#2b3446')
    grid = new GridHelper(48, 48, major, minor)
    const materials = Array.isArray(grid.material) ? grid.material : [grid.material]
    for (const mat of materials) {
      mat.transparent = true
      mat.opacity = 0.42
    }
    scene.add(grid)
    syncLightAndGrid()
  }

  function refreshColors() {
    const bg = paletteColor('board3d-background', '#1b2230')
    const blockColor = paletteColor('board3d-block', '#8f96a3')
    highlightColor = paletteColor('board3d-highlight', '#60a5fa')
    sceneBg.set(bg)
    if (scene.fog instanceof FogExp2) scene.fog.color.copy(sceneBg)
    blocks.setDefaultColor(blockColor)
    models.setDefaultColor(blockColor)
    blocks.outline.material.color.set(highlightColor)
    rebuildGrid()
    requestRender()
  }

  const camera = new PerspectiveCamera(48, 1, 0.08, 260)
  camera.rotation.order = 'YXZ'
  camera.position.set(board.anchor.x - 10, board.anchor.y + 9.5, board.anchor.z + 11)
  camera.lookAt(board.anchor.x, board.anchor.y, board.anchor.z)
  let yaw = camera.rotation.y
  let pitch = MathUtils.clamp(camera.rotation.x, -maxPitch, maxPitch)
  camera.rotation.set(pitch, yaw, 0, 'YXZ')

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  const rightVec = new Vector3()
  const upVec = new Vector3()
  const forwardVec = new Vector3()
  const lookVec = new Vector3()

  let rotateMode = false
  let selectedModel = ''
  let selectedColor = ''
  let selectedAxis: Board3DAxis = 'y'
  let placementRotation: Board3DRotation = { ...noRotation }
  let gizmoSession: GizmoSession | undefined
  let pointer: Board3DPointer | undefined
  let drag: {
    mode: 'look' | 'pan'
    pointerId: number
    lastX: number
    lastY: number
  } | undefined
  let hoverDirty = true
  let needsRender = true
  let disposed = false
  let contextLost = false
  let size: { width: number; height: number } | undefined
  let pendingSize = false
  let lastFrame: number | undefined
  let frame = 0

  function syncLightAndGrid() {
    camera.getWorldDirection(lookVec)
    const focusX = camera.position.x + lookVec.x * 10
    const focusZ = camera.position.z + lookVec.z * 10
    if (grid) {
      grid.position.set(Math.round(focusX) + 0.5, board.anchor.y - 0.502, Math.round(focusZ) + 0.5)
    }
    sun.target.position.set(focusX, board.anchor.y, focusZ)
    sun.target.updateMatrixWorld()
    sun.position.set(focusX - 18, board.anchor.y + 32, focusZ + 14)
  }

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
      rotateMode,
      axis: selectedAxis,
      rotation: { ...activeRotation },
      gizmo,
    })
  }

  function resolveBuildTarget(ptr: Board3DPointer): { edit: Board3DEdit; targetCell: Board3DCell; highlightCell: Board3DCell } | undefined {
    const hit = blocks.pick(camera, ptr)
    if (hit) {
      const dest: Board3DCell = {
        x: hit.block.x + hit.normal.x,
        y: hit.block.y + hit.normal.y,
        z: hit.block.z + hit.normal.z,
      }
      if (!blocks.hasCell(dest)) {
        const edit: Board3DEdit = {
          action: 'add',
          origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z },
          face: hit.normal,
        }
        if (selectedColor) edit.color = selectedColor
        if (selectedModel) {
          edit.modelId = selectedModel
          if (hasBoard3DRotation(placementRotation)) edit.rotation = { ...placementRotation }
        }
        return { edit, targetCell: dest, highlightCell: hit.block }
      }
    }
    camera.getWorldDirection(lookVec)
    const planeCell = blocks.pickPlane(camera, ptr, board.anchor.y, {
      x: Math.round(camera.position.x + lookVec.x * 10),
      y: board.anchor.y,
      z: Math.round(camera.position.z + lookVec.z * 10),
    })
    if (!planeCell || blocks.hasCell(planeCell)) return
    const edit: Board3DEdit = { action: 'place', origin: planeCell }
    if (selectedColor) edit.color = selectedColor
    if (selectedModel) {
      edit.modelId = selectedModel
      if (hasBoard3DRotation(placementRotation)) edit.rotation = { ...placementRotation }
    }
    return { edit, targetCell: planeCell, highlightCell: planeCell }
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
    if (rotateMode) {
      models.setGhost()
      const hit = blocks.pick(camera, pointer)
      if (!hit || !hit.block.modelId || sameBoard3DCell(hit.block, board.anchor)) {
        blocks.outline.visible = false
        canvas.style.cursor = ''
        return
      }
      blocks.outline.position.set(hit.block.x, hit.block.y, hit.block.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
      canvas.style.cursor = 'pointer'
      return
    }
    canvas.style.cursor = ''
    const resolved = resolveBuildTarget(pointer)
    if (!resolved) {
      blocks.outline.visible = false
      models.setGhost()
      return
    }
    blocks.outline.position.set(resolved.highlightCell.x, resolved.highlightCell.y, resolved.highlightCell.z)
    blocks.outline.material.color.set(highlightColor)
    blocks.outline.visible = true
    models.setGhost(resolved.targetCell, selectedModel, placementRotation, selectedColor || highlightColor)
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
      camera.getWorldDirection(forwardVec)
      forwardVec.y = 0
      if (forwardVec.lengthSq() > 1e-6) forwardVec.normalize()
      else forwardVec.crossVectors(camera.up, rightVec).normalize()
      camera.position.addScaledVector(forwardVec, step.forward * elapsed)
      camera.position.addScaledVector(rightVec, step.right * elapsed)
      camera.position.y += step.up * elapsed
      syncLightAndGrid()
      hoverDirty = true
      needsRender = true
      if (gizmoSession) emitState()
      scheduleFrame()
    }
    if (pendingSize && size) {
      const { width, height } = size
      const ratio = Math.min(window.devicePixelRatio, 1.5, Math.sqrt(maxFramePixels / (width * height)), 4096 / width, 4096 / height)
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

  function setRotateMode(next: boolean) {
    if (rotateMode === next) return
    if (!next && gizmoSession) finishRotation(true)
    rotateMode = next
    hoverDirty = true
    emitState()
    requestRender()
  }

  function toggleRotateMode() {
    if (gizmoSession) {
      finishRotation(true)
      rotateMode = false
      hoverDirty = true
      emitState()
      requestRender()
      return
    }
    if (!rotateMode && pointer) {
      const hit = blocks.pick(camera, pointer)
      if (hit?.block.modelId && !sameBoard3DCell(hit.block, board.anchor)) {
        rotateMode = true
        openGizmoOn(hit.block)
        return
      }
    }
    setRotateMode(!rotateMode)
  }

  function setSelectedModel(modelId: string) {
    if (selectedModel === modelId) return
    selectedModel = modelId
    // Ao escolher um item na biblioteca, volta para o modo de colocação se estava selecionando giro.
    if (rotateMode) setRotateMode(false)
    else markHoverDirty()
  }

  function setSelectedColor(color: string) {
    if (selectedColor === color) return
    selectedColor = color
    markHoverDirty()
  }

  function setCatalog(entries: Map<string, Board3DModelMeta>) {
    models.setCatalog(entries)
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
    if (gizmoSession && sameBoard3DCell(gizmoSession.origin, hit.block)) finishRotation(false)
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

    // Segurar botão do meio (scroll): olhar livre 360° (Shift + meio move no plano da tela).
    if (event.button === 1) {
      event.preventDefault()
      drag = {
        mode: event.shiftKey ? 'pan' : 'look',
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
      }
      canvas.setPointerCapture?.(event.pointerId)
      canvas.style.cursor = 'grabbing'
      markHoverDirty()
      return
    }
    // Botão direito: apaga 1 bloco sob o cursor.
    if (event.button === 2) {
      event.preventDefault()
      if (!canEdit()) return
      removeHovered()
      return
    }
    if (event.button !== 0 || !pointer) return
    if (!canEdit()) return

    // Modo Girar: clique esquerdo seleciona uma peça já colocada no mapa para girar com os anéis/botões.
    if (rotateMode) {
      const hit = blocks.pick(camera, pointer)
      if (hit?.block.modelId && !sameBoard3DCell(hit.block, board.anchor)) {
        openGizmoOn(hit.block)
      } else if (gizmoSession) {
        finishRotation(true)
      }
      return
    }

    if (gizmoSession) {
      finishRotation(true)
      return
    }

    // Modo normal: clique esquerdo coloca exatamente 1 bloco/peça.
    const resolved = resolveBuildTarget(pointer)
    if (resolved) onEdit(resolved.edit)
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
        syncLightAndGrid()
        if (gizmoSession) emitState()
        requestRender()
        return
      }
      camera.updateMatrix()
      rightVec.setFromMatrixColumn(camera.matrix, 0)
      upVec.setFromMatrixColumn(camera.matrix, 1)
      const panScale = 0.018
      camera.position.addScaledVector(rightVec, -dx * panScale)
      camera.position.addScaledVector(upVec, dy * panScale)
      syncLightAndGrid()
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
    const step = (event.shiftKey ? 2.4 : 1.15) * Math.max(0.35, magnitude)
    camera.position.addScaledVector(lookVec, event.deltaY < 0 ? step : -step)
    syncLightAndGrid()
    if (gizmoSession) emitState()
    markHoverDirty()
  }, { ...options, passive: false })

  viewport.addEventListener('contextmenu', (event) => {
    event.preventDefault()
  }, options)

  window.addEventListener('keydown', (event) => {
    if (contextLost || !canNavigate() || event.metaKey || event.ctrlKey) return
    if (isEditableTarget(event.target)) return
    if (event.code === 'Escape') {
      if (gizmoSession) {
        event.preventDefault()
        finishRotation(false)
        return
      }
      if (rotateMode) {
        event.preventDefault()
        setRotateMode(false)
        return
      }
    }
    if (event.code === 'Enter' && gizmoSession && !isButtonLikeTarget(event.target)) {
      event.preventDefault()
      finishRotation(true)
      return
    }
    if (!event.altKey) {
      if (event.code === 'KeyG' && !event.repeat) { event.preventDefault(); toggleRotateMode(); return }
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
      if (event.code === 'KeyR') {
        event.preventDefault()
        if (!event.repeat) turnRotation(event.shiftKey ? 1 : 2)
        return
      }
      if (gizmoSession) {
        const axis = rotationKeys.get(event.code)
        if (axis) {
          event.preventDefault()
          chooseRotationAxis(axis)
          return
        }
        if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
          event.preventDefault()
          if (!event.repeat) turnRotation(event.code === 'ArrowLeft' ? -1 : 1)
          return
        }
      }
    }
    if (!flightKeys.has(event.code)) return
    if (event.code === 'Space' && isButtonLikeTarget(event.target)) return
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
    if (grid) {
      grid.geometry.dispose()
      ;(Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(mat => mat.dispose())
    }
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
    setCatalog,
    setSelectedModel,
    setSelectedColor,
    setRotateMode,
    toggleRotateMode,
    chooseRotationAxis,
    turnRotation,
    resetRotation,
    finishRotation,
    refreshColors,
    dispose,
  }
}
