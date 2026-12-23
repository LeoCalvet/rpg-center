<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { Folder } from './types'

  type Library = { folders: Folder[]; models: Board3DLibraryModel[] }

  let {
    marker,
    selected,
    open = false,
    onselect,
    oncatalog,
  }: {
    marker: string | null
    selected: string
    open?: boolean
    onselect: (id: string) => void
    oncatalog?: (models: Board3DLibraryModel[]) => void
  } = $props()

  let library = $state.raw<Library>()
  let busy = $state(false)
  let error = $state('')
  let renaming = $state<string>()
  let lifecycle: AbortController

  function isAIFolder(folderId: string) {
    return folderId.startsWith('ia-pasta-')
  }

  function sizeLabel(model: Board3DLibraryModel) {
    if (!model.size) return ''
    return `${model.size.x}×${model.size.y}×${model.size.z}`
  }

  onMount(() => {
    lifecycle = new AbortController()
    void load().catch(cause => {
      if (!lifecycle.signal.aborted) error = errorText(cause)
    })
    return () => lifecycle.abort()
  })

  // Atualiza automaticamente a cada 5s enquanto a biblioteca está aberta para captar novos .glb em modelos-ia/.
  $effect(() => {
    if (!open) return
    const timer = window.setInterval(() => {
      if (!busy && !document.hidden) void load().catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  })

  async function load() {
    const response = await request('/mesa-3d/biblioteca', { signal: lifecycle.signal }, marker)
    const next: Library = await response.json()
    library = next
    oncatalog?.(next.models)
  }

  async function refreshNow() {
    if (busy) return
    busy = true
    error = ''
    try {
      await load()
    } catch (cause) {
      if (!lifecycle.signal.aborted) error = errorText(cause)
    } finally {
      busy = false
    }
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

  async function move(event: Event, model: Board3DLibraryModel) {
    const select = event.currentTarget as HTMLSelectElement
    const folderId = select.value
    if (!await change(() => sendJSON(`/mesa-3d/modelos/${encodeURIComponent(model.id)}`, { folderId }, 'PATCH', marker))) {
      select.value = model.folderId
    }
  }
</script>

<aside aria-label="Biblioteca de modelos 3D">
  <div class="top-row">
    <button type="button" class="secondary cube-btn" aria-pressed={selected === ''} onclick={() => onselect('')}>
      <span>Cubo base</span>
      <span class="meta-badge">1×1×1</span>
    </button>
    <button type="button" class="secondary refresh-btn" title="Recarregar modelos da pasta modelos-ia/" onclick={refreshNow} disabled={busy}>
      ↻
    </button>
  </div>
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if library}
    {@const writableFolders = library.folders.filter(folder => !isAIFolder(folder.id))}
    <details>
      <summary>Importar GLB</summary>
      <form onsubmit={upload}>
        <label for="model-3d-name">Nome do modelo</label>
        <input id="model-3d-name" name="name" maxlength="120" required />
        <label for="model-3d-folder">Pasta</label>
        <select id="model-3d-folder" name="folderId">
          {#each writableFolders as folder (folder.id)}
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
      {@const aiFolder = isAIFolder(folder.id)}
      <details class="folder" open={folder.id === 'formas-basicas' || aiFolder}>
        <summary>
          <span>{folder.name}</span>
          {#if aiFolder}<span class="ai-tag">IA</span>{/if}
        </summary>
        {#if folder.id !== 'geral' && !aiFolder}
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
            <li class:compact-row={model.source === 'ia'}>
              <button
                type="button"
                class="secondary model-btn"
                aria-pressed={selected === model.id}
                title={model.description || model.name}
                onclick={() => onselect(model.id)}
              >
                <span class="model-name">{model.name}</span>
                {#if sizeLabel(model)}<span class="meta-badge">{sizeLabel(model)}</span>{/if}
              </button>
              {#if model.description}
                <p class="model-desc">{model.description}</p>
              {/if}
              {#if model.source !== 'ia'}
                <select aria-label={`Pasta de ${model.name}`} value={model.folderId} disabled={busy} onchange={event => move(event, model)}>
                  {#each writableFolders as destination (destination.id)}
                    <option value={destination.id}>{destination.name}</option>
                  {/each}
                </select>
              {/if}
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
  aside { padding: .6rem .75rem; display: grid; gap: .45rem; }
  .top-row { display: flex; gap: .35rem; align-items: center; }
  .cube-btn { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: .4rem; }
  .refresh-btn { min-width: 2.05rem; padding-inline: .45rem; font-size: .95rem; }
  details { border-top: 1px solid var(--line); padding-top: .5rem; }
  summary {
    cursor: pointer;
    font-weight: 650;
    font-size: .83rem;
    display: flex;
    align-items: center;
    gap: .4rem;
  }
  .ai-tag {
    font-size: .66rem;
    font-weight: 700;
    padding: .05rem .36rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    letter-spacing: .04em;
  }
  form, li { display: grid; gap: .32rem; margin-block: .42rem; }
  ul { list-style: none; padding: 0; margin: 0; }
  .folder-actions { display: flex; flex-wrap: wrap; gap: .3rem; margin-block: .3rem; }
  .model-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .4rem;
    text-align: start;
    width: 100%;
    font-size: .82rem;
  }
  .model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta-badge {
    flex: none;
    font-family: var(--font-mono);
    font-size: .7rem;
    padding: .06rem .35rem;
    border-radius: .3rem;
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .model-desc {
    font-size: .74rem;
    color: var(--muted);
    line-height: 1.35;
  }
  button[aria-pressed="true"] { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
</style>
