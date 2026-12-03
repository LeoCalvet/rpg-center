import {
  AmbientLight, CanvasTexture, CircleGeometry, Color, DirectionalLight,
  EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, PlaneGeometry, Raycaster,
  Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { createDieShape, spinDie } from './dice-shapes'
import type { Face } from './dice-shapes'
import type { DiceResult } from './types'
import { drawAssimilationFace } from './assimilation-icons'

export type DiceScene = {
  play: (roll: DiceResult[], duration: number, faces?: string[]) => void
  preview: (sides: number[], faces?: string[]) => void
  refreshColors: () => void
  dispose: () => void
}

const boardWidth = 12
const boardDepth = 8
const spinEnd = .68
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (value: number) => value * value * (3 - 2 * value)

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
  if (progress < .5) return (1 - progress / .5) * (1.3 + 16 * progress)
  if (progress < .71) return .62 * Math.sin(Math.PI * (progress - .5) / .21)
  if (progress < .85) return .2 * Math.sin(Math.PI * (progress - .71) / .14)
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

export function createDiceScene(viewport: HTMLDivElement, onRemove?: (index: number) => void): DiceScene {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  viewport.append(canvas)
  const scene = new Scene()
  const camera = new OrthographicCamera(-6, 6, 4, -4, .1, 60)
  camera.up.set(0, 0, -1)
  camera.position.set(0, 11, 9)
  camera.lookAt(0, 0, 0)
  const ambient = new AmbientLight(undefined, 1.68)
  const light = new DirectionalLight(undefined, 2.05)
  light.position.set(-4, 9, 7)
  scene.add(ambient, light)

  const surface = textureSurface(boardWidth * 100, boardDepth * 100)
  const floor = new Mesh(new PlaneGeometry(boardWidth, boardDepth).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ map: surface.texture, toneMapped: false }))
  scene.add(floor)

  const bodyTint = new MeshStandardMaterial({ roughness: .68, flatShading: true })
  const pairTint = new MeshStandardMaterial({ roughness: .68, flatShading: true })
  const outline = new LineBasicMaterial({ transparent: true, opacity: .48 })
  const labelPlane = new PlaneGeometry(1, 1)
  const shadowCircle = new CircleGeometry(1, 24).rotateX(-Math.PI / 2)
  const shapes = new Map<number, ShapeResources>()
  const labels = new Map<string, ReturnType<typeof textureSurface> & {
    value: string
    symbolic: boolean
    material: MeshBasicMaterial
  }>()
  const shadowColor = new Color()
  let ink = ''
  let pieces: Piece[] = []
  let frame = 0
  let disposed = false
  const point = new Vector3()
  const raycaster = new Raycaster()
  const pointer = new Vector2()
  const previewTargets = new Map<Piece['body']['children'][number], number>()

  function render() {
    if (!disposed) renderer.render(scene, camera)
  }

  function paletteColor(name: string) {
    // Read a resolved color, including light-dark(), in the actual canvas context.
    canvas.style.color = `var(--${name})`
    return getComputedStyle(canvas).color
  }

  function drawBoard() {
    const { context, canvas, texture } = surface
    const { width, height } = canvas
    context.fillStyle = paletteColor('surface')
    context.fillRect(0, 0, width, height)
    context.strokeStyle = paletteColor('line')
    context.lineWidth = 2
    context.beginPath()
    for (let x = 0; x <= width; x += 100) {
      context.moveTo(x, 0)
      context.lineTo(x, height)
    }
    for (let y = 0; y <= height; y += 100) {
      context.moveTo(0, y)
      context.lineTo(width, y)
    }
    context.stroke()
    texture.needsUpdate = true
  }

  function drawLabel(value: string, symbolic: boolean, surface: ReturnType<typeof textureSurface>) {
    const { context, canvas, texture } = surface
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = ink
    if (symbolic) {
      drawAssimilationFace(context, value)
    } else {
      context.font = 'bold 80px system-ui, sans-serif'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(value, canvas.width / 2, canvas.height / 2, 114)
    }
    texture.needsUpdate = true
  }

  function refreshColors() {
    ink = paletteColor('dice-ink')
    drawBoard()
    bodyTint.color.setStyle(paletteColor('dice-body'))
    pairTint.color.setStyle(paletteColor('dice-pair'))
    outline.color.setStyle(paletteColor('dice-edge'))
    ambient.color.setStyle(paletteColor('dice-light'))
    light.color.copy(ambient.color)
    shadowColor.setStyle(paletteColor('dice-shadow'))
    for (const label of labels.values()) drawLabel(label.value, label.symbolic, label)
    for (const piece of pieces) piece.shadow.material.color.copy(shadowColor)
    render()
  }

  function labelMaterial(value: string, symbolic: boolean) {
    const key = symbolic ? `face:${value}` : value
    let label = labels.get(key)
    if (!label) {
      const surface = textureSurface(128, 128)
      drawLabel(value, symbolic, surface)
      label = {
        ...surface,
        value,
        symbolic,
        material: new MeshBasicMaterial({ map: surface.texture, transparent: true, depthWrite: false, toneMapped: false }),
      }
      labels.set(key, label)
    }
    return label.material
  }

  function makePiece(sides: number, faceIndex: number, percent: string, x: number, z: number, scale: number, index: number, faces?: string[]): Piece {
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
      const value = faces?.[index]
      const label = new Mesh(labelPlane, labelMaterial(value ?? labelValue(index, percent), value !== undefined))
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
      body.quaternion.copy(settle).slerp(face.landing, smoothstep(turn))
    }
    let bottom = 0
    for (const vertex of shape.vertices) {
      bottom = Math.min(bottom, point.copy(vertex).applyQuaternion(body.quaternion).y)
    }
    const travel = 1 - (1 - progress) ** 2.5
    const height = dropHeight(progress)
    const launchX = -5.5 + x * .8
    const launchZ = 2.6 + z * .8
    const posX = launchX + (x - launchX) * travel
    const posZ = launchZ + (z - launchZ) * travel
    body.position.set(posX, -bottom * scale + height + .024, posZ)
    shadow.position.set(posX, .015, posZ)
    shadow.scale.setScalar(scale * (.67 + height * .075))
    shadow.material.opacity = .32 / (1 + height)
  }

  function clearPieces() {
    cancelAnimationFrame(frame)
    previewTargets.clear()
    canvas.style.cursor = ''
    for (const { body, shadow } of pieces) {
      scene.remove(body, shadow)
      shadow.material.dispose()
    }
    pieces = []
  }

  function findPreviewDie(event: MouseEvent) {
    if (!previewTargets.size) return
    const bounds = canvas.getBoundingClientRect()
    pointer.set(2 * (event.clientX - bounds.left) / bounds.width - 1, 1 - 2 * (event.clientY - bounds.top) / bounds.height)
    raycaster.setFromCamera(pointer, camera)
    const [hit] = raycaster.intersectObjects([...previewTargets.keys()], false)
    if (hit) return previewTargets.get(hit.object)
  }

  function clickDie(event: MouseEvent) {
    const index = findPreviewDie(event)
    if (index !== undefined) onRemove?.(index)
  }

  function hoverDie(event: MouseEvent) {
    canvas.style.cursor = findPreviewDie(event) === undefined ? '' : 'pointer'
  }

  if (onRemove) {
    canvas.addEventListener('click', clickDie)
    canvas.addEventListener('pointermove', hoverDie)
  }

  function preview(sides: number[], faces?: string[]) {
    clearPieces()
    camera.position.set(0, 13, 5.5)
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
      previewTargets.set(piece.body.children[0], selectedIndex)
      return piece
    })
    const start = performance.now()
    function float(now: number) {
      const elapsed = (now - start) / 1000
      for (const { body, shadow, x, z, scale, phase } of pieces) {
        body.quaternion.copy(spinDie(elapsed * .042, phase))
        body.position.set(x, .88 + .18 * Math.sin(elapsed * 2 + phase), z)
        shadow.position.set(x, .015, z)
        shadow.scale.setScalar(scale * .75)
        shadow.material.opacity = .18
      }
      render()
      frame = requestAnimationFrame(float)
    }
    float(start)
  }

  function play(roll: DiceResult[], duration: number, faces?: string[]) {
    clearPieces()
    const dice = rollPieces(roll)
    const { spots, scale } = landingSpots(dice.length)
    pieces = dice.map(({ sides, index, percent }, i) => makePiece(sides, index, percent, spots[i].x, spots[i].z, scale, i, faces))
    const start = performance.now()
    function animate(now: number) {
      if (disposed) return
      const elapsed = clamp((now - start) / duration)
      const progress = clamp(elapsed / .86)
      let x = 0
      let z = 0
      for (const piece of pieces) {
        pose(piece, progress)
        x += piece.body.position.x
        z += piece.body.position.z
      }
      const overhead = smoothstep(clamp((progress - .22) / .72))
      const follow = 1 - smoothstep(clamp((progress - .72) / .28))
      const targetX = follow * x / pieces.length
      const targetZ = follow * z / pieces.length
      camera.position.set(targetX, 12, targetZ + 9 * (1 - overhead))
      camera.lookAt(targetX, 0, targetZ)
      render()
      if (elapsed < 1) frame = requestAnimationFrame(animate)
    }
    animate(start)
  }

  const resize = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (!width || !height) return
    const aspect = width / height
    const halfHeight = Math.max(4.4, 4.15 / aspect)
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
    for (const geometry of [floor.geometry, labelPlane, shadowCircle]) geometry.dispose()
    for (const material of [floor.material, bodyTint, pairTint, outline]) material.dispose()
    surface.texture.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    canvas.removeEventListener('click', clickDie)
    canvas.removeEventListener('pointermove', hoverDie)
    canvas.remove()
  }

  return { play, preview, refreshColors, dispose }
}
