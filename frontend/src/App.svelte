<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { ApiError, errorText, sendJSON, request, sessionHeader } from './api'
  import Board3D from './Board3D.svelte'
  import Call from './Call.svelte'
  import Dice from './Dice.svelte'
  import DiceTray from './DiceTray.svelte'
  import ItemsPanel from './ItemsPanel.svelte'
  import Settings from './RPGSettings.svelte'
  import Sheets from './Sheets.svelte'
  import { rollDuration, rollExpression, rollResult } from './roll'
  import { isMuted, playClick, setMuted, unlockAudio } from './sfx'
  import { imageURL } from './types'
  import type {
    DiceGroup, Handout, ItemsState, Role, Roll, RPGSettings, SheetLibrary, Snapshot,
    TablePlayer, TableView,
  } from './types'
  import type { Board3DMode } from './board3d-scene'

  type Panel = 'dice' | 'sheets' | 'items' | 'call' | 'settings'

  const themeKey = 'mesa-rpg-tema'
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')

  function initialPanelFromPath(path: string): Panel | null {
    if (path === '/dados' || path === '/dados/privados') return 'dice'
    if (path === '/chamada') return 'call'
    if (path === '/ficha') return 'sheets'
    if (path === '/configuracoes') return 'settings'
    return null
  }

  let activePanel = $state<Panel | null>(initialPanelFromPath(window.location.pathname))
  let diceScope = $state<'public' | 'private'>(window.location.pathname === '/dados/privados' ? 'private' : 'public')
  let rpg = $state.raw<RPGSettings>()
  let faceTable = $state.raw<string[]>([])
  let assimilation = $state(false)
  let preparedDice = $state.raw<DiceGroup[]>([])
  let preparedNonce = $state(0)
  let ownRoll = $state.raw<Roll>()
  let liveToastRoll = $state.raw<Roll>()
  let callActive = $state(false)
  let callCount = $state(0)
  let muted = $state(isMuted())

  let role = $state<Role>()
  let sessionName = $state('')
  let playerRef = $state('')
  let table = $state('')
  let boardMode = $state<Board3DMode>('create')
  let tablePlayers = $state.raw<TablePlayer[]>([])
  let sheetSummaries = $state.raw<{ id: string; name: string; owner?: string }[]>([])
  let requestedSheetId = $state<string | null>(null)
  let itemsTargetRef = $state('')
  let itemsState = $state.raw<ItemsState>({ items: [], handouts: [], unreadCount: 0 })
  let dismissedHandouts = $state<string[]>([])
  let snapshot = $state.raw<Snapshot>()
  let publicQueue = $state.raw<Roll[]>([])
  let privateQueue = $state.raw<Roll[]>([])
  let publicHistory = $state.raw<Roll[]>([])
  let privateHistory = $state.raw<Roll[]>([])
  let maxDice = $state(0)
  let accessCode = $state('')
  let loginName = $state('')
  let newName = $state('')
  let menuOpen = $state(false)
  let renameOpen = $state(false)
  let menuSummary = $state<HTMLElement>()
  let renameInput = $state<HTMLInputElement>()
  let theme = $state<'light' | 'dark'>(systemTheme.matches ? 'dark' : 'light')
  let busy = $state(false)
  let connecting = $state(true)
  let syncError = $state('')
  let actionError = $state('')
  let cursor = 0
  let privateCursor = 0
  let initialized = false
  let sessionMarker = $state<string | null>(null)
  let generation = 0
  let pollEnabled = true
  let pollInFlight: Promise<void> | undefined
  let liveToastTimer: number | undefined

  const isMaster = $derived(role === 'mestre')
  const activeSystem = $derived(rpg?.system ?? 'generico')
  const accent = $derived(rpg?.colors[rpg.system] ?? 'blue')
  const canOpenSheets = $derived(Boolean(role))
  const activePlayerHandout = $derived<Handout | null>(
    !isMaster
      ? (itemsState.handouts.find(h => h.active && !dismissedHandouts.includes(h.id)) ?? null)
      : null,
  )
  const boardBlocked = $derived(Boolean(activePanel || menuOpen || activePlayerHandout))

  $effect(() => {
    document.documentElement.dataset.accent = accent
  })

  onMount(() => {
    try {
      applyTheme(localStorage.getItem(themeKey))
    } catch {
      // O tema do sistema continua aplicado se o navegador bloquear o storage.
    }
    const followSystem = () => {
      if (!document.documentElement.dataset.theme) applyTheme(null)
    }
    systemTheme.addEventListener('change', followSystem)
    void synchronize()
    const timer = window.setInterval(synchronize, 750)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(liveToastTimer)
      systemTheme.removeEventListener('change', followSystem)
      pollEnabled = false
      generation++
    }
  })

  function applyTheme(preference: string | null) {
    if (preference === 'light' || preference === 'dark') {
      document.documentElement.dataset.theme = preference
      theme = preference
    } else {
      delete document.documentElement.dataset.theme
      theme = systemTheme.matches ? 'dark' : 'light'
    }
  }

  function chooseTheme(event: Event) {
    const preference = (event.currentTarget as HTMLSelectElement).value
    applyTheme(preference)
    try {
      localStorage.setItem(themeKey, preference)
    } catch {
      // O tema ainda vale nesta janela.
    }
  }

  function syncTheme(event: StorageEvent) {
    if (event.storageArea === localStorage && (event.key === themeKey || event.key === null)) {
      applyTheme(event.newValue)
    }
  }

  function toggleMute() {
    muted = !muted
    setMuted(muted)
  }

  function resetSession() {
    generation++
    window.clearTimeout(liveToastTimer)
    snapshot = undefined
    cursor = 0
    privateCursor = 0
    initialized = false
    publicQueue = []
    privateQueue = []
    publicHistory = []
    privateHistory = []
    liveToastRoll = undefined
    role = undefined
    sessionName = ''
    playerRef = ''
    table = ''
    boardMode = 'create'
    tablePlayers = []
    sheetSummaries = []
    requestedSheetId = null
    itemsTargetRef = ''
    itemsState = { items: [], handouts: [], unreadCount: 0 }
    dismissedHandouts = []
    sessionMarker = null
    rpg = undefined
    faceTable = []
    assimilation = false
    preparedDice = []
    ownRoll = undefined
    callActive = false
    callCount = 0
    activePanel = null
    diceScope = 'public'
    menuOpen = false
    renameOpen = false
    syncError = ''
    actionError = ''
    accessCode = ''
    loginName = ''
    newName = ''
    connecting = false
  }

  function togglePanel(panel: Panel) {
    unlockAudio()
    playClick(false)
    menuOpen = false
    if (activePanel === panel) {
      activePanel = null
      return
    }
    if (panel === 'dice') {
      liveToastRoll = undefined
      window.clearTimeout(liveToastTimer)
      if (!isMaster) diceScope = 'public'
      if (activeSystem === 'assimilacao' && !preparedDice.length && diceScope === 'public') {
        assimilation = true
      }
    }
    activePanel = panel
  }

  function closePanel() {
    activePanel = null
  }

  function prepareTest(dice: DiceGroup[]) {
    if (rpg?.system !== 'assimilacao') return
    preparedDice = dice
    preparedNonce++
    diceScope = 'public'
    assimilation = true
    liveToastRoll = undefined
    activePanel = 'dice'
  }

  function chooseDiceMode(special: boolean) {
    if (special === assimilation) return
    preparedDice = []
    assimilation = special
  }

  function showLiveRollToast(roll: Roll) {
    liveToastRoll = roll
    window.clearTimeout(liveToastTimer)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    liveToastTimer = window.setTimeout(() => {
      if (liveToastRoll === roll) liveToastRoll = undefined
    }, (reducedMotion ? 0 : rollDuration) + 4500)
  }

  async function refreshAuxData(currentRole: Role, marker: string | null) {
    try {
      const itemsRes = await request('/itens', {}, marker)
      const nextItems: ItemsState = await itemsRes.json()
      itemsState = nextItems
      const activeIds = new Set(nextItems.handouts.filter(h => h.active).map(h => h.id))
      if (dismissedHandouts.some(id => !activeIds.has(id))) {
        dismissedHandouts = dismissedHandouts.filter(id => activeIds.has(id))
      }
      if (currentRole === 'mestre') {
        const [playersRes, sheetsRes] = await Promise.all([
          request('/jogadores', {}, marker).catch(() => null),
          request('/fichas', {}, marker).catch(() => null),
        ])
        if (playersRes) {
          const data: { players: TablePlayer[] } = await playersRes.json()
          tablePlayers = data.players
        }
        if (sheetsRes) {
          const lib: SheetLibrary = await sheetsRes.json()
          sheetSummaries = lib.sheets.map(s => ({ id: s.id, name: s.name, owner: s.owner }))
        }
      }
    } catch {
      // Erros transitórios serão atualizados no próximo ciclo de sincronização.
    }
  }

  function openSheetDirectly(sheetId?: string) {
    requestedSheetId = sheetId ?? null
    activePanel = 'sheets'
  }

  function openItemsPanel(defaultTarget?: string) {
    itemsTargetRef = defaultTarget ?? ''
    activePanel = 'items'
    if (!isMaster && itemsState.unreadCount > 0) {
      void request('/itens/lidos', { method: 'POST' }, sessionMarker)
        .then(() => role && refreshAuxData(role, sessionMarker))
        .catch(() => undefined)
    }
  }

  function dismissHandout(id: string) {
    if (!dismissedHandouts.includes(id)) dismissedHandouts = [...dismissedHandouts, id]
  }

  let auxTick = 0

  function synchronize(): Promise<void> {
    if (pollInFlight) return pollInFlight
    if (!pollEnabled) return Promise.resolve()
    const activeGeneration = generation
    const initial = !initialized
    const query = new URLSearchParams()
    query.set('after', String(initial ? 0 : cursor))
    if (snapshot) query.set('revision', String(snapshot.revision))
    if (role === 'mestre' || initial) query.set('privateAfter', String(initial ? 0 : privateCursor))
    const path = `/mesa?${query}`
    pollInFlight = (async () => {
      try {
        const response = await request(path)
        const view: TableView = await response.json()
        if (activeGeneration !== generation) return
        const marker = response.headers.get(sessionHeader)
        if (role && (role !== view.role || sessionMarker !== marker)) {
          resetSession()
          connecting = true
          return
        }
        if (!role) {
          accessCode = ''
          loginName = ''
          actionError = ''
          if (view.role !== 'mestre') {
            if (activePanel === 'settings') activePanel = null
            diceScope = 'public'
          }
          if (view.rpg.system === 'assimilacao') assimilation = true
        }
        sessionMarker = marker
        role = view.role
        sessionName = view.name
        playerRef = view.reference ?? ''
        table = view.table
        if (view.rpg.system !== 'assimilacao') {
          assimilation = false
          preparedDice = []
          ownRoll = undefined
          if (publicQueue.some(result => result.assimilation)) {
            publicQueue = publicQueue.filter(result => !result.assimilation)
          }
        }
        if (initial || auxTick % 2 === 0) {
          void refreshAuxData(view.role, marker)
        }
        auxTick++
        rpg = view.rpg
        if (faceTable.length === 0 && view.assimilationFaces) faceTable = view.assimilationFaces
        maxDice = view.maxDice
        if (view.state) snapshot = view.state
        cursor = view.cursor
        if (view.private) privateCursor = view.private.cursor
        const publicRolls = view.events.map(event => event.roll)
        const privateRolls = view.private?.rolls ?? []

        if (initial) {
          initialized = true
          publicHistory = publicRolls.reverse()
          privateHistory = privateRolls.reverse()
        } else {
          if (publicRolls.length) {
            const visibleRolls = view.rpg.system === 'assimilacao'
              ? publicRolls : publicRolls.filter(result => !result.assimilation)
            if (visibleRolls.length) {
              if (activePanel === 'dice' && diceScope === 'public') {
                publicQueue = [...publicQueue, ...visibleRolls]
              } else {
                publicHistory = [...[...visibleRolls].reverse(), ...publicHistory]
                showLiveRollToast(visibleRolls[visibleRolls.length - 1])
              }
            }
          }
          if (privateRolls.length) {
            if (activePanel === 'dice' && diceScope === 'private') {
              privateQueue = [...privateQueue, ...privateRolls]
            } else {
              privateHistory = [...[...privateRolls].reverse(), ...privateHistory]
            }
          }
        }
        syncError = ''
        connecting = false
      } catch (error) {
        if (activeGeneration !== generation) return
        if (error instanceof ApiError && error.status === 401) {
          if (role) {
            resetSession()
            actionError = 'Sua sessão terminou. Entre de novo para continuar.'
          }
          connecting = false
          syncError = ''
        } else {
          syncError = errorText(error)
        }
      } finally {
        pollInFlight = undefined
      }
    })()
    return pollInFlight
  }

  async function login(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    unlockAudio()
    busy = true
    actionError = ''
    try {
      await sendJSON('/sessao', { code: accessCode, name: loginName })
      resetSession()
      connecting = true
      await pollInFlight
      await synchronize()
    } catch (error) {
      actionError = errorText(error)
    } finally {
      busy = false
    }
  }

  function closeMenu(event?: Event) {
    event?.preventDefault()
    menuOpen = false
    renameOpen = false
    menuSummary?.focus()
  }

  async function showNameForm() {
    newName = sessionName
    renameOpen = true
    await tick()
    renameInput?.focus()
  }

  async function rename(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    busy = true
    try {
      const updated = await changeBoard(() => sessionJSON('/sessao', { name: newName }, 'PATCH'))
      if (updated) closeMenu()
    } finally {
      busy = false
    }
  }

  async function logout() {
    if (busy) return
    busy = true
    try {
      await request('/sessao', { method: 'DELETE' }, sessionMarker)
      resetSession()
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) resetSession()
      actionError = errorText(error)
    } finally {
      busy = false
    }
  }

  async function changeBoard(action: () => Promise<Response | void>): Promise<boolean> {
    const activeGeneration = generation
    actionError = ''
    try {
      await action()
      await pollInFlight
      await synchronize()
      return activeGeneration === generation
    } catch (error) {
      if (activeGeneration === generation) {
        if (error instanceof ApiError && error.status === 401) resetSession()
        actionError = errorText(error)
      }
      return false
    }
  }

  function sessionJSON(path: string, body: object, method?: 'POST' | 'PATCH') {
    return sendJSON(path, body, method, sessionMarker)
  }

  function roll(dice: DiceGroup[], isPrivate: boolean) {
    return changeBoard(() => sessionJSON(`/dados/${isPrivate ? 'privados' : 'publicos'}`, { dice }))
  }

  function rollAssimilation(dice: DiceGroup[]) {
    const activeMarker = sessionMarker
    return changeBoard(async () => {
      const response = await sessionJSON('/dados/assimilacao', { dice })
      const result: Roll = await response.json()
      if (sessionMarker === activeMarker && rpg?.system === 'assimilacao') ownRoll = result
      return response
    })
  }

  function completePublicRoll(result: Roll) {
    publicHistory = [result, ...publicHistory]
    publicQueue = publicQueue.slice(1)
  }

  function completePrivateRoll(result: Roll) {
    privateHistory = [result, ...privateHistory]
    privateQueue = privateQueue.slice(1)
  }
