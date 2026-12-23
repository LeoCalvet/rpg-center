#!/usr/bin/env node
// Compilador micro-voxel estilo Cube World e CLI universal para geração de modelos 3D com qualquer IA.
// Compatível com APIs OpenAI, OpenRouter, DeepSeek, Kimi/Moonshot e modelos locais (Ollama / LM Studio).
// Sem dependências externas (Node 20+).

import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, watch, writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')
const defaultModelsRoot = resolve(repoRoot, process.env.MESA_AI_MODELS_DIR || 'modelos-ia')
const defaultMapsRoot = resolve(repoRoot, process.env.MESA_MAPS_DIR || 'mapas')

// Cada face obedece u × v = n (mão direita) para normais externas consistentes.
const VOXEL_FACES = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], shade: 0.94 },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], shade: 0.94 },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], shade: 1.0 },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], shade: 0.76 },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], shade: 0.90 },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], shade: 0.90 },
]
const FACE_CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
const AO_CURVE = [1.0, 0.85, 0.70, 0.56]

function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

function humanizeSlug(slug) {
  return String(slug || '')
    .split('-')
    .filter(Boolean)
    .map(part => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function parseHexRGB(hex) {
  const clean = String(hex || '#8c96a6').trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [0.55, 0.59, 0.65]
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ]
}

function srgbToLinear(c) {
  const clamped = Math.max(0, Math.min(1, c))
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4)
}

function hash3(x, y, z) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)
  h = Math.imul(h ^ (h >>> 13), 2654435761) >>> 0
  return (h % 1000) / 1000
}

function packColor(hex, x, y, z, jitter = 0) {
  const [r, g, b] = parseHexRGB(hex)
  const delta = jitter > 0 ? (hash3(x, y, z) * 2 - 1) * jitter : 0
  const R = Math.max(0, Math.min(255, Math.round((r + delta) * 255)))
  const G = Math.max(0, Math.min(255, Math.round((g + delta) * 255)))
  const B = Math.max(0, Math.min(255, Math.round((b + delta) * 255)))
  return ((R << 16) | (G << 8) | B) | 0x01000000 // bit 24 marca célula ocupada
}

