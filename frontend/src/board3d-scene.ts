import {
  ACESFilmicToneMapping, BoxGeometry, Color, DirectionalLight, EdgesGeometry, FogExp2,
  GridHelper, Group, HemisphereLight, LineBasicMaterial, LineSegments, MathUtils,
  Mesh, MeshBasicMaterial, PCFShadowMap, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from 'three'
import {
  board3DAutoRotation, board3DBlockExtent, createBoard3DBlocks, hasBoard3DRotation,
  maxBoard3DBatchItems, sameBoard3DCell,
} from './board3d-blocks'
import type {
  Board3D, Board3DBatchItem, Board3DBlock, Board3DCell, Board3DEdit, Board3DEntity,
  Board3DPointer, Board3DRotation,
} from './board3d-blocks'
import { createBoard3DModels } from './board3d-models'
import type { Board3DModelMeta } from './board3d-models'

const flightSpeed = 8
const sprintMultiplier = 2.25
const maxFramePixels = 1920 * 1080
const lookSensitivity = 0.0026
const maxPitch = Math.PI * 0.48
const doubleTapMs = 320
const noRotation: Board3DRotation = { x: 0, y: 0, z: 0 }

const flightKeys = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'ShiftLeft', 'ShiftRight',
])

export type Board3DSelection = {
  start: Board3DCell
  end: Board3DCell
  size: Board3DCell
  count: number
  locked: boolean
}

export type Board3DMode = 'create' | 'play'
export type Board3DPlayTool = 'select' | 'move' | 'promote' | 'spawn'
export type Board3DMovePreview = {
  from: Board3DCell
  to: Board3DCell
  distance: number
  valid: boolean
}

export type Board3DEditorState = {
  pointerLocked: boolean
  sprinting: boolean
  selectionMode: boolean
  selection: Board3DSelection | null
  manualYawOffset: number
  manualPitchX: number
  manualTiltZ: number
  previewRotation: Board3DRotation
  movePreview: Board3DMovePreview | null
}

export type Board3DPickedBlock = {
  modelId: string
  color: string
}

export type Board3DScene = ReturnType<typeof createBoard3DScene>

// Movimento estilo Minecraft Criativo sem Ctrl (evita atalhos do navegador como Ctrl+W).
export function board3DFlightStep(pressed: ReadonlySet<string>, elapsed: number, sprinting = false) {
  const forward = Number(pressed.has('KeyW') || pressed.has('ArrowUp')) -
    Number(pressed.has('KeyS') || pressed.has('ArrowDown'))
  const right = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) -
    Number(pressed.has('KeyA') || pressed.has('ArrowLeft'))
  const up = Number(pressed.has('Space')) -
    Number(pressed.has('ShiftLeft') || pressed.has('ShiftRight'))
  const length = Math.hypot(forward, right, up)
  if (!length || !elapsed) return
  const distance = flightSpeed * (sprinting ? sprintMultiplier : 1) * elapsed / length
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

function selectionBounds(a: Board3DCell, b: Board3DCell) {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)
  const minZ = Math.min(a.z, b.z)
  const maxZ = Math.max(a.z, b.z)
  const sx = maxX - minX + 1
  const sy = maxY - minY + 1
  const sz = maxZ - minZ + 1
  return { minX, maxX, minY, maxY, minZ, maxZ, size: { x: sx, y: sy, z: sz }, count: sx * sy * sz }
}

