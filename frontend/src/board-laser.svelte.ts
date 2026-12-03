import { SvelteMap } from 'svelte/reactivity'
import type { Point } from './types'

type Stroke = { id: string; name: string; color: number; points?: Point[] }
type Trail = { name: string; color: number; points: Point[] }
type LaserEvent = Stroke & { type: 'ready'; strokes?: Stroke[] } | Stroke & { type: 'stroke'; finalPoints?: Point[] }

export function boardLaser(session: () => string) {
  const strokes = new SvelteMap<string, Stroke>()
  const fading = new SvelteMap<number, Trail>()
  let trailID = 0
  let color = $state<number>()
  let points = $state.raw<Point[]>([])
  let socket: WebSocket
  let flush: number | undefined
  let retry: number | undefined

  function send(points: Point[]) {
    if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 16_384) {
      socket.send(JSON.stringify({ points }))
    }
  }

  function clear() {
    window.clearTimeout(flush)
    flush = undefined
    points = []
  }

  function open() {
    const url = new URL('/api/laser', window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const marker = session()
    socket = new WebSocket(url)
    socket.onopen = () => socket.send(JSON.stringify({ session: marker }))
    socket.onmessage = event => {
      const message: LaserEvent = JSON.parse(event.data)
      if (message.type === 'ready') {
        color = message.color
        for (const stroke of message.strokes ?? []) strokes.set(stroke.id, stroke)
      } else if (message.points?.length) {
        strokes.set(message.id, message)
      } else {
        strokes.delete(message.id)
        if (message.finalPoints?.length) {
          fading.set(++trailID, { name: message.name, color: message.color, points: message.finalPoints })
        }
      }
    }
    socket.onclose = () => {
      color = undefined
      strokes.clear()
      fading.clear()
      clear()
      retry = window.setTimeout(open, 2000)
    }
  }

  return {
    strokes,
    fading,
    get color() { return color },
    get points() { return points },
    connect() {
      open()
      return () => {
        window.clearTimeout(retry)
        clear()
        socket.onclose = null
        socket.close()
      }
    },
    start(point: Point) {
      points = [point]
      send(points)
    },
    append(point: Point) {
      const last = points.at(-1)
      if (!last || (point.x === last.x && point.y === last.y)) return
      points = [...points.slice(-95), point]
      flush ??= window.setTimeout(() => {
        flush = undefined
        send(points)
      }, 45)
    },
    end(author?: string) {
      const finalPoints = points
      clear()
      if (!finalPoints.length) return
      const trailColor = color
      const released = author !== undefined && trailColor !== undefined
      if (released) fading.set(++trailID, { name: author, color: trailColor, points: finalPoints })
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ released, points: released ? finalPoints : [] }))
      }
    },
  }
}
