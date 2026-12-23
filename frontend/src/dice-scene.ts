import {
  AmbientLight, CanvasTexture, CircleGeometry, Color, DirectionalLight,
  EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Raycaster,
  RingGeometry, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { createDieShape, spinDie } from './dice-shapes'
import type { Face } from './dice-shapes'
import type { DiceResult } from './types'
import { drawAssimilationFace } from './assimilation-icons'
import type { AssimilationFacePalette } from './assimilation-icons'

export type DiceScene = {
  play: (roll: DiceResult[], duration: number, faces?: string[]) => void
  preview: (sides: number[], faces?: string[]) => void
  setSelectable: (selectable: boolean) => void
  setKept: (keptIndices: number[], showSelection: boolean) => void
  refreshColors: () => void
  dispose: () => void
}

const boardWidth = 12
const boardDepth = 6.8
const spinEnd = 0.65
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (value: number) => value * value * (3 - 2 * value)

// Paleta orgânica por dado de Assimilação (argila-pedra, osso/papel e musgo profundo).
const assimilationDieThemes: Record<number, {
  body: string
  edge: string
  icons: AssimilationFacePalette
}> = {
  6: {
    body: '#675a4c',
    edge: '#2a241e',
    icons: { S: '#FAF7F0', A: '#D4E4D4', P: '#221815', empty: 'rgba(250,247,240,0.42)' },
  },
  10: {
    body: '#f5f1e7',
    edge: '#2c322b',
    icons: { S: '#2D4F38', A: '#466B50', P: '#8C3B31', empty: 'rgba(34,38,33,0.28)' },
  },
  12: {
    body: '#2d4f38',
    edge: '#16291c',
    icons: { S: '#FAF7F0', A: '#C6DEC8', P: '#E8B4AD', empty: 'rgba(230,240,231,0.34)' },
  },
}

function textureSurface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D indisponível')
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return { canvas, context, texture }
}

function rollPieces(groups: DiceResult[]) {
  return groups.flatMap(group => group.values.flatMap(value => {
    if (group.sides !== 100) return [{ sides: group.sides, index: value - 1, percent: '' }]
    const tens = Math.floor((value % 100) / 10)
    return [
      { sides: 10, index: tens, percent: 'tens' },
      { sides: 10, index: value % 10, percent: 'units' },
    ]
  }))
}

function labelValue(index: number, percent: string) {
  if (percent === 'tens') return `${index}0`
  return String(percent === 'units' ? index : index + 1)
}

function landingSpots(count: number) {
  let ring = 0
  while (1 + 3 * ring * (ring + 1) < count) ring++
  const spacing = Math.min(2.65, 4.35 / (ring + 1.02))
  const spots: { x: number; z: number }[] = []
  for (let row = -ring; row <= ring; row++) {
    for (let col = -ring; col <= ring; col++) {
      if (Math.abs(row + col) <= ring) {
        spots.push({
          x: spacing * (col + row / 2) * 1.18,
          z: spacing * row * (Math.sqrt(3) / 2) * 0.88,
        })
      }
    }
  }
  spots.sort((a, b) => (a.x ** 2 + a.z ** 2) - (b.x ** 2 + b.z ** 2))
  return { spots, scale: Math.min(0.95, spacing * 0.42) }
}

function dropHeight(progress: number) {
  if (progress < 0.48) return (1 - progress / 0.48) * (1.4 + 12 * progress)
  if (progress < 0.72) return 0.58 * Math.sin(Math.PI * (progress - 0.48) / 0.24)
  if (progress < 0.87) return 0.17 * Math.sin(Math.PI * (progress - 0.72) / 0.15)
  return 0
}

type ShapeResources = ReturnType<typeof createDieShape> & { edges: EdgesGeometry }
type Piece = {
  index: number
  body: Group
  mesh: Mesh<ShapeResources['geometry'], MeshStandardMaterial>
  outline: LineSegments<EdgesGeometry, LineBasicMaterial>
  shadow: Mesh<CircleGeometry, MeshBasicMaterial>
  ring: Mesh<RingGeometry, MeshBasicMaterial>
  shape: ShapeResources
  face: Face
  sides: number
  percent: string
  symbolic: boolean
  x: number
  z: number
  baseY: number
  scale: number
  phase: number
  delay: number
  settle: ReturnType<typeof spinDie>
}

