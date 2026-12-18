import { BoxGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshLambertMaterial, Raycaster, Vector2 } from 'three'
import type { PerspectiveCamera } from 'three'

type Cell = { x: number; y: number; z: number }
type Edit = 'add' | 'remove'

const interactionReach = 5
const highlightScale = 1.04

function cellKey({ x, y, z }: Cell) {
  return `${x},${y},${z}`
}

export function createBoard3DBlocks(width: number, depth: number) {
  const cells = new Map<string, Cell>()
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < depth; z++) {
      const cell = { x, y: 0, z }
      cells.set(cellKey(cell), cell)
    }
  }

  const object = new Group()
  const geometry = new BoxGeometry(1, 1, 1)
  const material = new MeshLambertMaterial()
  const matrix = new Matrix4()
  const raycaster = new Raycaster(undefined, undefined, 0, interactionReach)
  const center = new Vector2()
  const outline = new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial())
  // O pequeno afastamento evita que as linhas disputem profundidade com as faces.
  outline.scale.setScalar(highlightScale)
  outline.visible = false
  object.add(outline)
  let instances: Cell[] = []
  let mesh: InstancedMesh | undefined

  function clearMesh() {
    if (!mesh) return
    object.remove(mesh)
    mesh.dispose()
    mesh = undefined
  }

  function rebuild() {
    clearMesh()
    instances = Array.from(cells.values())
    if (!instances.length) return
    mesh = new InstancedMesh(geometry, material, instances.length)
    for (const [index, { x, y, z }] of instances.entries()) {
      mesh.setMatrixAt(index, matrix.makeTranslation(x, y, z))
    }
    mesh.instanceMatrix.needsUpdate = true
    object.add(mesh)
  }

  function pick(camera: PerspectiveCamera) {
    if (!mesh) return undefined
    camera.updateMatrixWorld()
    raycaster.near = camera.near
    raycaster.setFromCamera(center, camera)
    const [hit] = raycaster.intersectObject(mesh, false)
    return hit
  }

  function hover(camera: PerspectiveCamera) {
    const hit = pick(camera)
    if (!hit || hit.instanceId === undefined) {
      outline.visible = false
      return
    }
    const { x, y, z } = instances[hit.instanceId]
    outline.position.set(x, y, z)
    outline.visible = true
  }

  function edit(camera: PerspectiveCamera, action: Edit) {
    const hit = pick(camera)
    if (!hit?.face || hit.instanceId === undefined) return

    const origin = instances[hit.instanceId]
    if (action === 'remove') {
      cells.delete(cellKey(origin))
    } else {
      const normal = hit.face.normal
      const destination = {
        x: origin.x + Math.round(normal.x),
        y: origin.y + Math.round(normal.y),
        z: origin.z + Math.round(normal.z),
      }
      const key = cellKey(destination)
      if (cells.has(key)) return
      cells.set(key, destination)
    }
    rebuild()
  }

  function dispose() {
    clearMesh()
    geometry.dispose()
    material.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  rebuild()
  return { object, material, outline, edit, hover, dispose }
}
