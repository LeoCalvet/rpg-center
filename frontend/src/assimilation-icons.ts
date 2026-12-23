export const assimilationIcons = {
  S: {
    label: 'Sucesso: joaninha',
    name: 'Joaninha',
    path: `M10 9c0-1.8.8-3.1 2.1-4.1L10 2.8l1.6-1.4 2.5 2.4a8 8 0 0 1 3.8 0l2.5-2.4L22 2.8l-2.1 2.1C21.2 5.9 22 7.2 22 9Z
      M15 11C7.7 11.4 3.5 15.4 3.5 21S8.2 30.3 15 30.7Z
      M12 17a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 1 1 3.8 0Zm.1 7.5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 1 1 3.5 0Z
      M17 11c7.3.4 11.5 4.4 11.5 10S23.8 30.3 17 30.7Z
      M23.8 17a1.9 1.9 0 1 1-3.8 0 1.9 1.9 0 1 1 3.8 0Zm-.4 7.5a1.75 1.75 0 1 1-3.5 0 1.75 1.75 0 1 1 3.5 0Z`,
  },
  A: {
    label: 'Adaptação: cervo',
    name: 'Cervo',
    path: `M8.1 13.7 6 11.6 3.3 10.3 1.8 6.2 4 5.4l1.2 3.2 1.2.6.3-3.3-1.4-3 2-1 1.7 3.6-.4 4.2 1.3 1.4.9-3.1 2.2.7-1.6 5.1-.7 1.2Z
      M23.9 13.7l2.1-2.1 2.7-1.3 1.5-4.1-2.2-.8-1.2 3.2-1.2.6-.3-3.3 1.4-3-2-1-1.7 3.6.4 4.2-1.3 1.4-.9-3.1-2.2.7 1.6 5.1.7 1.2Z
      M16 15.1c1.5-1 3.1-1.3 4.7.5 2.2-1.2 4.5-1.7 7.6-1.2-1 3.4-3.1 5.3-6 5.7a18.7 18.7 0 0 1-3.7 8.6
      c-1.2 1.5-4 1.5-5.2 0a18.7 18.7 0 0 1-3.7-8.6c-2.9-.4-5-2.3-6-5.7 3.1-.5 5.4 0 7.6 1.2 1.6-1.8 3.2-1.5 4.7-.5Z
      M13.8 20.1a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 1 1 2.4 0Zm6.8 0a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 1 1 2.4 0Z
      M14.3 26l1.7 1.7 1.7-1.7Z`,
  },
  P: {
    label: 'Pressão: coruja',
    name: 'Coruja',
    path: `M3 3.5 10 7a14.7 14.7 0 0 1 12 0l7-3.5-1.3 10.1c.6 1.5.8 3 .8 4.4 0 7.1-5.8 11.5-12.5 11.5S3.5 25.1 3.5 18c0-1.4.2-2.9.8-4.4Z
      M14.8 16.5a4.8 4.8 0 1 1-9.6 0 4.8 4.8 0 1 1 9.6 0Zm12 0a4.8 4.8 0 1 1-9.6 0 4.8 4.8 0 1 1 9.6 0Z
      M13.8 21.8l2.2 3.5 2.2-3.5Z
      M11.8 16.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0Zm12 0a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 1 1 3.6 0Z`,
  },
}

export type AssimilationSymbol = keyof typeof assimilationIcons
export type AssimilationFacePalette = { S: string; A: string; P: string; empty: string }

export function faceSymbols(face: string): AssimilationSymbol[] {
  return [...face].filter((symbol): symbol is AssimilationSymbol => symbol in assimilationIcons)
}

export function faceIcons(face: string) {
  return faceSymbols(face).map(symbol => assimilationIcons[symbol])
}

export function drawAssimilationFace(
  context: CanvasRenderingContext2D,
  face: string,
  palette?: AssimilationFacePalette,
) {
  const size = context.canvas.width
  const half = size / 2
  const symbols = faceSymbols(face)
  if (!symbols.length) {
    if (palette) context.fillStyle = palette.empty
    context.beginPath()
    context.arc(half, half, size * 0.045, 0, 2 * Math.PI)
    context.fill()
    return
  }

  const cell = symbols.length === 1 ? size * 0.78 : size * 0.39
  const rows = Math.ceil(symbols.length / 2)
  for (const [index, symbol] of symbols.entries()) {
    const icon = assimilationIcons[symbol]
    const row = Math.floor(index / 2)
    const columns = Math.min(2, symbols.length - row * 2)
    const x = half + (index % 2 - columns / 2) * cell
    const y = half + (row - rows / 2) * cell
    context.save()
    if (palette) context.fillStyle = palette[symbol]
    context.translate(x, y)
    context.scale(cell / 32, cell / 32)
    context.fill(new Path2D(icon.path), 'evenodd')
    context.restore()
  }
}