export function createDiceScene(
  viewport: HTMLDivElement,
  onRemove?: (index: number) => void,
  onSelectDie?: (index: number) => void,
): DiceScene {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  viewport.append(canvas)

  const scene = new Scene()
  const camera = new OrthographicCamera(-boardWidth / 2, boardWidth / 2, boardDepth / 2, -boardDepth / 2, 0.1, 60)
  camera.up.set(0, 0, -1)
  camera.position.set(0, 12, 5.2)
  camera.lookAt(0, 0, 0)

  const ambient = new AmbientLight(undefined, 1.75)
  const keyLight = new DirectionalLight(undefined, 2.05)
  keyLight.position.set(-4.5, 11, 6.5)
  const rimLight = new DirectionalLight(undefined, 0.55)
  rimLight.position.set(6, 7, -5)
  scene.add(ambient, keyLight, rimLight)

  const surface = textureSurface(1200, 680)
  const floor = new Mesh(
    new PlaneGeometry(boardWidth, boardDepth).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ map: surface.texture, toneMapped: false }),
  )
  scene.add(floor)

  const labelPlane = new PlaneGeometry(1, 1)
  const shadowCircle = new CircleGeometry(1, 28).rotateX(-Math.PI / 2)
  const ringGeometry = new RingGeometry(0.95, 1.24, 36).rotateX(-Math.PI / 2)
  const shapes = new Map<number, ShapeResources>()
  const labels = new Map<string, ReturnType<typeof textureSurface> & {
    value: string
    symbolic: boolean
    sides: number
    material: MeshBasicMaterial
  }>()

  const bodyColor = new Color()
  const pairColor = new Color()
  const edgeColor = new Color()
  const shadowColor = new Color()
  const keepRingColor = new Color()
  let ink = ''
  let pieces: Piece[] = []
  let frame = 0
  let disposed = false
  let mode: 'idle' | 'preview' | 'roll' = 'idle'
  let animating = false
  let selectable = false
  let hoveredIndex: number | null = null
  let keptSet = new Set<number>()
  let showSelectionState = false

  const point = new Vector3()
  const raycaster = new Raycaster()
  const pointer = new Vector2()
  const previewTargets = new Map<Mesh, number>()

  function render() {
    if (!disposed) renderer.render(scene, camera)
  }

  function paletteColor(name: string, fallback: string) {
    canvas.style.color = `var(--${name})`
    return getComputedStyle(canvas).color || fallback
  }

  function drawBoard() {
    const { context, canvas: boardCanvas, texture } = surface
    const { width, height } = boardCanvas
    const cx = width / 2
    const cy = height / 2
    const gradient = context.createRadialGradient(cx, cy, 40, cx, cy, width * 0.58)
    gradient.addColorStop(0, paletteColor('dice-tray-inner', '#2a342c'))
    gradient.addColorStop(0.62, paletteColor('dice-tray-mid', '#202822'))
    gradient.addColorStop(1, paletteColor('dice-tray-outer', '#161c17'))
    context.fillStyle = gradient
    context.fillRect(0, 0, width, height)

    const ringStroke = paletteColor('dice-tray-ring', 'rgba(232, 224, 206, 0.2)')
    context.strokeStyle = ringStroke
    context.lineWidth = 2
    context.strokeRect(24, 24, width - 48, height - 48)
    context.lineWidth = 1.4
    context.beginPath()
    context.arc(cx, cy, 205, 0, Math.PI * 2)
    context.stroke()
    context.beginPath()
    context.arc(cx, cy, 126, 0, Math.PI * 2)
    context.stroke()
    texture.needsUpdate = true
  }

  function drawLabel(value: string, symbolic: boolean, sides: number, surf: ReturnType<typeof textureSurface>) {
    const { context, canvas: labelCanvas, texture } = surf
    const size = labelCanvas.width
    context.clearRect(0, 0, size, size)
    if (symbolic) {
      const theme = assimilationDieThemes[sides]
      context.fillStyle = ink
      drawAssimilationFace(context, value, theme?.icons)
    } else {
      context.fillStyle = ink
      context.font = `700 ${Math.round(size * 0.6)}px system-ui, sans-serif`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(value, size / 2, size / 2, size * 0.88)
    }
    texture.needsUpdate = true
  }

  function refreshColors() {
    ink = paletteColor('dice-ink', '#fffcf0')
    drawBoard()
    bodyColor.setStyle(paletteColor('dice-body', '#205ea6'))
    pairColor.setStyle(paletteColor('dice-pair', '#5e409d'))
    edgeColor.setStyle(paletteColor('dice-edge', '#163b66'))
    keepRingColor.setStyle(paletteColor('dice-keep-ring', '#b7d4b9'))
    ambient.color.setStyle(paletteColor('dice-light', '#fffcf0'))
    keyLight.color.copy(ambient.color)
    rimLight.color.setStyle(paletteColor('dice-rim', '#d9e5d7'))
    shadowColor.setStyle(paletteColor('dice-shadow', '#100f0f'))

    for (const label of labels.values()) {
      if (!label.symbolic || !assimilationDieThemes[label.sides]) {
        drawLabel(label.value, label.symbolic, label.sides, label)
      }
    }
    for (const piece of pieces) {
      if (!piece.symbolic || !assimilationDieThemes[piece.sides]) {
        piece.mesh.material.color.copy(piece.percent === 'tens' ? pairColor : bodyColor)
        piece.outline.material.color.copy(edgeColor)
      }
      piece.shadow.material.color.copy(shadowColor)
    }
    applyVisualStates()
  }

  function labelMaterial(value: string, symbolic: boolean, sides: number) {
    const key = symbolic ? `face:${sides}:${value}` : `num:${value}`
    let label = labels.get(key)
    if (!label) {
      const surf = textureSurface(256, 256)
      drawLabel(value, symbolic, sides, surf)
      label = {
        ...surf,
        value,
        symbolic,
        sides,
        material: new MeshBasicMaterial({ map: surf.texture, transparent: true, depthWrite: false, toneMapped: false }),
      }
      labels.set(key, label)
    }
    return label.material
  }

  function makePiece(
    sides: number,
    faceIndex: number,
    percent: string,
    x: number,
    z: number,
    scale: number,
    index: number,
    faces?: string[],
  ): Piece {
    let shape = shapes.get(sides)
    if (!shape) {
      const die = createDieShape(sides)
      shape = { ...die, edges: new EdgesGeometry(die.geometry) }
      shapes.set(sides, shape)
    }
    const symbolic = Boolean(faces?.length)
    const theme = symbolic ? assimilationDieThemes[sides] : undefined
    const meshMaterial = new MeshStandardMaterial({
      color: theme ? new Color(theme.body) : (percent === 'tens' ? pairColor.clone() : bodyColor.clone()),
      roughness: 0.48,
      metalness: 0.08,
      flatShading: true,
    })
    const mesh = new Mesh(shape.geometry, meshMaterial)
    const outline = new LineSegments(
      shape.edges,
      new LineBasicMaterial({ color: theme ? new Color(theme.edge) : edgeColor.clone(), transparent: true, opacity: 0.6 }),
    )
    const body = new Group()
    body.scale.setScalar(scale)
    body.add(mesh, outline)
    for (const [fIndex, face] of shape.faces.entries()) {
      const value = faces?.[fIndex]
      const label = new Mesh(labelPlane, labelMaterial(value ?? labelValue(fIndex, percent), value !== undefined, sides))
      label.scale.setScalar(face.size)
      label.position.copy(face.center).addScaledVector(face.normal, 0.018)
      label.quaternion.copy(face.labelRotation)
      body.add(label)
    }
    const shadow = new Mesh(
      shadowCircle,
      new MeshBasicMaterial({ color: shadowColor, transparent: true, depthWrite: false, opacity: 0.36 }),
    )
    const ring = new Mesh(
      ringGeometry,
      new MeshBasicMaterial({ color: keepRingColor, transparent: true, depthWrite: false, opacity: 0.85 }),
    )
    ring.visible = false
    scene.add(shadow, ring, body)
    const phase = index * 1.87 + 0.45
    const safeFace = shape.faces[Math.max(0, Math.min(shape.faces.length - 1, faceIndex))]
    return {
      index,
      body,
      mesh,
      outline,
      shadow,
      ring,
      shape,
      face: safeFace,
      sides,
      percent,
      symbolic,
      x,
      z,
      baseY: 0.5,
      scale,
      phase,
      delay: (index % 6) * 0.024,
      settle: spinDie(spinEnd, phase),
    }
  }

  function applyVisualStates() {
    if (animating || mode !== 'roll') {
      render()
      return
    }
    for (const piece of pieces) {
      const isKept = keptSet.has(piece.index)
      const isHovered = selectable && hoveredIndex === piece.index
      const dim = showSelectionState && keptSet.size > 0 && !isKept
      const lift = isKept && showSelectionState ? 0.34 : isHovered ? 0.14 : 0
      const targetScale = piece.scale * (isHovered ? 1.08 : isKept && showSelectionState ? 1.05 : 1)

      piece.body.position.y = piece.baseY + lift
      piece.body.scale.setScalar(targetScale)
      piece.ring.visible = (showSelectionState && isKept) || isHovered
      piece.ring.material.color.copy(isKept ? keepRingColor : ambient.color)
      piece.ring.material.opacity = isKept ? 0.88 : 0.45
      piece.mesh.material.opacity = dim ? 0.42 : 1
      piece.mesh.material.transparent = dim
    }
    render()
  }

  function pose(piece: Piece, elapsed: number) {
    const { body, shadow, ring, shape, face, x, z, phase, scale, settle } = piece
    const progress = clamp((elapsed - piece.delay) / (1 - piece.delay))
    if (progress < spinEnd) body.quaternion.copy(spinDie(progress, phase))
    else {
      const turn = (progress - spinEnd) / (1 - spinEnd)
      body.quaternion.copy(settle).slerp(face.landing, smoothstep(turn))
    }
    let bottom = 0
    for (const vertex of shape.vertices) {
      bottom = Math.min(bottom, point.copy(vertex).applyQuaternion(body.quaternion).y)
    }
    const travel = 1 - (1 - progress) ** 2.5
    const height = dropHeight(progress)
    const launchX = -5.4 + x * 0.65
    const launchZ = 2.4 + z * 0.65
    const posX = launchX + (x - launchX) * travel
    const posZ = launchZ + (z - launchZ) * travel
    const restY = -bottom * scale + 0.03
    piece.baseY = restY
    body.position.set(posX, restY + height, posZ)
    shadow.position.set(posX, 0.015, posZ)
    shadow.scale.setScalar(scale * (0.74 + height * 0.08))
    shadow.material.opacity = 0.42 / (1 + height)
    ring.position.set(posX, 0.025, posZ)
    ring.scale.setScalar(scale * 1.12)
  }

  function clearPieces() {
    cancelAnimationFrame(frame)
    frame = 0
    animating = false
    hoveredIndex = null
    previewTargets.clear()
    canvas.style.cursor = ''
    for (const piece of pieces) {
      scene.remove(piece.body, piece.shadow, piece.ring)
      piece.mesh.material.dispose()
      piece.outline.material.dispose()
      piece.shadow.material.dispose()
      piece.ring.material.dispose()
    }
    pieces = []
  }

  function hitPiece(event: MouseEvent) {
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    pointer.set(
      2 * (event.clientX - bounds.left) / bounds.width - 1,
      1 - 2 * (event.clientY - bounds.top) / bounds.height,
    )
    raycaster.setFromCamera(pointer, camera)
    if (mode === 'preview' && previewTargets.size) {
      const [hit] = raycaster.intersectObjects([...previewTargets.keys()], false)
      if (hit) return { kind: 'preview' as const, index: previewTargets.get(hit.object as Mesh)! }
      return
    }
    if (mode === 'roll' && selectable && !animating && pieces.length) {
      const [hit] = raycaster.intersectObjects(pieces.map(piece => piece.mesh), false)
      const found = hit ? pieces.find(piece => piece.mesh === hit.object) : undefined
      if (found) return { kind: 'roll' as const, index: found.index }
    }
  }

  function handleClick(event: MouseEvent) {
    const hit = hitPiece(event)
    if (!hit) return
    if (hit.kind === 'preview') onRemove?.(hit.index)
    else onSelectDie?.(hit.index)
  }

  function handleHover(event: MouseEvent) {
    const hit = hitPiece(event)
    canvas.style.cursor = hit ? 'pointer' : ''
    const nextHover = hit?.kind === 'roll' ? hit.index : null
    if (nextHover !== hoveredIndex) {
      hoveredIndex = nextHover
      applyVisualStates()
    }
  }

  function handleLeave() {
    canvas.style.cursor = ''
    if (hoveredIndex !== null) {
      hoveredIndex = null
      applyVisualStates()
    }
  }

  canvas.addEventListener('click', handleClick)
  canvas.addEventListener('pointermove', handleHover)
  canvas.addEventListener('pointerleave', handleLeave)

  function preview(sides: number[], faces?: string[]) {
    clearPieces()
    mode = sides.length ? 'preview' : 'idle'
    camera.position.set(0, 12.5, 5.2)
    camera.lookAt(0, 0, 0)
    if (!sides.length) {
      render()
      return
    }
    const dice = sides.flatMap((side, selectedIndex) => side === 100
      ? [{ side: 10, percent: 'tens', selectedIndex }, { side: 10, percent: 'units', selectedIndex }]
      : [{ side, percent: '', selectedIndex }])
    const { spots, scale } = landingSpots(dice.length)
    pieces = dice.map(({ side, percent, selectedIndex }, index) => {
      const { x, z } = spots[index]
      const piece = makePiece(side, 0, percent, x, z, scale, index, faces)
      previewTargets.set(piece.mesh, selectedIndex)
      return piece
    })
    const start = performance.now()
    function float(now: number) {
      if (disposed) return
      const elapsed = (now - start) / 1000
      for (const { body, shadow, x, z, scale, phase } of pieces) {
        body.quaternion.copy(spinDie(elapsed * 0.042, phase))
        body.position.set(x, 0.88 + 0.16 * Math.sin(elapsed * 2 + phase), z)
        shadow.position.set(x, 0.015, z)
        shadow.scale.setScalar(scale * 0.74)
        shadow.material.opacity = 0.22
      }
      render()
      frame = requestAnimationFrame(float)
    }
    float(start)
  }

  function play(roll: DiceResult[], duration: number, faces?: string[]) {
    clearPieces()
    mode = 'roll'
    animating = true
    const dice = rollPieces(roll)
    const { spots, scale } = landingSpots(dice.length)
    pieces = dice.map(({ sides, index, percent }, i) => makePiece(sides, index, percent, spots[i].x, spots[i].z, scale, i, faces))
    const start = performance.now()
    function animate(now: number) {
      if (disposed) return
      const elapsed = clamp((now - start) / duration)
      const progress = clamp(elapsed / 0.88)
      for (const piece of pieces) pose(piece, progress)
      camera.position.set(0, 12, 5.4 * (1 - 0.58 * smoothstep(clamp((progress - 0.18) / 0.72))))
      camera.lookAt(0, 0, 0)
      render()
      if (elapsed < 1) {
        frame = requestAnimationFrame(animate)
      } else {
        animating = false
        applyVisualStates()
      }
    }
    animate(start)
  }

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    const aspect = width / height
    const frustumH = Math.max(7.2, 6.8 / aspect)
    camera.left = (-frustumH * aspect) / 2
    camera.right = (frustumH * aspect) / 2
    camera.top = frustumH / 2
    camera.bottom = -frustumH / 2
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
    render()
  })
  resize.observe(viewport)
  refreshColors()

  function dispose() {
    disposed = true
    resize.disconnect()
    clearPieces()
    for (const { geometry, edges } of shapes.values()) {
      geometry.dispose()
      edges.dispose()
    }
    for (const { material, texture } of labels.values()) {
      material.dispose()
      texture.dispose()
    }
    for (const geometry of [floor.geometry, labelPlane, shadowCircle, ringGeometry]) geometry.dispose()
    floor.material.dispose()
    surface.texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.removeEventListener('click', handleClick)
    canvas.removeEventListener('pointermove', handleHover)
    canvas.removeEventListener('pointerleave', handleLeave)
    canvas.remove()
  }

  return {
    play,
    preview,
    setSelectable(value: boolean) {
      selectable = value
      if (!value) {
        hoveredIndex = null
        canvas.style.cursor = ''
      }
      applyVisualStates()
    },
    setKept(indices: number[], showSelection: boolean) {
      keptSet = new Set(indices)
      showSelectionState = showSelection
      applyVisualStates()
    },
    refreshColors,
    dispose,
  }
}
