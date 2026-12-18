import {
  Box3, BoxGeometry, ExtrudeGeometry, Group, LoadingManager, Mesh, Path, Shape, Texture, Vector3,
} from 'three'
import type { BufferGeometry, Material, Object3D } from 'three'
import { request } from './api'
import type { Board3DBlock } from './board3d-blocks'

export function createBoard3DShape(id: string, material: Material) {
  function box(width: number, height: number, depth: number, y = 0, z = 0) {
    const mesh = new Mesh(new BoxGeometry(width, height, depth), material)
    mesh.position.set(0, y, z)
    return mesh
  }

  switch (id) {
    case 'parede': return box(1, 1, 0.5)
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

async function fitGLB(contents: ArrayBuffer) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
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
  const fitted = new Group()
  const center = bounds.getCenter(new Vector3())
  scene.position.sub(center)
  scene.position.y += size.y / 2
  fitted.add(scene)
  const model = new Group()
  fitted.scale.setScalar(1 / largestSide)
  fitted.position.y = -0.5
  model.add(fitted)
  return model
}

function disposeModel(model: Object3D, sharedMaterial?: Material) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  model.traverse(object => {
    if (!(object instanceof Mesh)) return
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
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close()
    texture.dispose()
  }
}

export function createBoard3DModels(
  material: Material,
  marker: string | null,
  onUpdate: () => void,
  onError: (message: string) => void,
) {
  const object = new Group()
  const placeholder = new Mesh(new BoxGeometry(1, 1, 1), material)
  const prototypes = new Map<string, Object3D | null>()
  const lifecycle = new AbortController()
  let cells: Board3DBlock[] = []

  async function load(id: string) {
    try {
      const response = await request(`/mesa-3d/modelos/${encodeURIComponent(id)}/arquivo`, { signal: lifecycle.signal }, marker)
      const model = await fitGLB(await response.arrayBuffer())
      if (lifecycle.signal.aborted) {
        disposeModel(model, material)
        return
      }
      prototypes.set(id, model)
      setCells(cells)
      onUpdate()
    } catch {
      if (!lifecycle.signal.aborted) onError('Não foi possível carregar um dos modelos do cenário.')
    }
  }

  function setCells(next: Board3DBlock[]) {
    cells = next
    object.clear()
    for (const { modelId, x, y, z } of cells) {
      if (!modelId) continue
      if (!prototypes.has(modelId)) {
        const shape = createBoard3DShape(modelId, material)
        prototypes.set(modelId, shape ?? null)
        if (!shape) void load(modelId)
      }
      const model = (prototypes.get(modelId) ?? placeholder).clone()
      // Keep any position used by a primitive inside its cell.
      model.position.add(new Vector3(x, y, z))
      object.add(model)
    }
  }

  function dispose() {
    lifecycle.abort()
    object.clear()
    for (const model of prototypes.values()) {
      if (model) disposeModel(model, material)
    }
    placeholder.geometry.dispose()
  }

  return { object, setCells, dispose }
}
