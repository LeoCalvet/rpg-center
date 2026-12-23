import {
  Box3, BoxGeometry, Color, Euler, ExtrudeGeometry, Group, InstancedMesh, Line, LoadingManager,
  Matrix4, Mesh, MeshLambertMaterial, NearestFilter, Path, Points, Shape, Sphere,
  SRGBColorSpace, Texture, Vector3,
} from 'three'
import type { BufferGeometry, Material, Object3D } from 'three'
import { request } from './api'
import { board3DBlockExtent, board3DCellKey, board3DRotationStep, tintedBlockColor } from './board3d-blocks'
import type { Board3DBlock, Board3DCell, Board3DRotation } from './board3d-blocks'

export type Board3DModelMeta = {
  size?: { x: number; y: number; z: number }
  pixelArt?: boolean
  version?: number
}

const unrotated = { x: 0, y: 0, z: 0 }
let modelLoadQueue = Promise.resolve()

function setAngles(angles: Euler, rotation = unrotated) {
  angles.set(rotation.x * board3DRotationStep, rotation.y * board3DRotationStep, rotation.z * board3DRotationStep, 'YXZ')
}

export function createBoard3DShape(id: string, material: Material) {
  function box(width: number, height: number, depth: number, y = 0, z = 0) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), material)
    mesh.position.set(0, y, z)
    return mesh
  }

  switch (id) {
    case 'parede': return box(1, 1, 0.5)
    case 'parede-lateral': return box(1, 1, 0.5, 0, 0.25)
    case 'laje': return box(1, 0.5, 1, -0.25)
    case 'escada': {
      const stairs = new Group()
      stairs.add(box(1, 0.5, 1, -0.25), box(1, 0.5, 0.5, 0.25, 0.25))
      return stairs
    }
    case 'vazado': {
      const square = new Shape()
      square.moveTo(-0.5, -0.5)
      square.lineTo(0.5, -0.5)
      square.lineTo(0.5, 0.5)
      square.lineTo(-0.5, 0.5)
      square.closePath()
      const hole = new Path()
      hole.absarc(0, 0, 0.32, 0, Math.PI * 2, true)
      square.holes.push(hole)
      const geometry = new ExtrudeGeometry(square, { depth: 1, bevelEnabled: false, curveSegments: 16 })
      geometry.rotateX(-Math.PI / 2)
      geometry.translate(0, -0.5, 0)
      return new Mesh(geometry, material)
    }
  }
}

function configureModelMaterials(root: Object3D, pixelArt: boolean) {
  root.traverse(object => {
    if (!(object instanceof Mesh)) return
    object.castShadow = true
    object.receiveShadow = true
    const mats = Array.isArray(object.material) ? object.material : [object.material]
    for (const mat of mats) {
      for (const value of Object.values(mat)) {
        if (!(value instanceof Texture)) continue
        value.colorSpace = SRGBColorSpace
        if (pixelArt) {
          value.magFilter = NearestFilter
          value.minFilter = NearestFilter
          value.generateMipmaps = false
        } else {
          value.anisotropy = 8
        }
        value.needsUpdate = true
      }
    }
  })
}

export async function fitGLB(contents: ArrayBuffer, signal: AbortSignal, meta?: Board3DModelMeta) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  signal.throwIfAborted()
  const loader = new GLTFLoader(new LoadingManager())
  loader.manager.setURLModifier(url => {
    if (url.startsWith('blob:')) return url
    throw new Error('O GLB precisa conter seus próprios recursos.')
  })
  const { scene } = await loader.parseAsync(contents, '')
  const bounds = new Box3().setFromObject(scene, true)
  const size = bounds.getSize(new Vector3())
  const largestSide = Math.max(size.x, size.y, size.z)
  if (!largestSide || !Number.isFinite(largestSide)) {
    disposeModel(scene)
    throw new Error('O GLB não contém geometria utilizável.')
  }

  const targetX = Math.max(1, meta?.size?.x ?? 1)
  const targetY = Math.max(1, meta?.size?.y ?? 1)
  const targetZ = Math.max(1, meta?.size?.z ?? 1)
  const ratios = [
    size.x > 1e-6 ? targetX / size.x : Infinity,
    size.y > 1e-6 ? targetY / size.y : Infinity,
    size.z > 1e-6 ? targetZ / size.z : Infinity,
  ]
  const scale = Math.min(...ratios)

  configureModelMaterials(scene, Boolean(meta?.pixelArt))

  const fitted = new Group()
  const center = bounds.getCenter(new Vector3())
  scene.position.sub(center)
  scene.position.y += size.y / 2
  fitted.add(scene)

  // Centraliza a caixa alvo (W×H×D) em (0, 0, 0) com base em y = -targetY/2 para girar no próprio eixo sem escapar da hitbox.
  const model = new Group()
  fitted.scale.setScalar(scale)
  fitted.position.set(0, -targetY / 2, 0)
  model.add(fitted)
  return model
}

