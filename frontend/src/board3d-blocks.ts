import { BoxGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshLambertMaterial, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'

export type Board3DCell = { x: number; y: number; z: number }
export type Board3DRotation = { x: number; y: number; z: number }
export type Board3DBlock = Board3DCell & { modelId?: string; rotation?: Board3DRotation }
export type Board3D = { anchor: Board3DCell; cells: Board3DBlock[] }
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell; modelId?: string }
  | { action: 'remove'; origin: Board3DCell }
  | { action: 'rotate'; origin: Board3DCell; rotation: Board3DRotation }

const interactionReach = 5
const highlightScale = 1.04
const axes = ['x', 'y', 'z'] as const
const boundaryPrecision = 1e-10

export function board3DCellKey({ x, y, z }: Board3DCell) {
  return `${x},${y},${z}`
}

export function createBoard3DBlocks(cells: Board3DBlock[]) {
  const object = new Group()
  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshLambertMaterial()
  const matrix = new Matrix4()
  const direction = new Vector3()
  const start = new Vector3()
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

  function pick(camera: PerspectiveCamera) {
    camera.getWorldDirection(direction)
    start.setFromMatrixPosition(camera.matrixWorld)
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
      if (distance > interactionReach + boundaryPrecision) return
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

  function hover(camera: PerspectiveCamera) {
    const hit = pick(camera)
    if (!hit) {
      outline.visible = false
      return
    }
    const { x, y, z } = hit.block
    outline.position.set(x, y, z)
    outline.visible = true
  }

  function aimedEdit(camera: PerspectiveCamera, action: 'add' | 'remove'): Board3DEdit | undefined {
    const hit = pick(camera)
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
  return { object, material, outline, aimedEdit, pick, setCells, hover, dispose }
}