function unpackLinearRGB(packed) {
  const r = ((packed >>> 16) & 0xff) / 255
  const g = ((packed >>> 8) & 0xff) / 255
  const b = (packed & 0xff) / 255
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

function pickPatternColor(op, x, y, z) {
  const base = op.color || '#8c96a6'
  const alt = op.altColor || base
  const alt2 = op.altColor2 || alt
  switch (op.pattern) {
    case 'checker':
      return ((x + y + z) & 1) === 0 ? base : alt
    case 'stripeX':
      return (x % (op.period || 2)) === 0 ? base : alt
    case 'stripeY':
      return (y % (op.period || 2)) === 0 ? base : alt
    case 'stripeZ':
      return (z % (op.period || 2)) === 0 ? base : alt
    case 'parquet': {
      // Espinha-de-peixe / taco em 3 tons de madeira com frisos escuros.
      const bx = Math.floor(x / 4)
      const bz = Math.floor(z / 4)
      const lx = x % 4
      const lz = z % 4
      const horizontal = ((bx + bz) & 1) === 0
      if (horizontal ? (lz === 0 || lx === 0) : (lx === 0 || lz === 0)) return alt2
      return ((bx * 3 + bz * 5 + (horizontal ? Math.floor(lz / 2) : Math.floor(lx / 2))) % 2 === 0) ? base : alt
    }
    case 'bark': {
      // Sulcos verticais de casca com nós orgânicos.
      const ridge = (x * 3 + z * 5 + Math.floor(y / 4)) % 4
      if (ridge === 0) return alt2
      return ridge === 1 ? alt : base
    }
    case 'shingles': {
      // Telhas escalonadas de fazenda com sobreposição intercalada.
      const row = Math.floor(y / 3)
      const offset = (row & 1) * 2
      const tileEdge = ((x + offset) % 4) === 0 || (y % 3) === 0
      if (tileEdge) return alt2
      return ((row + Math.floor((x + offset) / 4)) & 1) === 0 ? base : alt
    }
    case 'water': {
      const wave = Math.sin(x * 0.6 + z * 0.45) + Math.cos(z * 0.7 - x * 0.3)
      if (wave > 1.15) return alt2
      return wave > 0 ? alt : base
    }
    default:
      return base
  }
}

export function rasterizeVoxelRecipe(recipe) {
  const size = Array.isArray(recipe.size) && recipe.size.length === 3
    ? recipe.size.map(v => Math.max(1, Math.min(16, Math.round(Number(v) || 1))))
    : [1, 1, 1]
  const res = Math.max(8, Math.min(24, Math.round(Number(recipe.res) || 16)))
  const gx = size[0] * res
  const gy = size[1] * res
  const gz = size[2] * res
  if (gx * gy * gz > 6_000_000) {
    throw new Error(`Volume de micro-voxels muito grande (${gx}x${gy}x${gz}). Reduza res ou size.`)
  }
  const grid = new Uint32Array(gx * gy * gz)
  const strideY = gx
  const strideZ = gx * gy

  const setRaw = (x, y, z, val) => {
    if (x < 0 || x >= gx || y < 0 || y >= gy || z < 0 || z >= gz) return
    grid[x + y * strideY + z * strideZ] = val
  }

  const paint = (x, y, z, op) => {
    const jitter = typeof op.jitter === 'number' ? op.jitter : 0.025
    const hex = pickPatternColor(op, x, y, z)
    setRaw(x, y, z, packColor(hex, x, y, z, jitter))
    if (op.mirrorX) {
      const mx = gx - 1 - x
      setRaw(mx, y, z, packColor(hex, mx, y, z, jitter))
    }
  }

  const erase = (x, y, z, mirrorX) => {
    setRaw(x, y, z, 0)
    if (mirrorX) setRaw(gx - 1 - x, y, z, 0)
  }

  const ops = Array.isArray(recipe.ops) ? recipe.ops : []
  for (const op of ops) {
    if (!op || typeof op !== 'object') continue

    if (Array.isArray(op.box) && op.box.length === 6) {
      const [x1, y1, z1, x2, y2, z2] = op.box.map(v => Math.round(Number(v)))
      const minX = Math.max(0, Math.min(x1, x2)), maxX = Math.min(gx - 1, Math.max(x1, x2))
      const minY = Math.max(0, Math.min(y1, y2)), maxY = Math.min(gy - 1, Math.max(y1, y2))
      const minZ = Math.max(0, Math.min(z1, z2)), maxZ = Math.min(gz - 1, Math.max(z1, z2))
      for (let z = minZ; z <= maxZ; z++) {
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) paint(x, y, z, op)
        }
      }
      continue
    }

    if (Array.isArray(op.clear) && op.clear.length === 6) {
      const [x1, y1, z1, x2, y2, z2] = op.clear.map(v => Math.round(Number(v)))
      const minX = Math.max(0, Math.min(x1, x2)), maxX = Math.min(gx - 1, Math.max(x1, x2))
      const minY = Math.max(0, Math.min(y1, y2)), maxY = Math.min(gy - 1, Math.max(y1, y2))
      const minZ = Math.max(0, Math.min(z1, z2)), maxZ = Math.min(gz - 1, Math.max(z1, z2))
      for (let z = minZ; z <= maxZ; z++) {
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) erase(x, y, z, op.mirrorX)
        }
      }
      continue
    }

    if (Array.isArray(op.ellipsoid) && op.ellipsoid.length === 6) {
      const [cx, cy, cz, rx, ry, rz] = op.ellipsoid.map(Number)
      const rX = Math.max(0.5, Math.abs(rx)), rY = Math.max(0.5, Math.abs(ry)), rZ = Math.max(0.5, Math.abs(rz))
      const minX = Math.max(0, Math.floor(cx - rX)), maxX = Math.min(gx - 1, Math.ceil(cx + rX))
      const minY = Math.max(0, Math.floor(cy - rY)), maxY = Math.min(gy - 1, Math.ceil(cy + rY))
      const minZ = Math.max(0, Math.floor(cz - rZ)), maxZ = Math.min(gz - 1, Math.ceil(cz + rZ))
      for (let z = minZ; z <= maxZ; z++) {
        const dz = (z - cz) / rZ
        for (let y = minY; y <= maxY; y++) {
          const dy = (y - cy) / rY
          for (let x = minX; x <= maxX; x++) {
            const dx = (x - cx) / rX
            if (dx * dx + dy * dy + dz * dz <= 1.0) paint(x, y, z, op)
          }
        }
      }
      continue
    }

    if (Array.isArray(op.clearEllipsoid) && op.clearEllipsoid.length === 6) {
      const [cx, cy, cz, rx, ry, rz] = op.clearEllipsoid.map(Number)
      const rX = Math.max(0.5, Math.abs(rx)), rY = Math.max(0.5, Math.abs(ry)), rZ = Math.max(0.5, Math.abs(rz))
      const minX = Math.max(0, Math.floor(cx - rX)), maxX = Math.min(gx - 1, Math.ceil(cx + rX))
      const minY = Math.max(0, Math.floor(cy - rY)), maxY = Math.min(gy - 1, Math.ceil(cy + rY))
      const minZ = Math.max(0, Math.floor(cz - rZ)), maxZ = Math.min(gz - 1, Math.ceil(cz + rZ))
      for (let z = minZ; z <= maxZ; z++) {
        const dz = (z - cz) / rZ
        for (let y = minY; y <= maxY; y++) {
          const dy = (y - cy) / rY
          for (let x = minX; x <= maxX; x++) {
            const dx = (x - cx) / rX
            if (dx * dx + dy * dy + dz * dz <= 1.0) erase(x, y, z, op.mirrorX)
          }
        }
      }
      continue
    }

    if (Array.isArray(op.tube) && op.tube.length >= 2) {
      const rStart = Math.max(0.45, Number(op.r ?? op.rStart ?? 1))
      const rEnd = Math.max(0.45, Number(op.rEnd ?? rStart))
      const totalSegs = op.tube.length - 1
      for (let s = 0; s < totalSegs; s++) {
        const p0 = op.tube[s].map(Number)
        const p1 = op.tube[s + 1].map(Number)
        const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2])
        const steps = Math.max(1, Math.ceil(dist * 2.5))
        for (let i = 0; i <= steps; i++) {
          const tSeg = i / steps
          const tAll = (s + tSeg) / totalSegs
          const cx = p0[0] + (p1[0] - p0[0]) * tSeg
          const cy = p0[1] + (p1[1] - p0[1]) * tSeg
          const cz = p0[2] + (p1[2] - p0[2]) * tSeg
          const rad = rStart + (rEnd - rStart) * tAll
          const minX = Math.max(0, Math.floor(cx - rad)), maxX = Math.min(gx - 1, Math.ceil(cx + rad))
          const minY = Math.max(0, Math.floor(cy - rad)), maxY = Math.min(gy - 1, Math.ceil(cy + rad))
          const minZ = Math.max(0, Math.floor(cz - rad)), maxZ = Math.min(gz - 1, Math.ceil(cz + rad))
          const r2 = rad * rad
          for (let z = minZ; z <= maxZ; z++) {
            const dz = z - cz
            for (let y = minY; y <= maxY; y++) {
              const dy = y - cy
              for (let x = minX; x <= maxX; x++) {
                const dx = x - cx
                if (dx * dx + dy * dy + dz * dz <= r2) paint(x, y, z, op)
              }
            }
          }
        }
      }
      continue
    }

    if (Array.isArray(op.voxel) && op.voxel.length === 3) {
      const [x, y, z] = op.voxel.map(v => Math.round(Number(v)))
      paint(x, y, z, op)
    }
  }

  return { grid, gx, gy, gz, res, size }
}

