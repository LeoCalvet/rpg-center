import {
  BoxGeometry, BufferGeometry, DodecahedronGeometry, Euler, Float32BufferAttribute,
  IcosahedronGeometry, OctahedronGeometry, Quaternion, TetrahedronGeometry, Vector3,
} from 'three'

const up = new Vector3(0, 1, 0)
const forward = new Vector3(0, 0, 1)

export type Face = { center: Vector3; normal: Vector3; size: number; labelRotation: Quaternion; landing: Quaternion }

function tenSidedGeometry(): BufferGeometry {
  // Each pair of ring vertices shares a kite with one point and a vertex
  // of the other height. This height ratio keeps the two triangles coplanar.
  const height = .12
  const cosine = Math.cos(Math.PI / 5)
  const tip = height * (1 + cosine) / (1 - cosine)
  const ring = Array.from({ length: 10 }, (_, i) => new Vector3(
    .94 * Math.cos(i * Math.PI / 5), i % 2 ? -height : height, .94 * Math.sin(i * Math.PI / 5),
  ))
  const triangles: number[] = []
  function triangle(a: Vector3, b: Vector3, c: Vector3) {
    const normal = b.clone().sub(a).cross(c.clone().sub(a))
    const points = normal.dot(a) > 0 ? [a, b, c] : [a, c, b]
    for (const point of points) triangles.push(point.x, point.y, point.z)
  }
  for (let i = 0; i < ring.length; i++) {
    const corner = ring[i]
    const apex = new Vector3(0, i % 2 ? tip : -tip, 0)
    triangle(apex, ring[(i + 9) % 10], corner)
    triangle(apex, corner, ring[(i + 1) % 10])
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(triangles, 3))
  geometry.computeVertexNormals()
  return geometry
}

function dieGeometry(sides: number): BufferGeometry {
  switch (sides) {
    case 4: return new TetrahedronGeometry(1)
    case 6: {
      const box = new BoxGeometry(1.23, 1.23, 1.23)
      const geometry = box.toNonIndexed()
      box.dispose()
      return geometry
    }
    case 8: return new OctahedronGeometry(1.07)
    case 10: return tenSidedGeometry()
    case 12: return new DodecahedronGeometry(1)
    case 20: return new IcosahedronGeometry(1.05)
    default: throw new Error(`Dado não suportado: d${sides}`)
  }
}

export function createDieShape(sides: number) {
  const geometry = dieGeometry(sides)
  const positions = geometry.getAttribute('position')
  const vertices = Array.from({ length: positions.count }, (_, i) => new Vector3().fromBufferAttribute(positions, i))
  const planes: { center: Vector3; normal: Vector3; area: number }[] = []
  // Three triangulates every polygon. Merge its coplanar triangles so a
  // square, pentagon or kite still gets a single centered label.
  for (let i = 0; i < vertices.length; i += 3) {
    const [a, b, c] = [vertices[i], vertices[i + 1], vertices[i + 2]]
    const normal = b.clone().sub(a).cross(c.clone().sub(a))
    const area = normal.length() / 2
    normal.normalize()
    const center = a.clone().add(b).add(c).multiplyScalar(area / 3)
    const existing = planes.find(plane => plane.normal.dot(normal) > .9999)
    if (existing) {
      existing.center.add(center)
      existing.area += area
    } else {
      planes.push({ center, normal, area })
    }
  }
  const faces: Face[] = planes.map(({ center, normal, area }) => {
    const labelRotation = new Quaternion().setFromUnitVectors(forward, normal)
    const landing = new Quaternion().setFromUnitVectors(normal, up)
    const textUp = up.clone().applyQuaternion(labelRotation).applyQuaternion(landing)
    landing.premultiply(new Quaternion().setFromAxisAngle(up, Math.atan2(textUp.x, -textUp.z)))
    return { center: center.multiplyScalar(1 / area), normal, size: Math.sqrt(area) * .9, labelRotation, landing }
  })
  return { geometry, faces, vertices }
}

export function spinDie(progress: number, phase: number): Quaternion {
  return new Quaternion().setFromEuler(new Euler(
    phase + progress * 10, phase * .45 + progress * 13, phase * .7 + progress * 8,
  ))
}
