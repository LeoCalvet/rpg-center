<script lang="ts">
  import type { SheetModule } from './types'

  let { modules = $bindable() }: { modules: SheetModule[] } = $props()

  function move(index: number, offset: number) {
    const next = [...modules]
    const destination = index + offset
    ;[next[index], next[destination]] = [next[destination], next[index]]
    modules = next
  }
</script>

<div class="modules">
  {#each modules as module, index}
    <details open class:wide={module.wide}>
      <summary>{module.title || `Módulo ${index + 1}`}</summary>
      <div class="fields">
        <label>Título do módulo <input bind:value={module.title} /></label>
        <div class="actions">
          <button type="button" class="secondary" disabled={index === 0} onclick={() => move(index, -1)}>Subir</button>
          <button type="button" class="secondary" disabled={index === modules.length - 1} onclick={() => move(index, 1)}>Descer</button>
          <button type="button" class="secondary" onclick={() => module.wide = !module.wide}>
            {module.wide ? 'Estreitar' : 'Ampliar'}
          </button>
          <button type="button" class="remove" onclick={() => modules.splice(index, 1)}>Remover módulo</button>
        </div>
        {#each module.fields as field, fieldIndex}
          <fieldset class="fields">
            <legend>Campo {fieldIndex + 1}</legend>
            <label>Nome <input bind:value={field.label} /></label>
            <label>Categoria <input bind:value={field.category} /></label>
            <label>Texto <textarea rows="3" bind:value={field.text}></textarea></label>
            <button type="button" class="remove" onclick={() => module.fields.splice(fieldIndex, 1)}>Remover campo</button>
          </fieldset>
        {/each}
        <button type="button" class="secondary" onclick={() => module.fields.push({ label: '', category: '', text: '' })}>Adicionar campo</button>
      </div>
    </details>
  {/each}
</div>
<button type="button" class="secondary" onclick={() => modules.push({ title: '', wide: false, fields: [] })}>Adicionar módulo</button>

<style>
  .modules, .fields { display: grid; gap: .65rem; }
  details, fieldset { min-width: 0; padding: .65rem; border: 1px solid var(--line); border-radius: .5rem; }
  summary { cursor: pointer; overflow-wrap: anywhere; font-weight: 650; }
  details > .fields { margin-block-start: .55rem; }
  label { display: grid; gap: .2rem; }
  .actions { display: flex; flex-wrap: wrap; gap: .35rem; }
  .remove { background: var(--danger); }
  @media (min-width: 48rem) {
    .modules { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .wide { grid-column: 1 / -1; }
  }
</style>