export function createBoard3DScene(
  viewport: HTMLDivElement,
  board: Board3D,
  marker: string | null,
  {
    canNavigate,
    canEdit,
    usePointerLock = true,
    initialMode = 'create',
    onEdit,
    onError,
    onState,
    onGraphicsStatus,
    onPickBlock,
    onWheelSlot,
    onSelectSlot,
    onToggleInventory,
    onSelectEntity,
    onMoveEntity,
    onPromoteBlock,
    onSpawnEntity,
    onCancelPlayTool,
  }: {
    canNavigate: () => boolean
    canEdit: () => boolean
    usePointerLock?: boolean
    initialMode?: Board3DMode
    onEdit: (edit: Board3DEdit) => void | Promise<void>
    onError: (message: string) => void
    onState: (state: Board3DEditorState) => void
    onGraphicsStatus: (message: string) => void
    onPickBlock?: (picked: Board3DPickedBlock) => void
    onWheelSlot?: (delta: 1 | -1) => void
    onSelectSlot?: (index: number) => void
    onToggleInventory?: () => void
    onSelectEntity?: (entity: Board3DEntity | null, sceneryBlock?: Board3DBlock) => void
    onMoveEntity?: (entityId: string, destination: Board3DCell, rotation?: Board3DRotation) => void | Promise<void>
    onPromoteBlock?: (block: Board3DBlock) => void | Promise<void>
    onSpawnEntity?: (destination: Board3DCell, rotation?: Board3DRotation) => void | Promise<void>
    onCancelPlayTool?: () => void
  },
) {
  const renderer = new WebGLRenderer({ antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  const canvas = renderer.domElement
  canvas.style.cssText = 'position:absolute; inset:0; width:100%; height:100%; touch-action:none;'
  canvas.tabIndex = 0
  canvas.setAttribute('aria-label', 'Cenário da Mesa 3D')
  viewport.append(canvas)

  const scene = new Scene()
  const sceneBg = new Color('#cfe2f5')
  scene.background = sceneBg
  scene.fog = new FogExp2(sceneBg, 0.0085)

  // Iluminação clara e vívida estilo Cube World: sol quente + céu azulado + preenchimento suave.
  const hemi = new HemisphereLight('#c8e4ff', '#6e604f', 1.05)
  const sun = new DirectionalLight('#fff4dc', 1.75)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.left = -28
  sun.shadow.camera.right = 28
  sun.shadow.camera.top = 28
  sun.shadow.camera.bottom = -28
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 120
  sun.shadow.bias = -0.0005
  const rim = new DirectionalLight('#99c5f8', 0.38)
  rim.position.set(18, 12, -22)
  scene.add(hemi, sun, sun.target, rim)

  let highlightColor = '#3b82f6'
  let defaultBlockColor = '#8c96a6'
  let grid: GridHelper | undefined

  const blocks = createBoard3DBlocks(board.cells)
  const models = createBoard3DModels(blocks.material, marker, () => {
    requestRender()
  }, onError)
  scene.add(blocks.object, models.object)

  // Caixa 3D translúcida para seleção de área multi-bloco (Canto 1 -> Canto 2).
  const selectionBoxGroup = new Group()
  const selectionUnitBox = new BoxGeometry(1, 1, 1)
  const selectionFillMat = new MeshBasicMaterial({
    color: highlightColor,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
  })
  const selectionFill = new Mesh(selectionUnitBox, selectionFillMat)
  const selectionWireMat = new LineBasicMaterial({ color: highlightColor })
  const selectionWire = new LineSegments(new EdgesGeometry(selectionUnitBox), selectionWireMat)
  selectionBoxGroup.add(selectionFill, selectionWire)
  selectionBoxGroup.visible = false
  scene.add(selectionBoxGroup)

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
      mat.opacity = 0.28
    }
    scene.add(grid)
    syncLightAndGrid()
  }

  function refreshColors() {
    const bg = paletteColor('board3d-background', '#cfe2f5')
    defaultBlockColor = paletteColor('board3d-block', '#8c96a6')
    highlightColor = paletteColor('board3d-highlight', '#3b82f6')
    sceneBg.set(bg)
    if (scene.fog instanceof FogExp2) scene.fog.color.copy(sceneBg)
    blocks.setDefaultColor(defaultBlockColor)
    models.setDefaultColor(defaultBlockColor)
    blocks.outline.material.color.set(highlightColor)
    selectionFillMat.color.set(highlightColor)
    selectionWireMat.color.set(highlightColor)
    rebuildGrid()
    requestRender()
  }

  const camera = new PerspectiveCamera(52, 1, 0.08, 280)
  camera.rotation.order = 'YXZ'
  camera.position.set(board.anchor.x - 9, board.anchor.y + 8.5, board.anchor.z + 10)
  camera.lookAt(board.anchor.x, board.anchor.y, board.anchor.z)
  let yaw = camera.rotation.y
  let pitch = MathUtils.clamp(camera.rotation.x, -maxPitch, maxPitch)
  camera.rotation.set(pitch, yaw, 0, 'YXZ')

  const pressed = new Set<string>()
  const events = new AbortController()
  const options = { signal: events.signal }
  const rightVec = new Vector3()
  const forwardVec = new Vector3()
  const lookVec = new Vector3()

  let pointerLocked = false
  let sprinting = false
  let lastWDownAt = 0
  let currentMode: Board3DMode = initialMode
  let playTool: Board3DPlayTool = 'select'
  let selectedEntityId: string | null = null
  let movingEntityId: string | null = null
  let spawnModelId = ''
  let spawnColor = '#58a846'
  let playYawSteps = 0
  let currentCells: Board3DBlock[] = board.cells
  let currentEntities: Board3DEntity[] = board.entities ?? []
  let movePreview: Board3DMovePreview | null = null
  let orbitDragging = false
  let lastDragX = 0
  let lastDragY = 0

  const entityMarkersGroup = new Group()
  const entityMarkerUnit = new EdgesGeometry(new BoxGeometry(1, 1, 1))
  const entityMarkerMaterials = new Map<string, LineBasicMaterial>([
    ['jogador', new LineBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.9 })],
    ['criatura', new LineBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.9 })],
    ['objeto', new LineBasicMaterial({ color: '#06b6d4', transparent: true, opacity: 0.9 })],
    ['hidden', new LineBasicMaterial({ color: '#a855f7', transparent: true, opacity: 0.85 })],
    ['selected', new LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 1 })],
  ])
  const selectedEntityWire = new LineSegments(entityMarkerUnit, entityMarkerMaterials.get('selected')!)
  selectedEntityWire.visible = false
  scene.add(entityMarkersGroup, selectedEntityWire)

  function syncEntityMarkers() {
    entityMarkersGroup.clear()
    selectedEntityWire.visible = false
    for (const entity of currentEntities) {
      const ext = blocks.extentOf(entity)
      const key = entity.hidden ? 'hidden' : entity.kind
      const mat = entityMarkerMaterials.get(key) ?? entityMarkerMaterials.get('objeto')!
      const ring = new LineSegments(entityMarkerUnit, mat)
      ring.position.set(
        entity.x + (ext.x - 1) / 2,
        entity.y - 0.46,
        entity.z + (ext.z - 1) / 2,
      )
      ring.scale.set(ext.x + 0.08, 0.06, ext.z + 0.08)
      entityMarkersGroup.add(ring)

      if (entity.id === selectedEntityId) {
        selectedEntityWire.position.set(
          entity.x + (ext.x - 1) / 2,
          entity.y + (ext.y - 1) / 2,
          entity.z + (ext.z - 1) / 2,
        )
        selectedEntityWire.scale.set(ext.x + 0.07, ext.y + 0.07, ext.z + 0.07)
        selectedEntityWire.visible = true
      }
    }
    requestRender()
  }

  function syncBlocksAndModels() {
    const entityAsBlocks: Board3DBlock[] = currentEntities.map(e => ({
      x: e.x,
      y: e.y,
      z: e.z,
      modelId: e.modelId || undefined,
      rotation: e.rotation,
      color: e.color,
    }))
    blocks.setCells(currentCells, currentEntities)
    models.setCells([...currentCells, ...entityAsBlocks])
    syncEntityMarkers()
  }

  let selectedModel = ''
  let selectedColor = '#58a846'
  const catalogMeta = new Map<string, Board3DModelMeta>()
  let manualYawOffset = 0
  let manualPitchX = 0
  let manualTiltZ = 0
  let previewRotation: Board3DRotation = { ...noRotation }
  let selectionMode = false
  let selStart: Board3DCell | undefined
  let selEnd: Board3DCell | undefined
  let selHovered: Board3DCell | undefined
  let pointer: Board3DPointer | undefined
  let hoverDirty = true
  let needsRender = true
  let disposed = false
  let contextLost = false
  let size: { width: number; height: number } | undefined
  let pendingSize = false
  let lastFrame: number | undefined
  let frame = 0

  function activePointer(): Board3DPointer | undefined {
    if (pointerLocked) return { x: 0, y: 0 }
    return pointer
  }

  function syncLightAndGrid() {
    camera.getWorldDirection(lookVec)
    const focusX = camera.position.x + lookVec.x * 10
    const focusZ = camera.position.z + lookVec.z * 10
    if (grid) {
      grid.position.set(Math.round(focusX) + 0.5, board.anchor.y - 0.502, Math.round(focusZ) + 0.5)
    }
    sun.target.position.set(focusX, board.anchor.y, focusZ)
    sun.target.updateMatrixWorld()
    sun.position.set(focusX - 20, board.anchor.y + 34, focusZ + 16)
  }

  function scheduleFrame() {
    if (!frame && !disposed && !contextLost && !document.hidden) frame = requestAnimationFrame(animate)
  }

  function requestRender() {
    needsRender = true
    scheduleFrame()
  }

  function currentSelectionState(): Board3DSelection | null {
    if (!selStart) return null
    const end = selEnd ?? selHovered ?? selStart
    const bounds = selectionBounds(selStart, end)
    return {
      start: { ...selStart },
      end: { ...end },
      size: bounds.size,
      count: bounds.count,
      locked: Boolean(selEnd),
    }
  }

  function emitState() {
    onState({
      pointerLocked,
      sprinting,
      selectionMode,
      selection: currentSelectionState(),
      manualYawOffset,
      manualPitchX,
      manualTiltZ,
      previewRotation: { ...previewRotation },
      movePreview: movePreview ? { ...movePreview } : null,
    })
  }

  function syncSelectionVisual() {
    if (!selStart) {
      selectionBoxGroup.visible = false
      return
    }
    const end = selEnd ?? selHovered ?? selStart
    const bounds = selectionBounds(selStart, end)
    selectionBoxGroup.position.set(
      (bounds.minX + bounds.maxX) / 2,
      (bounds.minY + bounds.maxY) / 2,
      (bounds.minZ + bounds.maxZ) / 2,
    )
    selectionBoxGroup.scale.set(
      bounds.size.x + 0.04,
      bounds.size.y + 0.04,
      bounds.size.z + 0.04,
    )
    selectionBoxGroup.visible = true
  }

  function resolveBuildTarget(ptr: Board3DPointer) {
    camera.getWorldDirection(lookVec)
    const hit = blocks.pick(camera, ptr)
    if (hit) {
      const rotation = board3DAutoRotation(
        selectedModel,
        { x: lookVec.x, z: lookVec.z },
        hit.normal,
        hit.localY,
        manualYawOffset,
        manualPitchX,
        manualTiltZ,
      )
      const ext = selectedModel
        ? board3DBlockExtent(catalogMeta.get(selectedModel)?.size, rotation)
        : { x: 1, y: 1, z: 1 }
      const multiBlock = ext.x > 1 || ext.y > 1 || ext.z > 1

      // Centraliza modelos multi-bloco na mira ao colocar sobre piso/teto e encosta rente à face nas laterais.
      const dest: Board3DCell = {
        x: hit.normal.x > 0
          ? hit.cell.x + 1
          : hit.normal.x < 0
            ? hit.cell.x - ext.x
            : hit.cell.x - Math.floor((ext.x - 1) / 2),
        y: hit.normal.y > 0
          ? hit.cell.y + 1
          : hit.normal.y < 0
            ? hit.cell.y - ext.y
            : hit.cell.y,
        z: hit.normal.z > 0
          ? hit.cell.z + 1
          : hit.normal.z < 0
            ? hit.cell.z - ext.z
            : hit.cell.z - Math.floor((ext.z - 1) / 2),
      }
      if (blocks.isBoxFree(dest, ext)) {
        const hitExtent = blocks.extentOf(hit.block)
        const edit: Board3DEdit = multiBlock || hitExtent.x > 1 || hitExtent.y > 1 || hitExtent.z > 1
          ? { action: 'place', origin: dest }
          : {
              action: 'add',
              origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z },
              face: hit.normal,
            }
        if (selectedColor) edit.color = selectedColor
        if (selectedModel) {
          edit.modelId = selectedModel
          if (hasBoard3DRotation(rotation)) edit.rotation = rotation
        }
        return { edit, targetCell: dest, targetExtent: ext, highlightOrigin: hit.block, highlightExtent: hitExtent, rotation }
      }
      return {
        edit: undefined,
        targetCell: undefined,
        targetExtent: ext,
        highlightOrigin: hit.block,
        highlightExtent: blocks.extentOf(hit.block),
        rotation,
      }
    }
    const planeCell = blocks.pickPlane(camera, ptr, board.anchor.y, {
      x: Math.round(camera.position.x + lookVec.x * 10),
      y: board.anchor.y,
      z: Math.round(camera.position.z + lookVec.z * 10),
    })
    if (!planeCell) return
    const rotation = board3DAutoRotation(
      selectedModel,
      { x: lookVec.x, z: lookVec.z },
      { x: 0, y: 1, z: 0 },
      0,
      manualYawOffset,
      manualPitchX,
      manualTiltZ,
    )
    const ext = selectedModel
      ? board3DBlockExtent(catalogMeta.get(selectedModel)?.size, rotation)
      : { x: 1, y: 1, z: 1 }
    const dest: Board3DCell = {
      x: planeCell.x - Math.floor((ext.x - 1) / 2),
      y: planeCell.y,
      z: planeCell.z - Math.floor((ext.z - 1) / 2),
    }
    if (!blocks.isBoxFree(dest, ext)) return
    const edit: Board3DEdit = { action: 'place', origin: dest }
    if (selectedColor) edit.color = selectedColor
    if (selectedModel) {
      edit.modelId = selectedModel
      if (hasBoard3DRotation(rotation)) edit.rotation = rotation
    }
    return { edit, targetCell: dest, targetExtent: ext, highlightOrigin: dest, highlightExtent: ext, rotation }
  }

  function resolveSelectionCell(ptr: Board3DPointer): Board3DCell | undefined {
    const hit = blocks.pick(camera, ptr)
    if (hit) return { x: hit.cell.x, y: hit.cell.y, z: hit.cell.z }
    camera.getWorldDirection(lookVec)
    return blocks.pickPlane(camera, ptr, board.anchor.y, {
      x: Math.round(camera.position.x + lookVec.x * 10),
      y: board.anchor.y,
      z: Math.round(camera.position.z + lookVec.z * 10),
    })
  }

  function resolvePlayPlacement(ptr: Board3DPointer, modelId: string, rotation: Board3DRotation, ignoreEntityId?: string) {
    const ext = modelId
      ? board3DBlockExtent(catalogMeta.get(modelId)?.size, rotation)
      : { x: 1, y: 1, z: 1 }
    const hit = blocks.pick(camera, ptr)
    let dest: Board3DCell | undefined
    if (hit) {
      dest = {
        x: hit.normal.x > 0
          ? hit.cell.x + 1
          : hit.normal.x < 0
            ? hit.cell.x - ext.x
            : hit.cell.x - Math.floor((ext.x - 1) / 2),
        y: hit.normal.y > 0
          ? hit.cell.y + 1
          : hit.normal.y < 0
            ? hit.cell.y - ext.y
            : hit.cell.y,
        z: hit.normal.z > 0
          ? hit.cell.z + 1
          : hit.normal.z < 0
            ? hit.cell.z - ext.z
            : hit.cell.z - Math.floor((ext.z - 1) / 2),
      }
    } else {
      camera.getWorldDirection(lookVec)
      const planeCell = blocks.pickPlane(camera, ptr, board.anchor.y, {
        x: Math.round(camera.position.x + lookVec.x * 10),
        y: board.anchor.y,
        z: Math.round(camera.position.z + lookVec.z * 10),
      })
      if (planeCell) {
        dest = {
          x: planeCell.x - Math.floor((ext.x - 1) / 2),
          y: planeCell.y,
          z: planeCell.z - Math.floor((ext.z - 1) / 2),
        }
      }
    }
    if (!dest) return
    const valid = blocks.isBoxFree(dest, ext, ignoreEntityId)
    return { dest, ext, valid }
  }

  function setMovePreviewState(next: Board3DMovePreview | null) {
    const same = (!movePreview && !next) || (
      Boolean(movePreview && next) &&
      sameBoard3DCell(movePreview!.to, next!.to) &&
      movePreview!.valid === next!.valid &&
      movePreview!.distance === next!.distance
    )
    if (same) return
    movePreview = next
    emitState()
  }

  function updateHoverVisuals() {
    hoverDirty = false
    const ptr = activePointer()
    if (currentMode === 'play') {
      selectionBoxGroup.visible = false
      if (!ptr || !canNavigate()) {
        blocks.outline.visible = false
        models.setGhost()
        setMovePreviewState(null)
        return
      }
      if (playTool === 'move' && movingEntityId) {
        const entity = currentEntities.find(e => e.id === movingEntityId)
        if (!entity) {
          blocks.outline.visible = false
          models.setGhost()
          setMovePreviewState(null)
          return
        }
        const rot: Board3DRotation = {
          x: entity.rotation?.x ?? 0,
          y: ((entity.rotation?.y ?? 0) + playYawSteps) % 8,
          z: entity.rotation?.z ?? 0,
        }
        const placed = resolvePlayPlacement(ptr, entity.modelId, rot, entity.id)
        if (!placed) {
          blocks.outline.visible = false
          models.setGhost()
          setMovePreviewState(null)
          return
        }
        const distance = Math.round(Math.hypot(placed.dest.x - entity.x, placed.dest.z - entity.z) * 10) / 10
        setMovePreviewState({ from: { x: entity.x, y: entity.y, z: entity.z }, to: placed.dest, distance, valid: placed.valid })
        blocks.setOutline(placed.dest, placed.ext)
        if (placed.valid) {
          models.setGhost(placed.dest, entity.modelId, rot, entity.color || '#22c55e')
        } else {
          models.setGhost()
        }
        return
      }

      setMovePreviewState(null)

      if (playTool === 'spawn') {
        const rot: Board3DRotation = { x: 0, y: playYawSteps % 8, z: 0 }
        const placed = resolvePlayPlacement(ptr, spawnModelId, rot)
        if (!placed) {
          blocks.outline.visible = false
          models.setGhost()
          return
        }
        blocks.setOutline(placed.dest, placed.ext)
        if (placed.valid) {
          models.setGhost(placed.dest, spawnModelId, rot, spawnColor || highlightColor)
        } else {
          models.setGhost()
        }
        return
      }

      models.setGhost()
      const hit = blocks.pick(camera, ptr)
      if (!hit) {
        blocks.outline.visible = false
        return
      }
      if (playTool === 'promote') {
        if (hit.entity || sameBoard3DCell(hit.block, board.anchor)) {
          blocks.outline.visible = false
          return
        }
        blocks.setOutline(hit.block, blocks.extentOf(hit.block))
        return
      }
      if (hit.entity) {
        blocks.setOutline(hit.entity, blocks.extentOf(hit.entity))
      } else {
        blocks.outline.visible = false
      }
      return
    }

    setMovePreviewState(null)
    if (!ptr || !canEdit()) {
      blocks.outline.visible = false
      models.setGhost()
      syncSelectionVisual()
      return
    }
    if (selectionMode) {
      models.setGhost()
      const cell = resolveSelectionCell(ptr)
      if (!selEnd) {
        const changed = (!selHovered && Boolean(cell)) ||
          (Boolean(selHovered) && (!cell || !sameBoard3DCell(selHovered!, cell)))
        selHovered = cell
        if (changed && selStart) emitState()
      }
      if (cell) {
        blocks.setOutline(cell, { x: 1, y: 1, z: 1 })
      } else {
        blocks.outline.visible = false
      }
      syncSelectionVisual()
      return
    }

    syncSelectionVisual()
    const resolved = resolveBuildTarget(ptr)
    if (!resolved) {
      blocks.outline.visible = false
      models.setGhost()
      return
    }
    const rotChanged = resolved.rotation.x !== previewRotation.x ||
      resolved.rotation.y !== previewRotation.y ||
      resolved.rotation.z !== previewRotation.z
    if (rotChanged) {
      previewRotation = resolved.rotation
      emitState()
    }
    blocks.setOutline(resolved.highlightOrigin, resolved.highlightExtent)
    if (resolved.targetCell) {
      models.setGhost(resolved.targetCell, selectedModel, resolved.rotation, selectedColor || highlightColor)
    } else {
      models.setGhost()
    }
  }

  function markHoverDirty() {
    hoverDirty = true
    requestRender()
  }

  function animate(now: number) {
    frame = 0
    const elapsed = Math.min((now - (lastFrame ?? now)) / 1000, 0.05)
    const step = canNavigate() ? board3DFlightStep(pressed, 1, sprinting) : undefined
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
      scheduleFrame()
    }
    if (pendingSize && size) {
      const { width, height } = size
      const ratio = Math.min(window.devicePixelRatio, 1.5, Math.sqrt(maxFramePixels / (width * height)), 4096 / width, 4096 / height)
      renderer.setDrawingBufferSize(width, height, ratio)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      pendingSize = false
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

  function requestLock() {
    if (!usePointerLock || disposed || contextLost || !canNavigate()) return
    if (typeof canvas.requestPointerLock !== 'function') return
    if (document.pointerLockElement === canvas) return
    try {
      const result = canvas.requestPointerLock() as unknown as Promise<void> | undefined
      if (result && typeof result.catch === 'function') result.catch(() => undefined)
    } catch {
      // Alguns ambientes de teste ou navegadores restringem Pointer Lock sem gesto do usuário.
    }
  }

  function exitLock() {
    if (typeof document.exitPointerLock !== 'function') return
    if (document.pointerLockElement === canvas) {
      try {
        document.exitPointerLock()
      } catch {
        // Ignora erro caso o bloqueio já tenha sido liberado.
      }
    }
  }

  function setSelectedItem(modelId: string, color: string) {
    const changedModel = selectedModel !== modelId
    const changedColor = selectedColor !== color
    if (!changedModel && !changedColor) return
    selectedModel = modelId
    selectedColor = color
    if (changedModel) {
      manualYawOffset = 0
      manualPitchX = 0
      manualTiltZ = 0
      emitState()
    }
    markHoverDirty()
  }

  function setSelectionMode(next: boolean) {
    if (selectionMode === next) return
    selectionMode = next
    if (!next) {
      selStart = undefined
      selEnd = undefined
      selHovered = undefined
    }
    syncSelectionVisual()
    emitState()
    markHoverDirty()
  }

  function clearSelection() {
    selStart = undefined
    selEnd = undefined
    selHovered = undefined
    syncSelectionVisual()
    emitState()
    markHoverDirty()
  }

  function adjustSelectionHeight(deltaY: number) {
    if (!selStart) return
    const currentEnd = selEnd ?? selHovered ?? selStart
    selEnd = { x: currentEnd.x, y: currentEnd.y + deltaY, z: currentEnd.z }
    syncSelectionVisual()
    emitState()
    requestRender()
  }

  function runSelectionAction(kind: 'fill' | 'walls' | 'paint' | 'clear') {
    if (!selStart || !canEdit()) return false
    const end = selEnd ?? selHovered ?? selStart
    const bounds = selectionBounds(selStart, end)
    if (bounds.count > maxBoard3DBatchItems) {
      onError(`Selecione no máximo ${maxBoard3DBatchItems} blocos por vez (atual: ${bounds.count}).`)
      return false
    }
    camera.getWorldDirection(lookVec)
    const rotation = board3DAutoRotation(
      selectedModel,
      { x: lookVec.x, z: lookVec.z },
      { x: 0, y: 1, z: 0 },
      0,
      manualYawOffset,
      manualPitchX,
      manualTiltZ,
    )
    const items: Board3DBatchItem[] = []
    for (let x = bounds.minX; x <= bounds.maxX; x++) {
      for (let y = bounds.minY; y <= bounds.maxY; y++) {
        for (let z = bounds.minZ; z <= bounds.maxZ; z++) {
          if (kind === 'walls' && x > bounds.minX && x < bounds.maxX && z > bounds.minZ && z < bounds.maxZ) {
            continue
          }
          if (kind === 'clear') {
            if (sameBoard3DCell({ x, y, z }, board.anchor)) continue
            if (blocks.hasCell({ x, y, z })) items.push({ x, y, z, remove: true })
            continue
          }
          if (kind === 'paint') {
            const existing = blocks.getCell({ x, y, z })
            if (!existing) continue
            const item: Board3DBatchItem = { x, y, z, color: selectedColor }
            if (existing.modelId) {
              item.modelId = existing.modelId
              if (existing.rotation && hasBoard3DRotation(existing.rotation)) item.rotation = existing.rotation
            }
            items.push(item)
            continue
          }
          const item: Board3DBatchItem = { x, y, z }
          if (selectedColor) item.color = selectedColor
          if (selectedModel && !sameBoard3DCell({ x, y, z }, board.anchor)) {
            item.modelId = selectedModel
            if (hasBoard3DRotation(rotation)) item.rotation = rotation
          }
          items.push(item)
        }
      }
    }
    if (!items.length) return false
    onEdit({ action: 'batch', items })
    clearSelection()
    return true
  }

  function setCatalog(entries: Map<string, Board3DModelMeta>) {
    catalogMeta.clear()
    for (const [id, meta] of entries) catalogMeta.set(id, meta)
    blocks.setCatalogSizes(entries)
    models.setCatalog(entries)
    syncEntityMarkers()
    markHoverDirty()
  }

  function setMode(next: Board3DMode) {
    if (currentMode === next) return
    currentMode = next
    orbitDragging = false
    if (next === 'play') {
      exitLock()
      selectionMode = false
      selStart = undefined
      selEnd = undefined
      selHovered = undefined
      syncSelectionVisual()
    } else {
      playTool = 'select'
      movingEntityId = null
      setMovePreviewState(null)
    }
    emitState()
    markHoverDirty()
  }

  function setPlayTool(tool: Board3DPlayTool, opts?: { entityId?: string; modelId?: string; color?: string }) {
    playTool = tool
    playYawSteps = 0
    movingEntityId = tool === 'move' ? (opts?.entityId ?? selectedEntityId) : null
    if (tool === 'spawn') {
      spawnModelId = opts?.modelId ?? ''
      spawnColor = opts?.color ?? '#58a846'
    }
    if (tool !== 'move') setMovePreviewState(null)
    markHoverDirty()
  }

  function setSelectedEntity(id: string | null) {
    selectedEntityId = id
    syncEntityMarkers()
  }

  function focusEntity(entity: Board3DEntity) {
    const ext = blocks.extentOf(entity)
    const cx = entity.x + (ext.x - 1) / 2
    const cy = entity.y + (ext.y - 1) / 2
    const cz = entity.z + (ext.z - 1) / 2
    const dist = Math.max(8, Math.max(ext.x, ext.y, ext.z) * 2.8)
    camera.position.set(cx - dist * 0.65, cy + dist * 0.65, cz + dist * 0.72)
    camera.lookAt(cx, cy, cz)
    yaw = camera.rotation.y
    pitch = MathUtils.clamp(camera.rotation.x, -maxPitch, maxPitch)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
    syncLightAndGrid()
    markHoverDirty()
  }

  function pause() {
    pressed.clear()
    if (sprinting) {
      sprinting = false
      emitState()
    }
    exitLock()
    cancelAnimationFrame(frame)
    frame = 0
    lastFrame = undefined
  }

  function breakAt(ptr: Board3DPointer) {
    if (!canEdit()) return
    const hit = blocks.pick(camera, ptr)
    if (!hit || sameBoard3DCell(hit.block, board.anchor)) return
    onEdit({ action: 'remove', origin: { x: hit.block.x, y: hit.block.y, z: hit.block.z } })
  }

  function pickBlockAt(ptr: Board3DPointer) {
    const hit = blocks.pick(camera, ptr)
    if (!hit) return
    onPickBlock?.({
      modelId: hit.block.modelId ?? '',
      color: hit.block.color || defaultBlockColor,
    })
  }

  document.addEventListener('pointerlockchange', () => {
    const nextLocked = document.pointerLockElement === canvas
    if (nextLocked === pointerLocked) return
    pointerLocked = nextLocked
    if (!pointerLocked) {
      pressed.clear()
      sprinting = false
    }
    emitState()
    markHoverDirty()
  }, options)

  canvas.addEventListener('pointerdown', (event) => {
    if (contextLost || !canNavigate()) return
    canvas.focus({ preventScroll: true })
    updatePointer(event)

    // Modo Jogo (Mestre em sessão ou Jogador): sem Pointer Lock; botão direito gira câmera, esquerdo interage com entidades.
    if (currentMode === 'play') {
      if (event.button === 2 || (event.button === 0 && event.altKey)) {
        event.preventDefault()
        orbitDragging = true
        lastDragX = event.clientX
        lastDragY = event.clientY
        canvas.setPointerCapture?.(event.pointerId)
        return
      }
      if (event.button !== 0) return
      const ptr = activePointer()
      if (!ptr) return
      event.preventDefault()

      if (playTool === 'move' && movingEntityId) {
        const entity = currentEntities.find(e => e.id === movingEntityId)
        if (!entity) return
        const rot: Board3DRotation = {
          x: entity.rotation?.x ?? 0,
          y: ((entity.rotation?.y ?? 0) + playYawSteps) % 8,
          z: entity.rotation?.z ?? 0,
        }
        const placed = resolvePlayPlacement(ptr, entity.modelId, rot, entity.id)
        if (placed?.valid) {
          onMoveEntity?.(entity.id, placed.dest, playYawSteps ? rot : entity.rotation)
        }
        return
      }
      if (playTool === 'spawn') {
        const rot: Board3DRotation = { x: 0, y: playYawSteps % 8, z: 0 }
        const placed = resolvePlayPlacement(ptr, spawnModelId, rot)
        if (placed?.valid) {
          onSpawnEntity?.(placed.dest, playYawSteps ? rot : undefined)
        }
        return
      }
      const hit = blocks.pick(camera, ptr)
      if (playTool === 'promote') {
        if (hit && !hit.entity && !sameBoard3DCell(hit.block, board.anchor)) {
          onPromoteBlock?.(hit.block)
        }
        return
      }
      if (hit?.entity) {
        selectedEntityId = hit.entity.id
        syncEntityMarkers()
        onSelectEntity?.(hit.entity)
      } else {
        selectedEntityId = null
        syncEntityMarkers()
        onSelectEntity?.(null, hit?.block)
      }
      return
    }

    // No navegador, o primeiro clique no cenário trava o mouse na mira (estilo Minecraft) sem disparar bloco por acidente.
    if (usePointerLock && !pointerLocked && typeof canvas.requestPointerLock === 'function') {
      if (event.button === 0) {
        event.preventDefault()
        requestLock()
      }
      return
    }

    const ptr = activePointer()
    if (!ptr) return

    // Botão do meio (scroll click): conta-gotas copia bloco e cor sob a mira.
    if (event.button === 1) {
      event.preventDefault()
      pickBlockAt(ptr)
      return
    }

    if (!canEdit()) return

    // Modo Seleção de Área (B): esquerdo marca 1º/2º canto; direito marca 2º canto direto.
    if (selectionMode) {
      event.preventDefault()
      const cell = resolveSelectionCell(ptr)
      if (!cell) return
      if (event.button === 0) {
        if (!selStart || selEnd) {
          selStart = cell
          selEnd = undefined
        } else {
          selEnd = cell
          exitLock()
        }
        syncSelectionVisual()
        emitState()
        requestRender()
      } else if (event.button === 2) {
        if (!selStart) selStart = cell
        else {
          selEnd = cell
          exitLock()
        }
        syncSelectionVisual()
        emitState()
        requestRender()
      }
      return
    }

    // Botão direito: apaga/quebra 1 bloco sob a mira.
    if (event.button === 2) {
      event.preventDefault()
      breakAt(ptr)
      return
    }

    // Botão esquerdo: coloca 1 bloco/peça com orientação automática (bloqueando sobreposição de hitbox).
    if (event.button === 0) {
      event.preventDefault()
      const resolved = resolveBuildTarget(ptr)
      if (resolved?.edit) onEdit(resolved.edit)
    }
  }, options)

  window.addEventListener('pointerup', () => {
    orbitDragging = false
  }, options)

  window.addEventListener('mousemove', (event) => {
    if (!pointerLocked || contextLost || !canNavigate()) return
    // Proteção contra salto inicial do movementX/Y em alguns drivers no Firefox ao ativar Pointer Lock.
    if (Math.abs(event.movementX) > 260 || Math.abs(event.movementY) > 260) return
    yaw -= event.movementX * lookSensitivity
    pitch = MathUtils.clamp(pitch - event.movementY * lookSensitivity, -maxPitch, maxPitch)
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
    syncLightAndGrid()
    markHoverDirty()
  }, options)

  canvas.addEventListener('pointermove', (event) => {
    if (pointerLocked) return
    if (orbitDragging && currentMode === 'play' && canNavigate()) {
      const dx = event.clientX - lastDragX
      const dy = event.clientY - lastDragY
      lastDragX = event.clientX
      lastDragY = event.clientY
      yaw -= dx * lookSensitivity * 1.4
      pitch = MathUtils.clamp(pitch - dy * lookSensitivity * 1.4, -maxPitch, maxPitch)
      camera.rotation.set(pitch, yaw, 0, 'YXZ')
      syncLightAndGrid()
      markHoverDirty()
      return
    }
    updatePointer(event)
    markHoverDirty()
  }, options)

  canvas.addEventListener('pointerleave', () => {
    if (pointerLocked) return
    pointer = undefined
    markHoverDirty()
  }, options)

  canvas.addEventListener('wheel', (event) => {
    if (contextLost || !canNavigate()) return
    event.preventDefault()
    if (currentMode === 'create' && (pointerLocked || !usePointerLock)) {
      if (event.deltaY !== 0) onWheelSlot?.(event.deltaY > 0 ? 1 : -1)
      return
    }
    camera.getWorldDirection(lookVec)
    const magnitude = Math.min(Math.abs(event.deltaY), 120) / 100
    const step = 1.4 * Math.max(0.35, magnitude)
    camera.position.addScaledVector(lookVec, event.deltaY < 0 ? step : -step)
    syncLightAndGrid()
    markHoverDirty()
  }, { ...options, passive: false })

  viewport.addEventListener('contextmenu', (event) => {
    event.preventDefault()
  }, options)

  window.addEventListener('keydown', (event) => {
    if (contextLost || event.metaKey || event.ctrlKey || event.altKey) return
    if (isEditableTarget(event.target)) return

    if (currentMode === 'play') {
      if (!canNavigate()) return
      if (event.code === 'Escape') {
        if (playTool !== 'select') {
          event.preventDefault()
          setPlayTool('select')
          onCancelPlayTool?.()
        } else if (selectedEntityId) {
          event.preventDefault()
          selectedEntityId = null
          syncEntityMarkers()
          onSelectEntity?.(null)
        }
        return
      }
      if (event.code === 'KeyR' && !event.repeat && (playTool === 'move' || playTool === 'spawn')) {
        event.preventDefault()
        playYawSteps = (playYawSteps + 2) % 8
        markHoverDirty()
        return
      }
      if (!flightKeys.has(event.code)) return
      if (event.code === 'Space' && isButtonLikeTarget(event.target)) return
      event.preventDefault()
      if (event.code === 'KeyW' && !event.repeat) {
        const now = performance.now()
        if (now - lastWDownAt <= doubleTapMs) {
          sprinting = true
          emitState()
        }
        lastWDownAt = now
      }
      if (!event.repeat) {
        pressed.add(event.code)
        scheduleFrame()
      }
      return
    }

    if (event.code === 'KeyE' && !event.repeat) {
      event.preventDefault()
      onToggleInventory?.()
      return
    }

    if (!canNavigate()) return

    if (event.code === 'Escape') {
      if (selStart) {
        event.preventDefault()
        clearSelection()
      } else if (selectionMode) {
        event.preventDefault()
        setSelectionMode(false)
      }
      return
    }

    if (event.code === 'KeyB' && !event.repeat) {
      event.preventDefault()
      setSelectionMode(!selectionMode)
      return
    }

    if (selectionMode && selStart && !event.repeat) {
      if (event.code === 'Enter' && !isButtonLikeTarget(event.target)) {
        event.preventDefault()
        runSelectionAction('fill')
        return
      }
      if (event.code === 'Delete' || event.code === 'Backspace') {
        event.preventDefault()
        runSelectionAction('clear')
        return
      }
    }

    if (event.code >= 'Digit1' && event.code <= 'Digit9' && !event.repeat) {
      event.preventDefault()
      onSelectSlot?.(Number(event.code.slice(5)) - 1)
      return
    }

    if (event.code === 'Digit0' && !event.repeat) {
      event.preventDefault()
      manualYawOffset = 0
      manualPitchX = 0
      manualTiltZ = 0
      emitState()
      markHoverDirty()
      return
    }

    if (event.code === 'KeyR' && !event.repeat) {
      event.preventDefault()
      manualYawOffset = (manualYawOffset + 2) % 8
      emitState()
      markHoverDirty()
      return
    }

    // T tomba lateralmente no eixo Z (+90°): 1 toque transforma escada em quina vertical em L.
    if (event.code === 'KeyT' && !event.repeat) {
      event.preventDefault()
      manualTiltZ = (manualTiltZ + 2) % 8
      emitState()
      markHoverDirty()
      return
    }

    // Q inclina frontalmente no eixo X (+90°): útil para janelas no bloco vazado e peças de pé.
    if (event.code === 'KeyQ' && !event.repeat) {
      event.preventDefault()
      manualPitchX = (manualPitchX + 2) % 8
      emitState()
      markHoverDirty()
      return
    }

    if ((event.code === 'Delete' || event.code === 'Backspace') && !event.repeat && !selectionMode) {
      const ptr = activePointer()
      if (ptr) {
        event.preventDefault()
        breakAt(ptr)
      }
      return
    }

    if (!flightKeys.has(event.code)) return
    if (event.code === 'Space' && !pointerLocked && isButtonLikeTarget(event.target)) return
    event.preventDefault()

    if (event.code === 'KeyW' && !event.repeat) {
      const now = performance.now()
      if (now - lastWDownAt <= doubleTapMs) {
        sprinting = true
        emitState()
      }
      lastWDownAt = now
    }
    if (!event.repeat) {
      pressed.add(event.code)
      scheduleFrame()
    }
  }, options)

  window.addEventListener('keyup', (event) => {
    pressed.delete(event.code)
    if (event.code === 'KeyW' && sprinting) {
      sprinting = false
      emitState()
    }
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
    currentCells = cells
    syncBlocksAndModels()
    markHoverDirty()
  }

  function setBoardState(cells: Board3DBlock[], entities: Board3DEntity[]) {
    currentCells = cells
    currentEntities = entities
    syncBlocksAndModels()
    markHoverDirty()
  }

  function dispose() {
    disposed = true
    events.abort()
    pause()
    resize.disconnect()
    if (grid) {
      scene.remove(grid)
      grid.geometry.dispose()
      ;(Array.isArray(grid.material) ? grid.material : [grid.material]).forEach(mat => mat.dispose())
    }
    entityMarkersGroup.clear()
    entityMarkerUnit.dispose()
    for (const mat of entityMarkerMaterials.values()) mat.dispose()
    selectionUnitBox.dispose()
    selectionFillMat.dispose()
    selectionWire.geometry.dispose()
    selectionWireMat.dispose()
    models.dispose()
    blocks.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  refreshColors()
  syncBlocksAndModels()
  resizeTo(viewport.clientWidth, viewport.clientHeight)
  emitState()

  return {
    pause,
    requestLock,
    exitLock,
    setCells,
    setBoardState,
    setMode,
    setPlayTool,
    setSelectedEntity,
    focusEntity,
    setCatalog,
    setSelectedItem,
    setSelectionMode,
    clearSelection,
    adjustSelectionHeight,
    runSelectionAction,
    refreshColors,
    dispose,
  }
}
