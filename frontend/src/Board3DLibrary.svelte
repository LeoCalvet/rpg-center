<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import type { Folder } from './types'

  type Model = { id: string; name: string; folderId: string }
  type Library = { folders: Folder[]; models: Model[] }

  let { marker, selected, onselect }: {
    marker: string | null
    selected: string
    onselect: (id: string) => void
  } = $props()

  let library = $state.raw<Library>()
  let busy = $state(false)
  let error = $state('')
  let renaming = $state<string>()
  let lifecycle: AbortController

  onMount(() => {
    lifecycle = new AbortController()
    void load().catch(cause => {
      if (!lifecycle.signal.aborted) error = errorText(cause)
    })
    return () => lifecycle.abort()
  })

  async function load() {
    const response = await request('/mesa-3d/biblioteca', { signal: lifecycle.signal }, marker)
    library = await response.json()
  }

  async function change(action: () => Promise<Response>) {
    if (busy) return false
    busy = true
    error = ''
    try {
      await action()
      await load()
      return true
    } catch (cause) {
      if (!lifecycle.signal.aborted) error = errorText(cause)
      return false
    } finally {
      busy = false
    }
  }

  async function folderForm(event: SubmitEvent, id?: string) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const name = String(new FormData(form).get('name'))
    const endpoint = id ? `/mesa-3d/pastas/${encodeURIComponent(id)}` : '/mesa-3d/pastas'
    if (await change(() => sendJSON(endpoint, { name }, id ? 'PATCH' : 'POST', marker))) {
      form.reset()
      renaming = undefined
    }
  }

  async function upload(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    if (await change(() => request('/mesa-3d/modelos', { method: 'POST', body: new FormData(form) }, marker))) {
      form.reset()
    }
  }

  function remove(folder: Folder) {
    if (!window.confirm(`Excluir a pasta “${folder.name}”?`)) return
    void change(() => request(`/mesa-3d/pastas/${encodeURIComponent(folder.id)}`, { method: 'DELETE' }, marker))
  }

  async function move(event: Event, model: Model) {
    const select = event.currentTarget as HTMLSelectElement
    const folderId = select.value
    if (!await change(() => sendJSON(`/mesa-3d/modelos/${encodeURIComponent(model.id)}`, { folderId }, 'PATCH', marker))) {
      select.value = model.folderId
    }
  }
</script>

<aside aria-label="Biblioteca de modelos 3D">
  <button type="button" class="secondary" aria-pressed={selected === ''} onclick={() => onselect('')}>Cubo fundamental</button>
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if library}
    <details>
      <summary>Importar GLB</summary>
      <form onsubmit={upload}>
        <label for="model-3d-name">Nome do modelo</label>
        <input id="model-3d-name" name="name" maxlength="120" required />
        <label for="model-3d-folder">Pasta</label>
        <select id="model-3d-folder" name="folderId">
          {#each library.folders as folder (folder.id)}
            <option value={folder.id}>{folder.name}</option>
          {/each}
        </select>
        <label for="model-3d-file">Arquivo .glb</label>
        <input id="model-3d-file" type="file" name="model" accept=".glb,model/gltf-binary" required />
        <button disabled={busy}>Importar</button>
      </form>
    </details>
    <details>
      <summary>Nova pasta</summary>
      <form onsubmit={event => folderForm(event)}>
        <label for="folder-3d-name">Nome da pasta</label>
        <input id="folder-3d-name" name="name" maxlength="120" required />
        <button disabled={busy}>Criar pasta</button>
      </form>
    </details>
    {#each library.folders as folder (folder.id)}
      {@const models = library.models.filter(model => model.folderId === folder.id)}
      <details class="folder" open={folder.id === 'formas-basicas'}>
        <summary>{folder.name}</summary>
        {#if folder.id !== 'geral'}
          <div class="folder-actions">
            <button type="button" class="secondary" onclick={() => { renaming = folder.id }} disabled={busy}>Renomear</button>
            <button type="button" class="secondary" onclick={() => remove(folder)} disabled={busy || models.length > 0}>Excluir pasta</button>
          </div>
        {/if}
        {#if renaming === folder.id}
          <form onsubmit={event => folderForm(event, folder.id)}>
            <label for={`folder-3d-${folder.id}`}>Novo nome</label>
            <input id={`folder-3d-${folder.id}`} name="name" value={folder.name} maxlength="120" required />
            <button disabled={busy}>Salvar nome</button>
            <button type="button" class="secondary" onclick={() => { renaming = undefined }}>Cancelar</button>
          </form>
        {/if}
        <ul>
          {#each models as model (model.id)}
            <li>
              <button type="button" class="secondary" aria-pressed={selected === model.id} onclick={() => onselect(model.id)}>{model.name}</button>
              <select aria-label={`Pasta de ${model.name}`} value={model.folderId} disabled={busy} onchange={event => move(event, model)}>
                {#each library.folders as destination (destination.id)}
                  <option value={destination.id}>{destination.name}</option>
                {/each}
              </select>
            </li>
          {:else}
            <li class="muted">Pasta vazia</li>
          {/each}
        </ul>
      </details>
    {/each}
  {:else if !error}
    <p role="status">Carregando biblioteca…</p>
  {/if}
</aside>

<style>
  aside { padding: .65rem .8rem; }
  details { border-top: 1px solid var(--line); padding-top: .65rem; margin-top: .65rem; }
  summary { cursor: pointer; font-weight: 650; }
  form, li { display: grid; gap: .4rem; margin-block: .5rem; }
  ul { list-style: none; padding: 0; margin: 0; }
  .folder-actions { display: flex; flex-wrap: wrap; gap: .35rem; margin-block: .35rem; }
  button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); }
</style>