export function buildVoxelGLB(raster) {
  const { grid, gx, gy, gz, res } = raster
  const strideY = gx
  const strideZ = gx * gy
  const has = (x, y, z) => (
    x >= 0 && x < gx && y >= 0 && y < gy && z >= 0 && z < gz &&
    grid[x + y * strideY + z * strideZ] !== 0
  )

  const positions = []
  const normals = []
  const colors = []
  const indices = []

  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  const scale = 1 / res
  const halfX = gx / 2
  const halfZ = gz / 2

  for (let z = 0; z < gz; z++) {
    for (let y = 0; y < gy; y++) {
      for (let x = 0; x < gx; x++) {
        const packed = grid[x + y * strideY + z * strideZ]
        if (!packed) continue
        const [lr, lg, lb] = unpackLinearRGB(packed)

        for (const face of VOXEL_FACES) {
          const [nx, ny, nz] = face.n
          if (has(x + nx, y + ny, z + nz)) continue

          const [ux, uy, uz] = face.u
          const [vx, vy, vz] = face.v
          const baseVertex = positions.length / 3
          const ao = [0, 0, 0, 0]

          for (let c = 0; c < 4; c++) {
            const [su, sv] = FACE_CORNERS[c]
            const px = (x + 0.5 + 0.5 * nx + 0.5 * (su * ux + sv * vx) - halfX) * scale
            const py = (y + 0.5 + 0.5 * ny + 0.5 * (su * uy + sv * vy)) * scale
            const pz = (z + 0.5 + 0.5 * nz + 0.5 * (su * uz + sv * vz) - halfZ) * scale
            positions.push(px, py, pz)
            normals.push(nx, ny, nz)
            if (px < minX) minX = px
            if (py < minY) minY = py
            if (pz < minZ) minZ = pz
            if (px > maxX) maxX = px
            if (py > maxY) maxY = py
            if (pz > maxZ) maxZ = pz

            const s1 = has(x + nx + su * ux, y + ny + su * uy, z + nz + su * uz)
            const s2 = has(x + nx + sv * vx, y + ny + sv * vy, z + nz + sv * vz)
            const cr = (s1 && s2) ? true : has(
              x + nx + su * ux + sv * vx,
              y + ny + su * uy + sv * vy,
              z + nz + su * uz + sv * vz,
            )
            const level = (s1 && s2) ? 3 : (Number(s1) + Number(s2) + Number(cr))
            ao[c] = level
            const shade = face.shade * AO_CURVE[level]
            colors.push(lr * shade, lg * shade, lb * shade)
          }

          if (ao[0] + ao[2] > ao[1] + ao[3]) {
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
    }
  }

  const vertexCount = positions.length / 3
  if (vertexCount === 0) {
    throw new Error('A receita não gerou nenhum voxel visível.')
  }
  if (vertexCount > 1_048_576 || indices.length > 1_048_576) {
    throw new Error(`Modelo excede o limite de 1.048.576 vértices/índices (${vertexCount} vértices, ${indices.length} índices).`)
  }

  const posBuf = Buffer.from(new Float32Array(positions).buffer)
  const normBuf = Buffer.from(new Float32Array(normals).buffer)
  const colBuf = Buffer.from(new Float32Array(colors).buffer)
  const idxBuf = Buffer.from(new Uint32Array(indices).buffer)

  const parts = [posBuf, normBuf, colBuf, idxBuf]
  const offsets = []
  let cursor = 0
  for (const part of parts) {
    offsets.push(cursor)
    cursor += part.length
  }
  const padBin = (4 - (cursor % 4)) % 4
  const binChunk = Buffer.concat([...parts, Buffer.alloc(padBin)])

  const gltf = {
    asset: { version: '2.0', generator: 'rpg-center-voxel-compiler' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    materials: [{
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 0.04,
        roughnessFactor: 0.92,
      },
    }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
        indices: 3,
        material: 0,
      }],
    }],
    buffers: [{ byteLength: binChunk.length }],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[1], byteLength: normBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[2], byteLength: colBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[3], byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: 'VEC3', min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 3, componentType: 5125, count: indices.length, type: 'SCALAR' },
    ],
  }

  let jsonText = JSON.stringify(gltf)
  while (Buffer.byteLength(jsonText) % 4 !== 0) jsonText += ' '
  const jsonChunk = Buffer.from(jsonText, 'utf8')
  const totalLen = 12 + 8 + jsonChunk.length + 8 + binChunk.length

  const header = Buffer.alloc(12)
  header.write('glTF', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(totalLen, 8)

  const jsonHead = Buffer.alloc(8)
  jsonHead.writeUInt32LE(jsonChunk.length, 0)
  jsonHead.write('JSON', 4, 'ascii')

  const binHead = Buffer.alloc(8)
  binHead.writeUInt32LE(binChunk.length, 0)
  binHead.write('BIN\0', 4, 'ascii')

  return {
    glb: Buffer.concat([header, jsonHead, jsonChunk, binHead, binChunk]),
    vertexCount,
    triangleCount: indices.length / 3,
  }
}

