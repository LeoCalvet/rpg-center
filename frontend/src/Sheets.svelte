<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import CharacterSheet from './CharacterSheet.svelte'
  import GenericSheet from './GenericSheet.svelte'
  import type { Character, CharacterRules, DiceGroup, RPGSettings, Sheet, SheetLibrary, TablePlayer } from './types'

  let { isMaster, settings, marker, initialSheetId = null, players = [], onprepare, onsaved }: {
    isMaster: boolean
    settings: RPGSettings
    marker: string | null
    initialSheetId?: string | null
    players?: TablePlayer[]
    onprepare: (dice: DiceGroup[]) => void
    onsaved?: () => void
  } = $props()

  let library = $state.raw<SheetLibrary>()
  let rules = $state.raw<CharacterRules>()
  let sheet = $state<Sheet>()
  let busy = $state(false)
  let error = $state('')
  let status = $state('')
  let folderID = $state('geral')
  let folderName = $state('')
  let editFolder = $state(false)
  let portrait = $state<File>()
  let portraitInput = $state<HTMLInputElement>()

  function newCharacter(): Character {
    return {
      ready: false, age: 0, generation: '', origin: '', occupation: '', personal: ['', ''],
      collective: '', adoptedPurpose: '', instincts: Object.fromEntries((rules?.instincts ?? []).map(name => [name, 1])),
      training: {}, upgrades: {}, features: [], featureNotes: '', advancedApproved: false,
      assimilation: settings.initialAssimilation, determinationSpent: 0, assimilationSpent: 0,
      damage: 0, mutations: '', package: '', extras: [], inventory: '', notes: '',
    }
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    busy = true
    error = ''
    status = ''
    try {
      await action()
    } catch (failure) {
      error = errorText(failure)
    } finally {
      busy = false
    }
  }

  async function reload() {
    const response = await request('/fichas', {}, marker)
    library = await response.json()
  }

  function useSheet(data: Sheet) {
    if (data.system === 'assimilacao') {
      const character = data.character ?? newCharacter()
      character.instincts ??= newCharacter().instincts
      character.training ??= {}
      character.upgrades ??= {}
      character.features ??= []
      character.extras ??= []
      data.character = character
    } else data.modules ??= []
    sheet = data
  }

  async function open(id: string) {
    const response = await request(`/fichas/${encodeURIComponent(id)}`, {}, marker)
    useSheet(await response.json())
    portrait = undefined
  }

  onMount(() => {
    void run(async () => {
      await reload()
      if (settings.system === 'assimilacao') {
        rules = await (await request('/fichas/regras', {}, marker)).json()
      }
      if (initialSheetId && library?.sheets.some(s => s.id === initialSheetId)) {
        await open(initialSheetId)
      } else {
        const first = library?.sheets[0]
        if (!isMaster && first) await open(first.id)
      }
    })
  })

  function create() {
    error = ''
    status = ''
    portrait = undefined
    useSheet({ id: '', name: '', description: '', folderId: folderID, version: 0, system: settings.system })
  }

  function save(finalize = false) {
    return run(async () => {
      if (!sheet) return
      const draft = $state.snapshot(sheet)
      if (draft.character && finalize) draft.character.ready = true
      const path = draft.id ? `/fichas/${encodeURIComponent(draft.id)}` : '/fichas'
      const response = await sendJSON(path, draft, draft.id ? 'PUT' : 'POST', marker)
      useSheet(await response.json())
      if (sheet && portrait) {
        const upload = await request(`/fichas/${encodeURIComponent(sheet.id)}/retrato`, { method: 'POST', body: portrait }, marker)
        useSheet(await upload.json())
        portrait = undefined
        if (portraitInput) portraitInput.value = ''
      }
      status = finalize ? 'Ficha concluída.' : 'Ficha salva.'
      onsaved?.()
    })
  }

  function back() {
    sheet = undefined
    portrait = undefined
    void run(reload)
  }

  function changeFolder(remove: boolean) {
    return run(async () => {
      if (remove) {
        await request(`/pastas-fichas/${encodeURIComponent(folderID)}`, { method: 'DELETE' }, marker)
        folderID = 'geral'
      } else {
        const path = editFolder ? `/pastas-fichas/${encodeURIComponent(folderID)}` : '/pastas-fichas'
        await sendJSON(path, { name: folderName }, editFolder ? 'PATCH' : 'POST', marker)
      }
      folderName = ''
      editFolder = false
      await reload()
    })
  }

  function portraitURL(id: string, version?: number) {
    return `/api/fichas/${encodeURIComponent(id)}/retrato${version ? `?v=${version}` : ''}`
  }
</script>

