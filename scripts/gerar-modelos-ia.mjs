// Gerador de referência para modelos GLB 2.0 estáticos com texturas PNG embutidas.
// Sem dependências externas: usa apenas Node.js padrão (fs, path, zlib).
// Uso: node scripts/gerar-modelos-ia.mjs

import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { deflateSync } from 'node:zlib'

// --- Encoder PNG RGBA mínimo (sem dependências) ---
const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n++) {
  let c = n
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  crcTable[n] = c >>> 0
}
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}
function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4)
    raw[rowStart] = 0
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))])
}

// --- Mini canvas de pixels + fonte bitmap 5x7 para detalhes legíveis ---
const font5x7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

function createCanvas(width, height, bg = [0, 0, 0, 255]) {
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0]
    data[i * 4 + 1] = bg[1]
    data[i * 4 + 2] = bg[2]
    data[i * 4 + 3] = bg[3]
  }
  const setPixel = (x, y, [r, g, b, a = 255]) => {
    const ix = Math.floor(x)
    const iy = Math.floor(y)
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return
    const off = (iy * width + ix) * 4
    data[off] = r
    data[off + 1] = g
    data[off + 2] = b
    data[off + 3] = a
  }
  const fillRect = (x, y, w, h, color) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) setPixel(xx, yy, color)
    }
  }
  const drawText = (text, x, y, scale, color, vertical = false) => {
    const clean = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    let cursor = 0
    for (const ch of clean) {
      const glyph = font5x7[ch] ?? font5x7[' ']
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 5; col++) {
          if (glyph[row][col] !== '1') continue
          if (vertical) {
            // Rotacionado 90 graus para lombada de livro
            fillRect(x + (6 - row) * scale, y + (cursor + col) * scale, scale, scale, color)
          } else {
            fillRect(x + (cursor + col) * scale, y + row * scale, scale, scale, color)
          }
        }
      }
      cursor += 6
    }
  }
  return { width, height, data, setPixel, fillRect, drawText, toPNG: () => encodePNG(width, height, data) }
}

// --- Construtor GLB 2.0 estático (múltiplas primitivas com materiais sólidos ou texturizados) ---
class GLBBuilder {
  constructor() {
    this.materials = []
    this.images = []
    this.textures = []
    this.primitives = []
  }