function writeAtomic(targetPath, data) {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = join(dirname(targetPath), `.${basename(targetPath)}.tmp-${process.pid}`)
  writeFileSync(tmpPath, data)
  renameSync(tmpPath, targetPath)
}

export function compileRecipeFile(recipePath, modelsRoot = defaultModelsRoot, mapsRoot = defaultMapsRoot) {
  const absPath = resolve(recipePath)
  const recipe = JSON.parse(readFileSync(absPath, 'utf8'))
  const raster = rasterizeVoxelRecipe(recipe)
  const { glb, vertexCount, triangleCount } = buildVoxelGLB(raster)

  const baseName = basename(absPath).replace(/\.voxel\.json$/i, '').replace(/\.json$/i, '')
  const slug = slugify(recipe.slug || baseName) || 'modelo'

  // Detecta se a receita está dentro de mapas/<campanha>/modelos/<categoria>/.
  const relMaps = relative(mapsRoot, dirname(absPath)).replace(/\\/g, '/')
  const mapParts = !relMaps.startsWith('..') && relMaps !== '' ? relMaps.split('/') : []
  let outDir
  let modelId
  let defaultFolderName

  if (mapParts.length >= 2 && mapParts[1] === 'modelos') {
    const campaignSlug = slugify(mapParts[0])
    const folderSlug = slugify(recipe.folderSlug || mapParts[2] || recipe.folder || 'geral')
    outDir = join(mapsRoot, mapParts[0], 'modelos', folderSlug)
    modelId = `ia-${campaignSlug}-${folderSlug}-${slug}`
    defaultFolderName = `${humanizeSlug(campaignSlug)} · ${humanizeSlug(folderSlug)}`
  } else {
    const relDir = relative(modelsRoot, dirname(absPath)).replace(/\\/g, '/')
    const inModelsRoot = !relDir.startsWith('..') && relDir !== ''
    const folderSlug = slugify(recipe.folderSlug || (inModelsRoot ? relDir.split('/')[0] : recipe.folder) || 'geral')
    outDir = join(modelsRoot, folderSlug)
    modelId = `ia-${folderSlug}-${slug}`
    defaultFolderName = humanizeSlug(folderSlug)
  }

  const glbPath = join(outDir, `${slug}.glb`)
  const metaPath = join(outDir, `${slug}.json`)
  const meta = {
    name: String(recipe.name || humanizeSlug(slug)).slice(0, 120),
    folder: String(recipe.folder || defaultFolderName).slice(0, 80),
    size: raster.size,
    pixelArt: true,
    description: String(recipe.description || '').slice(0, 240),
  }

  writeAtomic(glbPath, glb)
  writeAtomic(metaPath, JSON.stringify(meta, null, 2) + '\n')

  return { modelId, glbPath, metaPath, meta, bytes: glb.length, vertexCount, triangleCount }
}

