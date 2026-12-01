<script lang="ts">
  import { untrack } from 'svelte'
  import { errorText, sendJSON } from './api'
  import type { RPGSettings, System } from './types'

  let { settings, marker, onsaved }: {
    settings: RPGSettings
    marker: string | null
    onsaved: () => Promise<void>
  } = $props()

  let draft = $state(untrack(() => ({ ...settings, colors: { ...settings.colors } })))
  let saving = $state(false)
  let message = $state('')
  let error = $state('')
  const systems: [System, string][] = [['assimilacao', 'Assimilação'], ['generico', 'Genérico']]
  const colors = [
    ['red', 'Vermelho'], ['orange', 'Laranja'], ['yellow', 'Amarelo'], ['green', 'Verde'],
    ['cyan', 'Ciano'], ['blue', 'Azul'], ['purple', 'Roxo'], ['magenta', 'Magenta'],
  ]

  async function save(event: SubmitEvent) {
    event.preventDefault()
    saving = true
    error = ''
    message = ''
    try {
      await sendJSON('/sistema', $state.snapshot(draft), 'PUT', marker)
      await onsaved()
      message = 'Configurações salvas.'
    } catch (failure) {
      error = errorText(failure)
    } finally {
      saving = false
    }
  }
</script>

<section class="panel">
  <h2>Sistema de RPG</h2>
  <form onsubmit={save}>
    <fieldset disabled={saving}>
      <label>Sistema ativo
        <select bind:value={draft.system}>
          {#each systems as [system, title]}<option value={system}>{title}</option>{/each}
        </select>
      </label>
      <fieldset class="palette">
        <legend>Cor de destaque de {systems.find(([system]) => system === draft.system)?.[1]}</legend>
        {#each colors as [color, label]}
          <label class="color" data-accent={color}>
            <input type="radio" name="accent" checked={draft.colors[draft.system] === color}
              onchange={() => draft.colors[draft.system] = color} />
            <span aria-hidden="true"></span>{label}
          </label>
        {/each}
      </fieldset>
      {#if draft.system === 'assimilacao'}
        <label>Assimilação inicial
          <input type="number" min="0" max="10" required bind:value={draft.initialAssimilation} />
        </label>
        <p class="muted">Determinação inicial: {10 - (draft.initialAssimilation ?? 0)}</p>
        <label class="inline"><input type="checkbox" bind:checked={draft.extraEquipment} /> Permitir equipamentos extras ou um artefato</label>
        {#if draft.extraEquipment}
          <label>Teto de Escassez
            <input type="number" min="0" max="6" required bind:value={draft.scarcity} />
          </label>
        {/if}
      {/if}
      <p class="muted">Ao trocar de sistema, as fichas e a cor de cada modo ficam salvas.</p>
      <button>Salvar configurações</button>
    </fieldset>
    {#if error}<p class="banner" role="alert">{error}</p>{/if}
    {#if message}<p role="status">{message}</p>{/if}
  </form>
</section>

<style>
  form { margin-block-start: .75rem; max-width: 42rem; }
  fieldset { display: grid; gap: .65rem; min-width: 0; padding: 0; margin: 0; border: 0; }
  .palette { display: flex; flex-wrap: wrap; gap: .45rem .8rem; }
  legend { margin-block-end: .35rem; }
  label { display: grid; gap: .25rem; }
  .inline, .color { display: flex; align-items: center; gap: .4rem; }
  input[type="checkbox"], input[type="radio"] { width: auto; min-height: 0; }
  .color span { width: 1rem; height: 1rem; border-radius: 50%; background: var(--accent); }
  button { justify-self: start; }
</style>
