import {
  BoxGeometry, CanvasTexture, Color, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial,
  LineSegments, Matrix4, MeshLambertMaterial, NearestFilter, Plane, Raycaster,
  SRGBColorSpace, Vector2, Vector3,
} from 'three'
import type { OrthographicCamera, PerspectiveCamera } from 'three'

type Board3DCamera = PerspectiveCamera | OrthographicCamera

export type Board3DCell = { x: number; y: number; z: number }
export type Board3DRotation = { x: number; y: number; z: number }
export const board3DRotationStep = Math.PI / 4
export const board3DInteractionReach = 96
export type Board3DBlock = Board3DCell & { modelId?: string; rotation?: Board3DRotation; color?: string }
export type Board3D = { anchor: Board3DCell; cells: Board3DBlock[] }
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell; modelId?: string; rotation?: Board3DRotation; color?: string }
  | { action: 'place'; origin: Board3DCell; modelId?: string; rotation?: Board3DRotation; color?: string }
  | { action: 'remove'; origin: Board3DCell }
  | { action: 'rotate'; origin: Board3DCell; rotation: Board3DRotation }
export type Board3DPointer = { x: number; y: number }

const highlightScale = 1.03
const axes = ['x', 'y', 'z'] as const
const boundaryPrecision = 1e-10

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

// Micro-variação determinística (±4%) inspirada em Tiny Glade / voxel art para quebrar superfícies chapadas.
export function tintedBlockColor(cell: Board3DBlock, defaultColor: string, target = new Color()) {
  target.set(cell.color || defaultColor)
  const hash = Math.imul(cell.x * 73856093 ^ cell.y * 19349663 ^ cell.z * 83492791, 2654435761) >>> 0
  const delta = ((hash % 17) - 8) * 0.005
  target.offsetHSL(0, 0, delta)
  return target
}

export function applyBoard3DEdit(cells: Board3DBlock[], edit: Board3DEdit): Board3DBlock[] {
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

function createVoxelTileTexture() {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 16
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  // Textura pixel art 16x16 com leve sombreamento de borda (ambient occlusion de bloco) e grão sutil.
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const outerEdge = x === 0 || y === 0 || x === 15 || y === 15
      const topHighlight = (x === 1 || y === 1) && !outerEdge
      let shade = 248
      if (outerEdge) shade = 214
      else if (topHighlight) shade = 255
      else if ((x * 7 + y * 13) % 13 === 0) shade = 236
      else if ((x * 3 + y * 5) % 11 === 0) shade = 242
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = SRGBColorSpace
  return texture
}

export function createBoard3DBlocks(cells: Board3DBlock[]) {
  const object = new Group()
  const geometry = new BoxGeometry(1, 1, 1)
  const voxelTexture = createVoxelTileTexture()
  // Cor base branca para que instanceColor pinte cada bloco sem multiplicar duas vezes.
  const material = new MeshLambertMaterial(voxelTexture ? { color: '#ffffff', map: voxelTexture } : { color: '#ffffff' })
  const matrix = new Matrix4()
  const tint = new Color()
  const direction = new Vector3()
  const start = new Vector3()
  const raycaster = new Raycaster()
  const screenPoint = new Vector2()
  const horizontalPlane = new Plane(new Vector3(0, 1, 0), 0)
  const planeHit = new Vector3()
  const outline = new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial())
  // O pequeno afastamento evita que as linhas disputem profundidade com as faces.
  outline.scale.setScalar(highlightScale)
  outline.visible = false
  object.add(outline)

  const occupied = new Map<string, Board3DBlock>()
  let allCells: Board3DBlock[] = []
  let defaultColor = '#8f96a3'
  let cubes: string[] = []
  let mesh: InstancedMesh | undefined

  function rebuild(forceColors = false) {
    occupied.clear()
    const nextCubes: Board3DBlock[] = []
    const keys: string[] = []
    for (const block of allCells) {
      const key = board3DCellKey(block)
      occupied.set(key, block)
      if (!block.modelId) {
        nextCubes.push(block)
        keys.push(`${key}|${block.color ?? ''}`)
      }
    }
    if (!forceColors && keys.length === cubes.length && keys.every((key, index) => key === cubes[index])) return
    cubes = keys
    if (mesh) {
      object.remove(mesh)
      mesh.dispose()
      mesh = undefined
    }
    if (!keys.length) return
    mesh = new InstancedMesh(geometry, material, keys.length)
    mesh.castShadow = true
    mesh.receiveShadow = true
    for (const [index, block] of nextCubes.entries()) {
      mesh.setMatrixAt(index, matrix.makeTranslation(block.x, block.y, block.z))
      mesh.setColorAt(index, tintedBlockColor(block, defaultColor, tint))
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    object.add(mesh)
  }

  function setCells(next: Board3DBlock[]) {
    allCells = next
    rebuild()
  }

  function setDefaultColor(color: string) {
    if (defaultColor === color) return
    defaultColor = color
    rebuild(true)
  }

  function pick(camera: Board3DCamera, pointer?: Board3DPointer, reach = board3DInteractionReach) {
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

    // Only visit the cells crossed by the ray within reach, regardless of visible geometry.
    for (;;) {
      const distance = Math.min(crossing.x, crossing.y, crossing.z)
      if (!Number.isFinite(distance) || distance > reach + boundaryPrecision) return
      const normal = { x: 0, y: 0, z: 0 }
      let faceChosen = false
      for (const axis of axes) {
        if (crossing[axis] > distance + boundaryPrecision) continue
        cell[axis] += step[axis]
        crossing[axis] += stride[axis]
        // A ray through an edge enters one cell; choose one of its faces consistently.
        if (!faceChosen) {
          normal[axis] = -step[axis]
          faceChosen = true
        }
      }
      const block = occupied.get(board3DCellKey(cell))
      if (block && distance >= minDistance) return { block, normal }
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
    const { x, y, z } = hit.block
    outline.position.set(x, y, z)
    outline.visible = true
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
    mesh?.dispose()
    object.clear()
    occupied.clear()
    geometry.dispose()
    voxelTexture?.dispose()
    material.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  setCells(cells)
  return { object, material, outline, aimedEdit, pick, pickPlane, hasCell, getCell, setCells, setDefaultColor, hover, dispose }
}
