import { BoxGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshLambertMaterial, Raycaster, Vector2 } from 'three'
import type { PerspectiveCamera } from 'three'

export type Board3DCell = { x: number; y: number; z: number }
export type Board3D = { anchor: Board3DCell; cells: Board3DCell[] }
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell }
  | { action: 'remove'; origin: Board3DCell }

const interactionReach = 5
const highlightScale = 1.04

export function createBoard3DBlocks(cells: Board3DCell[]) {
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
  let instances = cells
  let mesh: InstancedMesh | undefined

  function clearMesh() {
    if (!mesh) return
    object.remove(mesh)
    mesh.dispose()
    mesh = undefined
  }

  function setCells(next: Board3DCell[]) {
    clearMesh()
    instances = next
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

  function aimedEdit(camera: PerspectiveCamera, action: Board3DEdit['action']): Board3DEdit | undefined {
    const hit = pick(camera)
    if (!hit?.face || hit.instanceId === undefined) return

    const origin = instances[hit.instanceId]
    if (action === 'remove') return { action, origin }
    const normal = hit.face.normal
    return {
      action, origin,
      face: { x: Math.round(normal.x), y: Math.round(normal.y), z: Math.round(normal.z) },
    }
  }

  function dispose() {
    clearMesh()
    geometry.dispose()
    material.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  setCells(cells)
  return { object, material, outline, aimedEdit, setCells, hover, dispose }
}