export function disposeModel(model: Object3D, sharedMaterial?: Material) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  const bitmaps = new Set<ImageBitmap>()
  model.traverse(object => {
    if (!(object instanceof Mesh || object instanceof Line || object instanceof Points)) return
    geometries.add(object.geometry)
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (material !== sharedMaterial) materials.add(material)
    }
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) textures.add(value)
    }
    material.dispose()
  }
  for (const texture of textures) {
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) bitmaps.add(texture.image)
    texture.dispose()
  }
  for (const bitmap of bitmaps) bitmap.close()
}

function cloneGhostMesh(source: Object3D, ghostMaterial: Material) {
  const clone = source.clone()
  clone.traverse(part => {
    if (part instanceof Mesh) {
      part.material = ghostMaterial
      part.castShadow = false
      part.receiveShadow = false
    }
  })
  return clone
}

type ModelPart = { mesh: InstancedMesh; transform: Matrix4 }
type CachedAsset = {
  builtIn: boolean
  metaKey: string
  source?: Object3D
  load?: AbortController
}
type ModelPlacements = {
  cells: Board3DBlock[]
  batches: ModelPart[]
  instances: Map<string, Group>
}

function serializeMeta(meta?: Board3DModelMeta) {
  const s = meta?.size
  return `${s?.x ?? 1}x${s?.y ?? 1}x${s?.z ?? 1}:${meta?.pixelArt ? 1 : 0}:${meta?.version ?? 0}`
}

