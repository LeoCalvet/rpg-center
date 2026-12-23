<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DEntityModal from './Board3DEntityModal.svelte'
  import Board3DInventory, { cubeWorldColors, cubeWorldShapes } from './Board3DInventory.svelte'
  import type { HotbarSlot } from './Board3DInventory.svelte'
  import {
    applyBoard3DEdit, board3DCellKey, maxBoard3DBatchItems, sameBoard3DCell,
  } from './board3d-blocks'
  import type {
    Board3D, Board3DBatchItem, Board3DBlock, Board3DCell, Board3DEdit, Board3DEntity,
    Board3DEntityKind, Board3DRotation,
  } from './board3d-blocks'
  import type {
    Board3DEditorState, Board3DMode, Board3DPickedBlock, Board3DPlayTool, Board3DScene,
  } from './board3d-scene'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { System, TablePlayer } from './types'

  type HistoryEntry = { undo: Board3DEdit; redo: Board3DEdit }
  type SheetSummary = { id: string; name: string; owner?: string }
  const maxHistory = 100

  const defaultHotbar: HotbarSlot[] = [
    { modelId: '', color: '#58a846', label: 'Grama' },
    { modelId: '', color: '#8c96a6', label: 'Pedra' },
    { modelId: '', color: '#b07846', label: 'Madeira' },
    { modelId: '', color: '#8c5d3c', label: 'Terra' },
    { modelId: '', color: '#38a6d9', label: 'Água' },
    { modelId: '', color: '#3b8c42', label: 'Folhagem' },
    { modelId: 'escada', color: '#b07846', label: 'Escada · Madeira' },
    { modelId: 'laje', color: '#8c96a6', label: 'Laje · Pedra' },
    { modelId: 'parede', color: '#8c96a6', label: 'Parede · Pedra' },
  ]

  let {
    isMaster = true,
    mode = 'create',
    blocked = false,
    marker,
    playerRef = '',
    players = [],
    sheets = [],
    theme = 'light',
    accent = 'blue',
    system = 'generico',
    onOpenSheet,
    onOpenItems,
  }: {
    isMaster?: boolean
    mode?: Board3DMode
    blocked?: boolean
    marker: string | null
    playerRef?: string
    players?: TablePlayer[]
    sheets?: SheetSummary[]
    theme?: 'light' | 'dark'
    accent?: string
    system?: System
    onOpenSheet?: (sheetId?: string) => void
    onOpenItems?: (defaultTarget?: string) => void
  } = $props()

  const effectiveMode = $derived<Board3DMode>(isMaster ? mode : 'play')

  let viewport: HTMLDivElement
  let scene = $state.raw<Board3DScene>()
  let inventoryOpen = $state(false)
  let hotbar = $state<HotbarSlot[]>(defaultHotbar.map(slot => ({ ...slot })))
  let activeSlot = $state(0)
  let saving = $state(false)
  let error = $state('')
  let graphicsStatus = $state('')
  let canUndo = $state(false)
  let canRedo = $state(false)
  let replaceBoard: ((board: Board3D) => void) | undefined
  let undoAction: (() => void) | undefined
  let redoAction: (() => void) | undefined
  let catalogModels = $state.raw<Board3DLibraryModel[]>([])

  // Estado do Modo Jogo (Mestre em sessão e Jogador)
  let entities = $state.raw<Board3DEntity[]>([])
  let movementBlocked = $state(false)
  let selectedEntityId = $state<string | null>(null)
  let clickedScenery = $state<Board3DBlock | null>(null)
  let playTool = $state<Board3DPlayTool>('select')
  let entitiesMenuOpen = $state(false)
  let spawnBarOpen = $state(false)
  let spawnName = $state('')
  let spawnKind = $state<Board3DEntityKind>('criatura')
  let spawnModelId = $state('')
  let spawnOwner = $state('')
  let spawnHP = $state('')
  let entityBusy = $state(false)

  let editor = $state.raw<Board3DEditorState>({
    pointerLocked: false,
    sprinting: false,
    selectionMode: false,
    selection: null,
    manualYawOffset: 0,
    manualPitchX: 0,
    manualTiltZ: 0,
    previewRotation: { x: 0, y: 0, z: 0 },
    movePreview: null,
  })

  const currentItem = $derived(hotbar[activeSlot] ?? hotbar[0])
  const selectedEntity = $derived(entities.find(e => e.id === selectedEntityId) ?? null)
  const ownEntities = $derived(
    !isMaster && playerRef
      ? entities.filter(e => e.owner === playerRef || e.owner === '*')
      : [],
  )
  const isCustomModel = (modelId: string) => Boolean(modelId) && !cubeWorldShapes.some(s => s.id === modelId)

  function isEntityCategoryModel(modelId: string): boolean {
    if (!modelId) return false
    const model = catalogModels.find(m => m.id === modelId)
    const haystack = `${modelId} ${model?.folderId ?? ''}`.toLowerCase()
    return haystack.includes('criatura') || haystack.includes('personagen') || haystack.includes('npc')
  }

  const rotationBadge = $derived.by(() => {
    if (!currentItem.modelId) return ''
    const parts: string[] = []
    if (editor.manualTiltZ) parts.push(editor.manualTiltZ === 2 || editor.manualTiltZ === 6 ? `Lado Z ${editor.manualTiltZ * 45}°` : `Z ${editor.manualTiltZ * 45}°`)
    if (editor.manualPitchX) parts.push(`X ${editor.manualPitchX * 45}°`)
    if (editor.manualYawOffset) parts.push(`Y +${editor.manualYawOffset * 45}°`)
    if (parts.length) return parts.join(' · ')
    return editor.previewRotation.z === 4 ? 'Auto (topo)' : 'Auto'
  })

  const createHint = $derived(
    editor.selectionMode
      ? 'Seleção de área (B): Esquerdo marca 1º/2º canto · Direito marca 2º canto · Enter: preencher · Delete: apagar · Esc: sair'
      : editor.pointerLocked
        ? 'Esquerdo: colocar · Direito: quebrar · Meio: copiar · R/T/Q: girar eixos (T faz quina L, 0: auto) · WASD (W 2x) + Espaço/Shift · E: inventário · B: área'
        : 'Clique no cenário para construir · R/T/Q: girar eixos (0: auto) · E: inventário e Mapa JSON · B: seleção de área · Ctrl+Z: desfazer',
  )

  const playHint = $derived(
    isMaster
      ? 'Arraste direito: girar câmera · WASD / Roda: navegar · Clique numa entidade para PV, ficha e movimento'
      : 'Arraste direito: girar câmera · WASD / Roda: navegar · Clique em personagens ou objetos para inspecionar e mover',
  )

  function syncCatalog(models: Board3DLibraryModel[]) {
    catalogModels = models
    if (!spawnModelId && models.length) {
      const preferred = models.find(m => isEntityCategoryModel(m.id)) ?? models.find(m => m.file) ?? models[0]
      if (preferred) spawnModelId = preferred.id
    }
    if (!scene) return
    const map = new Map(models.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt, version: m.version }]))
    scene.setCatalog(map)
  }

  function labelForPicked(picked: Board3DPickedBlock) {
    const colorName = cubeWorldColors.find(c => c.color.toLowerCase() === picked.color.toLowerCase())?.name ?? picked.color
    if (!picked.modelId) return colorName
    const builtIn = cubeWorldShapes.find(s => s.id === picked.modelId)
    if (builtIn) return `${builtIn.name} · ${colorName}`
    return catalogModels.find(m => m.id === picked.modelId)?.name ?? picked.modelId
  }

  function handlePickBlock(picked: Board3DPickedBlock) {
    const normalizedColor = picked.color.toLowerCase()
    const existingIndex = hotbar.findIndex(slot =>
      slot.modelId === picked.modelId && slot.color.toLowerCase() === normalizedColor,
    )
    if (existingIndex >= 0) {
      activeSlot = existingIndex
      return
    }
    const next = hotbar.slice()
    next[activeSlot] = {
      modelId: picked.modelId,
      color: picked.color,
      label: labelForPicked(picked),
    }
    hotbar = next
  }

  function toggleInventory() {
    if (blocked || !isMaster || effectiveMode !== 'create') return
    if (inventoryOpen) {
      inventoryOpen = false
    } else {
      scene?.exitLock()
      inventoryOpen = true
    }
  }

  function closeInventory(resumeLock: boolean) {
    inventoryOpen = false
    if (resumeLock && !blocked && effectiveMode === 'create') scene?.requestLock()
  }

  function activatePlayTool(tool: Board3DPlayTool, opts?: { entityId?: string; modelId?: string; color?: string }) {
    playTool = tool
    clickedScenery = null
    if (tool !== 'spawn') spawnBarOpen = false
    scene?.setPlayTool(tool, opts)
  }

  function cancelPlayTool() {
    playTool = 'select'
    spawnBarOpen = false
    scene?.setPlayTool('select')
  }

  function selectEntity(entity: Board3DEntity | null, sceneryBlock?: Board3DBlock) {
    selectedEntityId = entity?.id ?? null
    clickedScenery = !entity && isMaster && sceneryBlock && !(sceneryBlock.x === 0 && sceneryBlock.y === 0 && sceneryBlock.z === 0)
      ? sceneryBlock
      : null
    if (!entity && playTool === 'move') cancelPlayTool()
    scene?.setSelectedEntity(selectedEntityId)
  }

  let applyServerBoard: ((next: Board3D) => void) | undefined

  async function saveEntityPatch(id: string, patch: Record<string, unknown>) {
    if (entityBusy) return
    entityBusy = true
    error = ''
    try {
      const res = await sendJSON(`/mesa-3d/entidades/${encodeURIComponent(id)}`, patch, 'PATCH', marker)
      const data: { board: Board3D; entity: Board3DEntity } = await res.json()
      applyServerBoard?.(data.board)
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  async function moveEntityTo(entityId: string, destination: Board3DCell, rotation?: Board3DRotation) {
    if (entityBusy) return
    entityBusy = true
    error = ''
    try {
      const res = await sendJSON(
        `/mesa-3d/entidades/${encodeURIComponent(entityId)}/mover`,
        { destination, rotation },
        'POST',
        marker,
      )
      const data: { board: Board3D; entity: Board3DEntity } = await res.json()
      applyServerBoard?.(data.board)
      cancelPlayTool()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  async function promoteBlock(block: Board3DBlock) {
    if (!isMaster || entityBusy) return
    entityBusy = true
    error = ''
    try {
      const kind: Board3DEntityKind = isEntityCategoryModel(block.modelId ?? '') ? 'criatura' : 'objeto'
      const modelName = catalogModels.find(m => m.id === block.modelId)?.name ?? ''
      const res = await sendJSON('/mesa-3d/entidades/promover', {
        origin: { x: block.x, y: block.y, z: block.z },
        name: modelName,
        kind,
      }, 'POST', marker)
      const data: { board: Board3D; entity: Board3DEntity } = await res.json()
      applyServerBoard?.(data.board)
      clickedScenery = null
      cancelPlayTool()
      selectedEntityId = data.entity.id
      scene?.setSelectedEntity(data.entity.id)
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  async function spawnEntityAt(destination: Board3DCell, rotation?: Board3DRotation) {
    if (!isMaster || entityBusy) return
    const fallbackName = catalogModels.find(m => m.id === spawnModelId)?.name ?? 'Entidade'
    const resolvedName = spawnName.trim() || fallbackName
    const parsedHP = spawnHP.trim() ? Math.max(1, Math.round(Number(spawnHP))) : undefined
    entityBusy = true
    error = ''
    try {
      const res = await sendJSON('/mesa-3d/entidades', {
        name: resolvedName,
        kind: spawnKind,
        modelId: spawnModelId,
        origin: destination,
        rotation,
        owner: spawnOwner,
        hp: parsedHP,
        maxHp: parsedHP,
      }, 'POST', marker)
      const data: { board: Board3D; entity: Board3DEntity } = await res.json()
      applyServerBoard?.(data.board)
      spawnName = ''
      spawnHP = ''
      cancelPlayTool()
      selectedEntityId = data.entity.id
      scene?.setSelectedEntity(data.entity.id)
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  async function deleteSelectedEntity(keepAsBlock: boolean) {
    if (!selectedEntity || entityBusy) return
    const id = selectedEntity.id
    entityBusy = true
    error = ''
    try {
      const res = await request(
        `/mesa-3d/entidades/${encodeURIComponent(id)}${keepAsBlock ? '?manterBloco=1' : ''}`,
        { method: 'DELETE' },
        marker,
      )
      const nextBoard: Board3D = await res.json()
      selectedEntityId = null
      scene?.setSelectedEntity(null)
      cancelPlayTool()
      applyServerBoard?.(nextBoard)
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  async function toggleGlobalMovementLock() {
    if (!isMaster || entityBusy) return
    entityBusy = true
    error = ''
    try {
      const res = await sendJSON('/mesa-3d/movimento', { blocked: !movementBlocked }, 'POST', marker)
      const nextBoard: Board3D = await res.json()
      applyServerBoard?.(nextBoard)
    } catch (cause) {
      error = errorText(cause)
    } finally {
      entityBusy = false
    }
  }

  function rotateSelectedEntity90() {
    if (!selectedEntity) return
    const current = selectedEntity.rotation ?? { x: 0, y: 0, z: 0 }
    void saveEntityPatch(selectedEntity.id, {
      rotation: { x: current.x, y: (current.y + 2) % 8, z: current.z },
    })
  }

  function startSpawnPlacement(event: SubmitEvent) {
    event.preventDefault()
    activatePlayTool('spawn', { modelId: spawnModelId })
  }

  onMount(() => {
    const lifecycle = new AbortController()
    const { signal } = lifecycle
    const activeMarker = marker
    let confirmedCells: Board3DBlock[] = []
    let confirmedEntities: Board3DEntity[] = []
    const pendingEdits: Board3DEdit[] = []
    const undoStack: HistoryEntry[] = []
    const redoStack: HistoryEntry[] = []
    let inFlight = false
    let boardRevision = 0
    let serverRevision = 0

    function syncHistoryFlags() {
      canUndo = undoStack.length > 0
      canRedo = redoStack.length > 0
    }

    function currentOptimisticCells() {
      let cells = confirmedCells
      for (const edit of pendingEdits) cells = applyBoard3DEdit(cells, edit)
      return cells
    }

    function renderOptimistic() {
      scene?.setBoardState(currentOptimisticCells(), confirmedEntities)
    }

    applyServerBoard = (nextBoard: Board3D) => {
      if (signal.aborted) return
      serverRevision = nextBoard.revision ?? serverRevision
      confirmedCells = nextBoard.cells
      confirmedEntities = nextBoard.entities ?? []
      entities = confirmedEntities
      movementBlocked = Boolean(nextBoard.playerMovementBlocked)
      if (selectedEntityId && !confirmedEntities.some(e => e.id === selectedEntityId)) {
        selectedEntityId = null
        scene?.setSelectedEntity(null)
      }
      renderOptimistic()
    }

    function inverseFor(cells: Board3DBlock[], edit: Board3DEdit): HistoryEntry | undefined {
      if (edit.action === 'batch') {
        const beforeMap = new Map(cells.map(cell => [board3DCellKey(cell), cell]))
        const seen = new Set<string>()
        const restoreItems: Board3DBatchItem[] = []
        for (const item of edit.items) {
          const key = board3DCellKey(item)
          if (seen.has(key)) continue
          seen.add(key)
          const existing = beforeMap.get(key)
          if (existing) {
            restoreItems.push({
              x: existing.x,
              y: existing.y,
              z: existing.z,
              modelId: existing.modelId,
              rotation: existing.rotation,
              color: existing.color,
            })
          } else {
            restoreItems.push({ x: item.x, y: item.y, z: item.z, remove: true })
          }
        }
        if (!restoreItems.length) return
        return { undo: { action: 'batch', items: restoreItems }, redo: edit }
      }
      if (edit.action === 'add') {
        const dest = { x: edit.origin.x + edit.face.x, y: edit.origin.y + edit.face.y, z: edit.origin.z + edit.face.z }
        const redo: Board3DEdit = {
          action: 'place',
          origin: dest,
          modelId: edit.modelId,
          rotation: edit.rotation,
          color: edit.color,
        }
        return { undo: { action: 'remove', origin: dest }, redo }
      }
      if (edit.action === 'place') {
        return { undo: { action: 'remove', origin: edit.origin }, redo: edit }
      }
      if (edit.action === 'remove') {
        const existing = cells.find(cell => board3DCellKey(cell) === board3DCellKey(edit.origin))
        if (!existing) return
        const restore: Board3DEdit = {
          action: 'place',
          origin: { x: existing.x, y: existing.y, z: existing.z },
          modelId: existing.modelId,
          rotation: existing.rotation,
          color: existing.color,
        }
        return { undo: restore, redo: edit }
      }
      if (edit.action === 'rotate') {
        const existing = cells.find(cell => board3DCellKey(cell) === board3DCellKey(edit.origin))
        if (!existing?.modelId) return
        const before = existing.rotation ? { ...existing.rotation } : { x: 0, y: 0, z: 0 }
        return { undo: { action: 'rotate', origin: edit.origin, rotation: before }, redo: edit }
      }
    }

    replaceBoard = (nextBoard: Board3D) => {
      if (signal.aborted) return
      boardRevision++
      pendingEdits.length = 0
      undoStack.length = 0
      redoStack.length = 0
      syncHistoryFlags()
      error = ''
      applyServerBoard?.(nextBoard)
    }

    async function flushEdits() {
      if (inFlight || signal.aborted) return
      inFlight = true
      saving = true
      try {
        while (pendingEdits.length && !signal.aborted) {
          const current = pendingEdits[0]
          const revision = boardRevision
          error = ''
          try {
            const response = await sendJSON('/mesa-3d', current, 'POST', activeMarker)
            const nextBoard: Board3D = await response.json()
            if (signal.aborted || revision !== boardRevision) return
            pendingEdits.shift()
            applyServerBoard?.(nextBoard)
          } catch (cause) {
            if (signal.aborted || revision !== boardRevision) return
            pendingEdits.shift()
            error = errorText(cause)
            renderOptimistic()
          }
        }
      } finally {
        inFlight = false
        if (!signal.aborted) saving = false
      }
    }

    async function createEntityFromPlacement(edit: Extract<Board3DEdit, { action: 'add' | 'place' }>) {
      const origin = edit.action === 'add'
        ? { x: edit.origin.x + edit.face.x, y: edit.origin.y + edit.face.y, z: edit.origin.z + edit.face.z }
        : edit.origin
      const modelName = catalogModels.find(m => m.id === edit.modelId)?.name ?? 'Criatura'
      saving = true
      error = ''
      try {
        const res = await sendJSON('/mesa-3d/entidades', {
          name: modelName,
          kind: 'criatura',
          modelId: edit.modelId,
          origin,
          rotation: edit.rotation,
          color: edit.color,
        }, 'POST', activeMarker)
        const data: { board: Board3D; entity: Board3DEntity } = await res.json()
        applyServerBoard?.(data.board)
      } catch (cause) {
        error = errorText(cause)
      } finally {
        saving = false
      }
    }

    function enqueueEdit(edit: Board3DEdit, recordHistory = true) {
      if (signal.aborted || !isMaster) return
      // Modelos da categoria Criaturas/Personagens nascem automaticamente como Entidades clicáveis.
      if ((edit.action === 'add' || edit.action === 'place') && edit.modelId && isEntityCategoryModel(edit.modelId)) {
        void createEntityFromPlacement(edit)
        return
      }
      if (recordHistory) {
        const entry = inverseFor(currentOptimisticCells(), edit)
        if (entry) {
          undoStack.push(entry)
          if (undoStack.length > maxHistory) undoStack.shift()
          redoStack.length = 0
          syncHistoryFlags()
        }
      }
      const tailIndex = pendingEdits.length - 1
      const minCoalesceIndex = inFlight ? 1 : 0
      if (edit.action === 'rotate' && tailIndex >= minCoalesceIndex) {
        const tail = pendingEdits[tailIndex]
        if (tail.action === 'rotate' && sameBoard3DCell(tail.origin, edit.origin)) {
          pendingEdits[tailIndex] = edit
          renderOptimistic()
          return
        }
      }
      pendingEdits.push(edit)
      renderOptimistic()
      void flushEdits()
    }

    undoAction = () => {
      const entry = undoStack.pop()
      if (!entry) return
      redoStack.push(entry)
      syncHistoryFlags()
      enqueueEdit(entry.undo, false)
    }

    redoAction = () => {
      const entry = redoStack.pop()
      if (!entry) return
      undoStack.push(entry)
      syncHistoryFlags()
      enqueueEdit(entry.redo, false)
    }

    window.addEventListener('keydown', (event) => {
      if (blocked) return
      if (inventoryOpen && event.code === 'Escape') {
        event.preventDefault()
        closeInventory(false)
        return
      }
      if (!isMaster || effectiveMode !== 'create' || inventoryOpen || !(event.ctrlKey || event.metaKey) || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      if (event.code === 'KeyZ' && !event.shiftKey) {
        event.preventDefault()
        undoAction?.()
      } else if (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey)) {
        event.preventDefault()
        redoAction?.()
      }
    }, { signal })

    async function pollLiveBoard() {
      if (signal.aborted || document.hidden || inFlight || pendingEdits.length || entityBusy) return
      try {
        const res = await fetch(`/api/mesa-3d?revision=${serverRevision}`, {
          credentials: 'same-origin',
          signal,
        })
        if (res.status === 304 || !res.ok || signal.aborted) return
        const nextBoard: Board3D = await res.json()
        if (!signal.aborted && !pendingEdits.length) {
          applyServerBoard?.(nextBoard)
        }
      } catch {
        // Falhas transitórias de rede serão tentadas novamente no próximo ciclo.
      }
    }

    const syncTimer = window.setInterval(() => {
      void pollLiveBoard()
    }, 1000)

    async function setup() {
      let board: Board3D
      try {
        const [boardRes, libRes] = await Promise.all([
          request('/mesa-3d', { signal }, activeMarker),
          request('/mesa-3d/biblioteca', { signal }, activeMarker).catch(() => null),
        ])
        board = await boardRes.json()
        if (libRes) {
          const lib: { models: Board3DLibraryModel[] } = await libRes.json()
          syncCatalog(lib.models)
        }
      } catch (cause) {
        if (!signal.aborted) error = errorText(cause)
        return
      }
      serverRevision = board.revision ?? 0
      confirmedCells = board.cells
      confirmedEntities = board.entities ?? []
      entities = confirmedEntities
      movementBlocked = Boolean(board.playerMovementBlocked)

      try {
        const { createBoard3DScene } = await import('./board3d-scene')
        if (!signal.aborted) {
          scene = createBoard3DScene(viewport, board, activeMarker, {
            initialMode: effectiveMode,
            canNavigate: () => !blocked && !inventoryOpen,
            canEdit: () => isMaster && effectiveMode === 'create' && !signal.aborted && !blocked && !inventoryOpen,
            onEdit: (edit) => enqueueEdit(edit, true),
            onError: (message) => { error = message },
            onState: (next) => { editor = next },
            onGraphicsStatus: (message) => { graphicsStatus = message },
            onPickBlock: handlePickBlock,
            onWheelSlot: (delta) => {
              activeSlot = (activeSlot + delta + hotbar.length) % hotbar.length
            },
            onSelectSlot: (index) => {
              if (index >= 0 && index < hotbar.length) activeSlot = index
            },
            onToggleInventory: toggleInventory,
            onSelectEntity: selectEntity,
            onMoveEntity: moveEntityTo,
            onPromoteBlock: promoteBlock,
            onSpawnEntity: spawnEntityAt,
            onCancelPlayTool: () => {
              playTool = 'select'
              spawnBarOpen = false
            },
          })
          if (catalogModels.length) {
            scene.setCatalog(new Map(catalogModels.map(m => [m.id, { size: m.size, pixelArt: m.pixelArt, version: m.version }])))
          }
          scene.setSelectedItem(currentItem.modelId, currentItem.color)
        }
      } catch {
        if (!signal.aborted) error = 'Não foi possível abrir a Mesa 3D. Verifique se o navegador oferece WebGL 2.'
      }
    }
    void setup()
    return () => {
      window.clearInterval(syncTimer)
      applyServerBoard = undefined
      replaceBoard = undefined
      undoAction = undefined
      redoAction = undefined
      lifecycle.abort()
      scene?.dispose()
    }
  })

  $effect(() => {
    scene?.setMode(effectiveMode)
    if (effectiveMode === 'create') {
      selectedEntityId = null
      clickedScenery = null
      playTool = 'select'
      spawnBarOpen = false
      entitiesMenuOpen = false
      scene?.setSelectedEntity(null)
    } else {
      inventoryOpen = false
    }
  })

  $effect(() => {
    if (blocked) {
      inventoryOpen = false
      scene?.pause()
    }
  })

  $effect(() => {
    scene?.setSelectedItem(currentItem.modelId, currentItem.color)
  })

  $effect(() => {
    if (theme && accent && system) scene?.refreshColors()
  })
</script>

<section class="editor" aria-label="Mesa 3D">
  <div class="viewport" bind:this={viewport}></div>

  {#if scene && effectiveMode === 'create' && editor.pointerLocked && !inventoryOpen}
    <div class="crosshair" class:selection-aim={editor.selectionMode} aria-hidden="true"></div>
  {/if}

  <!-- HUD do Modo Criação (Mestre) -->
  {#if scene && isMaster && effectiveMode === 'create' && !inventoryOpen}
    {#if editor.selectionMode}
      <div class="selection-bar" role="region" aria-label="Seleção de área">
        {#if editor.selection}
          {@const overLimit = editor.selection.count > maxBoard3DBatchItems}
          <span class="sel-meta" class:over={overLimit}>
            {editor.selection.size.x} × {editor.selection.size.y} × {editor.selection.size.z} · {editor.selection.count} blocos
          </span>
          <div class="sel-actions">
            <button type="button" class="secondary" title="Reduzir altura em 1 bloco" onclick={() => scene?.adjustSelectionHeight(-1)}>-Y</button>
            <button type="button" class="secondary" title="Aumentar altura em 1 bloco" onclick={() => scene?.adjustSelectionHeight(1)}>+Y</button>
            <button type="button" disabled={overLimit} onclick={() => scene?.runSelectionAction('fill')}>Preencher</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('walls')}>Paredes</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('paint')}>Pintar cor</button>
            <button type="button" class="secondary" disabled={overLimit} onclick={() => scene?.runSelectionAction('clear')}>Apagar</button>
            <button type="button" class="secondary" onclick={() => scene?.clearSelection()}>Limpar</button>
          </div>
        {:else}
          <span class="sel-meta">Seleção de área: clique no cenário e marque o 1º e o 2º canto</span>
          <button type="button" class="secondary" onclick={() => scene?.setSelectionMode(false)}>Sair</button>
        {/if}
      </div>
    {:else if !editor.pointerLocked && !blocked}
      <button type="button" class="play-pill" onclick={() => scene?.requestLock()}>
        Clique no cenário para construir · <kbd>E</kbd> inventário
      </button>
    {/if}

    <div class="hud-bottom">
      <div class="active-readout">
        <span class="active-label">{currentItem.label}</span>
        {#if rotationBadge}<span class="meta-chip">{rotationBadge}</span>{/if}
        {#if editor.sprinting}<span class="meta-chip accent">Correndo</span>{/if}
      </div>

      <div class="dock" role="toolbar" aria-label="Barra rápida da Mesa 3D">
        <div class="hotbar" role="group" aria-label="Espaços 1 a 9">
          {#each hotbar as slot, index (index)}
            <button
              type="button"
              class="slot"
              class:active={index === activeSlot}
              aria-pressed={index === activeSlot}
              title={`${index + 1}: ${slot.label}`}
              onclick={() => { activeSlot = index }}
            >
              <span class="slot-key">{index + 1}</span>
              {#if isCustomModel(slot.modelId)}
                <span class="voxel-glyph model-badge">3D</span>
              {:else}
                <span
                  class="voxel-glyph"
                  style:--tile={slot.color}
                  data-shape={slot.modelId || 'cubo'}
                ></span>
              {/if}
            </button>
          {/each}
        </div>

        <span class="divider" aria-hidden="true"></span>

        <div class="dock-tools">
          <button
            type="button"
            class="secondary"
            title="Abrir inventário de blocos, formas, modelos IA e Mapa JSON (E)"
            onclick={toggleInventory}
          >
            <span>Inventário</span>
            <kbd>E</kbd>
          </button>
          <button
            type="button"
            class="secondary"
            aria-pressed={editor.selectionMode}
            title="Selecionar área multi-bloco para preencher, levantar paredes ou apagar (B)"
            onclick={() => scene?.setSelectionMode(!editor.selectionMode)}
          >
            <span>Área</span>
            <kbd>B</kbd>
          </button>
          <button
            type="button"
            class="secondary icon"
            disabled={!canUndo}
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
            onclick={() => undoAction?.()}
          >↶</button>
          <button
            type="button"
            class="secondary icon"
            disabled={!canRedo}
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
            onclick={() => redoAction?.()}
          >↷</button>
        </div>
      </div>

      <p class="hint">{createHint}</p>
    </div>
  {/if}

  <!-- HUD do Modo Jogo (Mestre em sessão OU Jogador) -->
  {#if scene && effectiveMode === 'play'}
    {#if playTool === 'move' && selectedEntity}
      <div class="selection-bar" role="status">
        <span class="sel-meta" class:over={editor.movePreview && !editor.movePreview.valid}>
          Movendo <strong>{selectedEntity.name}</strong>
          {#if editor.movePreview}
            · {editor.movePreview.valid ? `${editor.movePreview.distance} blocos` : 'Posição bloqueada'}
          {/if}
          · <kbd>R</kbd> girar · <kbd>Esc</kbd> cancelar
        </span>
        <button type="button" class="secondary mini-btn" onclick={cancelPlayTool}>Cancelar</button>
      </div>
    {:else if playTool === 'spawn'}
      <div class="selection-bar" role="status">
        <span class="sel-meta">Clique no cenário para posicionar <strong>{spawnName.trim() || 'Nova entidade'}</strong> · <kbd>R</kbd> girar · <kbd>Esc</kbd> cancelar</span>
        <button type="button" class="secondary mini-btn" onclick={cancelPlayTool}>Cancelar</button>
      </div>
    {:else if playTool === 'promote'}
      <div class="selection-bar" role="status">
        <span class="sel-meta">Clique em qualquer modelo do cenário (ponte, estante, criatura…) para transformá-lo em Entidade</span>
        <button type="button" class="secondary mini-btn" onclick={cancelPlayTool}>Concluir</button>
      </div>
    {:else if isMaster && clickedScenery}
      <div class="selection-bar" role="region" aria-label="Bloco de cenário selecionado">
        <span class="sel-meta">
          Cenário em ({clickedScenery.x}, {clickedScenery.y}, {clickedScenery.z})
          {#if clickedScenery.modelId}· {catalogModels.find(m => m.id === clickedScenery?.modelId)?.name ?? clickedScenery.modelId}{/if}
        </span>
        <button type="button" class="mini-btn" disabled={entityBusy} onclick={() => clickedScenery && promoteBlock(clickedScenery)}>
          Promover a Entidade
        </button>
        <button type="button" class="secondary mini-btn" onclick={() => { clickedScenery = null }}>×</button>
      </div>
    {/if}

    {#if selectedEntity}
      <Board3DEntityModal
        entity={selectedEntity}
        {isMaster}
        {playerRef}
        {players}
        {sheets}
        busy={entityBusy}
        moving={playTool === 'move'}
        onClose={() => selectEntity(null)}
        onSave={(patch) => saveEntityPatch(selectedEntity.id, patch)}
        onStartMove={() => {
          if (playTool === 'move') cancelPlayTool()
          else activatePlayTool('move', { entityId: selectedEntity.id })
        }}
        onRotate={rotateSelectedEntity90}
        onDemote={() => deleteSelectedEntity(true)}
        onDelete={() => deleteSelectedEntity(false)}
        onOpenSheet={(sheetId) => onOpenSheet?.(sheetId)}
        onSendItem={(target) => onOpenItems?.(target)}
      />
    {/if}

    {#if isMaster && spawnBarOpen}
      <form class="spawn-popover" onsubmit={startSpawnPlacement}>
        <div class="spawn-head">
          <strong>Nova Entidade na Mesa</strong>
          <button type="button" class="secondary mini-btn" onclick={() => { spawnBarOpen = false }}>×</button>
        </div>
        <div class="spawn-grid">
          <label>
            Nome
            <input bind:value={spawnName} placeholder="Ex.: Sacerdote, Cervo, Ponte…" maxlength="120" />
          </label>
          <label>
            Tipo
            <select bind:value={spawnKind}>
              <option value="criatura">Criatura / NPC</option>
              <option value="jogador">Jogador</option>
              <option value="objeto">Objeto (com PV / pista)</option>
            </select>
          </label>
          <label>
            Modelo 3D
            <select bind:value={spawnModelId}>
              <option value="">Cubo colorido</option>
              {#each catalogModels as m (m.id)}
                <option value={m.id}>{m.name}</option>
              {/each}
            </select>
          </label>
          <label>
            Dono (opcional)
            <select bind:value={spawnOwner}>
              <option value="">Só o Mestre</option>
              <option value="*">Qualquer jogador</option>
              {#each players as p (p.reference)}
                <option value={p.reference}>{p.name} ({p.reference})</option>
              {/each}
            </select>
          </label>
          <label>
            PV inicial (opcional)
            <input type="number" min="1" max="99999" bind:value={spawnHP} placeholder="Ex.: 20" />
          </label>
        </div>
        <button type="submit">Escolher posição no mapa</button>
      </form>
    {/if}

    {#if isMaster && entitiesMenuOpen}
      <aside class="entities-popover" aria-label="Entidades na cena">
        <div class="spawn-head">
          <strong>Entidades na cena ({entities.length})</strong>
          <button type="button" class="secondary mini-btn" onclick={() => { entitiesMenuOpen = false }}>×</button>
        </div>
        {#if !entities.length}
          <p class="muted empty-pop">Nenhuma entidade ainda. Use "+ Entidade" ou "Promover cenário".</p>
        {:else}
          <div class="entities-list">
            {#each entities as item (item.id)}
              <button
                type="button"
                class="secondary entity-list-row"
                class:active-row={item.id === selectedEntityId}
                onclick={() => {
                  selectEntity(item)
                  scene?.focusEntity(item)
                  entitiesMenuOpen = false
                }}
              >
                <span class="dot-kind" data-kind={item.hidden ? 'hidden' : item.kind}></span>
                <span class="entity-row-name">{item.name}</span>
                {#if item.maxHp !== undefined}
                  <span class="meta-chip">{item.hp ?? 0}/{item.maxHp} PV</span>
                {/if}
                {#if item.hidden}<span class="meta-chip">Oculto</span>{/if}
              </button>
            {/each}
          </div>
        {/if}
      </aside>
    {/if}

    <div class="hud-bottom">
      {#if isMaster}
        <div class="dock play-dock" role="toolbar" aria-label="Controles do Modo Mestre">
          <button
            type="button"
            aria-pressed={spawnBarOpen || playTool === 'spawn'}
            onclick={() => {
              spawnBarOpen = !spawnBarOpen
              if (spawnBarOpen) { entitiesMenuOpen = false; cancelPlayTool(); spawnBarOpen = true }
            }}
          >+ Entidade</button>
          <button
            type="button"
            class="secondary"
            aria-pressed={playTool === 'promote'}
            onclick={() => {
              if (playTool === 'promote') cancelPlayTool()
              else activatePlayTool('promote')
            }}
          >Promover cenário</button>
          <button
            type="button"
            class="secondary"
            aria-pressed={movementBlocked}
            disabled={entityBusy}
            onclick={toggleGlobalMovementLock}
          >{movementBlocked ? 'Movimento travado' : 'Jogadores livres'}</button>
          <button
            type="button"
            class="secondary"
            aria-pressed={entitiesMenuOpen}
            onclick={() => {
              entitiesMenuOpen = !entitiesMenuOpen
              if (entitiesMenuOpen) spawnBarOpen = false
            }}
          >Entidades ({entities.length})</button>
        </div>
      {:else if ownEntities.length}
        <div class="dock play-dock" role="toolbar" aria-label="Meus personagens na cena">
          {#each ownEntities as mine (mine.id)}
            <button
              type="button"
              class="secondary"
              aria-pressed={mine.id === selectedEntityId}
              onclick={() => {
                selectEntity(mine)
                scene?.focusEntity(mine)
              }}
            >
              <span class="dot-kind" data-kind="jogador"></span>
              <span>{mine.name}</span>
              {#if mine.maxHp !== undefined}<span class="meta-chip">{mine.hp ?? 0}/{mine.maxHp} PV</span>{/if}
            </button>
          {/each}
        </div>
      {/if}
      <p class="hint">{playHint}</p>
    </div>
  {/if}

  {#if isMaster}
    <Board3DInventory
      {marker}
      open={inventoryOpen}
      {saving}
      {hotbar}
      {activeSlot}
      {catalogModels}
      onSelectSlot={(index) => { activeSlot = index }}
      onAssignSlot={(index, slot) => {
        const next = hotbar.slice()
        next[index] = slot
        hotbar = next
      }}
      onCatalog={syncCatalog}
      onAppliedMap={(board) => replaceBoard?.(board)}
      onClose={closeInventory}
    />
  {/if}

  {#if graphicsStatus || error}<p class="banner notice" role="alert">{graphicsStatus || error}</p>{/if}
  {#if saving || (!scene && !error)}
    <p class="banner notice status-pill" role="status">{saving ? 'Salvando…' : 'Carregando cenário 3D…'}</p>
  {/if}
</section>

<style>
  .editor { position: relative; width: 100%; height: 100%; overflow: hidden; }
  .viewport {
    position: absolute;
    inset: 0;
    background: var(--board3d-background);
  }
  .crosshair {
    position: absolute;
    inset: 50% auto auto 50%;
    width: 18px;
    height: 18px;
    transform: translate(-50%, -50%);
    pointer-events: none;
    z-index: 3;
  }
  .crosshair::before,
  .crosshair::after {
    content: '';
    position: absolute;
    background: #ffffff;
    box-shadow: 0 0 2px rgba(0, 0, 0, .85);
  }
  .crosshair::before { inset: 8px 0; height: 2px; }
  .crosshair::after { inset: 0 8px; width: 2px; }
  .crosshair.selection-aim::before,
  .crosshair.selection-aim::after { background: var(--accent); }

  .play-pill,
  .selection-bar {
    position: absolute;
    inset: 3.9rem auto auto 50%;
    transform: translateX(-50%);
    z-index: 4;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .4rem;
    max-width: calc(100% - 1.5rem);
    padding: .4rem .8rem;
    background: var(--hud-bg);
    color: var(--text);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    box-shadow: var(--shadow-lifted);
    font-size: .8rem;
    font-weight: 600;
  }
  .selection-bar {
    border-radius: var(--radius-md);
    padding: .45rem .65rem;
  }
  .sel-meta {
    font-size: .78rem;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .sel-meta.over { color: var(--danger); }
  .sel-actions { display: flex; flex-wrap: wrap; gap: .28rem; align-items: center; }
  .sel-actions button, .mini-btn {
    min-height: 1.8rem;
    padding: .2rem .55rem;
    font-size: .76rem;
  }

  .hud-bottom {
    position: absolute;
    inset: auto 50% .65rem auto;
    transform: translateX(50%);
    z-index: 4;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: .28rem;
    max-width: calc(100% - 1.2rem);
    pointer-events: none;
  }
  .active-readout {
    display: flex;
    align-items: center;
    gap: .35rem;
    padding: .16rem .6rem;
    background: var(--hud-bg);
    backdrop-filter: blur(10px);
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    font-size: .76rem;
    font-weight: 650;
    color: var(--text);
  }
  .meta-chip {
    font-size: .68rem;
    padding: .04rem .38rem;
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-weight: 600;
  }
  .meta-chip.accent { background: var(--accent-soft); color: var(--accent); }
  .dock {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .35rem;
    padding: .34rem .45rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: .8rem;
    box-shadow: var(--shadow-lifted);
    pointer-events: auto;
  }
  .play-dock button {
    display: inline-flex;
    align-items: center;
    gap: .35rem;
    min-height: 2.1rem;
    padding: .25rem .68rem;
    font-size: .8rem;
  }
  .play-dock button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .hotbar { display: flex; align-items: center; gap: .25rem; }
  .slot {
    position: relative;
    width: 2.65rem;
    height: 2.65rem;
    min-height: 0;
    padding: 0;
    display: grid;
    place-items: center;
    border-radius: .48rem;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
    transition: transform .1s ease, border-color .1s ease;
  }
  .slot:hover { border-color: var(--line-strong); }
  .slot.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
    transform: translateY(-2px);
  }
  .slot-key {
    position: absolute;
    inset: .12rem auto auto .22rem;
    font-size: .62rem;
    font-weight: 750;
    color: var(--muted);
    line-height: 1;
  }
  .voxel-glyph {
    width: 1.45rem;
    height: 1.45rem;
    border-radius: .24rem;
    background: var(--tile);
    border: 1px solid rgba(0, 0, 0, .24);
    box-shadow: inset 2px 2px 0 rgba(255, 255, 255, .28), inset -2px -2px 0 rgba(0, 0, 0, .2);
  }
  .voxel-glyph[data-shape='laje'] { background: linear-gradient(to bottom, transparent 48%, var(--tile) 48%); box-shadow: none; }
  .voxel-glyph[data-shape='escada'] { background: linear-gradient(to top right, var(--tile) 55%, transparent 56%); box-shadow: none; }
  .voxel-glyph[data-shape='parede'] { background: linear-gradient(to right, transparent 28%, var(--tile) 28%, var(--tile) 72%, transparent 72%); box-shadow: none; }
  .voxel-glyph[data-shape='parede-lateral'] { background: linear-gradient(to right, transparent 55%, var(--tile) 55%); box-shadow: none; }
  .voxel-glyph[data-shape='vazado'] { background: radial-gradient(circle, transparent 36%, var(--tile) 38%); box-shadow: none; }
  .model-badge {
    background: var(--accent);
    color: #fff;
    display: grid;
    place-items: center;
    font-size: .64rem;
    font-weight: 800;
    box-shadow: none;
  }
  .divider { width: 1px; height: 1.65rem; background: var(--line); margin-inline: .08rem; }
  .dock-tools { display: flex; align-items: center; gap: .26rem; }
  .dock-tools button {
    display: inline-flex;
    align-items: center;
    gap: .3rem;
    min-height: 2.15rem;
    padding: .25rem .55rem;
    font-size: .78rem;
    white-space: nowrap;
  }
  .dock-tools button.icon { min-width: 2.15rem; padding-inline: .35rem; justify-content: center; font-size: .95rem; }
  .dock-tools button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  kbd {
    font-family: inherit;
    font-size: .67rem;
    font-weight: 700;
    padding: .05rem .3rem;
    border-radius: .28rem;
    background: color-mix(in srgb, var(--text) 10%, transparent);
    color: var(--muted);
  }
  .hint {
    margin: 0;
    padding: .16rem .62rem;
    border-radius: 999px;
    background: var(--hud-bg);
    backdrop-filter: blur(10px);
    font-size: .71rem;
    color: var(--muted);
    text-align: center;
  }

  .spawn-popover, .entities-popover {
    position: absolute;
    inset: auto auto 5.2rem 50%;
    transform: translateX(-50%);
    z-index: 6;
    width: min(30rem, calc(100vw - 1.6rem));
    max-height: 55dvh;
    overflow: auto;
    display: grid;
    gap: .55rem;
    padding: .75rem .85rem;
    background: var(--surface-elevated);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
  }
  .spawn-head { display: flex; justify-content: space-between; align-items: center; gap: .4rem; font-size: .88rem; }
  .spawn-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: .45rem; }
  .spawn-grid label { display: grid; gap: .2rem; font-size: .74rem; color: var(--muted); font-weight: 600; }
  .empty-pop { margin: 0; font-size: .82rem; }
  .entities-list { display: grid; gap: .3rem; }
  .entity-list-row {
    display: flex;
    align-items: center;
    gap: .45rem;
    justify-content: flex-start;
    padding: .42rem .55rem;
    min-height: 2.15rem;
    font-size: .82rem;
  }
  .entity-list-row.active-row { border-color: var(--accent); background: var(--accent-soft); }
  .entity-row-name { flex: 1 1 auto; text-align: start; font-weight: 600; }
  .dot-kind { width: .55rem; height: .55rem; border-radius: 50%; flex: none; background: #06b6d4; }
  .dot-kind[data-kind='jogador'] { background: #22c55e; }
  .dot-kind[data-kind='criatura'] { background: #f59e0b; }
  .dot-kind[data-kind='hidden'] { background: #a855f7; }

  .notice {
    position: absolute;
    inset: 6.8rem auto auto 50%;
    transform: translateX(-50%);
    z-index: 5;
    margin: 0;
    padding: .42rem .75rem;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    box-shadow: var(--shadow-lifted);
  }
  .status-pill { inset: 3.9rem .75rem auto auto; transform: none; }
  @media (max-width: 760px) {
    .hint { display: none; }
    .slot { width: 2.2rem; height: 2.2rem; }
  }
</style>