  addColorMaterial(name, hex, roughness = 0.85, metalness = 0.05) {
    const r = ((hex >> 16) & 255) / 255
    const g = ((hex >> 8) & 255) / 255
    const b = (hex & 255) / 255
    // Converter sRGB -> linear aproximado para glTF baseColorFactor
    const lin = v => Math.pow(v, 2.2)
    const idx = this.materials.length
    this.materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: [lin(r), lin(g), lin(b), 1],
        metallicFactor: metalness,
        roughnessFactor: roughness,
      },
    })
    this.primitives.push({ material: idx, pos: [], norm: [], uv: [], idx: [] })
    return idx
  }

  addTextureMaterial(name, pngBuffer, roughness = 0.82, metalness = 0.05) {
    const imgIndex = this.images.length
    this.images.push(pngBuffer)
    const texIndex = this.textures.length
    this.textures.push({ source: imgIndex })
    const matIndex = this.materials.length
    this.materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorTexture: { index: texIndex },
        metallicFactor: metalness,
        roughnessFactor: roughness,
      },
    })
    this.primitives.push({ material: matIndex, pos: [], norm: [], uv: [], idx: [] })
    return matIndex
  }

  addBox(materialIndex, cx, cy, cz, sx, sy, sz, faceUVs = null) {
    const prim = this.primitives[materialIndex]
    const hx = sx / 2
    const hy = sy / 2
    const hz = sz / 2
    const faces = [
      // +Z frente
      { n: [0, 0, 1], v: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]], key: 'front' },
      // -Z costas
      { n: [0, 0, -1], v: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]], key: 'back' },
      // +X direita
      { n: [1, 0, 0], v: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]], key: 'right' },
      // -X esquerda
      { n: [-1, 0, 0], v: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]], key: 'left' },
      // +Y topo
      { n: [0, 1, 0], v: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]], key: 'top' },
      // -Y base
      { n: [0, -1, 0], v: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]], key: 'bottom' },
    ]
    for (const face of faces) {
      const baseVertex = prim.pos.length / 3
      const uvRect = (faceUVs && (faceUVs[face.key] || faceUVs.all)) || [0, 0, 1, 1]
      const [u0, v0, u1, v1] = uvRect
      // glTF UV (0,0) fica no topo esquerdo da imagem PNG
      const uvs = [[u0, v1], [u1, v1], [u1, v0], [u0, v0]]
      for (let i = 0; i < 4; i++) {
        prim.pos.push(cx + face.v[i][0], cy + face.v[i][1], cz + face.v[i][2])
        prim.norm.push(face.n[0], face.n[1], face.n[2])
        prim.uv.push(uvs[i][0], uvs[i][1])
      }
      prim.idx.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3)
    }
  }

  build() {
    const binParts = []
    let binOffset = 0
    const bufferViews = []
    const accessors = []

    const appendBytes = (buf, target) => {
      const pad = (4 - (binOffset % 4)) % 4
      if (pad) {
        binParts.push(Buffer.alloc(pad))
        binOffset += pad
      }
      const viewIdx = bufferViews.length
      const view = { buffer: 0, byteOffset: binOffset, byteLength: buf.length }
      if (target) view.target = target
      bufferViews.push(view)
      binParts.push(buf)
      binOffset += buf.length
      return viewIdx
    }

    const gltfImages = this.images.map(png => {
      const viewIdx = appendBytes(png)
      return { bufferView: viewIdx, mimeType: 'image/png' }
    })

    const meshPrimitives = []
    for (const prim of this.primitives) {
      if (prim.idx.length === 0) continue
      const posArr = new Float32Array(prim.pos)
      const normArr = new Float32Array(prim.norm)
      const uvArr = new Float32Array(prim.uv)
      const useUint32 = prim.pos.length / 3 > 65535
      const idxArr = useUint32 ? new Uint32Array(prim.idx) : new Uint16Array(prim.idx)

      const minPos = [Infinity, Infinity, Infinity]
      const maxPos = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < posArr.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          if (posArr[i + k] < minPos[k]) minPos[k] = posArr[i + k]
          if (posArr[i + k] > maxPos[k]) maxPos[k] = posArr[i + k]
        }
      }

      const posView = appendBytes(Buffer.from(posArr.buffer), 34962)
      const normView = appendBytes(Buffer.from(normArr.buffer), 34962)
      const uvView = appendBytes(Buffer.from(uvArr.buffer), 34962)
      const idxView = appendBytes(Buffer.from(idxArr.buffer), 34963)

      const posAcc = accessors.length
      accessors.push({ bufferView: posView, componentType: 5126, count: posArr.length / 3, type: 'VEC3', min: minPos, max: maxPos })
      const normAcc = accessors.length
      accessors.push({ bufferView: normView, componentType: 5126, count: normArr.length / 3, type: 'VEC3' })
      const uvAcc = accessors.length
      accessors.push({ bufferView: uvView, componentType: 5126, count: uvArr.length / 2, type: 'VEC2' })
      const idxAcc = accessors.length
      accessors.push({ bufferView: idxView, componentType: useUint32 ? 5125 : 5123, count: idxArr.length, type: 'SCALAR' })

      meshPrimitives.push({
        attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
        indices: idxAcc,
        material: prim.material,
      })
    }

    const binPad = (4 - (binOffset % 4)) % 4
    if (binPad) {
      binParts.push(Buffer.alloc(binPad))
      binOffset += binPad
    }
    const binBuffer = Buffer.concat(binParts)

    const doc = {
      asset: { version: '2.0', generator: 'rpg-center-ia-models' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: meshPrimitives }],
      materials: this.materials,
      bufferViews,
      accessors,
      buffers: [{ byteLength: binBuffer.length }],
    }
    if (gltfImages.length) {
      doc.images = gltfImages
      doc.textures = this.textures
    }

    let jsonBytes = Buffer.from(JSON.stringify(doc), 'utf8')
    const jsonPad = (4 - (jsonBytes.length % 4)) % 4
    if (jsonPad) jsonBytes = Buffer.concat([jsonBytes, Buffer.from(' '.repeat(jsonPad), 'utf8')])

    const totalLength = 12 + 8 + jsonBytes.length + 8 + binBuffer.length
    const header = Buffer.alloc(12)
    header.write('glTF', 0, 'ascii')
    header.writeUInt32LE(2, 4)
    header.writeUInt32LE(totalLength, 8)

    const jsonHeader = Buffer.alloc(8)
    jsonHeader.writeUInt32LE(jsonBytes.length, 0)
    jsonHeader.write('JSON', 4, 'ascii')

    const binHeader = Buffer.alloc(8)
    binHeader.writeUInt32LE(binBuffer.length, 0)
    binHeader.write('BIN\0', 4, 'ascii')

    return Buffer.concat([header, jsonHeader, jsonBytes, binHeader, binBuffer])
  }
}