export function rebuildCatalog(modelsRoot = defaultModelsRoot, mapsRoot = defaultMapsRoot) {
  const entries = []

  const scanDir = (dirPath, prefixSlug, defaultFolder) => {
    if (!existsSync(dirPath)) return
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      if (entry.isDirectory()) {
        const subSlug = slugify(entry.name)
        if (!subSlug) continue
        const nextPrefix = prefixSlug ? `${prefixSlug}-${subSlug}` : subSlug
        const nextFolder = defaultFolder ? `${defaultFolder} · ${humanizeSlug(subSlug)}` : humanizeSlug(subSlug)
        // Somente um nível de categoria dentro de cada raiz de modelos.
        if (!prefixSlug || !prefixSlug.includes('-')) {
          scanDir(join(dirPath, entry.name), nextPrefix, nextFolder)
        }
        continue
      }
      if (extname(entry.name).toLowerCase() !== '.glb') continue
      const stem = slugify(basename(entry.name, '.glb'))
      if (!stem) continue
      const modelId = prefixSlug ? `ia-${prefixSlug}-${stem}` : `ia-${stem}`
      const metaPath = join(dirPath, `${basename(entry.name, '.glb')}.json`)
      let meta = {}
      if (existsSync(metaPath)) {
        try { meta = JSON.parse(readFileSync(metaPath, 'utf8')) } catch {}
      }
      const glbPath = join(dirPath, entry.name)
      const st = statSync(glbPath)
      const size = Array.isArray(meta.size) && meta.size.length === 3
        ? meta.size
        : [meta.size?.x || 1, meta.size?.y || 1, meta.size?.z || 1]
      entries.push({
        modelId,
        name: meta.name || humanizeSlug(stem),
        folder: meta.folder || defaultFolder || 'Modelos IA',
        size,
        pixelArt: Boolean(meta.pixelArt),
        description: meta.description || '',
        file: relative(repoRoot, glbPath).replace(/\\/g, '/'),
        bytes: st.size,
      })
    }
  }

  if (existsSync(modelsRoot)) scanDir(modelsRoot, '', '')
  if (existsSync(mapsRoot)) {
    for (const campaign of readdirSync(mapsRoot, { withFileTypes: true })) {
      if (!campaign.isDir && !campaign.isDirectory()) continue
      if (campaign.name.startsWith('.')) continue
      const cSlug = slugify(campaign.name)
      const modelsDir = join(mapsRoot, campaign.name, 'modelos')
      if (cSlug && existsSync(modelsDir)) {
        scanDir(modelsDir, cSlug, humanizeSlug(cSlug))
      }
    }
  }

  entries.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name))
  const catalog = {
    updatedAt: new Date().toISOString(),
    models: entries,
  }
  writeAtomic(join(modelsRoot, 'CATALOGO.json'), JSON.stringify(catalog, null, 2) + '\n')
  return catalog
}

