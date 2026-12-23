import {
  BoxGeometry, BufferGeometry, Color, EdgesGeometry, Float32BufferAttribute, Group,
  LineBasicMaterial, LineSegments, Mesh, MeshLambertMaterial, Plane, Raycaster,
  Vector2, Vector3,
} from 'three'
import type { OrthographicCamera, PerspectiveCamera } from 'three'

type Board3DCamera = PerspectiveCamera | OrthographicCamera

export type Board3DCell = { x: number; y: number; z: number }
export type Board3DRotation = { x: number; y: number; z: number }
export const board3DRotationStep = Math.PI / 4
export const board3DInteractionReach = 96
export const maxBoard3DBatchItems = 4096

export type Board3DBlock = Board3DCell & { modelId?: string; rotation?: Board3DRotation; color?: string }
export type Board3DEntityKind = 'criatura' | 'jogador' | 'objeto'

export type Board3DEntity = {
  id: string
  name: string
  kind: Board3DEntityKind
  modelId: string
  x: number
  y: number
  z: number
  rotation?: Board3DRotation
  color?: string
  owner?: string
  sheetId?: string
  hp?: number
  maxHp?: number
  locked?: boolean
  hidden?: boolean
  publicNotes?: string
  privateNotes?: string
}

export type Board3D = {
  revision?: number
  anchor: Board3DCell
  cells: Board3DBlock[]
  entities?: Board3DEntity[]
  playerMovementBlocked?: boolean
}
export type Board3DBatchItem = Board3DCell & {
  remove?: boolean
  modelId?: string
  rotation?: Board3DRotation
  color?: string
}
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell; modelId?: string; rotation?: Board3DRotation; color?: string }
  | { action: 'place'; origin: Board3DCell; modelId?: string; rotation?: Board3DRotation; color?: string }
  | { action: 'remove'; origin: Board3DCell }
  | { action: 'rotate'; origin: Board3DCell; rotation: Board3DRotation }
  | { action: 'batch'; items: Board3DBatchItem[] }
export type Board3DPointer = { x: number; y: number }

export type Board3DPickHit = {
  block: Board3DBlock
  entity?: Board3DEntity
  cell: Board3DCell
  normal: Board3DCell
  localY: number
}

export type Board3DBlockSize = { x: number; y: number; z: number }

export function board3DBlockExtent(size?: Board3DBlockSize, rotation?: Board3DRotation): Board3DBlockSize {
  let x = Math.max(1, size?.x ?? 1)
  let y = Math.max(1, size?.y ?? 1)
  let z = Math.max(1, size?.z ?? 1)
  if (!rotation) return { x, y, z }
  if (((rotation.z % 4) + 4) % 4 === 2) [x, y] = [y, x]
  if (((rotation.x % 4) + 4) % 4 === 2) [y, z] = [z, y]
  if (((rotation.y % 4) + 4) % 4 === 2) [x, z] = [z, x]
  return { x, y, z }
}

const highlightScale = 1.024
const axes = ['x', 'y', 'z'] as const
const boundaryPrecision = 1e-10
const anchorKey = '0,0,0'

// Curva clássica de Ambient Occlusion por vértice (estilo Cube World / Minecraft).
const aoShades = [1.0, 0.84, 0.68, 0.52] as const

type FaceDef = {
  n: readonly [number, number, number]
  u: readonly [number, number, number]
  v: readonly [number, number, number]
  shade: number
}

// Cada face obedece u × v = n (mão direita) para garantir normais sempre apontando para fora.
const voxelFaces: readonly FaceDef[] = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], shade: 0.94 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.94 },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], shade: 1.0 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.74 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.89 },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], shade: 0.89 },
]

const faceCorners: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
]

export function board3DCellKey({ x, y, z }: Board3DCell) {
  return `${x},${y},${z}`
}

export function sameBoard3DCell(a: Board3DCell, b: Board3DCell) {
  return a.x === b.x && a.y === b.y && a.z === b.z
}

export function hasBoard3DRotation(rotation?: Board3DRotation) {
  return Boolean(rotation && (rotation.x || rotation.y || rotation.z))
}

export function normalizeBoard3DRotation(rotation: Board3DRotation): Board3DRotation {
  return {
    x: ((rotation.x % 8) + 8) % 8,
    y: ((rotation.y % 8) + 8) % 8,
    z: ((rotation.z % 8) + 8) % 8,
  }
}

