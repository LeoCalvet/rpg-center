import { BoxGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshLambertMaterial, Raycaster, Vector2 } from 'three'
import type { PerspectiveCamera } from 'three'

export type Board3DCell = { x: number; y: number; z: number }
export type Board3DBlock = Board3DCell & { modelId?: string }
export type Board3D = { anchor: Board3DCell; cells: Board3DBlock[] }
export type Board3DEdit =
  | { action: 'add'; origin: Board3DCell; face: Board3DCell; modelId?: string }
  | { action: 'remove'; origin: Board3DCell }

const interactionReach = 5
const highlightScale = 1.04

export function createBoard3DBlocks(cells: Board3DBlock[]) {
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
  const instances = new Map<InstancedMesh, Board3DBlock[]>()

  function clearMeshes() {
    for (const mesh of instances.keys()) {
      object.remove(mesh)
      mesh.dispose()
    }
    instances.clear()
  }

  function addInstances(blocks: Board3DBlock[], visible: boolean) {
    if (!blocks.length) return
    const mesh = new InstancedMesh(geometry, material, blocks.length)
    mesh.visible = visible
    for (const [index, { x, y, z }] of blocks.entries()) {
      mesh.setMatrixAt(index, matrix.makeTranslation(x, y, z))
    }
    mesh.instanceMatrix.needsUpdate = true
    instances.set(mesh, blocks)
    object.add(mesh)
  }

  function setCells(next: Board3DBlock[]) {
    clearMeshes()
    addInstances(next.filter(block => !block.modelId), true)
    // Models occupy a whole cell for picking, regardless of their geometry.
    addInstances(next.filter(block => block.modelId), false)
  }

  function pick(camera: PerspectiveCamera) {
    camera.updateMatrixWorld()
    raycaster.near = camera.near
    raycaster.setFromCamera(center, camera)
    const [hit] = raycaster.intersectObjects([...instances.keys()], false)
    if (hit?.instanceId === undefined || !hit.face) return
    const block = instances.get(hit.object as InstancedMesh)?.[hit.instanceId]
    if (block) return { block, normal: hit.face.normal }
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

  function aimedEdit(camera: PerspectiveCamera, action: Board3DEdit['action']): Board3DEdit | undefined {
    const hit = pick(camera)
    if (!hit) return
    const { block: { x, y, z }, normal } = hit
    const origin = { x, y, z }
    if (action === 'remove') return { action, origin }
    return {
      action, origin,
      face: { x: Math.round(normal.x), y: Math.round(normal.y), z: Math.round(normal.z) },
    }
  }

  function dispose() {
    clearMeshes()
    geometry.dispose()
    material.dispose()
    outline.geometry.dispose()
    outline.material.dispose()
  }

  setCells(cells)
  return { object, material, outline, aimedEdit, setCells, hover, dispose }
}
