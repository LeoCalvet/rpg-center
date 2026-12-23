export type Role = 'mestre' | 'jogador'
export type Point = { x: number; y: number }
export type BoardToken = Point & { id: string; name: string; mediaId: string; locked: boolean; sizePercent: number }
export type Board = { background: string; tokens: BoardToken[]; playerMovementBlocked?: boolean }
export type Folder = { id: string; name: string }
export type Token = { id: string; name: string; mediaId: string; folderId: string }
export type Library = { folders: Folder[]; tokens: Token[] }
export type DiceGroup = { sides: number; count: number }
export type DiceResult = { sides: number; values: number[]; symbols?: string[] }
export type Roll = { value: number; author: string; assimilation?: boolean } &
  ({ sides: number; dice?: never } | { sides?: never; dice: DiceResult[] })
export type Snapshot = { revision: number; board: Board; boardMargin: number; library?: Library; tokenSizeOptions?: number[] }
export type TableView = {
  role: Role
  name: string
  reference: string
  table: string
  maxDice: number
  state?: Snapshot
  cursor: number
  events: { cursor: number; roll: Roll }[]
  private?: { cursor: number; rolls: Roll[] }
  rpg: RPGSettings
  assimilationFaces?: string[]
}

export type TablePlayer = {
  reference: string
  name: string
  online: boolean
}

export type InventoryItem = {
  id: string
  owner: string
  name: string
  quantity: number
  description?: string
  imageId?: string
  modelId?: string
  fromMaster?: boolean
  seen?: boolean
}

export type Handout = {
  id: string
  title: string
  text?: string
  imageId?: string
  modelId?: string
  targets?: string[]
  active: boolean
}

export type ItemsState = {
  items: InventoryItem[]
  handouts: Handout[]
  unreadCount: number
}

export type System = 'assimilacao' | 'generico'
export type RPGSettings = {
  system: System
  colors: Record<System, string>
  initialAssimilation: number
  extraEquipment: boolean
  scarcity: number
}

export type Equipment = { name: string; scarcity: number; artifact: boolean }
export type Character = {
  ready: boolean
  age: number
  generation: string
  origin: string
  occupation: string
  personal: [string, string]
  collective: string
  adoptedPurpose: string
  instincts: Record<string, number>
  training: Record<string, number>
  upgrades: Record<string, number>
  features: string[]
  featureNotes: string
  advancedApproved: boolean
  assimilation: number
  determinationSpent: number
  assimilationSpent: number
  damage: number
  mutations: string
  package: string
  extras: Equipment[]
  inventory: string
  notes: string
}
export type SheetModule = { title: string; wide: boolean; fields: { label: string; category: string; text: string }[] }
export type Sheet = {
  id: string; system: System; owner?: string; name: string; description: string; folderId: string
  portrait?: string; version: number; character?: Character; modules?: SheetModule[]
}
export type SheetLibrary = {
  system: System; folders: Folder[]
  sheets: { id: string; name: string; excerpt: string; owner?: string; folderId: string; portrait: boolean }[]
}

export type CharacterRules = {
  instincts: string[]; knowledge: string[]; practices: string[]; generations: string[]; health: string[]
  features: { name: string; cost: number; requires?: Record<string, number>[] }[]
  packages: Record<string, string[]>
}

export function imageURL(id: string): string {
  return `/api/imagens/${encodeURIComponent(id)}`
}