// Orientação automática estilo Minecraft baseada no olhar e metade (topo/base) da face, com ajustes opcionais nos 3 eixos.
export function board3DAutoRotation(
  modelId: string,
  lookDir: { x: number; z: number },
  normal: Board3DCell,
  hitLocalY = 0,
  manualYawOffset = 0,
  manualPitchX = 0,
  manualTiltZ = 0,
): Board3DRotation {
  if (!modelId) return { x: 0, y: 0, z: 0 }
  const horizLen = Math.hypot(lookDir.x, lookDir.z)
  const lx = horizLen > 1e-5 ? lookDir.x / horizLen : 0
  const lz = horizLen > 1e-5 ? lookDir.z / horizLen : 1
  const dir4 = ((Math.round(Math.atan2(lx, lz) / (Math.PI / 2)) % 4) + 4) % 4
  const yawAway = dir4 * 2 + manualYawOffset
  const yawToward = ((dir4 + 2) % 4) * 2 + manualYawOffset

  // Sem inclinação manual em X/Z, teto (-Y) ou metade superior da lateral coloca escada invertida / laje no topo.
  const upperHalf = normal.y < 0 || (normal.y === 0 && hitLocalY > 0)
  const autoZ = (manualPitchX === 0 && manualTiltZ === 0 && upperHalf) ? 4 : manualTiltZ

  switch (modelId) {
    case 'escada':
      return normalizeBoard3DRotation({ x: manualPitchX, y: yawAway, z: autoZ })
    case 'laje':
      return normalizeBoard3DRotation({ x: manualPitchX, y: manualYawOffset, z: autoZ })
    case 'parede':
    case 'parede-lateral':
      return normalizeBoard3DRotation({ x: manualPitchX, y: yawAway, z: manualTiltZ })
    case 'vazado':
      return normalizeBoard3DRotation({ x: manualPitchX, y: yawAway, z: manualTiltZ })
    default:
      // Modelos IA / GLB têm frente em +Z: ao colocar, ficam virados para quem está construindo.
      return normalizeBoard3DRotation({ x: manualPitchX, y: yawToward, z: manualTiltZ })
  }
}

// Micro-variação suave (±2,5%) estilo Cube World para dar vida a gramados e paredes sem ruído granulado.
export function tintedBlockColor(cell: Board3DBlock, defaultColor: string, target = new Color()) {
  target.set(cell.color || defaultColor)
  const hash = Math.imul(cell.x * 73856093 ^ cell.y * 19349663 ^ cell.z * 83492791, 2654435761) >>> 0
  const delta = ((hash % 11) - 5) * 0.0045
  target.offsetHSL(0, 0, delta)
  return target
}

export function applyBoard3DEdit(cells: Board3DBlock[], edit: Board3DEdit): Board3DBlock[] {
  if (edit.action === 'batch') {
    const map = new Map<string, Board3DBlock>()
    const order: string[] = []
    for (const cell of cells) {
      const key = board3DCellKey(cell)
      map.set(key, cell)
      order.push(key)
    }
    for (const item of edit.items) {
      const key = board3DCellKey(item)
      if (item.remove) {
        if (key === anchorKey) continue
        map.delete(key)
        continue
      }
      if (!map.has(key)) order.push(key)
      const block: Board3DBlock = { x: item.x, y: item.y, z: item.z }
      if (item.color) block.color = item.color
      if (key !== anchorKey && item.modelId) {
        block.modelId = item.modelId
        if (item.rotation && hasBoard3DRotation(item.rotation)) {
          block.rotation = normalizeBoard3DRotation(item.rotation)
        }
      }
      map.set(key, block)
    }
    const next: Board3DBlock[] = []
    const emitted = new Set<string>()
    for (const key of order) {
      if (emitted.has(key)) continue
      const block = map.get(key)
      if (!block) continue
      emitted.add(key)
      next.push(block)
    }
    return next
  }

  const originKey = board3DCellKey(edit.origin)
  switch (edit.action) {
    case 'remove':
      return cells.filter(cell => board3DCellKey(cell) !== originKey)
    case 'rotate': {
      const normalized = normalizeBoard3DRotation(edit.rotation)
      return cells.map(cell => {
        if (board3DCellKey(cell) !== originKey || !cell.modelId) return cell
        if (!hasBoard3DRotation(normalized)) {
          const { rotation: _, ...rest } = cell
          return rest
        }
        return { ...cell, rotation: normalized }
      })
    }
    case 'place': {
      if (cells.some(cell => board3DCellKey(cell) === originKey)) return cells
      const block: Board3DBlock = { ...edit.origin }
      if (edit.color) block.color = edit.color
      if (edit.modelId) {
        block.modelId = edit.modelId
        if (edit.rotation && hasBoard3DRotation(edit.rotation)) {
          block.rotation = normalizeBoard3DRotation(edit.rotation)
        }
      }
      return [...cells, block]
    }
    case 'add': {
      const destination: Board3DCell = {
        x: edit.origin.x + edit.face.x,
        y: edit.origin.y + edit.face.y,
        z: edit.origin.z + edit.face.z,
      }
      const destKey = board3DCellKey(destination)
      if (cells.some(cell => board3DCellKey(cell) === destKey)) return cells
      const block: Board3DBlock = { ...destination }
      if (edit.color) block.color = edit.color
      if (edit.modelId) {
        block.modelId = edit.modelId
        if (edit.rotation && hasBoard3DRotation(edit.rotation)) {
          block.rotation = normalizeBoard3DRotation(edit.rotation)
        }
      }
      return [...cells, block]
    }
  }
}