<section class="panel sheet">
  <div class="section-title">
    <h2>{isMaster ? 'Biblioteca de fichas' : 'Minha ficha'}</h2>
    {#if isMaster && sheet}<button type="button" class="secondary" onclick={back} disabled={busy}>Voltar à biblioteca</button>{/if}
  </div>
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if !library}
    <p role="status">{busy ? 'Carregando fichas…' : 'Não foi possível abrir as fichas.'}</p>
  {:else if sheet}
    <form class="editor" onsubmit={(event) => { event.preventDefault(); void save() }}>
      <fieldset class="editor" disabled={busy}>
        <div class="identity">
          {#if sheet.portrait}<img class="portrait" src={portraitURL(sheet.id, sheet.version)} alt={`Retrato de ${sheet.name}`} />{/if}
          <div class="editor">
            <label>Nome do personagem <input bind:value={sheet.name} maxlength="120" required /></label>
            <label>Descrição <textarea rows="3" bind:value={sheet.description}></textarea></label>
            <label>Retrato opcional
              <input type="file" accept="image/png,image/jpeg,image/gif" bind:this={portraitInput}
                onchange={(event) => portrait = event.currentTarget.files?.[0]} />
            </label>
            {#if isMaster}
              <label>Pasta
                <select bind:value={sheet.folderId}>{#each library.folders as folder}<option value={folder.id}>{folder.name}</option>{/each}</select>
              </label>
              {#if players.length}
                <label>Dono (Jogador)
                  <select bind:value={sheet.owner}>
                    <option value="">Ficha do Mestre / NPC</option>
                    {#each players as p (p.reference)}
                      <option value={p.reference}>{p.name} ({p.reference})</option>
                    {/each}
                  </select>
                </label>
              {/if}
            {/if}
          </div>
        </div>
        {#if sheet.character && rules}
          <CharacterSheet character={sheet.character} {rules} {settings} {isMaster} {onprepare} />
        {:else if sheet.modules}
          <GenericSheet bind:modules={sheet.modules} />
        {/if}
        <div class="actions">
          <button>{sheet.character && !sheet.character.ready ? 'Salvar rascunho' : 'Salvar ficha'}</button>
          {#if sheet.character && !sheet.character.ready}
            <button type="button" disabled={!sheet.name.trim()} onclick={() => save(true)}>Concluir ficha</button>
          {/if}
        </div>
      </fieldset>
      {#if status}<p role="status">{status}</p>{/if}
    </form>
  {:else if isMaster}
    <div class="library-controls">
      <label>Pasta de fichas
        <select bind:value={folderID} onchange={() => { editFolder = false; folderName = '' }}>
          {#each library.folders as folder}<option value={folder.id}>{folder.name}</option>{/each}
        </select>
      </label>
      <button type="button" onclick={create}>Criar ficha</button>
      {#if folderID !== 'geral'}
        <button type="button" class="secondary" onclick={() => {
          editFolder = true
          folderName = library?.folders.find(folder => folder.id === folderID)?.name ?? ''
        }}>Renomear pasta</button>
        <button type="button" class="secondary" disabled={busy}
          onclick={() => changeFolder(true)}>Excluir pasta vazia</button>
      {/if}
    </div>
    <form class="library-controls" onsubmit={(event) => { event.preventDefault(); void changeFolder(false) }}>
      <label>{editFolder ? 'Novo nome' : 'Nome da nova pasta'} <input bind:value={folderName} required maxlength="120" /></label>
      <button disabled={busy}>{editFolder ? 'Salvar nome' : 'Criar pasta'}</button>
    </form>
    <div class="cards">
      {#each library.sheets.filter(card => card.folderId === folderID) as card (card.id)}
        <button type="button" class="secondary card" disabled={busy} onclick={() => run(() => open(card.id))}>
          {#if card.portrait}<img src={portraitURL(card.id)} alt="" />{/if}
          <strong>{card.name}</strong>
          {#if card.owner}<small>Ficha de jogador</small>{/if}
          {#if card.excerpt}<span>{card.excerpt}</span>{/if}
        </button>
      {:else}
        <p class="muted">Não há fichas nesta pasta.</p>
      {/each}
    </div>
  {:else if !busy && library.sheets.length === 0}
    <button type="button" onclick={create}>Criar personagem</button>
  {/if}
</section>

<style>
  .editor, label { display: grid; gap: .55rem; min-width: 0; }
  fieldset { padding: 0; border: 0; margin: 0; }
  .actions, .library-controls { display: flex; align-items: end; flex-wrap: wrap; gap: .55rem; }
  .library-controls { margin-block: .75rem; }
  .identity { display: flex; flex-wrap: wrap; align-items: start; gap: .75rem; }
  .identity > .editor { flex: 1; min-width: min(100%, 16rem); }
  .portrait { width: 8rem; aspect-ratio: 1; object-fit: cover; border-radius: .5rem; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill,minmax(min(100%,16rem),1fr)); gap: .65rem; }
  .card { display: grid; align-content: start; gap: .35rem; min-height: 7rem; padding: .65rem; text-align: start; overflow-wrap: anywhere; }
  .card img { width: 100%; aspect-ratio: 16 / 8; object-fit: cover; border-radius: .3rem; }
  .card span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; font-weight: 400; }
</style>
