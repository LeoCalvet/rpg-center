import {
  DirectionalLight, GridHelper, HemisphereLight, MathUtils, OrthographicCamera,
  PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import type { OrthographicCamera as OrthoCam, PerspectiveCamera as PerspCam } from 'three'
import {
  board3DCellKey, createBoard3DBlocks, hasBoard3DRotation, normalizeBoard3DRotation, sameBoard3DCell,
} from './board3d-blocks'
import type {
  Board3D, Board3DBlock, Board3DCell, Board3DEdit, Board3DPointer, Board3DRotation,
} from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'
import type { Board3DModelMeta } from './board3d-models'
import { projectRotationGizmo } from './board3d-rotation-gizmo'
import type { Board3DAxis, RotationGizmo } from './board3d-rotation-gizmo'

const panSpeed = 10
const maxFramePixels = 1920 * 1080
const orbitSensitivity = 0.0065
const minElevation = 0.08
const maxElevation = Math.PI * 0.485
const minDistance = 2.4
const maxDistance = 90
const noRotation: Board3DRotation = { x: 0, y: 0, z: 0 }
const rotationKeys = new Map<string, Board3DAxis>([
  ['KeyX', 'x'], ['KeyY', 'y'], ['KeyZ', 'z'],
])
const panKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight',
])

