export type Role = 'mestre' | 'jogador'
export type Point = { x: number; y: number }
export type BoardToken = Point & { id: string; name: string; mediaId: string; locked: boolean; sizePercent: number }
export type Board = { background: string; tokens: BoardToken[] }
export type Folder = { id: string; name: string }
export type Token = { id: string; name: string; mediaId: string; folderId: string }
export type Library = { folders: Folder[]; tokens: Token[] }
export type DiceGroup = { sides: number; count: number }
export type DiceResult = { sides: number; values: number[] }
export type Roll = { value: number; author: string } &
  ({ sides: number; dice?: never } | { sides?: never; dice: DiceResult[] })
export type Snapshot = { revision: number; board: Board; library?: Library; tokenSizeOptions?: number[] }
export type TableView = {
  role: Role
  name: string
  table: string
  maxDice: number
  state?: Snapshot
  cursor: number
  events: { cursor: number; roll: Roll }[]
  private?: { cursor: number; rolls: Roll[] }
}

export function imageURL(id: string): string {
  return `/api/imagens/${encodeURIComponent(id)}`
}
