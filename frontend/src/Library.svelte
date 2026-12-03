<script lang="ts">
  import { tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { imageURL } from './types'
  import type { BoardToken, Folder, Library, Token } from './types'

  let {
    library, tokens, tokenSizeOptions, onsetbackground, oncreatefolder, onrenamefolder, onremovefolder,
    oncreatetoken, onfolder, onplace, onlock, onremove, onresize, movementBlocked, onmovement,
  }: {
    library: Library
    tokens: BoardToken[]
    tokenSizeOptions: number[]
    onsetbackground: (image: File) => Promise<boolean>
    oncreatefolder: (name: string) => Promise<boolean>
    onrenamefolder: (id: string, name: string) => Promise<boolean>
    onremovefolder: (id: string) => Promise<boolean>
    oncreatetoken: (data: FormData) => Promise<boolean>
    onfolder: (id: string, folderId: string) => Promise<boolean>
    onplace: (id: string) => Promise<boolean>
    onlock: (id: string, locked: boolean) => Promise<boolean>
    onremove: (id: string) => Promise<boolean>
    onresize: (id: string, sizePercent: number) => Promise<boolean>
    movementBlocked: boolean
    onmovement: (blocked: boolean) => Promise<boolean>
  } = $props()

  const formats = 'image/png,image/jpeg,image/gif'
  let uploading = $state(false)
  let creatingFolder = $state(false)
  let creatingToken = $state(false)
  let editingFolder = $state<string>()
  let renamingFolder = $state(false)
  let deletingFolder = $state(false)
  let savingMovement = $state(false)
  let folderNameInput = $state<HTMLInputElement>()
  const resizing = new SvelteSet<string>()
  const placed = $derived(new Map(tokens.map(token => [token.id, token])))

  async function setBackground(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const image = new FormData(form).get('image')
    if (!(image instanceof File) || uploading) return
    uploading = true
    if (await onsetbackground(image)) form.reset()
    uploading = false
  }

  async function createFolder(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    if (creatingFolder) return
    creatingFolder = true
    const name = String(new FormData(form).get('name'))
    if (await oncreatefolder(name)) form.reset()
    creatingFolder = false
  }

  async function startRename(folder: Folder) {
    if (renamingFolder) return
    editingFolder = folder.id
    await tick()
    folderNameInput?.focus()
  }

  async function renameFolder(event: SubmitEvent, folder: Folder) {
    event.preventDefault()
    if (renamingFolder) return
    const form = event.currentTarget as HTMLFormElement
    const name = String(new FormData(form).get('name'))
    renamingFolder = true
    try {
      if (await onrenamefolder(folder.id, name)) editingFolder = undefined
    } finally {
      renamingFolder = false
    }
  }

  async function removeFolder(folder: Folder) {
    if (deletingFolder || !window.confirm(`Excluir a pasta “${folder.name}”?`)) return
    deletingFolder = true
    try {
      await onremovefolder(folder.id)
    } finally {
      deletingFolder = false
    }
  }

  async function createToken(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    if (creatingToken) return
    creatingToken = true
    if (await oncreatetoken(new FormData(form))) form.reset()
    creatingToken = false
  }

  async function changeFolder(event: Event, token: Token) {
    const select = event.currentTarget as HTMLSelectElement
    if (!(await onfolder(token.id, select.value))) select.value = token.folderId
  }

  async function changeSize(event: Event, token: BoardToken) {
    const select = event.currentTarget as HTMLSelectElement
    if (resizing.has(token.id)) return
    resizing.add(token.id)
    try {
      if (!(await onresize(token.id, Number(select.value)))) {
        select.value = String(placed.get(token.id)?.sizePercent ?? token.sizePercent)
      }
    } finally {
      resizing.delete(token.id)
    }
  }

  async function changeMovement(event: Event) {
    const checkbox = event.currentTarget as HTMLInputElement
    savingMovement = true
    try {
      await onmovement(checkbox.checked)
    } finally {
      checkbox.checked = movementBlocked
      savingMovement = false
    }
  }
</script>

<aside aria-labelledby="library-title">
  <details class="settings-group">
    <summary>Tabuleiro</summary>
    <form onsubmit={setBackground}>
      <label for="background">Imagem de fundo</label>
      <input id="background" type="file" name="image" accept={formats} required />
      <button disabled={uploading}>Trocar fundo</button>
    </form>
  </details>
  <details>
    <summary>Permissões dos jogadores</summary>
    <label class="permission">
      <input type="checkbox" checked={movementBlocked} disabled={savingMovement} onchange={changeMovement} />
      Bloquear movimento de todos os tokens
    </label>
  </details>
  <h2 id="library-title">Biblioteca</h2>
  <details>
    <summary>Novo token</summary>
    <form onsubmit={createToken}>
      <label for="token-name">Nome do token</label>
      <input id="token-name" name="name" maxlength="120" required />
      <label for="token-folder">Pasta do novo token</label>
      <select id="token-folder" name="folderId">
        {#each library.folders as folder (folder.id)}
          <option value={folder.id}>{folder.name}</option>
        {/each}
      </select>
      <label for="token-image">Imagem do token</label>
      <input id="token-image" type="file" name="image" accept={formats} required />
      <button disabled={creatingToken}>Criar token</button>
    </form>
  </details>
  <details>
    <summary>Nova pasta</summary>
    <form onsubmit={createFolder}>
      <label for="folder-name">Nome da pasta</label>
      <input id="folder-name" name="name" maxlength="120" required />
      <button disabled={creatingFolder}>Criar pasta</button>
    </form>
  </details>
  {#each library.folders as folder (folder.id)}
    {@const folderTokens = library.tokens.filter(token => token.folderId === folder.id)}
    <section class="folder">
      <h3>{folder.name}</h3>
      {#if folder.id !== 'geral'}
        <div class="folder-actions">
          <button type="button" class="secondary" aria-label={`Renomear pasta ${folder.name}`} disabled={renamingFolder}
            onclick={() => startRename(folder)}>Renomear pasta</button>
          <button type="button" class="secondary" aria-label={`Excluir pasta ${folder.name}`}
            disabled={deletingFolder || folderTokens.length > 0}
            onclick={() => removeFolder(folder)}>Excluir pasta</button>
        </div>
        {#if folderTokens.length}
          <p class="muted">Mova os tokens para outra pasta antes de excluir.</p>
        {/if}
        {#if editingFolder === folder.id}
          <form onsubmit={(event) => renameFolder(event, folder)}>
            <label for={`folder-name-${folder.id}`}>Novo nome da pasta</label>
            <input id={`folder-name-${folder.id}`} bind:this={folderNameInput} name="name" value={folder.name} maxlength="120" required />
            <div class="folder-actions">
              <button disabled={renamingFolder}>Salvar nome</button>
              <button type="button" class="secondary" disabled={renamingFolder}
                onclick={() => { editingFolder = undefined }}>Cancelar</button>
            </div>
          </form>
        {/if}
      {/if}
      <ul>
        {#each folderTokens as token (token.id)}
          {@const onBoard = placed.get(token.id)}
          <li>
            <div class="token-info">
              <img src={imageURL(token.mediaId)} alt="" width="32" height="32" loading="lazy" />
              <strong>{token.name}</strong>
            </div>
            <select aria-label={`Pasta de ${token.name}`} value={token.folderId} onchange={(event) => changeFolder(event, token)}>
              {#each library.folders as destination (destination.id)}
                <option value={destination.id}>{destination.name}</option>
              {/each}
            </select>
            {#if onBoard}
              <label for={`size-${token.id}`}>Tamanho</label>
              <select id={`size-${token.id}`} aria-label={`Tamanho de ${token.name}`}
                value={onBoard.sizePercent} disabled={resizing.has(token.id)}
                onchange={(event) => changeSize(event, onBoard)}>
                {#each tokenSizeOptions as size (size)}
                  <option value={size}>{size}%</option>
                {/each}
              </select>
            {/if}
            <div class="token-actions">
              {#if onBoard}
                <button type="button" class="secondary" aria-label={`${onBoard.locked ? 'Desbloquear' : 'Bloquear'} ${token.name}`}
                  onclick={() => onlock(token.id, !onBoard.locked)}>{onBoard.locked ? 'Desbloquear' : 'Bloquear'}</button>
                <button type="button" class="secondary" aria-label={`Retirar ${token.name} do mapa`}
                  onclick={() => onremove(token.id)}>Retirar</button>
              {:else}
                <button type="button" class="secondary" aria-label={`Colocar ${token.name} no mapa`}
                  onclick={() => onplace(token.id)}>Colocar no mapa</button>
              {/if}
            </div>
          </li>
        {:else}
          <li class="muted">Pasta vazia</li>
        {/each}
      </ul>
    </section>
  {/each}
</aside>

<style>
  aside { min-width: 0; padding: 0 .8rem .8rem; }
  h2 { margin-top: .9rem; }
  form { display: grid; gap: .45rem; margin-block: .7rem; }
  details, .folder { border-top: 1px solid var(--line); padding-top: .75rem; margin-top: .75rem; }
  .settings-group { border-top: 0; margin-top: 0; }
  .permission { display: flex; gap: .55rem; align-items: center; padding-top: .4rem; }
  .permission input { width: auto; min-height: auto; }
  summary { cursor: pointer; font-weight: 700; }
  ul { list-style: none; padding: 0; margin: .35rem 0 0; }
  li { display: grid; gap: .45rem; padding: .5rem 0; }
  .token-info, .token-actions, .folder-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .45rem; }
  .folder-actions { margin-block: .4rem; }
  img { object-fit: cover; border-radius: 50%; background: var(--control); }
</style>