</script>

<svelte:window
  onstorage={syncTheme}
  onkeydown={(event) => {
    if (event.key !== 'Escape') return
    if (menuOpen) closeMenu(event)
    else if (activePanel) closePanel()
    else if (liveToastRoll) liveToastRoll = undefined
  }}
/>

{#snippet themeControl()}
  <label class="theme-choice">
    Tema
    <select value={theme} onchange={chooseTheme}>
      <option value="light">Tema claro</option>
      <option value="dark">Tema escuro</option>
    </select>
  </label>
{/snippet}

{#if role && snapshot}
  <div class="vtt-shell">
    <!-- Palco 3D persistente em tela cheia (Mestre: Criação/Mestre · Jogador: Modo Jogador ao vivo) -->
    <div class="stage-layer">
      <Board3D
        {isMaster}
        mode={isMaster ? boardMode : 'play'}
        blocked={boardBlocked}
        marker={sessionMarker}
        {playerRef}
        players={tablePlayers}
        sheets={sheetSummaries}
        {theme}
        {accent}
        system={activeSystem}
        onOpenSheet={openSheetDirectly}
        onOpenItems={openItemsPanel}
      />
    </div>

    <!-- Barra flutuante superior -->
    <header class="hud-top">
      <div class="brand-cluster">
        <h1>{table.toUpperCase()}</h1>
        <span class="badge system-badge">{activeSystem === 'assimilacao' ? 'Assimilação' : 'Genérico'}</span>
        {#if isMaster}
          <div class="mode-switch" role="group" aria-label="Modo da Mesa 3D">
            <button
              type="button"
              class="secondary mode-btn"
              aria-pressed={boardMode === 'create'}
              onclick={() => { boardMode = 'create' }}
            >Criação</button>
            <button
              type="button"
              class="secondary mode-btn"
              aria-pressed={boardMode === 'play'}
              onclick={() => { boardMode = 'play' }}
            >Mestre</button>
          </div>
        {:else}
          <span class="badge">Jogador</span>
        {/if}
      </div>

      <nav class="hud-actions" aria-label="Ferramentas da mesa">
        <button
          type="button"
          class="secondary hud-btn"
          aria-pressed={activePanel === 'dice'}
          onclick={() => togglePanel('dice')}
        >
          Dados
          {#if publicQueue.length || liveToastRoll}<span class="dot" aria-hidden="true"></span>{/if}
        </button>
        {#if canOpenSheets}
          <button
            type="button"
            class="secondary hud-btn"
            aria-pressed={activePanel === 'sheets'}
            onclick={() => { requestedSheetId = null; togglePanel('sheets') }}
          >
            {isMaster ? 'Fichas' : 'Ficha'}
          </button>
        {/if}
        <button
          type="button"
          class="secondary hud-btn"
          aria-pressed={activePanel === 'items'}
          onclick={() => {
            if (activePanel === 'items') closePanel()
            else openItemsPanel()
          }}
        >
          {isMaster ? 'Itens & Pistas' : 'Mochila'}
          {#if !isMaster && itemsState.unreadCount > 0}<span class="dot live" aria-hidden="true"></span>{/if}
        </button>
        <button
          type="button"
          class="secondary hud-btn"
          aria-pressed={activePanel === 'call'}
          onclick={() => togglePanel('call')}
        >
          Chamada
          {#if callActive}<span class="dot live" aria-hidden="true"></span><small>({callCount})</small>{/if}
        </button>
        {#if isMaster}
          <button
            type="button"
            class="secondary hud-btn"
            aria-pressed={activePanel === 'settings'}
            onclick={() => togglePanel('settings')}
          >
            Configurações
          </button>
        {/if}
      </nav>

      <div class="hud-right">
        <button
          type="button"
          class="secondary icon-btn"
          aria-pressed={!muted}
          title={muted ? 'Ativar sons dos dados' : 'Silenciar sons dos dados'}
          onclick={toggleMute}
        >
          {muted ? 'Mudo' : 'Som'}
        </button>
        <details class="session-menu" bind:open={menuOpen}>
          <summary bind:this={menuSummary}>{sessionName}</summary>
          <div class="menu-options">
            {#if !isMaster}
              <button type="button" class="secondary" onclick={showNameForm}>Alterar nome</button>
              {#if renameOpen}
                <form class="rename-form" onsubmit={rename}>
                  <label for="new-name">Novo nome</label>
                  <input id="new-name" bind:this={renameInput} bind:value={newName} required />
                  <button disabled={busy}>Salvar nome</button>
                </form>
              {/if}
            {/if}
            {@render themeControl()}
            <button type="button" class="secondary" onclick={logout} disabled={busy}>Sair</button>
          </div>
        </details>
      </div>
    </header>

    <!-- Avisos flutuantes -->
    {#if syncError || actionError}
      <div class="hud-notices">
        {#if syncError}<p class="banner" role="status">{syncError} Tentando reconectar…</p>{/if}
        {#if actionError}<p class="banner" role="alert">{actionError}</p>{/if}
      </div>
    {/if}

    <!-- Rolagem ao vivo flutuante quando o painel de dados está fechado -->
    {#if liveToastRoll && activePanel !== 'dice'}
      <aside class="live-roll-card" aria-label="Última rolagem da mesa">
        <div class="live-roll-head">
          <span><strong>{liveToastRoll.author}</strong> rolou {rollExpression(liveToastRoll)}</span>
          <div class="live-roll-actions">
            <button type="button" class="secondary mini" onclick={() => togglePanel('dice')}>Abrir</button>
            <button type="button" class="ghost mini" aria-label="Fechar aviso de rolagem" onclick={() => { liveToastRoll = undefined }}>×</button>
          </div>
        </div>
        <div class="live-roll-tray">
          <DiceTray
            roll={liveToastRoll}
            {theme}
            {accent}
            system={activeSystem}
            assimilation={Boolean(liveToastRoll.assimilation)}
            {faceTable}
          />
        </div>
        <p class="live-roll-foot">{rollResult(liveToastRoll)}</p>
      </aside>
    {/if}

    <!-- Chamada persistente (WebRTC nunca cai ao fechar ou abrir painéis) -->
    <div class="overlay-host" class:open={activePanel === 'call'}>
      {#if activePanel === 'call'}
        <button type="button" class="backdrop" aria-label="Fechar chamada" onclick={closePanel}></button>
      {/if}
      <div class="overlay-card wide" class:hidden-panel={activePanel !== 'call'}>
        {#if activePanel === 'call'}
          <div class="overlay-top">
            <h2>Chamada da mesa</h2>
            <button type="button" class="secondary close-btn" aria-label="Fechar chamada" onclick={closePanel}>×</button>
          </div>
        {/if}
        <Call
          visible={activePanel === 'call'}
          name={sessionName}
          {isMaster}
          bind:active={callActive}
          bind:participantCount={callCount}
          onopen={() => togglePanel('call')}
        />
      </div>
    </div>

    <!-- Sobreposição de Dados 3D -->
    {#if activePanel === 'dice'}
      <div class="overlay-host open">
        <button type="button" class="backdrop" aria-label="Fechar dados" onclick={closePanel}></button>
        <section class="overlay-card dice-card" aria-label="Dados 3D">
          <div class="overlay-top">
            <div class="segmented" role="group" aria-label="Visibilidade e modo dos dados">
              {#if isMaster}
                <button
                  type="button"
                  class="secondary"
                  aria-pressed={diceScope === 'public'}
                  onclick={() => { diceScope = 'public' }}
                >Públicos</button>
                <button
                  type="button"
                  class="secondary"
                  aria-pressed={diceScope === 'private'}
                  onclick={() => { diceScope = 'private' }}
                >Privados</button>
              {/if}
              {#if diceScope === 'public' && activeSystem === 'assimilacao'}
                <button
                  type="button"
                  class="secondary"
                  aria-pressed={assimilation}
                  onclick={() => chooseDiceMode(true)}
                >Assimilação</button>
                <button
                  type="button"
                  class="secondary"
                  aria-pressed={!assimilation}
                  onclick={() => chooseDiceMode(false)}
                >Numérico</button>
              {/if}
            </div>
            <button type="button" class="secondary close-btn" aria-label="Fechar dados" onclick={closePanel}>×</button>
          </div>
          {#if diceScope === 'private' && isMaster}
            <Dice
              title="Dados privados do mestre"
              pending={privateQueue}
              history={privateHistory}
              {maxDice}
              {theme}
              {accent}
              system={activeSystem}
              onroll={(dice) => roll(dice, true)}
              oncomplete={completePrivateRoll}
            />
          {:else}
            {#key `${assimilation}-${preparedNonce}`}
              <Dice
                title={assimilation ? 'Dados de Assimilação' : 'Dados públicos'}
                pending={publicQueue}
                history={publicHistory.filter(result => Boolean(result.assimilation) === assimilation)}
                {maxDice}
                {theme}
                {accent}
                system={activeSystem}
                {assimilation}
                {faceTable}
                initialDice={assimilation ? preparedDice : []}
                {ownRoll}
                onroll={assimilation ? rollAssimilation : (dice) => roll(dice, false)}
                oncomplete={completePublicRoll}
              />
            {/key}
          {/if}
        </section>
      </div>
    {/if}

    <!-- Gaveta lateral de Fichas -->
    {#if activePanel === 'sheets' && rpg && canOpenSheets}
      <div class="drawer-host">
        <button type="button" class="backdrop" aria-label="Fechar fichas" onclick={closePanel}></button>
        <section class="drawer-sheet" aria-label={isMaster ? 'Fichas da mesa' : 'Minha ficha'}>
          <div class="overlay-top sticky-top">
            <h2>{isMaster ? 'Fichas da mesa' : 'Minha ficha'}</h2>
            <button type="button" class="secondary close-btn" aria-label="Fechar fichas" onclick={closePanel}>×</button>
          </div>
          <div class="drawer-body">
            {#key `${rpg.system}-${requestedSheetId ?? ''}`}
              <Sheets
                settings={rpg}
                {isMaster}
                marker={sessionMarker}
                initialSheetId={requestedSheetId}
                players={tablePlayers}
                onprepare={prepareTest}
                onsaved={() => role && refreshAuxData(role, sessionMarker)}
              />
            {/key}
          </div>
        </section>
      </div>
    {/if}

    <!-- Gaveta lateral de Mochila / Itens & Pistas -->
    {#if activePanel === 'items'}
      <div class="drawer-host">
        <button type="button" class="backdrop" aria-label="Fechar itens" onclick={closePanel}></button>
        <section class="drawer-sheet" aria-label={isMaster ? 'Itens e Pistas da mesa' : 'Minha mochila'}>
          <div class="overlay-top sticky-top">
            <h2>{isMaster ? 'Itens & Pistas' : 'Minha mochila'}</h2>
            <button type="button" class="secondary close-btn" aria-label="Fechar itens" onclick={closePanel}>×</button>
          </div>
          <div class="drawer-body">
            <ItemsPanel
              {isMaster}
              marker={sessionMarker}
              stateData={itemsState}
              players={tablePlayers}
              defaultTarget={itemsTargetRef}
              onRefresh={() => role && refreshAuxData(role, sessionMarker)}
            />
          </div>
        </section>
      </div>
    {/if}

    <!-- Pista / Mapa exibida em tela cheia pelo Mestre para o Jogador -->
    {#if activePlayerHandout}
      <div class="overlay-host open">
        <button type="button" class="backdrop" aria-label="Fechar pista" onclick={() => dismissHandout(activePlayerHandout.id)}></button>
        <section class="overlay-card handout-card" aria-label={activePlayerHandout.title}>
          <div class="overlay-top">
            <div>
              <span class="badge">Pista do Mestre</span>
              <h2>{activePlayerHandout.title}</h2>
            </div>
            <button type="button" class="secondary close-btn" aria-label="Fechar pista" onclick={() => dismissHandout(activePlayerHandout.id)}>×</button>
          </div>
          {#if activePlayerHandout.imageId}
            <img class="handout-img" src={imageURL(activePlayerHandout.imageId)} alt={activePlayerHandout.title} />
          {/if}
          {#if activePlayerHandout.text}
            <p class="handout-text">{activePlayerHandout.text}</p>
          {/if}
        </section>
      </div>
    {/if}

    <!-- Painel de Configurações do mestre -->
    {#if activePanel === 'settings' && isMaster && rpg}
      <div class="overlay-host open">
        <button type="button" class="backdrop" aria-label="Fechar configurações" onclick={closePanel}></button>
        <section class="overlay-card settings-card" aria-label="Configurações da mesa">
          <div class="overlay-top">
            <h2>Configurações da mesa</h2>
            <button type="button" class="secondary close-btn" aria-label="Fechar configurações" onclick={closePanel}>×</button>
          </div>
          <Settings settings={rpg} marker={sessionMarker} onsaved={async () => {
            await pollInFlight
            await synchronize()
          }} />
        </section>
      </div>
    {/if}
  </div>
{:else}
  <div class="login-shell">
    <header class="login-top">
      <span class="login-brand">RPG Center</span>
      {@render themeControl()}
    </header>
    <main class="login-center">
      {#if connecting}
        <p class="panel login-card" role="status">Conectando à mesa…</p>
      {:else}
        <form class="panel login-card" method="post" onsubmit={login}>
          <div class="login-head">
            <h1>Entrar na mesa 3D</h1>
            <p class="muted">Informe seu código privado. Jogadores também escolhem o nome de exibição.</p>
          </div>
          {#if actionError}<p class="banner" role="alert">{actionError}</p>{/if}
          <label>
            Código de acesso
            <input type="password" bind:value={accessCode} autocomplete="off" required />
          </label>
          <label>
            Seu nome (jogadores)
            <input bind:value={loginName} autocomplete="nickname" placeholder="Opcional para mestre" />
          </label>
          <button disabled={busy}>{busy ? 'Entrando…' : 'Entrar na mesa'}</button>
        </form>
      {/if}
    </main>
  </div>
{/if}

<style>
  .vtt-shell {
    position: relative;
    width: 100%;
    height: 100dvh;
    overflow: hidden;
    background: var(--board3d-background);
  }
  .stage-layer {
    position: absolute;
    inset: 0;
    z-index: 0;
  }

  /* Barra superior flutuante compacta (estúdio 3D) */
  .hud-top {
    position: fixed;
    inset: .55rem .75rem auto .75rem;
    z-index: 6;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: .45rem .65rem;
    padding: .34rem .55rem;
    background: var(--hud-bg);
    backdrop-filter: blur(14px);
    border: 1px solid var(--hud-border);
    border-radius: .65rem;
    box-shadow: var(--shadow-lifted);
  }
  .brand-cluster, .hud-actions, .hud-right {
    display: flex;
    align-items: center;
    gap: .4rem;
    min-width: 0;
  }
  .brand-cluster h1 {
    font-size: .96rem;
    letter-spacing: .04em;
    white-space: nowrap;
  }
  .badge {
    font-size: .72rem;
    font-weight: 700;
    padding: .14rem .48rem;
    border-radius: 999px;
    border: 1px solid var(--line);
    background: var(--control);
    color: var(--text);
    white-space: nowrap;
  }
  .mode-switch {
    display: inline-flex;
    align-items: center;
    padding: .12rem;
    border-radius: 999px;
    background: var(--control);
    border: 1px solid var(--line);
    gap: .12rem;
  }
  .mode-btn {
    min-height: 1.65rem;
    padding: .12rem .58rem;
    font-size: .74rem;
    font-weight: 700;
    border-radius: 999px;
    border: 0;
    background: transparent;
  }
  .mode-btn[aria-pressed='true'] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .handout-card {
    width: min(44rem, 94vw);
    max-height: 88dvh;
    overflow: auto;
    display: grid;
    gap: .75rem;
  }
  .handout-img {
    width: 100%;
    max-height: 60dvh;
    object-fit: contain;
    border-radius: var(--radius-md);
    background: var(--background);
  }
  .handout-text {
    margin: 0;
    font-size: .92rem;
    line-height: 1.5;
    white-space: pre-wrap;
  }
  .hud-btn {
    min-height: 2rem;
    padding: .24rem .7rem;
    font-size: .84rem;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    gap: .35rem;
  }
  .hud-btn[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
    border-color: var(--accent);
  }
  .icon-btn {
    min-height: 2rem;
    padding: .24rem .6rem;
    font-size: .8rem;
    border-radius: 999px;
  }
  .dot {
    width: .48rem;
    height: .48rem;
    border-radius: 50%;
    background: var(--accent);
  }
  .dot.live { background: var(--success); }
  .hud-btn[aria-pressed="true"] .dot { background: var(--on-accent); }

  .session-menu { position: relative; }
  .session-menu summary {
    cursor: pointer;
    list-style: none;
    max-width: min(36vw, 13rem);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: .84rem;
    font-weight: 650;
    padding: .3rem .7rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--control);
  }
  .session-menu summary::-webkit-details-marker { display: none; }
  .session-menu summary:hover { background: var(--control-hover); }
  .menu-options {
    position: absolute;
    z-index: 10;
    inset-inline-end: 0;
    top: calc(100% + .45rem);
    width: min(16rem, 86vw);
    padding: .7rem;
    display: grid;
    gap: .5rem;
    color: var(--text);
    background: var(--surface-elevated);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
  }
  .rename-form, .theme-choice { display: grid; gap: .3rem; }

  .hud-notices {
    position: fixed;
    inset: 4.4rem auto auto 50%;
    transform: translateX(-50%);
    z-index: 8;
    display: grid;
    gap: .4rem;
    width: min(28rem, calc(100vw - 1.7rem));
  }

  /* Rolagem ao vivo flutuante */
  .live-roll-card {
    position: fixed;
    inset: auto .85rem 5.4rem auto;
    z-index: 7;
    width: min(22.5rem, calc(100vw - 1.7rem));
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
    overflow: hidden;
    animation: panel-enter .22s ease-out both;
  }
  .live-roll-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    padding: .45rem .65rem;
    background: var(--surface-recess);
    border-bottom: 1px solid var(--line);
    font-size: .82rem;
  }
  .live-roll-actions { display: flex; align-items: center; gap: .25rem; }
  .mini { min-height: 1.65rem; padding: .12rem .45rem; font-size: .76rem; }
  .live-roll-tray { position: relative; height: 10.5rem; background: var(--dice-tray-outer); }
  .live-roll-foot {
    padding: .45rem .65rem;
    font-size: .8rem;
    font-weight: 600;
    border-top: 1px solid var(--line);
    background: var(--surface);
    overflow-wrap: anywhere;
  }

  /* Overlays e gavetas sobre a mesa 3D */
  .overlay-host, .drawer-host {
    position: fixed;
    inset: 0;
    z-index: 10;
    pointer-events: none;
  }
  .overlay-host.open, .drawer-host {
    display: grid;
    pointer-events: auto;
  }
  .overlay-host.open {
    place-items: center;
    padding: 4.5rem .85rem 1rem;
  }
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: rgba(10, 12, 11, 0.36);
    backdrop-filter: blur(2px);
    cursor: default;
  }
  .backdrop:hover { background: rgba(10, 12, 11, 0.36); }
  .overlay-card {
    position: relative;
    z-index: 1;
    width: min(36rem, calc(100vw - 1.7rem));
    max-height: calc(100dvh - 5.5rem);
    overflow: auto;
    overscroll-behavior: contain;
    display: grid;
    gap: .65rem;
    padding: .8rem;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
    animation: panel-enter .2s ease-out both;
  }
  .overlay-card.dice-card { width: min(38rem, calc(100vw - 1.7rem)); }
  .overlay-card.wide { width: min(58rem, calc(100vw - 1.7rem)); }
  .overlay-card.settings-card { width: min(34rem, calc(100vw - 1.7rem)); }
  .overlay-card.hidden-panel {
    position: static;
    width: auto;
    max-height: none;
    padding: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
    animation: none;
    overflow: visible;
    pointer-events: none;
  }
  .overlay-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
  }
  .segmented { display: flex; flex-wrap: wrap; gap: .3rem; }
  .segmented button { min-height: 1.9rem; padding: .2rem .65rem; font-size: .82rem; border-radius: 999px; }
  .segmented button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  .close-btn {
    width: 2rem;
    min-height: 2rem;
    padding: 0;
    font-size: 1.2rem;
    line-height: 1;
    border-radius: 999px;
    flex: none;
  }

  .drawer-host {
    justify-items: end;
    padding: 4.35rem .85rem .85rem;
  }
  .drawer-sheet {
    position: relative;
    z-index: 1;
    width: min(46rem, calc(100vw - 1.7rem));
    height: calc(100dvh - 5.2rem);
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
    overflow: hidden;
    animation: drawer-enter-right .22s ease-out both;
  }
  .sticky-top {
    padding: .75rem 1rem;
    background: var(--surface-recess);
    border-bottom: 1px solid var(--line);
  }
  .drawer-body {
    overflow: auto;
    overscroll-behavior: contain;
    padding: .9rem;
  }
  .overlay-card :global(.panel),
  .drawer-body :global(.panel) {
    border: 0;
    box-shadow: none;
    padding: 0;
    background: transparent;
  }

  /* Login */
  .login-shell {
    min-height: 100dvh;
    display: grid;
    grid-template-rows: auto 1fr;
    background:
      radial-gradient(ellipse 60% 45% at 15% 10%, var(--accent-soft), transparent 65%),
      radial-gradient(ellipse 50% 40% at 85% 90%, var(--accent-soft), transparent 65%),
      var(--background);
  }
  .login-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: .85rem clamp(1rem, 3vw, 2rem);
  }
  .login-brand { font-weight: 700; letter-spacing: .04em; text-transform: uppercase; font-size: .92rem; }
  .login-top .theme-choice { display: flex; align-items: center; gap: .45rem; }
  .login-top select { width: auto; }
  .login-center {
    display: grid;
    place-items: center;
    padding: 1rem;
  }
  .login-card {
    width: min(26rem, 100%);
    padding: 1.5rem;
    display: grid;
    gap: .85rem;
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
  }
  .login-head { display: grid; gap: .3rem; }
  .login-head h1 { font-size: 1.3rem; }
  .login-card label { display: grid; gap: .3rem; }
</style>
