<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { ApiError, errorText, sendJSON, request, sessionHeader } from './api'
  import Board from './Board.svelte'
  import Dice from './Dice.svelte'
  import Library from './Library.svelte'
  import type { DiceGroup, Point, Role, Roll, Snapshot, TableView } from './types'

  const diceWindow = new URLSearchParams(window.location.search).has('dados')
  const boardURL = window.location.pathname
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
  let sessionMarker: string | null = null
  let generation = 0
  let pollEnabled = true
  let pollInFlight: Promise<void> | undefined

  const isMaster = $derived(role === 'mestre')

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

  function resetSession() {
    generation++
    role = undefined
    sessionName = ''
    table = ''
    snapshot = undefined
    cursor = 0
    privateCursor = 0
    sessionMarker = null
    publicQueue = []
    privateQueue = []
    publicHistory = []
    privateHistory = []
    menuOpen = false
    renameOpen = false
    accessCode = ''
    loginName = ''
    newName = ''
    connecting = false
    syncError = ''
    actionError = ''
  }

  function synchronize(): Promise<void> {
    if (pollInFlight) return pollInFlight
    if (!pollEnabled) return Promise.resolve()
    const activeGeneration = generation
    const initial = !snapshot
    const query = new URLSearchParams()
    if (snapshot) {
      query.set('after', String(cursor))
      query.set('revision', String(snapshot.revision))
    }
    if (diceWindow) {
      if (initial) query.set('after', '0')
      query.set('privateAfter', String(privateCursor))
    }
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
        if (!role) {
          accessCode = ''
          loginName = ''
          actionError = ''
        }
        sessionMarker = marker
        role = view.role
        sessionName = view.name
        table = view.table
        maxDice = view.maxDice
        if (view.state) snapshot = view.state
        cursor = view.cursor
        if (view.private) privateCursor = view.private.cursor
        const publicRolls = view.events.map(event => event.roll)
        const privateRolls = view.private?.rolls ?? []
        if (initial && diceWindow) {
          publicHistory = publicRolls.reverse()
          privateHistory = privateRolls.reverse()
        } else {
          if (publicRolls.length) publicQueue = [...publicQueue, ...publicRolls]
          if (privateRolls.length) privateQueue = [...privateQueue, ...privateRolls]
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

  function openDice(event: MouseEvent) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const link = event.currentTarget as HTMLAnchorElement
    const popup = window.open(link.href, '_blank', 'popup,width=720,height=760')
    if (!popup) return // Let the browser open the link in a tab.
    closeMenu(event)
    popup.opener = null
    popup.focus()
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

  function changeBoard(action: () => Promise<Response>): Promise<boolean> {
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

  function completePublicRoll(result: Roll) {
    publicHistory = diceWindow ? [result, ...publicHistory] : [result]
    publicQueue = publicQueue.slice(1)
  }

  function completePrivateRoll(result: Roll) {
    privateHistory = [result, ...privateHistory]
    privateQueue = privateQueue.slice(1)
  }

  function move(id: string, point: Point) {
    return changeBoard(() => sessionJSON(`/tokens/${id}/mover`, point))
  }
</script>

<svelte:window onstorage={syncTheme} onkeydown={(event) => {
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

{#snippet publicDice()}
  <Dice title="Dados públicos" pending={publicQueue} history={publicHistory} {maxDice} {theme}
    onroll={diceWindow ? (dice) => roll(dice, false) : undefined} oncomplete={completePublicRoll} />
{/snippet}

<header class="topbar">
  <div class="brand">
    <span class="sigil" aria-hidden="true">✦</span>
    <h1>{table ? `${diceWindow ? 'Dados' : 'Mesa'}: ${table}` : diceWindow ? 'Dados da mesa' : 'Mesa de RPG'}</h1>
  </div>
  {#if role}
    <details class="session-menu" bind:open={menuOpen}>
      <summary bind:this={menuSummary}>{sessionName}</summary>
      <nav aria-label="Menu da mesa" class="menu-options">
        <a href={boardURL} aria-current={diceWindow ? undefined : 'page'} onclick={diceWindow ? undefined : closeMenu}>Mesa</a>
        {#if diceWindow}
          <a href="?dados" aria-current="page" onclick={closeMenu}>Dados</a>
        {:else}
          <a href="?dados" target="_blank" rel="noopener" onclick={openDice}>Dados</a>
        {/if}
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
      </nav>
    </details>
  {:else}
    {@render themeControl()}
  {/if}
</header>

<main>
  {#if syncError}<p class="banner" role="status">{syncError} Tentando reconectar…</p>{/if}
  {#if actionError}<p class="banner" role="alert">{actionError}</p>{/if}

  {#if snapshot && role}
    {#if diceWindow}
      <div class:master={isMaster}>
        <div class="dice-layout">
          {@render publicDice()}
          {#if isMaster}
            <Dice title="Dados privados" pending={privateQueue} history={privateHistory} {maxDice} {theme}
              onroll={(dice) => roll(dice, true)} oncomplete={completePrivateRoll} />
          {/if}
        </div>
      </div>
    {:else}
      <div class="layout" class:master={isMaster}>
        <div class="table">
          <Board board={snapshot.board} {isMaster} onmove={move} />
          {@render publicDice()}
        </div>
        {#if isMaster && snapshot.library && snapshot.tokenSizeOptions}
          <Library library={snapshot.library} tokens={snapshot.board.tokens} tokenSizeOptions={snapshot.tokenSizeOptions}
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
        {/if}
      </div>
    {/if}
  {:else if connecting}
    <p class="panel login" role="status">Conectando à mesa…</p>
  {:else}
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

<style>
  .brand h1 { overflow-wrap: anywhere; }
  .session-menu { position: relative; min-width: 0; }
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
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: .45rem;
    box-shadow: 0 2px 7px var(--shadow);
  }
  .menu-options a { padding: .45rem .65rem; border-radius: .45rem; }
  .menu-options a[aria-current] { background: var(--control); font-weight: 650; }
  .menu-options a:hover, .session-menu summary:hover { background: var(--control-hover); }
  .menu-options a:hover { color: var(--text); }
  .rename-form { display: grid; gap: .35rem; }
  .theme-choice { display: grid; gap: .25rem; }
</style>
