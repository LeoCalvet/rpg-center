<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { ApiError, errorText, sendJSON, request, sessionHeader } from './api'
  import Board from './Board.svelte'
  import Board3D from './Board3D.svelte'
  import Call from './Call.svelte'
  import Dice from './Dice.svelte'
  import Library from './Library.svelte'
  import Settings from './RPGSettings.svelte'
  import Sheets from './Sheets.svelte'
  import type { DiceGroup, Point, Role, Roll, RPGSettings, Snapshot, TableView } from './types'

  let pathname = $state(window.location.pathname)
  const isDicePage = $derived(pathname === '/dados')
  const isPrivateDicePage = $derived(pathname === '/dados/privados')
  const isCallPage = $derived(pathname === '/chamada')
  const isTablePage = $derived(pathname === '/mesa')
  const isBoard3DPage = $derived(pathname === '/mesa-3d')
  const isSheetPage = $derived(pathname === '/ficha')
  const isSettingsPage = $derived(pathname === '/configuracoes')
  let rpg = $state.raw<RPGSettings>()
  let faceTable = $state.raw<string[]>([])
  let assimilation = $state(false)
  let preparedDice = $state.raw<DiceGroup[]>([])
  let ownRoll = $state.raw<Roll>()
  const accent = $derived(rpg?.colors[rpg.system] ?? 'blue')
  $effect(() => { document.documentElement.dataset.accent = accent })
  let callActive = $state(false)
  const themeKey = 'mesa-rpg-tema'
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')

  let role = $state<Role>()
  let sessionName = $state('')
  let table = $state('')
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
  let sessionMarker = $state<string | null>(null)
  let generation = 0
  let pollEnabled = true
  let pollInFlight: Promise<void> | undefined

  const isMaster = $derived(role === 'mestre')
  const showTable = $derived(isTablePage && Boolean(role && snapshot))
  const showBoard3D = $derived(isBoard3DPage && Boolean(role && snapshot))

  onMount(() => {
    try {
      applyTheme(localStorage.getItem(themeKey))
    } catch {
      // The system theme still applies if the browser blocks storage.
    }
    const followSystem = () => {
      if (!document.documentElement.dataset.theme) applyTheme(null)
    }
    systemTheme.addEventListener('change', followSystem)
    void synchronize()
    const timer = window.setInterval(synchronize, 750)
    return () => {
      window.clearInterval(timer)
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
      // The theme can still change in this window.
    }
  }

  function syncTheme(event: StorageEvent) {
    if (event.storageArea === localStorage && (event.key === themeKey || event.key === null)) {
      applyTheme(event.newValue)
    }
  }

  function resetScreen() {
    generation++
    snapshot = undefined
    cursor = 0
    privateCursor = 0
    publicQueue = []
    privateQueue = []
    publicHistory = []
    privateHistory = []
    menuOpen = false
    renameOpen = false
    syncError = ''
    actionError = ''
  }

  function resetSession() {
    resetScreen()
    role = undefined
    sessionName = ''
    table = ''
    sessionMarker = null
    rpg = undefined
    faceTable = []
    assimilation = false
    preparedDice = []
    ownRoll = undefined
    callActive = false
    accessCode = ''
    loginName = ''
    newName = ''
    connecting = false
  }

  async function showScreen(path: string) {
    if (pathname === path) return
    pathname = path
    resetScreen()
    connecting = true
    const activeGeneration = generation
    await pollInFlight
    if (activeGeneration === generation) await synchronize()
  }

  function navigate(event: MouseEvent) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const link = event.currentTarget as HTMLAnchorElement
    goTo(link.pathname)
  }

  function goTo(path: string) {
    if (path === pathname) return
    window.history.pushState(null, '', path)
    window.scrollTo(0, 0)
    void showScreen(path)
  }

  function prepareTest(dice: DiceGroup[]) {
    if (rpg?.system !== 'assimilacao') return
    preparedDice = dice
    assimilation = true
    goTo('/dados')
  }

  function chooseDiceMode(special: boolean) {
    if (special === assimilation) return
    preparedDice = []
    assimilation = special
  }

  function synchronize(): Promise<void> {
    if (pollInFlight) return pollInFlight
    if (!pollEnabled) return Promise.resolve()
    const activeGeneration = generation
    const initial = !snapshot
    const query = new URLSearchParams()
    if (snapshot) {
      if (isDicePage) query.set('after', String(cursor))
      query.set('revision', String(snapshot.revision))
    }
    if (initial && isDicePage) query.set('after', '0')
    if (isPrivateDicePage) query.set('privateAfter', String(privateCursor))
    const path = query.size ? `/mesa?${query}` : '/mesa'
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
        if (view.role !== 'mestre' && (isPrivateDicePage || isSettingsPage ||
            (isSheetPage && view.rpg.system !== 'assimilacao'))) {
          const destination = isPrivateDicePage ? '/dados' : '/mesa'
          window.history.replaceState(null, '', destination)
          void showScreen(destination)
          return
        }
        if (!role) {
          accessCode = ''
          loginName = ''
          actionError = ''
        }
        sessionMarker = marker
        role = view.role
        sessionName = view.name
        table = view.table
        if (view.rpg.system !== 'assimilacao') {
          assimilation = false
          preparedDice = []
          ownRoll = undefined
          if (publicQueue.some(result => result.assimilation)) {
            publicQueue = publicQueue.filter(result => !result.assimilation)
          }
        }
        rpg = view.rpg
        if (faceTable.length === 0 && view.assimilationFaces) faceTable = view.assimilationFaces
        maxDice = view.maxDice
        if (view.state) snapshot = view.state
        cursor = view.cursor
        if (view.private) privateCursor = view.private.cursor
        const publicRolls = view.events.map(event => event.roll)
        const privateRolls = view.private?.rolls ?? []
        if (initial && isDicePage) publicHistory = publicRolls.reverse()
        else if (publicRolls.length) {
          const visibleRolls = view.rpg.system === 'assimilacao'
            ? publicRolls : publicRolls.filter(result => !result.assimilation)
          publicQueue = [...publicQueue, ...visibleRolls]
        }
        if (initial && isPrivateDicePage) privateHistory = privateRolls.reverse()
        else if (privateRolls.length) privateQueue = [...privateQueue, ...privateRolls]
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

  async function perform(action: () => Promise<void>): Promise<boolean> {
    const activeGeneration = generation
    actionError = ''
    try {
      await action()
      return activeGeneration === generation
    } catch (error) {
      if (activeGeneration === generation) {
        if (error instanceof ApiError && error.status === 401) resetSession()
        actionError = errorText(error)
      }
      return false
    }
  }

  function changeBoard(action: () => Promise<Response | void>): Promise<boolean> {
    return perform(async () => {
      await action()
      // If a read overlapped the write, wait for it and read the committed state.
      await pollInFlight
      await synchronize()
    })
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

  function move(id: string, point: Point) {
    return changeBoard(async () => {
      try {
        return await sessionJSON(`/tokens/${id}/mover`, point)
      } catch (error) {
        if (role !== 'jogador' || !(error instanceof ApiError) || error.status !== 403) throw error
      }
    })
  }
</script>

<svelte:window onstorage={syncTheme} onpopstate={() => showScreen(window.location.pathname)} onkeydown={(event) => {
  if (menuOpen && event.key === 'Escape') closeMenu(event)
}} />

{#snippet themeControl()}
  <label class="theme-choice">
    Tema
    <select value={theme} onchange={chooseTheme}>
      <option value="light">Tema claro</option>
      <option value="dark">Tema escuro</option>
    </select>
  </label>
{/snippet}

<div class:desktop-table={showTable || showBoard3D}>
<header class="topbar" class:master={isMaster}>
  <div class="brand">
    <h1>{table ? table.toUpperCase() : 'Mesa de RPG'}</h1>
  </div>
  {#if role}
    <nav aria-label="Telas da mesa" class="screen-nav">
      <a href="/mesa" aria-current={pathname === '/mesa' ? 'page' : undefined} onclick={navigate}>Mesa</a>
      <a href="/mesa-3d" aria-current={isBoard3DPage ? 'page' : undefined} onclick={navigate}>Mesa 3D</a>
      <a href="/dados" aria-current={isDicePage ? 'page' : undefined} onclick={navigate}>Dados</a>
      <a href="/chamada" aria-current={isCallPage ? 'page' : undefined} onclick={navigate}>Chamada</a>
      {#if isMaster || rpg?.system === 'assimilacao'}
        <a href="/ficha" aria-current={isSheetPage ? 'page' : undefined} onclick={navigate}>Ficha</a>
      {/if}
      {#if isMaster}
        <a href="/dados/privados" aria-current={isPrivateDicePage ? 'page' : undefined} onclick={navigate}>Dados privados</a>
        <a href="/configuracoes" aria-current={isSettingsPage ? 'page' : undefined} onclick={navigate}>Configurações</a>
      {/if}
    </nav>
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
  {:else}
    {@render themeControl()}
  {/if}
</header>

<main class:table-workspace={showTable} class:board3d-workspace={showBoard3D}>
  {#if syncError || actionError}
    <div class="notices">
      {#if syncError}<p class="banner" role="status">{syncError} Tentando reconectar…</p>{/if}
      {#if actionError}<p class="banner" role="alert">{actionError}</p>{/if}
    </div>
  {/if}

  {#if role}
    {#if callActive && !isCallPage && !showTable}
      <p class="call-active">Chamada ativa</p>
    {/if}
    <Call visible={isCallPage} inTable={showTable} name={sessionName} {isMaster} bind:active={callActive} />
  {/if}

  {#if snapshot && role && !isCallPage}
    {#if isSettingsPage && isMaster && rpg}
      <Settings settings={rpg} marker={sessionMarker} onsaved={async () => {
        await pollInFlight
        await synchronize()
      }} />
    {:else if isSheetPage && rpg}
      {#key rpg.system}
        <Sheets settings={rpg} {isMaster} marker={sessionMarker} onprepare={prepareTest} />
      {/key}
    {:else if isPrivateDicePage}
      <Dice title="Dados privados" pending={privateQueue} history={privateHistory} {maxDice} {theme}
        {accent} onroll={(dice) => roll(dice, true)} oncomplete={completePrivateRoll} />
    {:else if isDicePage}
      {#if rpg?.system === 'assimilacao'}
        <div class="dice-modes" role="group" aria-label="Modo de rolagem">
          <button type="button" class="secondary" aria-pressed={!assimilation} onclick={() => chooseDiceMode(false)}>Numérico</button>
          <button type="button" class="secondary" aria-pressed={assimilation} onclick={() => chooseDiceMode(true)}>Assimilação</button>
        </div>
      {/if}
      {#key assimilation}
        <Dice title={assimilation ? 'Dados de Assimilação' : 'Dados'} pending={publicQueue}
          history={publicHistory.filter(result => Boolean(result.assimilation) === assimilation)} {maxDice} {theme}
          {accent} {assimilation} {faceTable} initialDice={assimilation ? preparedDice : []} {ownRoll}
          onroll={assimilation ? rollAssimilation : (dice) => roll(dice, false)} oncomplete={completePublicRoll} />
       {/key}
    {:else if isBoard3DPage}
      {#if isMaster}
        <Board3D {menuOpen} marker={sessionMarker} />
      {:else}
        <section class="panel" aria-labelledby="board3d-empty">
          <h2 id="board3d-empty">Mesa 3D</h2>
          <p>Nenhum cenário 3D disponível para jogadores nesta etapa.</p>
        </section>
      {/if}
    {:else}
      <div class="table-area">
        <Board board={snapshot.board} margin={snapshot.boardMargin} marker={sessionMarker ?? ''} name={sessionName} {isMaster} onmove={move} />
        {#if isMaster && snapshot.library && snapshot.tokenSizeOptions}
          <details class="master-tools">
            <summary>Ferramentas do mestre</summary>
            <Library library={snapshot.library} tokens={snapshot.board.tokens} tokenSizeOptions={snapshot.tokenSizeOptions}
              movementBlocked={Boolean(snapshot.board.playerMovementBlocked)}
              onmovement={(blocked) => changeBoard(() => sessionJSON('/tabuleiro/movimento', { blocked }))}
              onsetbackground={(image) => changeBoard(() => request('/fundo', { method: 'POST', body: image }, sessionMarker))}
              oncreatefolder={(name) => changeBoard(() => sessionJSON('/pastas', { name }))}
              onrenamefolder={(id, name) => changeBoard(() => sessionJSON(`/pastas/${id}`, { name }, 'PATCH'))}
              onremovefolder={(id) => changeBoard(() => request(`/pastas/${id}`, { method: 'DELETE' }, sessionMarker))}
              oncreatetoken={(body) => changeBoard(() => request('/tokens', { method: 'POST', body }, sessionMarker))}
              onfolder={(id, folderId) => changeBoard(() => sessionJSON(`/tokens/${id}/pasta`, { folderId }))}
              onplace={(id) => changeBoard(() => sessionJSON(`/tokens/${id}/colocar`, { x: 50, y: 50 }))}
              onlock={(id, locked) => changeBoard(() => sessionJSON(`/tokens/${id}/trava`, { locked }))}
              onresize={(id, sizePercent) => changeBoard(() => sessionJSON(`/tokens/${id}/tamanho`, { sizePercent }))}
              onremove={(id) => changeBoard(() => request(`/tokens/${id}/tabuleiro`, { method: 'DELETE' }, sessionMarker))} />
          </details>
        {/if}
      </div>
    {/if}
  {:else if connecting && !(role && isCallPage)}
    <p class="panel login" role="status">Conectando à mesa…</p>
  {:else if !role}
    <form class="panel login" method="post" onsubmit={login}>
      <h2>Entre na mesa</h2>
      <p>Use seu código de acesso. Se for jogador, informe também o nome que deve aparecer nas rolagens.</p>
      <label for="access-code">Código de acesso</label>
      <input id="access-code" type="password" bind:value={accessCode} autocomplete="off" required />
      <label for="login-name">Seu nome (jogadores)</label>
      <input id="login-name" bind:value={loginName} autocomplete="nickname" />
      <button disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
    </form>
  {/if}
</main>
</div>

<style>
  .dice-modes { display: flex; gap: .4rem; margin-block-end: .65rem; }
  .dice-modes button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); }
  .call-active { margin-block-end: .75rem; }
  .desktop-table { height: 100dvh; display: grid; grid-template-rows: auto minmax(0, 1fr); }
  .table-workspace {
    position: relative; width: 100%; max-width: none; min-height: 0; margin: 0; padding: 0;
    display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: minmax(0, 1fr);
  }
  .board3d-workspace {
    width: 100%; max-width: none; min-height: 0; margin: 0;
    display: flex; flex-direction: column;
  }
  .table-area { position: relative; min-height: 0; min-width: 0; grid-area: 1 / 1; }
  .table-workspace .notices { position: absolute; z-index: 2; bottom: .3rem; left: 50%; transform: translateX(-50%); }
  .master-tools {
    position: absolute; inset: 1rem auto auto 1rem; z-index: 1;
    width: max-content; max-height: calc(100% - 5.5rem); overflow: auto;
    border: 1px solid var(--line); border-radius: .65rem; background: var(--surface);
    box-shadow: 0 2px 7px var(--shadow);
  }
  .master-tools[open] { width: min(22rem, 42vw); }
  .master-tools > summary {
    position: sticky; top: 0; z-index: 1; cursor: pointer; padding: .65rem .8rem;
    font-weight: 650; background: var(--surface);
  }
  .master-tools[open] > summary { border-bottom: 1px solid var(--line); }
  .desktop-table .topbar { position: relative; z-index: 3; }
  .topbar { flex-wrap: wrap; }
  .topbar.master {
    background: var(--accent);
    color: var(--on-accent);
  }
  .brand h1 { overflow-wrap: anywhere; }
  .screen-nav {
    display: flex;
    flex-wrap: wrap;
    gap: .25rem;
    margin-inline-end: auto;
    padding-inline-start: .65rem;
    border-inline-start: 1px solid var(--muted);
  }
  .screen-nav a { padding: .45rem .65rem; border-radius: .45rem; }
  .screen-nav a[aria-current] { background: var(--control); color: var(--text); font-weight: 650; }
  .screen-nav a:hover, .session-menu summary:hover { background: var(--control-hover); }
  .topbar.master .screen-nav a { color: inherit; }
  .topbar.master .screen-nav, .topbar.master .session-menu summary { border-color: currentColor; }
  .topbar.master .session-menu summary { background: var(--accent); }
  .topbar.master .screen-nav a[aria-current],
  .topbar.master .screen-nav a:hover,
  .topbar.master .session-menu summary:hover { background: var(--accent-hover); }
  .topbar.master .screen-nav a:focus-visible,
  .topbar.master .session-menu summary:focus-visible { outline-color: currentColor; }
  .session-menu { position: relative; min-width: 0; margin-inline-start: auto; }
  .session-menu summary {
    cursor: pointer;
    max-width: min(45vw, 18rem);
    overflow-wrap: anywhere;
    font-weight: 650;
    padding: .45rem .65rem;
    border: 1px solid var(--muted);
    border-radius: .45rem;
    background: var(--control);
  }
  .menu-options {
    position: absolute;
    z-index: 2;
    inset-inline-end: 0;
    top: calc(100% + .4rem);
    width: min(16rem, 88vw);
    padding: .65rem;
    display: grid;
    gap: .45rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: .45rem;
    box-shadow: 0 2px 7px var(--shadow);
  }
  .rename-form { display: grid; gap: .35rem; }
  .theme-choice { display: grid; gap: .25rem; }
</style>
