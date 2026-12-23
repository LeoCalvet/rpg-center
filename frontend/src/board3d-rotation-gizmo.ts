import { MathUtils, Vector3 } from 'three'
import type { PerspectiveCamera } from 'three'
import { board3DRotationStep } from './board3d-blocks'
import type { Board3DCell, Board3DRotation } from './board3d-blocks'

export type Board3DAxis = keyof Board3DRotation
export type RotationRing = {
  axis: Board3DAxis
  radius: number
  thickness: number
  tilt: number
  direction: number
}
export type RotationGizmo = {
  axis: Board3DAxis
  x: number
  y: number
  rings: RotationRing[]
}

const worldX = new Vector3(1, 0, 0)
const worldY = new Vector3(0, 1, 0)

export function projectRotationGizmo(
  camera: PerspectiveCamera,
  origin: Board3DCell,
  rotation: Board3DRotation,
  axis: Board3DAxis,
  width: number,
  height: number,
): RotationGizmo {
  camera.updateMatrixWorld()
  const center = new Vector3(origin.x, origin.y, origin.z).project(camera)
  const cameraRotation = camera.quaternion.clone().invert()
  const scale = Math.min(1, width / 230, height / 270)
  const radius = 90 * scale
  // The normals follow the renderer's YXZ order, including when the piece is already tilted.
  const yaw = rotation.y * board3DRotationStep
  const pitch = rotation.x * board3DRotationStep
  const normals = [
    { axis: 'x', normal: worldX.clone().applyAxisAngle(worldY, yaw), radius: 56 * scale },
    { axis: 'y', normal: worldY.clone(), radius: 73 * scale },
    { axis: 'z', normal: new Vector3(0, 0, 1).applyAxisAngle(worldX, pitch).applyAxisAngle(worldY, yaw), radius },
  ] as const
  return {
    axis,
    x: MathUtils.clamp((center.x + 1) * width / 2, radius + 12, width - radius - 12),
    y: MathUtils.clamp((1 - center.y) * height / 2, radius + 12, height - radius - 51),
    rings: normals.map(({ axis, normal, radius }) => {
      normal.applyQuaternion(cameraRotation)
      // Keep an edge-on ring wide enough to grab.
      return {
        axis, radius,
        thickness: radius * Math.max(0.23, Math.abs(normal.z)),
        tilt: Math.atan2(normal.x, normal.y),
        direction: normal.z >= 0 ? -1 : 1,
      }
    }),
  }
}

export function rotationRingAngle(ring: RotationRing, dx: number, dy: number) {
  const cos = Math.cos(ring.tilt)
  const sin = Math.sin(ring.tilt)
  const along = (dx * cos + dy * sin) / ring.radius
  const across = (dy * cos - dx * sin) / ring.thickness
  return Math.atan2(across, along) * ring.direction
}
