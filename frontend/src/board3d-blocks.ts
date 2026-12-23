import {
  BoxGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial,
  LineSegments, Matrix4, MeshLambertMaterial, Raycaster, Vector2, Vector3,
} from 'three'
import type { PerspectiveCamera } from 'three'

export type Board3DCell = { x: number; y: number; z: number }
export type Board3DRotation = { x: number; y: number; z: number }
export const board3DRotationStep = Math.PI / 4
export const board3DInteractionReach = 64
export type Board3DBlock = Board3DCell & { modelId?: string; rotation?: Board3DRotation }
export type Board3D = { anchor: Board3DCell; cells: Board3DBlock[] }
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell; modelId?: string; rotation?: Board3DRotation }
  | { action: 'remove'; origin: Board3DCell }
  | { action: 'rotate'; origin: Board3DCell; rotation: Board3DRotation }
export type Board3DPointer = { x: number; y: number }

const highlightScale = 1.04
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
    case 'add': {
      const destination: Board3DCell = {
        x: edit.origin.x + edit.face.x,
        y: edit.origin.y + edit.face.y,
        z: edit.origin.z + edit.face.z,
      }
      const destKey = board3DCellKey(destination)
      if (cells.some(cell => board3DCellKey(cell) === destKey)) return cells
      const block: Board3DBlock = { ...destination }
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

export function createBoard3DBlocks(cells: Board3DBlock[]) {
  const object = new Group()
  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshLambertMaterial()
  const matrix = new Matrix4()
  const direction = new Vector3()
  const start = new Vector3()
  const raycaster = new Raycaster()
  const screenPoint = new Vector2()
  const outline = new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial())
  // O pequeno afastamento evita que as linhas disputem profundidade com as faces.
  outline.scale.setScalar(highlightScale)
  outline.visible = false
  object.add(outline)
  const occupied = new Map<string, Board3DBlock>()
  let cubes: string[] = []
  let mesh: InstancedMesh | undefined

  function setCells(next: Board3DBlock[]) {
    occupied.clear()
    const nextCubes: Board3DBlock[] = []
    const keys: string[] = []
    for (const block of next) {
      const key = board3DCellKey(block)
      occupied.set(key, block)
      if (!block.modelId) {
        nextCubes.push(block)
        keys.push(key)
      }
    }
    if (keys.length === cubes.length && keys.every((key, index) => key === cubes[index])) return
    cubes = keys
    if (mesh) {
      object.remove(mesh)
      mesh.dispose()
      mesh = undefined
    }
    if (!keys.length) return
    mesh = new InstancedMesh(geometry, material, keys.length)
    for (const [index, { x, y, z }] of nextCubes.entries()) {
      mesh.setMatrixAt(index, matrix.makeTranslation(x, y, z))
    }
    mesh.instanceMatrix.needsUpdate = true
    object.add(mesh)
  }

  function pick(camera: PerspectiveCamera, pointer?: Board3DPointer, reach = board3DInteractionReach) {
    camera.updateMatrixWorld()
    screenPoint.set(pointer?.x ?? 0, pointer?.y ?? 0)
    raycaster.setFromCamera(screenPoint, camera)
    start.copy(raycaster.ray.origin)
    direction.copy(raycaster.ray.direction)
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
      if (distance > reach + boundaryPrecision) return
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
      if (block && distance >= camera.near - boundaryPrecision) return { block, normal }
    }
  }

  function hasCell(cell: Board3DCell) {
    return occupied.has(board3DCellKey(cell))
  }

  function getCell(cell: Board3DCell) {
    return occupied.get(board3DCellKey(cell))
  }

  function hover(camera: PerspectiveCamera, pointer?: Board3DPointer) {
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

  function aimedEdit(camera: PerspectiveCamera, action: 'add' | 'remove', pointer?: Board3DPointer): Board3DEdit | undefined {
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
    material.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  setCells(cells)
  return { object, material, outline, aimedEdit, pick, hasCell, getCell, setCells, hover, dispose }
}