export function createBoard3DModels(
  material: Material,
  marker: string | null,
  onUpdate: () => void,
  onError: (message: string) => void,
) {
  const object = new Group()
  const placeholder = new Mesh(new BoxGeometry(1, 1, 1), material)
  const ghostMaterial = new MeshLambertMaterial({ transparent: true, opacity: 0.5, depthWrite: false })
  const ghostContainer = new Group()
  ghostContainer.visible = false
  object.add(ghostContainer)

  const catalog = new Map<string, Board3DModelMeta>()
  const assets = new Map<string, CachedAsset>()
  const placements = new Map<string, ModelPlacements>()
  const angles = new Euler()
  const transform = new Matrix4()
  const matrix = new Matrix4()
  const center = new Vector3()
  const tint = new Color()
  let allCells: Board3DBlock[] = []
  let defaultColor = '#8f96a3'
  let ghostKey: string | undefined

  function instanceCenter(cell: Board3DCell, modelId: string, rotation?: Board3DRotation) {
    const ext = board3DBlockExtent(catalog.get(modelId)?.size, rotation)
    return {
      x: cell.x + (ext.x - 1) / 2,
      y: cell.y + (ext.y - 1) / 2,
      z: cell.z + (ext.z - 1) / 2,
    }
  }

  function applyRotation(group: ModelPlacements, cell: Board3DBlock, index: number, rotation = cell.rotation) {
    const instance = group.instances.get(board3DCellKey(cell))
    if (instance) {
      const pos = instanceCenter(cell, cell.modelId ?? '', rotation)
      instance.position.set(pos.x, pos.y, pos.z)
      setAngles(instance.rotation, rotation)
      return
    }
    setAngles(angles, rotation)
    transform.makeRotationFromEuler(angles).setPosition(cell.x, cell.y, cell.z)
    for (const { mesh, transform: part } of group.batches) {
      mesh.setMatrixAt(index, matrix.multiplyMatrices(transform, part))
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingBox = null
    }
  }

  function applyBatchColor(group: ModelPlacements, cell: Board3DBlock, index: number) {
    tintedBlockColor(cell, defaultColor, tint)
    for (const { mesh } of group.batches) {
      mesh.setColorAt(index, tint)
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }

  function clearBatches(group: ModelPlacements) {
    for (const { mesh } of group.batches) {
      object.remove(mesh)
      mesh.dispose()
    }
    group.batches = []
  }

  function updateBatches(group: ModelPlacements, source: Object3D, next: Board3DBlock[], forceColors = false) {
    const sameCells = group.cells.length === next.length &&
      group.cells.every((cell, index) => board3DCellKey(cell) === board3DCellKey(next[index]))
    if (!sameCells) {
      clearBatches(group)
      const bounds = new Box3()
      for (const { x, y, z } of next) bounds.expandByPoint(center.set(x, y, z))
      const sphere = bounds.expandByScalar(Math.sqrt(3) / 2).getBoundingSphere(new Sphere())
      source.updateMatrixWorld()
      source.traverse(part => {
        if (!(part instanceof Mesh)) return
        const mesh = new InstancedMesh(part.geometry, part.material, next.length)
        mesh.boundingSphere = sphere
        mesh.castShadow = true
        mesh.receiveShadow = true
        object.add(mesh)
        group.batches.push({ mesh, transform: part.matrixWorld.clone() })
      })
    }
    for (const [index, cell] of next.entries()) {
      const before = group.cells[index]?.rotation ?? unrotated
      const after = cell.rotation ?? unrotated
      if (!sameCells || before.x !== after.x || before.y !== after.y || before.z !== after.z) {
        applyRotation(group, cell, index)
      }
      if (!sameCells || forceColors || group.cells[index]?.color !== cell.color) {
        applyBatchColor(group, cell, index)
      }
    }
  }

  function updateInstances(group: ModelPlacements, source: Object3D, next: Board3DBlock[]) {
    const previous = group.instances
    group.instances = new Map()
    for (const [index, cell] of next.entries()) {
      const key = board3DCellKey(cell)
      let instance = previous.get(key)
      if (instance) {
        previous.delete(key)
      } else {
        instance = new Group()
        instance.position.set(cell.x, cell.y, cell.z)
        instance.add(source.clone())
        object.add(instance)
      }
      group.instances.set(key, instance)
      applyRotation(group, cell, index)
    }
    for (const instance of previous.values()) object.remove(instance)
  }

  async function loadAsset(id: string, asset: CachedAsset) {
    const signal = asset.load?.signal
    if (!signal || signal.aborted) return
    try {
      const meta = catalog.get(id)
      const query = meta?.version ? `?v=${meta.version}` : ''
      const response = await request(`/mesa-3d/modelos/${encodeURIComponent(id)}/arquivo${query}`, { signal }, marker)
      const model = await fitGLB(await response.arrayBuffer(), signal, meta)
      if (signal.aborted) {
        disposeModel(model, material)
        return
      }
      asset.source = model
      const group = placements.get(id)
      if (group) {
        clearBatches(group)
        updateInstances(group, model, group.cells)
      }
      if (ghostKey?.startsWith(`${id}:placeholder`)) {
        ghostContainer.clear()
        ghostContainer.add(cloneGhostMesh(model, ghostMaterial))
        ghostKey = `${id}:ready:${asset.metaKey}`
      }
      onUpdate()
    } catch {
      if (!signal.aborted) onError('Não foi possível carregar um dos modelos do cenário.')
    }
  }

  function ensureAsset(modelId: string): CachedAsset {
    const metaKey = serializeMeta(catalog.get(modelId))
    let asset = assets.get(modelId)
    if (asset && (asset.builtIn || asset.metaKey === metaKey)) return asset
    if (asset) {
      asset.load?.abort()
      if (asset.source) disposeModel(asset.source, material)
      const existingGroup = placements.get(modelId)
      if (existingGroup) clearGroup(existingGroup)
    }
    const shape = createBoard3DShape(modelId, material)
    if (shape) {
      asset = { builtIn: true, metaKey, source: shape }
      assets.set(modelId, asset)
      return asset
    }
    asset = { builtIn: false, metaKey, load: new AbortController() }
    assets.set(modelId, asset)
    const pending = asset
    modelLoadQueue = modelLoadQueue.then(() => loadAsset(modelId, pending))
    return asset
  }

  function rebuild(forceColors = false) {
    const byModel = new Map<string, Board3DBlock[]>()
    for (const cell of allCells) {
      const { modelId } = cell
      if (!modelId) continue
      const cells = byModel.get(modelId)
      if (cells) cells.push(cell)
      else byModel.set(modelId, [cell])
    }
    for (const [id, group] of placements) {
      if (byModel.has(id)) continue
      clearGroup(group)
      placements.delete(id)
    }
    for (const [modelId, cells] of byModel) {
      const asset = ensureAsset(modelId)
      let group = placements.get(modelId)
      if (!group) {
        group = { cells: [], batches: [], instances: new Map() }
        placements.set(modelId, group)
      }
      if (!asset.builtIn && asset.source) updateInstances(group, asset.source, cells)
      else updateBatches(group, asset.source ?? placeholder, cells, forceColors)
      group.cells = cells
    }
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

  function setCatalog(entries: Map<string, Board3DModelMeta>) {
    let changed = false
    for (const [id, meta] of entries) {
      if (serializeMeta(catalog.get(id)) !== serializeMeta(meta)) {
        catalog.set(id, meta)
        changed = true
      }
    }
    if (changed) {
      ghostKey = undefined
      rebuild()
      onUpdate()
    }
  }

  function preview(cell: Board3DCell, modelId: string, rotation?: Board3DRotation) {
    const group = placements.get(modelId)
    if (!group) return
    const index = group.cells.findIndex(block => block.x === cell.x && block.y === cell.y && block.z === cell.z)
    if (index >= 0) applyRotation(group, group.cells[index], index, rotation)
  }

  function setGhost(cell?: Board3DCell, modelId = '', rotation?: Board3DRotation, tintColor?: string) {
    if (!cell) {
      ghostContainer.visible = false
      return
    }
    let source: Object3D = placeholder
    let nextKey = ':cube'
    if (modelId) {
      const asset = ensureAsset(modelId)
      if (asset.source) {
        source = asset.source
        nextKey = `${modelId}:ready:${asset.metaKey}`
      } else {
        nextKey = `${modelId}:placeholder:${asset.metaKey}`
      }
    }
    if (ghostKey !== nextKey) {
      ghostContainer.clear()
      ghostContainer.add(cloneGhostMesh(source, ghostMaterial))
      ghostKey = nextKey
    }
    if (tintColor) ghostMaterial.color.set(tintColor)
    if (modelId && catalog.get(modelId)?.size) {
      const pos = instanceCenter(cell, modelId, rotation)
      ghostContainer.position.set(pos.x, pos.y, pos.z)
    } else {
      ghostContainer.position.set(cell.x, cell.y, cell.z)
    }
    setAngles(ghostContainer.rotation, modelId ? rotation : unrotated)
    ghostContainer.visible = true
  }

  function clearGroup(group: ModelPlacements) {
    clearBatches(group)
    for (const instance of group.instances.values()) object.remove(instance)
    group.instances.clear()
  }

  function dispose() {
    for (const group of placements.values()) clearGroup(group)
    placements.clear()
    ghostContainer.clear()
    ghostMaterial.dispose()
    for (const asset of assets.values()) {
      asset.load?.abort()
      if (asset.source) disposeModel(asset.source, material)
    }
    assets.clear()
    placeholder.geometry.dispose()
  }

  return { object, ghostMaterial, setCells, setDefaultColor, setCatalog, preview, setGhost, dispose }
}