export type Board3DTool = 'build' | 'rotate' | 'remove'
export type Board3DProjection = 'perspective' | 'orthographic'
export type Board3DEditorState = {
  tool: Board3DTool
  axis: Board3DAxis
  rotation: Board3DRotation
  buildY: number
  cutAbove: boolean
  projection: Board3DProjection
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

export function board3DPanStep(pressed: ReadonlySet<string>, elapsed: number) {
  const forward = Number(pressed.has('KeyW') || pressed.has('ArrowUp')) -
    Number(pressed.has('KeyS') || pressed.has('ArrowDown'))
  const right = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) -
    Number(pressed.has('KeyA') || pressed.has('ArrowLeft'))
  const length = Math.hypot(forward, right)
  if (!length || !elapsed) return
  const sprint = pressed.has('ShiftLeft') || pressed.has('ShiftRight')
  const distance = panSpeed * (sprint ? 2 : 1) * elapsed / length
  return { forward: forward * distance, right: right * distance }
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
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; touch-action:none;'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const hemi = new HemisphereLight('#e8f1ff', '#263042', 0.9)
  const sun = new DirectionalLight('#ffffff', 1.45)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.left = -22
  sun.shadow.camera.right = 22
  sun.shadow.camera.top = 22
  sun.shadow.camera.bottom = -22
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 90
  sun.shadow.bias = -0.0006
  const rim = new DirectionalLight('#a5c8ff', 0.35)
  rim.position.set(16, 12, -18)
  scene.add(hemi, sun, sun.target, rim)

  let highlightColor = '#60a5fa'
  let dangerColor = '#f87171'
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
      mat.opacity = 0.52
    }
    scene.add(grid)
    syncGridPosition()
  }

  function refreshColors() {
    const lightColor = paletteColor('board3d-light', '#ffffff')
    const skyColor = paletteColor('board3d-sky', '#9ec5fe')
    const groundColor = paletteColor('board3d-ground', '#263042')
    highlightColor = paletteColor('board3d-highlight', '#60a5fa')
    dangerColor = paletteColor('danger', '#f87171')
    const blockColor = paletteColor('board3d-block', '#8b97ad')
    hemi.color.set(skyColor)
    hemi.groundColor.set(groundColor)
    sun.color.set(lightColor)
    blocks.material.color.set(blockColor)
    models.ghostMaterial.color.set(highlightColor)
    blocks.outline.material.color.set(tool === 'remove' ? dangerColor : highlightColor)
    rebuildGrid()
    requestRender()
  }

  // Câmera dupla (Perspectiva e Ortográfica isométrica) orbitando um ponto focal (target).
  const perspectiveCam = new PerspectiveCamera(46, 1, 0.1, 220)
  const orthoCam = new OrthographicCamera(-8, 8, 8, -8, -100, 220)
  let projection: Board3DProjection = 'perspective'
  let activeCamera: PerspCam | OrthoCam = perspectiveCam

  const target = new Vector3(board.anchor.x, board.anchor.y, board.anchor.z)
  let azimuth = -Math.PI * 0.72
  let elevation = 0.62
  let distance = 15

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  const rightVec = new Vector3()
  const forwardVec = new Vector3()

  let tool: Board3DTool = 'build'
  let selectedModel = ''
  let selectedAxis: Board3DAxis = 'y'
  let placementRotation: Board3DRotation = { ...noRotation }
  let buildY = board.anchor.y
  let cutAbove = false
  let gizmoMode = false
  let gizmoSession: GizmoSession | undefined
  let pointer: Board3DPointer | undefined
  let spacePanning = false
  let drag: {
    mode: 'orbit' | 'pan' | 'paint' | 'erase'
    pointerId: number
    lastX: number
    lastY: number
    moved: boolean
    visited: Set<string>
  } | undefined
  let lastRightClickAt = 0
  let hoverDirty = true
  let needsRender = true
  let disposed = false
  let contextLost = false
  let size: { width: number; height: number } | undefined
  let pendingSize = false
  let lastFrame: number | undefined
  let frame = 0

  function syncGridPosition() {
    if (!grid) return
    // Alinha as linhas da grade às fronteiras inteiras dos blocos (±0.5) e ao piso do nível buildY.
    grid.position.set(Math.round(target.x) + 0.5, buildY - 0.502, Math.round(target.z) + 0.5)
  }

  function updateCamera() {
    const cosEl = Math.cos(elevation)
    const offsetX = Math.sin(azimuth) * cosEl * distance
    const offsetY = Math.sin(elevation) * distance
    const offsetZ = Math.cos(azimuth) * cosEl * distance

    perspectiveCam.position.set(target.x + offsetX, target.y + offsetY, target.z + offsetZ)
    perspectiveCam.lookAt(target)

    orthoCam.position.copy(perspectiveCam.position)
    orthoCam.lookAt(target)
    if (size && size.height > 0) {
      const aspect = size.width / size.height
      const frustumH = distance * 0.72
      orthoCam.left = (-frustumH * aspect) / 2
      orthoCam.right = (frustumH * aspect) / 2
      orthoCam.top = frustumH / 2
      orthoCam.bottom = -frustumH / 2
      orthoCam.updateProjectionMatrix()
    }

    activeCamera = projection === 'orthographic' ? orthoCam : perspectiveCam
    sun.position.set(target.x - 16, target.y + 28, target.z + 14)
    sun.target.position.copy(target)
    sun.target.updateMatrixWorld()
    syncGridPosition()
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
      ? projectRotationGizmo(activeCamera, gizmoSession.origin, gizmoSession.angles, selectedAxis, size.width, size.height)
      : null
    onState({
      tool,
      axis: selectedAxis,
      rotation: { ...activeRotation },
      buildY,
      cutAbove,
      projection,
      gizmo,
      gizmoMode,
    })
  }

  function resolveBuildTarget(ptr: Board3DPointer): { edit: Board3DEdit; targetCell: Board3DCell; highlightCell: Board3DCell } | undefined {
    const hit = blocks.pick(activeCamera, ptr)
    if (hit) {
      const dest: Board3DCell = {
        x: hit.block.x + hit.normal.x,
        y: hit.block.y + hit.normal.y,
        z: hit.block.z + hit.normal.z,
      }
      if (!blocks.hasCell(dest) && (!cutAbove || dest.y <= buildY)) {
        const edit: Board3DEdit = {
          action: 'add',
          origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z },
          face: hit.normal,
        }
        if (selectedModel) {
          edit.modelId = selectedModel
          if (hasBoard3DRotation(placementRotation)) edit.rotation = { ...placementRotation }
        }
        return { edit, targetCell: dest, highlightCell: hit.block }
      }
    }
    const planeCell = blocks.pickPlane(activeCamera, ptr, buildY, {
      x: Math.round(target.x),
      y: buildY,
      z: Math.round(target.z),
    })
    if (!planeCell || blocks.hasCell(planeCell)) return
    const edit: Board3DEdit = { action: 'place', origin: planeCell }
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
    if (!pointer || (drag && (drag.mode === 'orbit' || drag.mode === 'pan'))) {
      blocks.outline.visible = false
      models.setGhost()
      return
    }
    if (tool === 'build') {
      const resolved = resolveBuildTarget(pointer)
      if (!resolved) {
        blocks.outline.visible = false
        models.setGhost()
        return
      }
      blocks.outline.position.set(resolved.highlightCell.x, resolved.highlightCell.y, resolved.highlightCell.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
      models.setGhost(resolved.targetCell, selectedModel, placementRotation)
      return
    }
    models.setGhost()
    const hit = blocks.pick(activeCamera, pointer)
    if (!hit || sameBoard3DCell(hit.block, board.anchor)) {
      blocks.outline.visible = false
      return
    }
    if (tool === 'rotate') {
      if (!hit.block.modelId) {
        blocks.outline.visible = false
        return
      }
      blocks.outline.position.set(hit.block.x, hit.block.y, hit.block.z)
      blocks.outline.material.color.set(highlightColor)
      blocks.outline.visible = true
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
    const step = canNavigate() ? board3DPanStep(pressed, 1) : undefined
    lastFrame = step ? now : undefined
    if (step) {
      // Desliza o ponto focal horizontalmente na direção da câmera (estilo RTS / TaleSpire).
      forwardVec.set(-Math.sin(azimuth), 0, -Math.cos(azimuth)).normalize()
      rightVec.set(Math.cos(azimuth), 0, -Math.sin(azimuth)).normalize()
      target.addScaledVector(forwardVec, step.forward * elapsed)
      target.addScaledVector(rightVec, step.right * elapsed)
      updateCamera()
      hoverDirty = true
      needsRender = true
      if (gizmoSession) emitState()
      scheduleFrame()
    }
    if (pendingSize && size) {
      const { width, height } = size
      const ratio = Math.min(window.devicePixelRatio, 1.5, Math.sqrt(maxFramePixels / (width * height)), 4096 / width, 4096 / height)
      renderer.setDrawingBufferSize(width, height, ratio)
      perspectiveCam.aspect = width / height
      perspectiveCam.updateProjectionMatrix()
      pendingSize = false
      updateCamera()
      if (gizmoSession) emitState()
    }
    if (!needsRender || !size) return
    if (hoverDirty) updateHoverVisuals()
    needsRender = false
    renderer.render(scene, activeCamera)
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
      const hit = blocks.pick(activeCamera, pointer)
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

  function setBuildY(nextY: number) {
    const clamped = Math.max(-64, Math.min(64, Math.round(nextY)))
    if (buildY === clamped) return
    const delta = clamped - buildY
    buildY = clamped
    target.y += delta
    if (cutAbove) {
      blocks.setCutHeight(buildY)
      models.setCutHeight(buildY)
    }
    updateCamera()
    hoverDirty = true
    emitState()
    requestRender()
  }

  function toggleCutAbove() {
    cutAbove = !cutAbove
    const limit = cutAbove ? buildY : null
    blocks.setCutHeight(limit)
    models.setCutHeight(limit)
    hoverDirty = true
    emitState()
    requestRender()
  }

  function toggleProjection() {
    projection = projection === 'perspective' ? 'orthographic' : 'perspective'
    updateCamera()
    hoverDirty = true
    emitState()
    requestRender()
  }

  function focusAt(cell?: Board3DCell) {
    const focus = cell ?? board.anchor
    target.set(focus.x, focus.y, focus.z)
    buildY = focus.y
    if (cutAbove) {
      blocks.setCutHeight(buildY)
      models.setCutHeight(buildY)
    }
    if (!cell) {
      azimuth = -Math.PI * 0.72
      elevation = 0.62
      distance = 15
    }
    updateCamera()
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
      const hit = blocks.pick(activeCamera, pointer)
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

  function setCatalog(entries: Map<string, Board3DModelMeta>) {
    models.setCatalog(entries)
    markHoverDirty()
  }

  function pause() {
    drag = undefined
    spacePanning = false
    canvas.style.cursor = ''
    pressed.clear()
    if (!disposed && gizmoSession) finishRotation(false)
    cancelAnimationFrame(frame)
    frame = 0
    lastFrame = undefined
  }

  function removeHovered() {
    if (!pointer || !canEdit()) return
    const hit = blocks.pick(activeCamera, pointer)
    if (!hit || sameBoard3DCell(hit.block, board.anchor)) return
    onEdit({ action: 'remove', origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z } })
  }

  function applyPaintAt(ptr: Board3DPointer, visited: Set<string>) {
    const resolved = resolveBuildTarget(ptr)
    if (!resolved) return
    const key = board3DCellKey(resolved.targetCell)
    if (visited.has(key)) return
    visited.add(key)
    onEdit(resolved.edit)
  }

  function applyEraseAt(ptr: Board3DPointer, visited: Set<string>) {
    const hit = blocks.pick(activeCamera, ptr)
    if (!hit || sameBoard3DCell(hit.block, board.anchor)) return
    const key = board3DCellKey(hit.block)
    if (visited.has(key)) return
    visited.add(key)
    onEdit({ action: 'remove', origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z } })
  }

  function endDrag(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return
    const finished = drag
    drag = undefined
    canvas.style.cursor = spacePanning ? 'grab' : ''
    // Duplo clique com botão direito (sem arrastar) foca no bloco apontado, estilo TaleSpire.
    if (finished.mode === 'orbit' && !finished.moved) {
      const now = performance.now()
      if (now - lastRightClickAt < 340 && pointer) {
        lastRightClickAt = 0
        const hit = blocks.pick(activeCamera, pointer)
        if (hit) focusAt(hit.block)
      } else {
        lastRightClickAt = now
      }
    }
    markHoverDirty()
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (contextLost || !canNavigate()) return
    canvas.focus({ preventScroll: true })
    updatePointer(event)
    // Pan com botão do meio, Shift+Botão direito ou Espaço+Botão esquerdo.
    if (event.button === 1 || (event.button === 2 && event.shiftKey) || (event.button === 0 && spacePanning)) {
      event.preventDefault()
      drag = {
        mode: 'pan',
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
        visited: new Set(),
      }
      canvas.setPointerCapture?.(event.pointerId)
      canvas.style.cursor = 'grabbing'
      markHoverDirty()
      return
    }
    // Orbit com botão direito (padrão MagicaVoxel / Blockbench).
    if (event.button === 2) {
      event.preventDefault()
      drag = {
        mode: 'orbit',
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
        visited: new Set(),
      }
      canvas.setPointerCapture?.(event.pointerId)
      canvas.style.cursor = 'grabbing'
      markHoverDirty()
      return
    }
    if (event.button !== 0 || !pointer) return
    if (gizmoSession) {
      finishRotation(true)
      return
    }
    if (!canEdit()) return

    if (event.altKey || tool === 'remove') {
      const visited = new Set<string>()
      applyEraseAt(pointer, visited)
      drag = { mode: 'erase', pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY, moved: false, visited }
      canvas.setPointerCapture?.(event.pointerId)
      return
    }
    if (tool === 'rotate') {
      const hit = blocks.pick(activeCamera, pointer)
      if (!hit?.block.modelId || sameBoard3DCell(hit.block, board.anchor)) return
      if (gizmoMode) openGizmoOn(hit.block)
      else rotateBlockBy(hit.block, selectedAxis, event.shiftKey ? 1 : 2)
      return
    }

    const visited = new Set<string>()
    applyPaintAt(pointer, visited)
    // Só habilita pintura contínua por arraste para blocos 1x1x1 (evita empilhar modelos grandes sem querer).
    if (!selectedModel || !models.isMultiBlock(selectedModel)) {
      drag = { mode: 'paint', pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY, moved: false, visited }
      canvas.setPointerCapture?.(event.pointerId)
    }
  }, options)

  canvas.addEventListener('pointermove', (event) => {
    updatePointer(event)
    if (drag && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.lastX
      const dy = event.clientY - drag.lastY
      if (Math.hypot(dx, dy) > 2) drag.moved = true
      drag.lastX = event.clientX
      drag.lastY = event.clientY

      if (drag.mode === 'orbit') {
        azimuth -= dx * orbitSensitivity
        elevation = MathUtils.clamp(elevation + dy * orbitSensitivity, minElevation, maxElevation)
        updateCamera()
        if (gizmoSession) emitState()
        requestRender()
        return
      }
      if (drag.mode === 'pan') {
        const panScale = distance * 0.0017
        forwardVec.set(-Math.sin(azimuth), 0, -Math.cos(azimuth)).normalize()
        rightVec.set(Math.cos(azimuth), 0, -Math.sin(azimuth)).normalize()
        target.addScaledVector(rightVec, -dx * panScale)
        target.addScaledVector(forwardVec, dy * panScale)
        updateCamera()
        if (gizmoSession) emitState()
        requestRender()
        return
      }
      if (drag.mode === 'paint' && pointer && canEdit()) {
        applyPaintAt(pointer, drag.visited)
        markHoverDirty()
        return
      }
      if (drag.mode === 'erase' && pointer && canEdit()) {
        applyEraseAt(pointer, drag.visited)
        markHoverDirty()
        return
      }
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
    if (event.shiftKey) {
      // Shift + Roda sobe/desce o andar de construção (padrão TaleSpire).
      setBuildY(buildY + (event.deltaY < 0 ? 1 : -1))
      return
    }
    const factor = event.deltaY > 0 ? 1.12 : 1 / 1.12
    distance = MathUtils.clamp(distance * factor, minDistance, maxDistance)
    updateCamera()
    if (gizmoSession) emitState()
    markHoverDirty()
  }, { ...options, passive: false })

  viewport.addEventListener('contextmenu', (event) => {
    event.preventDefault()
  }, options)

  window.addEventListener('keydown', (event) => {
    if (contextLost || !canNavigate() || event.metaKey || event.ctrlKey) return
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
    if (!event.altKey) {
      if (event.code === 'Space' && !isButtonLikeTarget(event.target)) {
        event.preventDefault()
        spacePanning = true
        if (!drag) canvas.style.cursor = 'grab'
        return
      }
      if (event.code === 'Digit1') { event.preventDefault(); setTool('build'); return }
      if (event.code === 'Digit2') { event.preventDefault(); setTool('rotate'); return }
      if (event.code === 'Digit3') { event.preventDefault(); setTool('remove'); return }
      if (event.code === 'KeyG' && !event.repeat) { event.preventDefault(); toggleGizmoMode(); return }
      if (event.code === 'KeyH' && !event.repeat) { event.preventDefault(); toggleCutAbove(); return }
      if (event.code === 'KeyV' && !event.repeat) { event.preventDefault(); toggleProjection(); return }
      if ((event.code === 'KeyF' || event.code === 'Home') && !event.repeat) {
        event.preventDefault()
        const hit = pointer ? blocks.pick(activeCamera, pointer) : undefined
        focusAt(event.code === 'KeyF' ? hit?.block : undefined)
        return
      }
      if ((event.code === 'BracketRight' || event.code === 'PageUp') && !event.repeat) {
        event.preventDefault()
        setBuildY(buildY + 1)
        return
      }
      if ((event.code === 'BracketLeft' || event.code === 'PageDown') && !event.repeat) {
        event.preventDefault()
        setBuildY(buildY - 1)
        return
      }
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
    if (!panKeys.has(event.code)) return
    event.preventDefault()
    if (!event.repeat) {
      pressed.add(event.code)
      scheduleFrame()
    }
  }, options)

  window.addEventListener('keyup', (event) => {
    if (event.code === 'Space') {
      spacePanning = false
      if (!drag) canvas.style.cursor = ''
    }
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

  updateCamera()
  refreshColors()
  models.setCells(board.cells)
  resizeTo(viewport.clientWidth, viewport.clientHeight)
  emitState()
  return {
    pause,
    setCells,
    setCatalog,
    setSelectedModel,
    setTool,
    setBuildY,
    toggleCutAbove,
    toggleProjection,
    focusAt,
    chooseRotationAxis,
    turnRotation,
    resetRotation,
    toggleGizmoMode,
    finishRotation,
    refreshColors,
    dispose,
  }
}