function saveModel(relPath, glbBuffer, metadata) {
  const fullGLB = join(process.cwd(), 'modelos-ia', relPath)
  const fullJSON = fullGLB.replace(/\.glb$/, '.json')
  mkdirSync(dirname(fullGLB), { recursive: true })
  const tmpGLB = join(dirname(fullGLB), '.' + relPath.split('/').pop() + '.tmp')
  writeFileSync(tmpGLB, glbBuffer)
  renameSync(tmpGLB, fullGLB)
  writeFileSync(fullJSON, JSON.stringify(metadata, null, 2) + '\n')
  console.log(`Gerado: modelos-ia/${relPath} (${glbBuffer.length} bytes)`)
}

// =========================================================================
// 1) Estante 1x1x1 com lombadas legíveis (Os Irmãos Karamázov & Noites Brancas)
// =========================================================================
function buildDostoevskyBookshelf() {
  const b = new GLBBuilder()
  const woodDark = b.addColorMaterial('carvalho-escuro', 0x3b2619, 0.84)
  const woodMid = b.addColorMaterial('carvalho-medio', 0x563826, 0.78)
  const paper = b.addColorMaterial('paginas', 0xe8dec3, 0.92)
  const brass = b.addColorMaterial('dourado', 0xc99c45, 0.4, 0.55)
  const wax = b.addColorMaterial('vela', 0xf3ead4, 0.7)
  const flame = b.addColorMaterial('chama', 0xff9a2e, 0.3)

  // Textura de alta resolução (512x512) dividida em 2 lombadas detalhadas + fundo de madeira
  const tex = createCanvas(512, 512, [46, 29, 20, 255])
  // Metade esquerda (x: 0..255): Lombada de "OS IRMAOS KARAMAZOV" (bordô + filetes dourados)
  tex.fillRect(0, 0, 256, 512, [112, 24, 30, 255])
  tex.fillRect(10, 0, 236, 512, [132, 30, 38, 255])
  tex.fillRect(18, 24, 220, 12, [218, 174, 78, 255])
  tex.fillRect(18, 48, 220, 6, [218, 174, 78, 255])
  tex.fillRect(18, 456, 220, 6, [218, 174, 78, 255])
  tex.fillRect(18, 474, 220, 12, [218, 174, 78, 255])
  tex.drawText('OS IRMAOS', 142, 74, 3, [242, 212, 134, 255], true)
  tex.drawText('KARAMAZOV', 100, 74, 3, [242, 212, 134, 255], true)
  tex.drawText('DOSTOIEVSKI', 48, 118, 2, [232, 194, 118, 255], true)

  // Metade direita (x: 256..511): Lombada de "NOITES BRANCAS" (azul meia-noite + prata)
  tex.fillRect(256, 0, 256, 512, [22, 36, 62, 255])
  tex.fillRect(266, 0, 236, 512, [29, 48, 82, 255])
  tex.fillRect(274, 26, 220, 10, [196, 210, 230, 255])
  tex.fillRect(274, 474, 220, 10, [196, 210, 230, 255])
  // Lua crescente desenhada no topo da lombada
  tex.fillRect(366, 56, 36, 36, [226, 236, 248, 255])
  tex.fillRect(378, 56, 28, 28, [29, 48, 82, 255])
  tex.drawText('NOITES', 384, 112, 3, [230, 238, 248, 255], true)
  tex.drawText('BRANCAS', 340, 112, 3, [230, 238, 248, 255], true)
  tex.drawText('F.D.', 292, 210, 2, [186, 202, 224, 255], true)

  const spinesMat = b.addTextureMaterial('lombadas-dostoievski', tex.toPNG(), 0.72)

  // Estrutura externa exatamente dentro de 1x1x1 (X: -0.5..0.5, Y: 0..1, Z: -0.5..0.5)
  b.addBox(woodDark, 0, 0.5, -0.44, 0.98, 1.0, 0.1) // fundo
  b.addBox(woodDark, -0.46, 0.5, 0, 0.08, 1.0, 0.96) // lateral esquerda
  b.addBox(woodDark, 0.46, 0.5, 0, 0.08, 1.0, 0.96) // lateral direita
  b.addBox(woodMid, 0, 0.04, 0, 1.0, 0.08, 0.98) // base
  b.addBox(woodMid, 0, 0.96, 0.01, 1.0, 0.08, 1.0) // topo com leve cornija
  // 3 prateleiras internas
  b.addBox(woodMid, 0, 0.34, -0.02, 0.86, 0.04, 0.84)
  b.addBox(woodMid, 0, 0.64, -0.02, 0.86, 0.04, 0.84)

  // Livros de destaque na prateleira do meio (Y: 0.36..0.62) virados para +Z (frente)
  // Os Irmãos Karamázov (grosso, imponente, capa bordô legível)
  b.addBox(spinesMat, -0.26, 0.49, 0.08, 0.14, 0.25, 0.56, { all: [0, 0, 0.495, 1] })
  // Noites Brancas (mais fino, azul meia-noite legível)
  b.addBox(spinesMat, -0.12, 0.475, 0.06, 0.1, 0.22, 0.52, { all: [0.505, 0, 1, 1] })

  // Coleção de outros volumes variados nas 3 prateleiras
  const palette = [0x2e4d3b, 0x6f322c, 0x3b4963, 0x7b5b2a, 0x4b3348, 0x5c4734].map((hex, i) =>
    b.addColorMaterial(`livro-${i}`, hex, 0.82),
  )

  // Prateleira inferior (Y: 0.08..0.32)
  const lowerBooks = [
    [-0.36, 0.09, 0.22, 0], [-0.26, 0.08, 0.2, 1], [-0.17, 0.08, 0.23, 2],
    [-0.08, 0.07, 0.19, 3], [0.01, 0.1, 0.22, 4], [0.12, 0.08, 0.21, 5],
    [0.21, 0.09, 0.23, 0], [0.32, 0.1, 0.2, 1],
  ]
  for (const [x, w, h, c] of lowerBooks) {
    b.addBox(palette[c], x, 0.08 + h / 2, 0.05, w, h, 0.52)
    b.addBox(paper, x, 0.08 + h - 0.01, 0.03, w - 0.02, 0.02, 0.48)
  }

  // Prateleira do meio — restante ao lado dos livros de Dostoiévski
  const midBooks = [[0.01, 0.08, 0.21, 0], [0.1, 0.07, 0.18, 3], [0.19, 0.09, 0.23, 4], [0.31, 0.1, 0.2, 5]]
  for (const [x, w, h, c] of midBooks) {
    b.addBox(palette[c], x, 0.36 + h / 2, 0.06, w, h, 0.5)
  }

  // Prateleira superior (Y: 0.66..0.92): livros deitados + castiçal com vela
  b.addBox(palette[2], -0.22, 0.69, 0.08, 0.32, 0.06, 0.44)
  b.addBox(palette[1], -0.23, 0.745, 0.08, 0.28, 0.05, 0.4)
  b.addBox(paper, -0.22, 0.715, 0.08, 0.3, 0.01, 0.42)
  // Castiçal dourado e vela à direita
  b.addBox(brass, 0.24, 0.68, 0.12, 0.14, 0.04, 0.14)
  b.addBox(wax, 0.24, 0.76, 0.12, 0.07, 0.12, 0.07)
  b.addBox(flame, 0.24, 0.85, 0.12, 0.035, 0.06, 0.035)
  // Livros à esquerda/centro
  b.addBox(palette[0], 0.02, 0.77, 0.04, 0.08, 0.22, 0.48)
  b.addBox(palette[3], 0.1, 0.76, 0.04, 0.07, 0.2, 0.46)

  saveModel('mobilia/estante-dostoievski.glb', b.build(), {
    name: 'Estante de Dostoiévski',
    folder: 'Mobília',
    size: [1, 1, 1],
    pixelArt: false,
    description: 'Estante 1x1x1 com volumes em relevo e lombadas legíveis de Os Irmãos Karamázov e Noites Brancas.',
  })
}

