<script lang="ts">
  import { untrack } from 'svelte'
  import DiceTray from './DiceTray.svelte'
  import { assimilationIcons, faceIcons } from './assimilation-icons'
  import { diceResults, rollDuration, rollExpression, rollResult, symbolCounts } from './roll'
  import type { DiceGroup, DiceResult, Roll } from './types'

  let { title, pending, history, maxDice, theme, accent = 'blue', assimilation = false, faceTable = [], initialDice = [],
    ownRoll, onroll, oncomplete }: {
    title: string
    pending: Roll[]
    history: Roll[]
    maxDice: number
    theme: 'light' | 'dark'
    accent?: string
    assimilation?: boolean
    faceTable?: string[]
    initialDice?: DiceGroup[]
    ownRoll?: Roll
    onroll: (dice: DiceGroup[]) => Promise<boolean>
    oncomplete: (roll: Roll) => void
  } = $props()

  const allSymbols = [
    { sides: 4, outline: 'M16 2 30 28H2Z', facets: 'M16 2v18L2 28m14-8 14 8' },
    { sides: 6, outline: 'M16 2 29 9v14l-13 7-13-7V9Z', facets: 'm3 9 13 7 13-7M16 16v14' },
    { sides: 8, outline: 'M16 2 29 16 16 30 3 16Z', facets: 'M3 16h26M16 2l5 14-5 14' },
    { sides: 10, outline: 'M16 2 29 13 25 22 16 30 7 22 3 13Z', facets: 'm16 2 7 17-7 11-7-11Zm-13 11 6 6 7 4 7-4 6-6' },
    { sides: 12, outline: 'M16 2 25 5 30 13 28 23 20 29H12L4 23 2 13 7 5Z', facets: 'm16 8 9 6-4 10H11L7 14Zm0-6v6M2 13l5 1m18 0 5-1M4 23l7 1m10 0 7-1' },
    { sides: 20, outline: 'M16 2 29 9v14l-13 7-13-7V9Z', facets: 'M16 7 25 22H7Zm0-5v5M3 9l13-2 13 2M3 23l4-1 9 8 9-8 4 1M3 9l4 13m18 0 4-13' },
    { sides: 100, outline: 'M10 3 20 8 20 19 10 25 1 19 1 8ZM23 12l8 5v8l-8 5-8-5v-3l5-3v-5Z', facets: 'm1 8 9 5 10-5m-10 5v12m10-6 3 2 8-4m-8 4v9' },
  ]
  const symbols = $derived(assimilation ? allSymbols.filter(symbol => [6, 10, 12].includes(symbol.sides)) : allSymbols)
  let selected = $state<{ id: number; symbol: (typeof allSymbols)[number] }[]>([])
  let nextId = 0
  untrack(() => {
    for (const { sides, count } of initialDice) {
      const symbol = symbols.find(item => item.sides === sides)
      if (symbol) for (let index = 0; index < count && selected.length < maxDice; index++) {
        selected.push({ id: nextId++, symbol })
      }
    }
  })
  let submitting = $state(false)
  let selection = $state<{ kept: number[]; limit: number; adjustments: { S: number; A: number; P: number } }>()
  const ownFaces = $derived(ownRoll ? diceResults(ownRoll).flatMap(group =>
    (group.symbols ?? []).map(face => ({ sides: group.sides, face }))) : [])
  const selectedSides = $derived(selected.map(die => die.symbol.sides))
  const groups = $derived(symbols.map(({ sides }) => ({
    sides, count: selectedSides.filter(selectedSide => selectedSide === sides).length,
  })))
  const current = $derived(pending[0])
  $effect(() => {
    const result = ownRoll
    selection = result ? { kept: [], limit: 1, adjustments: { S: 0, A: 0, P: 0 } } : undefined
  })

  function addDie(symbol: (typeof allSymbols)[number]) {
    if (!current && !submitting && selected.length < maxDice) selected.push({ id: nextId++, symbol })
  }

  function removeDie(id: number) {
    if (!current && !submitting) selected = selected.filter(die => die.id !== id)
  }

  function removeLastDie(sides: number) {
    const die = selected.filter(die => die.symbol.sides === sides).at(-1)
    if (die) removeDie(die.id)
  }

  async function submitRoll(event: SubmitEvent) {
    event.preventDefault()
    if (submitting || current || selected.length === 0) return
    submitting = true
    try {
      await onroll(groups.filter(group => group.count > 0))
    } finally {
      submitting = false
    }
  }

  $effect(() => {
    const result = current
    if (!result) return
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = window.setTimeout(() => oncomplete(result), reducedMotion ? 0 : rollDuration)
    return () => window.clearTimeout(timer)
  })