function buildCulledVoxelGeometry(cubes: Board3DBlock[], solidSet: ReadonlySet<string>, defaultColor: string) {
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  const tint = new Color()

  const hasSolid = (x: number, y: number, z: number) => solidSet.has(`${x},${y},${z}`)

  for (const block of cubes) {
    tintedBlockColor(block, defaultColor, tint)
    const { x, y, z } = block

    for (const face of voxelFaces) {
      const [nx, ny, nz] = face.n
      if (hasSolid(x + nx, y + ny, z + nz)) continue

      const [ux, uy, uz] = face.u
      const [vx, vy, vz] = face.v
      const baseVertex = positions.length / 3
      const cornerAO: [number, number, number, number] = [0, 0, 0, 0]

      for (let c = 0; c < 4; c++) {
        const [su, sv] = faceCorners[c]
        const px = x + 0.5 * nx + 0.5 * (su * ux + sv * vx)
        const py = y + 0.5 * ny + 0.5 * (su * uy + sv * vy)
        const pz = z + 0.5 * nz + 0.5 * (su * uz + sv * vz)
        positions.push(px, py, pz)
        normals.push(nx, ny, nz)

        const s1 = hasSolid(x + nx + su * ux, y + ny + su * uy, z + nz + su * uz)
        const s2 = hasSolid(x + nx + sv * vx, y + ny + sv * vy, z + nz + sv * vz)
        const cr = (s1 && s2) ? true : hasSolid(
          x + nx + su * ux + sv * vx,
          y + ny + su * uy + sv * vy,
          z + nz + su * uz + sv * vz,
        )
        const aoLevel = (s1 && s2) ? 3 : (Number(s1) + Number(s2) + Number(cr))
        cornerAO[c] = aoLevel
        const shade = face.shade * aoShades[aoLevel]
        colors.push(tint.r * shade, tint.g * shade, tint.b * shade)
      }

      // Escolhe a diagonal do quad que evita artefatos de interpolação no Ambient Occlusion.
      if (cornerAO[0] + cornerAO[2] > cornerAO[1] + cornerAO[3]) {
        indices.push(
          baseVertex + 1, baseVertex + 2, baseVertex + 3,
          baseVertex + 1, baseVertex + 3, baseVertex,
        )
      } else {
        indices.push(
          baseVertex, baseVertex + 1, baseVertex + 2,
          baseVertex, baseVertex + 2, baseVertex + 3,
        )
      }
    }
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3))
  geometry.setIndex(indices)
  geometry.computeBoundingSphere()
  return geometry
}