// =========================================================================
// 2) Planta alaranjada 1x2x1 em vaso quebrado (pixel art)
// =========================================================================
function buildBrokenPotOrangePlant() {
  const b = new GLBBuilder()
  // Textura pixel art 32x32 de terracota rachada
  const potTex = createCanvas(32, 32, [179, 92, 54, 255])
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const shade = ((x + y) % 5 === 0) ? -14 : ((x * 3 + y) % 7 === 0 ? 12 : 0)
      potTex.setPixel(x, y, [179 + shade, 92 + shade / 2, 54 + shade / 2, 255])
    }
  }
  // Rachadura escura em zigue-zague
  const crack = [[14, 4], [15, 6], [16, 8], [15, 11], [17, 14], [18, 17], [16, 20], [17, 24], [15, 28]]
  for (const [cx, cy] of crack) potTex.fillRect(cx, cy, 2, 3, [46, 26, 20, 255])

  const potMat = b.addTextureMaterial('terracota-rachada', potTex.toPNG(), 0.9)
  const soil = b.addColorMaterial('terra', 0x3b281c, 0.96)
  const stem = b.addColorMaterial('caule', 0x5c4726, 0.9)
  const leafOrange = b.addColorMaterial('folha-laranja', 0xe46b26, 0.78)
  const leafAmber = b.addColorMaterial('folha-ambar', 0xf09332, 0.75)
  const leafRust = b.addColorMaterial('folha-ferrugem', 0xb8441e, 0.82)
  const leafTip = b.addColorMaterial('folha-clara', 0xffbe55, 0.72)

  // Vaso quebrado (Y: 0..0.68) com recorte lateral expondo terra + cacos no chão
  b.addBox(potMat, 0, 0.14, 0, 0.56, 0.28, 0.56)
  b.addBox(potMat, -0.05, 0.44, -0.04, 0.62, 0.34, 0.6) // corpo superior deslocado pela quebra
  b.addBox(potMat, 0, 0.62, -0.1, 0.72, 0.1, 0.56) // borda quebrada só na parte de trás/lados
  b.addBox(soil, 0.04, 0.52, 0.04, 0.5, 0.18, 0.48) // terra aparecendo no trecho quebrado
  // Cacos caídos no piso ao lado do vaso
  b.addBox(potMat, 0.38, 0.04, 0.32, 0.18, 0.08, 0.14)
  b.addBox(potMat, 0.22, 0.03, 0.42, 0.12, 0.06, 0.1)
  b.addBox(soil, 0.3, 0.02, 0.36, 0.22, 0.04, 0.18)

  // Tronco / caule subindo até Y = 1.85 (2 blocos de altura total: 0..2.0)
  b.addBox(stem, 0, 0.9, 0, 0.14, 0.7, 0.14)
  b.addBox(stem, 0.04, 1.38, -0.02, 0.1, 0.46, 0.1)
  b.addBox(stem, -0.14, 1.15, 0.1, 0.08, 0.3, 0.08)

  // Camadas de folhas voxel alaranjadas (espalhadas até 1x2x1)
  b.addBox(leafRust, 0, 0.92, 0.24, 0.36, 0.16, 0.34)
  b.addBox(leafRust, -0.24, 1.0, -0.18, 0.34, 0.16, 0.34)
  b.addBox(leafOrange, 0.22, 1.12, -0.12, 0.4, 0.18, 0.38)
  b.addBox(leafOrange, -0.2, 1.24, 0.18, 0.42, 0.18, 0.36)
  b.addBox(leafAmber, 0.08, 1.44, 0.14, 0.48, 0.2, 0.44)
  b.addBox(leafOrange, -0.16, 1.54, -0.14, 0.44, 0.2, 0.42)
  b.addBox(leafAmber, 0.18, 1.68, -0.06, 0.38, 0.18, 0.38)
  b.addBox(leafTip, 0, 1.86, 0, 0.34, 0.22, 0.34)
  b.addBox(leafTip, 0.04, 1.96, 0.02, 0.18, 0.08, 0.18)

  saveModel('plantas/planta-vaso-quebrado.glb', b.build(), {
    name: 'Planta Alaranjada (Vaso Quebrado)',
    folder: 'Plantas',
    size: [1, 2, 1],
    pixelArt: true,
    description: 'Planta alaranjada de 2 blocos de altura em vaso de terracota rachado com cacos na base.',
  })
}

