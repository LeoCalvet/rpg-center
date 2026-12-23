<script lang="ts">
  import { errorText, request } from './api'
  import { formatBoard3DAIGuide, sampleBoard3DBlueprint } from './board3d-blueprint'
  import type { Board3DLibraryModel } from './board3d-blueprint'
  import type { Board3D } from './board3d-blocks'

  let {
    marker,
    disabled = false,
    onapplied,
  }: {
    marker: string | null
    disabled?: boolean
    onapplied: (board: Board3D) => void
  } = $props()

  let draft = $state('')
  let busy = $state(false)
  let error = $state('')
  let notice = $state('')

  async function loadFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    error = ''
    notice = ''
    try {
      draft = await file.text()
      notice = `Arquivo "${file.name}" carregado. Revise ou clique em Aplicar mapa.`
    } catch {
      error = 'Não foi possível ler o arquivo selecionado.'
    } finally {
      input.value = ''
    }
  }

  function loadSample() {
    error = ''
    draft = JSON.stringify(sampleBoard3DBlueprint, null, 2)
    notice = 'Exemplo de salão com mezanino carregado. Clique em Aplicar mapa para substituir a cena.'
  }

  async function applyMap(event: SubmitEvent) {
    event.preventDefault()
    if (busy || disabled) return
    const text = draft.trim()
    if (!text) {
      error = 'Cole um JSON ou carregue um arquivo .json antes de aplicar.'
      return
    }
    try {
      JSON.parse(text)
    } catch {
      error = 'O texto não é um JSON válido. Confira vírgulas, aspas e colchetes.'
      return
    }
    if (!window.confirm('Substituir todo o cenário 3D atual por este JSON?')) return

    busy = true
    error = ''
    notice = ''
    try {
      const response = await request('/mesa-3d', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: text,
      }, marker)
      const board: Board3D = await response.json()
      onapplied(board)
      notice = `Cenário aplicado (${board.cells.length} blocos).`
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function downloadCurrent() {
    if (busy) return
    busy = true
    error = ''
    notice = ''
    try {
      const response = await request('/mesa-3d', {}, marker)
      const board: Board3D = await response.json()
      const blob = new Blob([JSON.stringify({ cells: board.cells }, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'mesa-3d.json'
      link.click()
      URL.revokeObjectURL(url)
      notice = `JSON baixado (${board.cells.length} blocos).`
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function copyAIGuide() {
    if (busy) return
    busy = true
    error = ''
    notice = ''
    try {
      const response = await request('/mesa-3d/biblioteca', {}, marker)
      const library: { models: Board3DLibraryModel[] } = await response.json()
      const guide = formatBoard3DAIGuide(library.models)
      if (!navigator.clipboard?.writeText) {
        draft = guide
        notice = 'Área de transferência indisponível; o guia foi colocado na caixa de texto.'
        return
      }
      await navigator.clipboard.writeText(guide)
      notice = 'Guia de prompt copiado. Cole na sua IA para gerar um mapa compatível.'
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }
</script>

<aside class="map-json" aria-label="Importar e exportar mapa JSON">
  <div class="quick-actions">
    <button type="button" class="secondary" onclick={copyAIGuide} disabled={busy}>Copiar guia para IA</button>
    <button type="button" class="secondary" onclick={downloadCurrent} disabled={busy}>Baixar JSON</button>
    <button type="button" class="secondary" onclick={loadSample} disabled={busy}>Carregar exemplo</button>
  </div>

  <form onsubmit={applyMap}>
    <label for="board3d-json-file">Abrir arquivo .json</label>
    <input
      id="board3d-json-file"
      type="file"
      accept=".json,application/json"
      disabled={busy || disabled}
      onchange={loadFile}
    />

    <label for="board3d-json-text">JSON do mapa (ops ou cells)</label>
    <textarea
      id="board3d-json-text"
      bind:value={draft}
      rows="10"
      spellcheck={false}
      placeholder={'{"ops":[{"op":"fill","from":[-4,0,-4],"to":[4,0,4]}]}'}
      disabled={busy || disabled}
    ></textarea>

    <div class="submit-row">
      <button disabled={busy || disabled || !draft.trim()}>
        {busy ? 'Aplicando…' : 'Aplicar mapa'}
      </button>
      <button
        type="button"
        class="secondary"
        disabled={busy || !draft}
        onclick={() => { draft = ''; error = ''; notice = '' }}
      >Limpar</button>
    </div>
  </form>

  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if notice}<p class="status-note" role="status">{notice}</p>{/if}
</aside>

<style>
  .map-json {
    padding: .65rem .8rem;
    display: grid;
    gap: .55rem;
  }
  .quick-actions {
    display: flex;
    flex-wrap: wrap;
    gap: .35rem;
  }
  .quick-actions button {
    min-height: 1.9rem;
    padding: .2rem .55rem;
    font-size: .78rem;
  }
  form {
    display: grid;
    gap: .4rem;
  }
  textarea {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: .78rem;
    line-height: 1.4;
    white-space: pre;
    overflow-x: auto;
  }
  .submit-row {
    display: flex;
    flex-wrap: wrap;
    gap: .35rem;
  }
  .status-note {
    font-size: .8rem;
    color: var(--muted);
  }
</style>