export function createBoard3DBlocks(cells: Board3DBlock[]) {
  const object = new Group()
  const unitBox = new BoxGeometry(1, 1, 1)
  // Material limpo estilo Cube World para formas (escada, laje, parede, vazado) sem textura ruidosa.
  const material = new MeshLambertMaterial({ color: '#ffffff' })
  // Material com cores por vértice (cor do bloco × Ambient Occlusion de canto) para todos os cubos do terreno.
  const voxelMaterial = new MeshLambertMaterial({ vertexColors: true })

  const direction = new Vector3()
  const start = new Vector3()
  const raycaster = new Raycaster()
  const screenPoint = new Vector2()
  const horizontalPlane = new Plane(new Vector3(0, 1, 0), 0)
  const planeHit = new Vector3()
  const outline = new LineSegments(new EdgesGeometry(unitBox), new LineBasicMaterial())
  outline.scale.setScalar(highlightScale)
  outline.visible = false
  object.add(outline)

  const occupied = new Map<string, Board3DBlock>()
  const occupiedEntities = new Map<string, Board3DEntity>()
  const modelSizes = new Map<string, Board3DBlockSize>()
  let allCells: Board3DBlock[] = []
  let allEntities: Board3DEntity[] = []
  let defaultColor = '#8c96a6'
  let cubesSignature: string[] = []
  let voxelMesh: Mesh | undefined

  function extentOf(block: { modelId?: string; rotation?: Board3DRotation }) {
    if (!block.modelId) return { x: 1, y: 1, z: 1 }
    return board3DBlockExtent(modelSizes.get(block.modelId), block.rotation)
  }

  function rebuild(forceColors = false) {
    occupied.clear()
    occupiedEntities.clear()
    const solidSet = new Set<string>()
    const nextCubes: Board3DBlock[] = []
    const signature: string[] = []
    for (const block of allCells) {
      const ext = extentOf(block)
      for (let dx = 0; dx < ext.x; dx++) {
        for (let dy = 0; dy < ext.y; dy++) {
          for (let dz = 0; dz < ext.z; dz++) {
            const cellKey = `${block.x + dx},${block.y + dy},${block.z + dz}`
            if (!occupied.has(cellKey) || (dx === 0 && dy === 0 && dz === 0)) {
              occupied.set(cellKey, block)
            }
          }
        }
      }
      if (!block.modelId) {
        const key = board3DCellKey(block)
        solidSet.add(key)
        nextCubes.push(block)
        signature.push(`${key}|${block.color ?? ''}`)
      }
    }
    for (const entity of allEntities) {
      const ext = extentOf(entity)
      const asBlock: Board3DBlock = {
        x: entity.x,
        y: entity.y,
        z: entity.z,
        modelId: entity.modelId || undefined,
        rotation: entity.rotation,
        color: entity.color,
      }
      for (let dx = 0; dx < ext.x; dx++) {
        for (let dy = 0; dy < ext.y; dy++) {
          for (let dz = 0; dz < ext.z; dz++) {
            const cellKey = `${entity.x + dx},${entity.y + dy},${entity.z + dz}`
            occupiedEntities.set(cellKey, entity)
            occupied.set(cellKey, asBlock)
          }
        }
      }
      if (!entity.modelId) {
        const key = board3DCellKey(entity)
        solidSet.add(key)
        nextCubes.push(asBlock)
        signature.push(`e:${entity.id}:${key}|${entity.color ?? ''}`)
      }
    }
    if (!forceColors && signature.length === cubesSignature.length && signature.every((k, i) => k === cubesSignature[i])) {
      return
    }
    cubesSignature = signature
    if (voxelMesh) {
      object.remove(voxelMesh)
      voxelMesh.geometry.dispose()
      voxelMesh = undefined
    }
    if (!nextCubes.length) return
    const geometry = buildCulledVoxelGeometry(nextCubes, solidSet, defaultColor)
    voxelMesh = new Mesh(geometry, voxelMaterial)
    voxelMesh.castShadow = true
    voxelMesh.receiveShadow = true
    object.add(voxelMesh)
  }

  function setCells(next: Board3DBlock[], entities?: Board3DEntity[]) {
    allCells = next
    if (entities !== undefined) allEntities = entities
    rebuild()
  }

  function setEntities(next: Board3DEntity[]) {
    allEntities = next
    rebuild()
  }

  function setCatalogSizes(entries: Map<string, { size?: Board3DBlockSize }>) {
    modelSizes.clear()
    for (const [id, meta] of entries) {
      if (meta.size) modelSizes.set(id, meta.size)
    }
    rebuild()
  }

  function setOutline(origin: Board3DCell, extent: Board3DBlockSize = { x: 1, y: 1, z: 1 }) {
    outline.position.set(
      origin.x + (extent.x - 1) / 2,
      origin.y + (extent.y - 1) / 2,
      origin.z + (extent.z - 1) / 2,
    )
    outline.scale.set(
      extent.x + (highlightScale - 1),
      extent.y + (highlightScale - 1),
      extent.z + (highlightScale - 1),
    )
    outline.visible = true
  }

  function isBoxFree(origin: Board3DCell, extent: Board3DBlockSize, ignoreEntityId?: string) {
    for (let dx = 0; dx < extent.x; dx++) {
      for (let dy = 0; dy < extent.y; dy++) {
        for (let dz = 0; dz < extent.z; dz++) {
          const cellKey = `${origin.x + dx},${origin.y + dy},${origin.z + dz}`
          if (!occupied.has(cellKey)) continue
          if (ignoreEntityId && occupiedEntities.get(cellKey)?.id === ignoreEntityId) continue
          return false
        }
      }
    }
    return true
  }

  function setDefaultColor(color: string) {
    if (defaultColor === color) return
    defaultColor = color
    rebuild(true)
  }

  function pick(camera: Board3DCamera, pointer?: Board3DPointer, reach = board3DInteractionReach): Board3DPickHit | undefined {
    camera.updateMatrixWorld()
    screenPoint.set(pointer?.x ?? 0, pointer?.y ?? 0)
    raycaster.setFromCamera(screenPoint, camera)
    start.copy(raycaster.ray.origin)
    direction.copy(raycaster.ray.direction)
    const minDistance = 'isPerspectiveCamera' in camera && camera.isPerspectiveCamera
      ? camera.near - boundaryPrecision
      : -boundaryPrecision

    const cell = { x: Math.floor(start.x + 0.5), y: Math.floor(start.y + 0.5), z: Math.floor(start.z + 0.5) }
    const step = { x: Math.sign(direction.x), y: Math.sign(direction.y), z: Math.sign(direction.z) }
    const crossing = { x: Infinity, y: Infinity, z: Infinity }
    const stride = { x: Infinity, y: Infinity, z: Infinity }
    for (const axis of axes) {
      if (Math.abs(direction[axis]) < boundaryPrecision) continue
      crossing[axis] = (cell[axis] + 0.5 * step[axis] - start[axis]) / direction[axis]
      stride[axis] = Math.abs(1 / direction[axis])
    }

    for (;;) {
      const distance = Math.min(crossing.x, crossing.y, crossing.z)
      if (!Number.isFinite(distance) || distance > reach + boundaryPrecision) return
      const normal = { x: 0, y: 0, z: 0 }
      let faceChosen = false
      for (const axis of axes) {
        if (crossing[axis] > distance + boundaryPrecision) continue
        cell[axis] += step[axis]
        crossing[axis] += stride[axis]
        if (!faceChosen) {
          normal[axis] = -step[axis]
          faceChosen = true
        }
      }
      const cellKey = board3DCellKey(cell)
      const block = occupied.get(cellKey)
      if (block && distance >= minDistance) {
        const hitY = start.y + direction.y * distance
        const localY = Math.max(-0.5, Math.min(0.5, hitY - cell.y))
        return {
          block,
          entity: occupiedEntities.get(cellKey),
          cell: { x: cell.x, y: cell.y, z: cell.z },
          normal,
          localY,
        }
      }
    }
  }

  function pickPlane(camera: Board3DCamera, pointer: Board3DPointer, buildY: number, center: Board3DCell, maxRadius = 48): Board3DCell | undefined {
    camera.updateMatrixWorld()
    screenPoint.set(pointer.x, pointer.y)
    raycaster.setFromCamera(screenPoint, camera)
    horizontalPlane.constant = -(buildY - 0.5)
    if (!raycaster.ray.intersectPlane(horizontalPlane, planeHit)) return
    const x = Math.round(planeHit.x)
    const z = Math.round(planeHit.z)
    if (Math.abs(x - center.x) > maxRadius || Math.abs(z - center.z) > maxRadius) return
    return { x, y: buildY, z }
  }

  function hasCell(cell: Board3DCell) {
    return occupied.has(board3DCellKey(cell))
  }

  function getCell(cell: Board3DCell) {
    return occupied.get(board3DCellKey(cell))
  }

  function hover(camera: Board3DCamera, pointer?: Board3DPointer) {
    const hit = pick(camera, pointer)
    if (!hit) {
      outline.visible = false
      return
    }
    setOutline(hit.block, extentOf(hit.block))
    return hit
  }

  function aimedEdit(camera: Board3DCamera, action: 'add' | 'remove', pointer?: Board3DPointer): Board3DEdit | undefined {
    const hit = pick(camera, pointer)
    if (!hit) return
    const { block: { x, y, z }, normal } = hit
    const origin = { x, y, z }
    if (action === 'remove') return { action, origin }
    return { action, origin, face: normal }
  }

  function dispose() {
    if (voxelMesh) {
      voxelMesh.geometry.dispose()
      voxelMesh = undefined
    }
    object.clear()
    occupied.clear()
    occupiedEntities.clear()
    modelSizes.clear()
    unitBox.dispose()
    material.dispose()
    voxelMaterial.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  setCells(cells)
  return {
    object,
    material,
    outline,
    aimedEdit,
    pick,
    pickPlane,
    hasCell,
    getCell,
    extentOf,
    isBoxFree,
    setOutline,
    setCatalogSizes,
    setCells,
    setEntities,
    setDefaultColor,
    hover,
    dispose,
  }
}
