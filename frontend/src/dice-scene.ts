import {
  AmbientLight, CanvasTexture, CircleGeometry, Color, CylinderGeometry, DirectionalLight,
  EdgesGeometry, ExtrudeGeometry, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Path, PlaneGeometry,
  Scene, Shape, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three'
import { createDieShape, spinDie } from './dice-shapes'
import type { Face } from './dice-shapes'
import type { DiceResult } from './types'

export type DiceScene = {
  play: (roll: DiceResult[], duration: number) => void
  refreshColors: () => void
  dispose: () => void
}

const trayRadius = 4.15
const spinEnd = .74
const clamp = (value: number) => Math.max(0, Math.min(1, value))

function hexagon(path: Path, radius: number, direction = 1) {
  for (let i = 0; i < 6; i++) {
    const angle = direction * i * Math.PI / 3
    const x = radius * Math.sin(angle)
    const y = -radius * Math.cos(angle)
    if (i === 0) path.moveTo(x, y)
    else path.lineTo(x, y)
  }
  path.closePath()
}

function rimGeometry() {
  const rim = new Shape()
  hexagon(rim, trayRadius)
  const opening = new Path()
  hexagon(opening, trayRadius - .24, -1)
  rim.holes.push(opening)
  const shape = new ExtrudeGeometry(rim, {
    depth: .42, bevelEnabled: true, bevelSegments: 1, bevelThickness: .05, bevelSize: .055,
  })
  shape.rotateX(-Math.PI / 2)
  shape.translate(0, .05, 0)
  return shape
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

function woodGrain(surface: ReturnType<typeof textureSurface>, wood: string, grain: string) {
  const { canvas, context } = surface
  context.fillStyle = wood
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.strokeStyle = grain
  for (let row = 0; row < canvas.height; row += 4) {
    context.beginPath()
    context.globalAlpha = .1 + (Math.sin(row * .57) + 1) * .13
    context.moveTo(0, row)
    for (let x = 8; x <= canvas.width; x += 8) {
      context.lineTo(x, row + Math.sin(x * .035 + row * .14) * 2 + Math.sin(x * .011) * 5)
    }
    context.stroke()
  }
  context.globalAlpha = 1
  surface.texture.needsUpdate = true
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
  const spacing = 3.05 / (ring + .55)
  const spots: { x: number; z: number }[] = []
  for (let row = -ring; row <= ring; row++) {
    for (let col = -ring; col <= ring; col++) {
      if (Math.abs(row + col) <= ring) {
        spots.push({ x: spacing * (col + row / 2), z: spacing * row * Math.sqrt(3) / 2 })
      }
    }
  }
  spots.sort((a, b) => (a.x ** 2 + a.z ** 2) - (b.x ** 2 + b.z ** 2))
  return { spots, scale: Math.min(.9, spacing * .38) }
}

function dropHeight(progress: number) {
  if (progress < .46) return 2.85 * (1 - (progress / .46) ** 2)
  if (progress < .73) return .66 * Math.sin(Math.PI * (progress - .46) / .27)
  if (progress < .9) return .24 * Math.sin(Math.PI * (progress - .73) / .17)
  return 0
}

type ShapeResources = ReturnType<typeof createDieShape> & { edges: EdgesGeometry }
type Piece = {
  body: Group
  shadow: Mesh<CircleGeometry, MeshBasicMaterial>
  shape: ShapeResources
  face: Face
  x: number
  z: number
  scale: number
  phase: number
  delay: number
  settle: ReturnType<typeof spinDie>
}

export function createDiceScene(viewport: HTMLDivElement): DiceScene {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  viewport.append(canvas)
  const scene = new Scene()
  const camera = new OrthographicCamera(-6, 6, 4, -4, .1, 40)
  camera.position.set(0, 9, 12)
  camera.lookAt(0, .8, 0)
  const ambient = new AmbientLight(undefined, 1.68)
  const light = new DirectionalLight(undefined, 2.05)
  light.position.set(-4, 9, 7)
  scene.add(ambient, light)

  const wood = textureSurface(256, 256)
  const floor = new Mesh(new CylinderGeometry(trayRadius, trayRadius, .22, 6), new MeshStandardMaterial({ map: wood.texture }))
  floor.position.y = -.11
  const rim = new Mesh(rimGeometry(), new MeshStandardMaterial({ roughness: .86 }))
  scene.add(floor, rim)

  const bodyTint = new MeshStandardMaterial({ roughness: .68, flatShading: true })
  const pairTint = new MeshStandardMaterial({ roughness: .68, flatShading: true })
  const outline = new LineBasicMaterial({ transparent: true, opacity: .48 })
  const labelPlane = new PlaneGeometry(1, 1)
  const shadowCircle = new CircleGeometry(1, 24).rotateX(-Math.PI / 2)
  const shapes = new Map<number, ShapeResources>()
  const labels = new Map<string, ReturnType<typeof textureSurface> & { material: MeshBasicMaterial }>()
  const shadowColor = new Color()
  let ink = ''
  let pieces: Piece[] = []
  let frame = 0
  let disposed = false
  const point = new Vector3()

  function render() {
    if (!disposed) renderer.render(scene, camera)
  }

  function paletteColor(name: string) {
    // Read a resolved color, including light-dark(), in the actual canvas context.
    canvas.style.color = `var(--${name})`
    return getComputedStyle(canvas).color
  }

  function drawLabel(value: string, surface: ReturnType<typeof textureSurface>) {
    const { context, canvas, texture } = surface
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = ink
    context.font = 'bold 80px system-ui, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(value, canvas.width / 2, canvas.height / 2, 114)
    texture.needsUpdate = true
  }

  function refreshColors() {
    ink = paletteColor('dice-ink')
    woodGrain(wood, paletteColor('tray-wood'), paletteColor('tray-grain'))
    rim.material.color.setStyle(paletteColor('tray-rim'))
    bodyTint.color.setStyle(paletteColor('dice-body'))
    pairTint.color.setStyle(paletteColor('dice-pair'))
    outline.color.setStyle(paletteColor('dice-edge'))
    ambient.color.setStyle(paletteColor('dice-light'))
    light.color.copy(ambient.color)
    shadowColor.setStyle(paletteColor('dice-shadow'))
    for (const [value, surface] of labels) drawLabel(value, surface)
    for (const piece of pieces) piece.shadow.material.color.copy(shadowColor)
    render()
  }

  function labelMaterial(value: string) {
    let label = labels.get(value)
    if (!label) {
      const surface = textureSurface(128, 128)
      drawLabel(value, surface)
      label = {
        ...surface,
        material: new MeshBasicMaterial({ map: surface.texture, transparent: true, depthWrite: false, toneMapped: false }),
      }
      labels.set(value, label)
    }
    return label.material
  }

  function makePiece(sides: number, faceIndex: number, percent: string, x: number, z: number, scale: number, index: number): Piece {
    let shape = shapes.get(sides)
    if (!shape) {
      const die = createDieShape(sides)
      shape = { ...die, edges: new EdgesGeometry(die.geometry) }
      shapes.set(sides, shape)
    }
    const body = new Group()
    body.scale.setScalar(scale)
    body.add(new Mesh(shape.geometry, percent === 'tens' ? pairTint : bodyTint))
    body.add(new LineSegments(shape.edges, outline))
    for (const [index, face] of shape.faces.entries()) {
      const label = new Mesh(labelPlane, labelMaterial(labelValue(index, percent)))
      label.scale.setScalar(face.size)
      label.position.copy(face.center).addScaledVector(face.normal, .014)
      label.quaternion.copy(face.labelRotation)
      body.add(label)
    }
    const shadow = new Mesh(shadowCircle, new MeshBasicMaterial({ color: shadowColor, transparent: true, depthWrite: false }))
    scene.add(shadow, body)
    const phase = index * 1.83 + .4
    return {
      body, shadow, shape, face: shape.faces[faceIndex], x, z, scale, phase,
      delay: (index % 5) * .026, settle: spinDie(spinEnd, phase),
    }
  }

  function pose(piece: Piece, elapsed: number) {
    const { body, shadow, shape, face, x, z, phase, scale, settle } = piece
    const progress = clamp((elapsed - piece.delay) / (1 - piece.delay))
    if (progress < spinEnd) body.quaternion.copy(spinDie(progress, phase))
    else {
      const turn = (progress - spinEnd) / (1 - spinEnd)
      body.quaternion.copy(settle).slerp(face.landing, turn * turn * (3 - 2 * turn))
    }
    let bottom = 0
    for (const vertex of shape.vertices) {
      bottom = Math.min(bottom, point.copy(vertex).applyQuaternion(body.quaternion).y)
    }
    const drift = (1 - progress) ** 2 * scale * .48
    const height = dropHeight(progress)
    const posX = x + drift * Math.cos(phase)
    const posZ = z + drift * Math.sin(phase)
    body.position.set(posX, -bottom * scale + height + .024, posZ)
    shadow.position.set(posX, .015, posZ)
    shadow.scale.setScalar(scale * (.67 + height * .075))
    shadow.material.opacity = .32 / (1 + height)
  }

  function clearPieces() {
    cancelAnimationFrame(frame)
    for (const { body, shadow } of pieces) {
      scene.remove(body, shadow)
      shadow.material.dispose()
    }
    pieces = []
  }

  function play(roll: DiceResult[], duration: number) {
    clearPieces()
    const dice = rollPieces(roll)
    const { spots, scale } = landingSpots(dice.length)
    pieces = dice.map(({ sides, index, percent }, i) => makePiece(sides, index, percent, spots[i].x, spots[i].z, scale, i))
    const start = performance.now()
    function animate(now: number) {
      if (disposed) return
      const elapsed = clamp((now - start) / duration)
      for (const piece of pieces) pose(piece, elapsed)
      render()
      if (elapsed < 1) frame = requestAnimationFrame(animate)
    }
    animate(start)
  }

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    const aspect = width / height
    const halfHeight = Math.max(3.75, 4.65 / aspect)
    camera.left = -halfHeight * aspect
    camera.right = halfHeight * aspect
    camera.top = halfHeight
    camera.bottom = -halfHeight
    camera.updateProjectionMatrix()
    renderer.setSize(width, height)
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
    for (const geometry of [floor.geometry, rim.geometry, labelPlane, shadowCircle]) geometry.dispose()
    for (const material of [floor.material, rim.material, bodyTint, pairTint, outline]) material.dispose()
    wood.texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.remove()
  }

  return { play, refreshColors, dispose }
}
