<script lang="ts">
  import { onMount } from 'svelte'
  import { errorText, request, sendJSON } from './api'
  import Board3DModelPreview from './Board3DModelPreview.svelte'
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
  let previewId = $state('')
  let busy = $state(false)
  let error = $state('')
  let renaming = $state<string>()
  let lifecycle: AbortController

  const previewModel = $derived.by(() => {
    if (!library) return null
    if (previewId) {
      const found = library.models.find(m => m.id === previewId)
      if (found) return found
    }
    if (selected) {
      const found = library.models.find(m => m.id === selected)
      if (found) return found
    }
    return library.models.find(m => m.source === 'ia') ?? library.models[0] ?? null
  })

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

  // Atualiza automaticamente a cada 3s enquanto a aba está aberta para captar modelos novos ou editados em modelos-ia/.
  $effect(() => {
    if (!open) return
    const timer = window.setInterval(() => {
      if (!busy && !document.hidden) void load().catch(() => undefined)
    }, 3000)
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

  function chooseModel(id: string) {
    previewId = id
    onselect(id)
  }
</script>

<aside class="library-split" aria-label="Biblioteca de modelos 3D">
  <div class="list-col">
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
        <details class="folder" open={aiFolder || folder.id === 'formas-basicas'}>
          <summary>
            <span>{folder.name}</span>
            {#if aiFolder}<span class="ai-tag">IA</span>{/if}
            <span class="count-tag">{models.length}</span>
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
                  class:previewing={previewModel?.id === model.id}
                  title={model.description || model.name}
                  onclick={() => chooseModel(model.id)}
                  onmouseenter={() => { previewId = model.id }}
                >
                  <span class="model-name">{model.name}</span>
                  {#if sizeLabel(model)}<span class="meta-badge">{sizeLabel(model)}</span>{/if}
                </button>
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
  </div>

  <div class="preview-col">
    <Board3DModelPreview {marker} model={previewModel} onEquip={chooseModel} />
  </div>
</aside>

<style>
  .library-split {
    padding: .7rem .8rem;
    display: grid;
    grid-template-columns: minmax(15rem, 1fr) minmax(17rem, 20.5rem);
    gap: .85rem;
    align-items: start;
  }
  .list-col {
    display: grid;
    gap: .42rem;
    min-width: 0;
  }
  .preview-col {
    position: sticky;
    top: 0;
  }
  .top-row { display: flex; gap: .35rem; align-items: center; }
  .cube-btn { flex: 1; display: flex; justify-content: space-between; align-items: center; gap: .4rem; }
  .refresh-btn { min-width: 2.05rem; padding-inline: .45rem; font-size: .95rem; }
  details { border-top: 1px solid var(--line); padding-top: .45rem; }
  summary {
    cursor: pointer;
    font-weight: 650;
    font-size: .83rem;
    display: flex;
    align-items: center;
    gap: .4rem;
  }
  .ai-tag {
    font-size: .64rem;
    font-weight: 700;
    padding: .04rem .34rem;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    letter-spacing: .04em;
  }
  .count-tag {
    margin-inline-start: auto;
    font-size: .7rem;
    color: var(--muted);
    font-weight: 600;
  }
  form, li { display: grid; gap: .3rem; margin-block: .34rem; }
  ul { list-style: none; padding: 0; margin: 0; }
  .folder-actions { display: flex; flex-wrap: wrap; gap: .3rem; margin-block: .3rem; }
  .model-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .4rem;
    text-align: start;
    width: 100%;
    padding: .36rem .55rem;
    font-size: .82rem;
  }
  .model-btn.previewing {
    border-color: var(--line-strong);
  }
  .model-btn[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
  }
  .model-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta-badge {
    font-size: .7rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    flex: none;
  }
  .compact-row { margin-block: .22rem; }
  .muted { color: var(--muted); font-size: .8rem; }
  @media (max-width: 780px) {
    .library-split {
      grid-template-columns: 1fr;
    }
    .preview-col {
      position: static;
      order: -1;
    }
  }
</style>