function formatScenarioPrompt(catalog) {
  const lines = [
    'Você é o arquiteto de cenários 3D do RPG Center (estilo Cube World / blocos inteiros 1x1x1).',
    'Monte um JSON válido com {"ops":[...]} para importar em Mapa JSON (PUT /api/mesa-3d).',
    'PRIORIZE usar os modelos 3D detalhados já existentes no projeto abaixo, combinados com cubos coloridos para terreno e formas básicas (escada, laje, parede, parede-lateral, vazado).',
    '',
    'Modelos 3D salvos em modelos-ia/ disponíveis agora:',
    ...catalog.models.map(m => `- "${m.modelId}": ${m.name} [${m.size.join('x')} blocos, pasta ${m.folder}]${m.description ? ` — ${m.description}` : ''}`),
    '',
    'Regras de posicionamento:',
    '- Cada coordenada [x, y, z] é um bloco inteiro. O piso base fica em y=0 ou y=1; a origem [0,0,0] é preservada como cubo.',
    '- Rotação [x, y, z] em passos de 45° (0..7): y=0 frente +Z, y=2 +X, y=4 -Z, y=6 -X. Escada z=4 ponta cabeça; z=2 quina vertical em L.',
    '- Operações: fill (from, to), walls (from, to), clear (from, to), set (at). Use "color": "#rrggbb" em cubos e formas.',
    '- Limites: até 5.000 operações e 100.000 blocos (permite mapas 100x100+).',
  ]
  return lines.join('\n')
}

function parseFlags(argv) {
  const args = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      args.push(token)
    }
  }
  return { args, flags }
}

function parseSizeFlag(raw) {
  if (!raw) return [1, 1, 1]
  const parts = String(raw).toLowerCase().split(/[x,]/).map(v => Math.max(1, Math.min(16, Math.round(Number(v) || 1))))
  if (parts.length !== 3) throw new Error(`Tamanho inválido "${raw}". Use WxHxD (ex.: 1x3x2).`)
  return parts
}

function extractJSON(text) {
  const cleaned = String(text || '').trim()
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : cleaned
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('A resposta da IA não continha um objeto JSON válido.')
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1))
}