</script>

{#snippet dieIcon(symbol: (typeof allSymbols)[number])}
  <svg viewBox="0 0 32 32" aria-hidden="true">
    <path d={symbol.outline} fill="var(--dice-body)" stroke="var(--dice-edge)" />
    <path d={symbol.facets} fill="none" stroke="var(--dice-ink)" opacity=".65" />
  </svg>
{/snippet}

{#snippet faceMarks(face: string)}
  {#each faceIcons(face) as icon}
    {@render faceIcon(icon)}
  {:else}
    {@render faceIcon()}
  {/each}
{/snippet}

{#snippet rolledFaces(groups: DiceResult[])}
  <span class="rolled-faces">
    {#each groups as group}
      <span>d{group.sides}:</span>
      {#each group.symbols ?? [] as face}
        <span class="rolled-face">{@render faceMarks(face)}</span>
      {/each}
    {/each}
  </span>
{/snippet}

{#snippet faceIcon(icon?: (typeof assimilationIcons)[keyof typeof assimilationIcons])}
  <svg class="face-icon" viewBox="0 0 32 32" role="img" aria-label={icon?.label ?? 'Face vazia'}>
    {#if icon}
      <path d={icon.path} fill="currentColor" fill-rule="evenodd" />
    {:else}
      <circle cx="16" cy="16" r="2" fill="currentColor" />
    {/if}
  </svg>
{/snippet}

  <section class="workbench" aria-label={title}>
    <header class="dice-header">
      <h2>{title}</h2>
      <details class="history">
        <summary>Histórico</summary>
        <div class="history-panel">
          <h3>Histórico de rolagens</h3>
          {#if history.length}
            <ul class="results" aria-label="Histórico de rolagens">
              {#each history as result (result)}
                <li>
                  {result.author} · {rollExpression(result)} ·
                  {#if result.assimilation}
                    {@render rolledFaces(diceResults(result))}
                  {:else}
                    {rollResult(result)}
                  {/if}
                </li>
              {/each}
            </ul>
          {:else}
            <p class="muted">Nenhuma rolagem para mostrar.</p>
          {/if}
        </div>
      </details>
    </header>
    <div class="roll-table" role="group" aria-label="Tabuleiro de dados">
      <DiceTray roll={current} {theme} {accent} {selectedSides} {assimilation} {faceTable}
        onremove={(index) => {
          const die = selected[index]
          if (die) removeDie(die.id)
        }}>
        {#snippet fallback()}
          {#if selected.length && !current}
            <ul class="selected-dice" aria-label="Dados selecionados">
              {#each selected as die (die.id)}
                <li>
                  <button type="button" class="secondary selected-die" style:--float-delay={`${-(die.id % 7) * .23}s`}
                    aria-label={`Remover este d${die.symbol.sides}`} onclick={() => removeDie(die.id)}>
                    {@render dieIcon(die.symbol)}
                    <span>d{die.symbol.sides}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        {/snippet}
      </DiceTray>
      {#if current}
        <p class="table-caption">{current.author} rolando {rollExpression(current)}…</p>
      {:else if history[0]}
        {@const result = history[0]}
        <div class="table-caption result-badge">
          {#if result.assimilation}
            {@render rolledFaces(diceResults(result))}
          {:else}
            <strong>{result.value}</strong>
          {/if}
          <span>{result.author} · {rollExpression(result)}</span>
        </div>
      {:else if !selected.length}
        <p class="table-caption">Adicione um dado para começar.</p>
      {/if}
    </div>
    <form class="dice-dock" onsubmit={submitRoll}>
      <fieldset aria-label="Tipos de dado" disabled={submitting || Boolean(current)}>
        <div class="dice-picker">
          {#each symbols as symbol, index (symbol.sides)}
            <div class="die-option">
              <button type="button" class="secondary add-die" aria-label={`Adicionar d${symbol.sides}`}
                disabled={selected.length >= maxDice} onclick={() => addDie(symbol)}>
                {@render dieIcon(symbol)}
                <span>d{symbol.sides}</span>
              </button>
              {#if groups[index].count}
                <button type="button" class="subtract-die remove-action" aria-label={`Remover um d${symbol.sides}`}
                  onclick={() => removeLastDie(symbol.sides)}>−</button>
              {/if}
            </div>
          {/each}
        </div>
      </fieldset>
      <div class="dice-actions">
        <button class="roll-button" disabled={submitting || Boolean(current) || selected.length === 0}>Rolar</button>
        <button type="button" class="remove-action" disabled={submitting || Boolean(current) || selected.length === 0}
          onclick={() => selected = []}>Remover todos</button>
      </div>
      <p class="muted" aria-live="polite">
        {selected.length} de {maxDice} dados selecionados
        {#if selected.length}· Clique num dado flutuante para removê-lo{/if}
      </p>
      {#if assimilation}
        <ul class="face-legend muted" aria-label="Símbolos de Assimilação">
          <li>{@render faceIcon(assimilationIcons.S)} <span aria-hidden="true">Sucesso</span></li>
          <li>{@render faceIcon(assimilationIcons.A)} <span aria-hidden="true">Adaptação</span></li>
          <li>{@render faceIcon(assimilationIcons.P)} <span aria-hidden="true">Pressão</span></li>
          <li>{@render faceIcon()} <span aria-hidden="true">Face vazia</span></li>
        </ul>
      {/if}
    </form>
    {#if assimilation && selection && ownFaces.length && !current}
      {@const kept = selection.kept}
      <section class="private-result" aria-label="Resultado privado">
        <h3>Seus dados mantidos</h3>
        <p class="muted">A seleção e o resultado abaixo só aparecem para você.</p>
        <label>Limite de dados a manter
          <input type="number" min="1" max={ownFaces.length} value={selection.limit}
            onchange={(event) => {
              if (!selection) return
              selection.limit = Math.min(ownFaces.length, Math.max(1, Number(event.currentTarget.value) || 1))
              selection.kept = selection.kept.slice(0, selection.limit)
            }} />
        </label>
        <div class="dice-picker">
          {#each ownFaces as die, index}
            <button type="button" class="secondary face-pick" aria-pressed={kept.includes(index)}
              disabled={!kept.includes(index) && kept.length >= selection.limit}
              onclick={() => {
                if (!selection) return
                selection.kept = kept.includes(index) ? kept.filter(item => item !== index) : [...kept, index]
              }}>
              d{die.sides} {@render faceMarks(die.face)}
            </button>
          {/each}
        </div>
        {#if kept.length}
          <details>
            <summary>Ajustar símbolos manualmente</summary>
            <label>Sucessos <input type="number" step="1" bind:value={selection.adjustments.S} /></label>
            <label>Adaptações <input type="number" step="1" bind:value={selection.adjustments.A} /></label>
            <label>Pressões <input type="number" step="1" bind:value={selection.adjustments.P} /></label>
          </details>
          <p role="status"><strong>{symbolCounts(kept.map(index => ownFaces[index].face), selection.adjustments)}</strong></p>
        {/if}
      </section>
    {/if}
    <p class="sr-only" aria-live="polite">
      {#if history[0]}{history[0].author} · {rollExpression(history[0])} · {rollResult(history[0])}{/if}
    </p>
  </section>

<style>
  .face-legend { display: flex; flex-wrap: wrap; gap: .4rem 1rem; list-style: none; margin: 0; padding: 0; }
  .face-legend li, .face-pick { display: inline-flex; align-items: center; gap: .3rem; }
  .face-icon { width: 1.2rem; height: 1.2rem; flex: none; }
  .rolled-faces { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .25rem; }
  .rolled-face { display: inline-flex; padding: .1rem .2rem; border: 1px solid var(--line); border-radius: .3rem; }
  .private-result { display: grid; justify-items: start; gap: .5rem; border-top: 1px solid var(--line); padding: .8rem; }
  .private-result button[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .workbench {
    display: grid;
    grid-template-rows: auto minmax(19rem, 1fr) auto;
    min-height: calc(100svh - 7rem);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 1rem;
  }
  .dice-header, .dice-dock { padding: .7rem clamp(.55rem, 2vw, 1.25rem); background: var(--background); }
  .dice-header { display: flex; align-items: center; justify-content: space-between; gap: .7rem; border-radius: 1rem 1rem 0 0; }
  .history { position: relative; }
  .history summary { cursor: pointer; padding: .4rem .8rem; border-radius: 2rem; background: var(--control); }
  .history-panel {
    position: absolute;
    z-index: 1;
    inset-inline-end: 0;
    top: calc(100% + .65rem);
    width: min(25rem, 78vw);
    max-height: min(29rem, 60svh);
    overflow: auto;
    padding: .85rem;
    background: var(--background);
    border: 1px solid var(--line);
    border-radius: .75rem;
    box-shadow: 0 .25rem 1rem var(--shadow);
  }
  .roll-table {
    display: grid;
    position: relative;
    place-items: center;
    isolation: isolate;
    background-image: radial-gradient(ellipse at center, var(--background), var(--surface));
  }
  .table-caption {
    position: absolute;
    inset-block-start: .75rem;
    max-width: 85%;
    padding: .4rem .85rem;
    border: 1px solid var(--line);
    border-radius: 1rem;
    background: var(--background);
    text-align: center;
    overflow-wrap: anywhere;
    pointer-events: none;
  }
  .result-badge { display: grid; gap: .1rem; }
  .result-badge strong { color: var(--accent); font-size: 1.55rem; line-height: 1; }
  .result-badge span { font-size: .8rem; }
  .dice-dock { display: grid; justify-items: center; gap: .55rem; border-radius: 0 0 1rem 1rem; text-align: center; }
  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  .dice-picker, .selected-dice { display: flex; justify-content: center; flex-wrap: wrap; gap: .4rem; }
  .die-option { display: flex; align-items: center; gap: .2rem; }
  .die-option button { padding: .3rem .55rem; border-radius: 2rem; border-color: var(--line); }
  .die-option .subtract-die { min-width: 2.2rem; }
  .dice-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: .45rem; }
  .remove-action { background: var(--danger); color: var(--on-accent); border-radius: 2rem; }
  button.remove-action:hover:not(:disabled) { background: var(--danger); text-decoration: underline; }
  .roll-button { min-height: 3rem; min-width: min(12rem, 100%); border-radius: 2rem; font-size: 1.15rem; }
  .add-die, .selected-die { display: inline-flex; align-items: center; gap: .2rem; }
  svg { width: 1.7rem; height: 1.7rem; }
  .selected-dice { z-index: 0; padding: 4rem .4rem .55rem; margin: 0; list-style: none; }
  .selected-die { padding: .22rem .45rem; }
  .selected-die svg { animation: float-die 2s ease-in-out var(--float-delay) infinite; }
  @keyframes float-die { 50% { transform: translateY(-.28rem); } }
  @media (prefers-reduced-motion: reduce) { .selected-die svg { animation: none; } }
  .results { display: grid; gap: .4rem; padding: 0; margin: .35rem 0 0; }
  .results li { padding: .3rem .55rem; overflow-wrap: anywhere; list-style-position: inside; border-radius: .4rem; border: 1px solid var(--line); }
  .results li:first-child { border-color: var(--accent); font-weight: 700; }
  .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