// =========================================================================
// 3) Mesa de madeira 2x1x3 com mapa e caneca em cima (pixel art)
// =========================================================================
function buildWoodenTable() {
  const b = new GLBBuilder()
  // Textura de tábuas pixel art 32x32
  const planks = createCanvas(32, 32, [130, 88, 52, 255])
  for (let y = 0; y < 32; y++) {
    const seam = y % 8 === 0
    for (let x = 0; x < 32; x++) {
      const grain = ((x * 5 + y * 3) % 11 === 0) ? -10 : 0
      const base = seam ? [76, 48, 28, 255] : [132 + grain, 90 + grain, 54 + grain, 255]
      planks.setPixel(x, y, base)
    }
  }
  const topMat = b.addTextureMaterial('tabuas-mesa', planks.toPNG(), 0.84)
  const legMat = b.addColorMaterial('pes-mesa', 0x543620, 0.88)
  const parchment = b.addColorMaterial('pergaminho', 0xe6d6ad, 0.9)
  const ink = b.addColorMaterial('tinta-mapa', 0x7b2d26, 0.8)
  const mug = b.addColorMaterial('caneca', 0x6f7782, 0.45, 0.4)

  // Tampo 2x1x3 (X: -1..1, Y: 0..1, Z: -1.5..1.5)
  b.addBox(topMat, 0, 0.82, 0, 1.96, 0.14, 2.94)
  // 4 pés robustos + travessas
  for (const x of [-0.78, 0.78]) {
    for (const z of [-1.24, 1.24]) {
      b.addBox(legMat, x, 0.38, z, 0.2, 0.76, 0.2)
    }
    b.addBox(legMat, x, 0.24, 0, 0.12, 0.1, 2.3)
  }
  b.addBox(legMat, 0, 0.24, 0, 1.48, 0.1, 0.14)

  // Mapa aberto + pino vermelho + caneca sobre a mesa (até Y = 1.0)
  b.addBox(parchment, -0.1, 0.905, 0.15, 0.95, 0.03, 1.2)
  b.addBox(ink, -0.05, 0.93, 0.1, 0.12, 0.03, 0.12)
  b.addBox(mug, 0.56, 0.945, -0.7, 0.18, 0.11, 0.18)

  saveModel('mobilia/mesa-madeira.glb', b.build(), {
    name: 'Mesa de Carvalho (2×1×3)',
    folder: 'Mobília',
    size: [2, 1, 3],
    pixelArt: true,
    description: 'Mesa retangular de 2x3 blocos de área por 1 de altura com mapa e caneca.',
  })
}

buildDostoevskyBookshelf()
buildBrokenPotOrangePlant()
buildWoodenTable()