async function generateWithAI(promptText, flags) {
  const baseUrl = String(flags.url || process.env.AI_BASE_URL || 'http://localhost:11434/v1').replace(/\/+$/, '')
  const model = String(flags.model || process.env.AI_MODEL || '')
  const apiKey = String(flags.key || process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '')
  if (!model) {
    throw new Error('Defina --model ou AI_MODEL (ex.: qwen2.5:32b, deepseek-chat, gpt-4.1, moonshot-v1-8k).')
  }
  const size = parseSizeFlag(flags.size || '1x1x1')
  const res = Math.max(8, Math.min(20, Math.round(Number(flags.res) || 16)))
  const folder = String(flags.pasta || 'gerados')
  const slug = slugify(flags.slug || promptText.split(/\s+/).slice(0, 4).join('-')) || 'modelo'
  const gx = size[0] * res, gy = size[1] * res, gz = size[2] * res

  const systemPrompt = [
    'Você gera receitas micro-voxel em JSON puro para modelos 3D no estilo Cube World.',
    'Responda APENAS com JSON válido (sem explicações).',
    `Grade exata deste modelo: size=[${size.join(',')}], res=${res}, dimensões em micro-voxels: X=0..${gx - 1}, Y=0..${gy - 1} (chão em Y=0), Z=0..${gz - 1} (frente em +Z).`,
    'Esquema obrigatório:',
    '{"name":"...","folder":"...","size":[W,H,D],"res":16,"description":"...","ops":[...]}',
    'Operações permitidas em ops (use entre 20 e 120 ops detalhadas para criar silhueta rica e camadas de cor):',
    '- {"box":[x1,y1,z1,x2,y2,z2],"color":"#rrggbb","altColor?":"#rrggbb","altColor2?":"#rrggbb","pattern?":"solid|checker|stripeX|stripeY|stripeZ|parquet|bark|shingles|water","jitter?":0.03,"mirrorX?":true}',
    '- {"ellipsoid":[cx,cy,cz,rx,ry,rz],"color":"#rrggbb","jitter?":0.03,"mirrorX?":true}',
    '- {"tube":[[x1,y1,z1],[x2,y2,z2],...],"r":1.2,"rEnd?":0.6,"color":"#rrggbb","jitter?":0.02,"mirrorX?":true}',
    '- {"voxel":[x,y,z],"color":"#rrggbb","mirrorX?":true}',
    '- {"clear":[x1,y1,z1,x2,y2,z2],"mirrorX?":true}',
    'Dicas: use mirrorX:true para pernas, asas, chifres e detalhes simétricos; o objeto deve encostar no chão (Y=0) e preencher bem as proporções do envelope.',
  ].join('\n')

  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  if (baseUrl.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = 'http://localhost:8081'
    headers['X-Title'] = 'RPG Center 3D'
  }

  console.log(`Gerando modelo via ${baseUrl} (${model}) [${size.join('x')} blocos, grade ${gx}x${gy}x${gz}]…`)
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.4,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Crie o modelo 3D hiper-detalhado em micro-voxels: ${promptText}` },
      ],
    }),
  })
  if (!response.ok) {
    throw new Error(`API retornou HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }
  const data = await response.json()
  const content = data?.choices?.[0]?.message?.content
  const recipe = extractJSON(content)
  recipe.size = size
  recipe.res = res
  recipe.folder = recipe.folder || humanizeSlug(slugify(folder))
  recipe.folderSlug = slugify(folder)
  recipe.slug = slug

  const outDir = join(defaultModelsRoot, slugify(folder))
  const recipePath = join(outDir, `${slug}.voxel.json`)
  writeAtomic(recipePath, JSON.stringify(recipe, null, 2) + '\n')
  const compiled = compileRecipeFile(recipePath, defaultModelsRoot)
  rebuildCatalog(defaultModelsRoot)
  console.log(`OK ${compiled.modelId} -> ${relative(repoRoot, compiled.glbPath)} (${compiled.triangleCount} triângulos, ${(compiled.bytes / 1024).toFixed(1)} KiB)`)
}

function compileAll(modelsRoot = defaultModelsRoot, mapsRoot = defaultMapsRoot) {
  const results = []
  const walk = (dir) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.voxel.json')) {
        results.push(compileRecipeFile(full, modelsRoot, mapsRoot))
      }
    }
  }
  walk(modelsRoot)
  if (existsSync(mapsRoot)) {
    for (const campaign of readdirSync(mapsRoot, { withFileTypes: true })) {
      if (!campaign.isDirectory() || campaign.name.startsWith('.')) continue
      walk(join(mapsRoot, campaign.name, 'modelos'))
    }
  }
  const catalog = rebuildCatalog(modelsRoot, mapsRoot)
  return { results, catalog }
}

function watchRecipes(modelsRoot = defaultModelsRoot) {
  console.log(`Observando receitas *.voxel.json em ${modelsRoot} (Ctrl+C para encerrar)…`)
  const timers = new Map()
  const scheduleCompile = (filePath) => {
    clearTimeout(timers.get(filePath))
    timers.set(filePath, setTimeout(() => {
      timers.delete(filePath)
      if (!existsSync(filePath)) return
      try {
        const res = compileRecipeFile(filePath, modelsRoot)
        rebuildCatalog(modelsRoot)
        console.log(`[atualizado] ${res.modelId} (${res.triangleCount} triângulos, ${(res.bytes / 1024).toFixed(1)} KiB)`)
      } catch (err) {
        console.error(`[erro] ${filePath}: ${err.message}`)
      }
    }, 180))
  }
  watch(modelsRoot, { recursive: true }, (_event, filename) => {
    if (!filename || !filename.endsWith('.voxel.json') || basename(filename).startsWith('.')) return
    scheduleCompile(join(modelsRoot, filename))
  })
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  const { args, flags } = parseFlags(rest)

  switch (command) {
    case 'compilar': {
      if (!args[0]) throw new Error('Uso: node scripts/modelo-ia.mjs compilar <arquivo.voxel.json>')
      const res = compileRecipeFile(args[0], defaultModelsRoot)
      rebuildCatalog(defaultModelsRoot)
      console.log(`OK ${res.modelId} -> ${relative(repoRoot, res.glbPath)} (${res.triangleCount} triângulos, ${(res.bytes / 1024).toFixed(1)} KiB)`)
      break
    }
    case 'compilar-todos': {
      const { results, catalog } = compileAll(defaultModelsRoot)
      for (const r of results) {
        console.log(`OK ${r.modelId} -> ${relative(repoRoot, r.glbPath)} (${r.triangleCount} triângulos, ${(r.bytes / 1024).toFixed(1)} KiB)`)
      }
      console.log(`Catálogo atualizado: ${catalog.models.length} modelos em modelos-ia/CATALOGO.json`)
      break
    }
    case 'catalogo': {
      const catalog = rebuildCatalog(defaultModelsRoot)
      if (flags.prompt) {
        console.log(formatScenarioPrompt(catalog))
      } else {
        console.log(`Catálogo salvo em modelos-ia/CATALOGO.json (${catalog.models.length} modelos):`)
        for (const m of catalog.models) {
          console.log(`- ${m.modelId} (${m.size.join('x')}) [${m.folder}] ${m.name}`)
        }
      }
      break
    }
    case 'gerar': {
      const promptText = args.join(' ').trim()
      if (!promptText) throw new Error('Uso: node scripts/modelo-ia.mjs gerar "<descrição>" --pasta criaturas --slug meu-modelo --size 1x3x2')
      await generateWithAI(promptText, flags)
      break
    }
    case 'assistir': {
      compileAll(defaultModelsRoot)
      watchRecipes(defaultModelsRoot)
      break
    }
    default: {
      console.log([
        'Uso: node scripts/modelo-ia.mjs <comando>',
        '  compilar <arquivo.voxel.json>       Compila 1 receita micro-voxel para .glb + .json e atualiza CATALOGO.json',
        '  compilar-todos                      Compila todos os *.voxel.json em modelos-ia/ e atualiza CATALOGO.json',
        '  catalogo [--prompt]                 Atualiza modelos-ia/CATALOGO.json (com --prompt imprime guia para IA de cenários)',
        '  gerar "<pedido>" [opções]           Gera modelo via qualquer API OpenAI-compatível (OpenAI, OpenRouter, DeepSeek, Kimi, Ollama/LM Studio)',
        '    --pasta <pasta> --slug <slug> --size <WxHxD> --res <16> --url <AI_BASE_URL> --model <AI_MODEL> --key <AI_API_KEY>',
        '  assistir                            Observa modelos-ia/**/*.voxel.json e compila automaticamente ao salvar',
      ].join('\n'))
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error(`Erro: ${err.message}`)
    process.exit(1)
  })
}
