<script lang="ts">
  import { untrack } from 'svelte'
  import DiceTray from './DiceTray.svelte'
  import { assimilationIcons, faceIcons } from './assimilation-icons'
  import { diceResults, rollDuration, rollExpression, rollResult, symbolCounts } from './roll'
  import { playClick, unlockAudio } from './sfx'
  import type { DiceGroup, DiceResult, Roll, System } from './types'

  let {
    title,
    pending,
    history,
    maxDice,
    theme,
    accent = 'blue',
    system = 'generico',
    assimilation = false,
    faceTable = [],
    initialDice = [],
    ownRoll,
    onroll,
    oncomplete,
  }: {
    title: string
    pending: Roll[]
    history: Roll[]
    maxDice: number
    theme: 'light' | 'dark'
    accent?: string
    system?: System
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
  let showPreview = $state(false)
  let replayNonce = $state(0)
  let landedRoll = $state.raw<Roll>()

  untrack(() => {
    for (const { sides, count } of initialDice) {
      const symbol = symbols.find(item => item.sides === sides)
      if (symbol) {
        for (let index = 0; index < count && selected.length < maxDice; index++) {
          selected.push({ id: nextId++, symbol })
        }
      }
    }
    if (selected.length) showPreview = true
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
  const displayedRoll = $derived(current ?? (showPreview ? undefined : landedRoll))
  const canKeepOnTray = $derived(
    Boolean(assimilation && selection && ownFaces.length && !current && displayedRoll?.assimilation),
  )

  $effect(() => {
    const result = ownRoll
    selection = result ? { kept: [], limit: 1, adjustments: { S: 0, A: 0, P: 0 } } : undefined
  })

  $effect(() => {
    if (current) {
      landedRoll = current
      showPreview = false
    }
  })

  function addDie(symbol: (typeof allSymbols)[number]) {
    if (current || submitting || selected.length >= maxDice) return
    unlockAudio()
    playClick(false)
    showPreview = true
    selected.push({ id: nextId++, symbol })
  }

  function removeDie(id: number) {
    if (current || submitting) return
    unlockAudio()
    playClick(false)
    showPreview = true
    selected = selected.filter(die => die.id !== id)
  }

  function removeLastDie(sides: number) {
    const die = selected.filter(item => item.symbol.sides === sides).at(-1)
    if (die) removeDie(die.id)
  }

  function toggleKept(index: number) {
    if (!selection || index < 0 || index >= ownFaces.length) return
    unlockAudio()
    playClick(true)
    const kept = selection.kept
    if (kept.includes(index)) {
      selection.kept = kept.filter(item => item !== index)
    } else if (selection.limit === 1) {
      selection.kept = [index]
    } else if (kept.length >= selection.limit) {
      selection.kept = [...kept.slice(1), index]
    } else {
      selection.kept = [...kept, index]
    }
  }

  async function submitRoll(event: SubmitEvent) {
    event.preventDefault()
    if (submitting || current || selected.length === 0) return
    unlockAudio()
    submitting = true
    showPreview = false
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
      <span class="die-tag">d{group.sides}</span>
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
      <circle cx="16" cy="16" r="2.2" fill="currentColor" />
    {/if}
  </svg>
{/snippet}

<section class="workbench" aria-label={title}>
  <header class="dice-header">
    <div class="header-left">
      <span class="status-dot" aria-hidden="true"></span>
      <h3>{title}</h3>
    </div>
    <div class="header-actions">
      {#if displayedRoll && !current}
        <button
          type="button"
          class="secondary compact"
          title="Rever animação 3D"
          onclick={() => {
            unlockAudio()
            replayNonce++
          }}
        >↻ Rever</button>
      {/if}
      <details class="history">
        <summary>Histórico ({history.length})</summary>
        <div class="history-panel">
          <h4>Histórico de rolagens</h4>
          {#if history.length}
            <ul class="results" aria-label="Histórico de rolagens">
              {#each history as result (result)}
                <li>
                  <span class="result-author">{result.author}</span>
                  <span class="muted">{rollExpression(result)}</span>
                  <span class="result-value">
                    {#if result.assimilation}
                      {@render rolledFaces(diceResults(result))}
                    {:else}
                      {rollResult(result)}
                    {/if}
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="muted">Nenhuma rolagem para mostrar.</p>
          {/if}
        </div>
      </details>
    </div>
  </header>

  <div class="roll-table" role="group" aria-label="Bandeja de dados 3D">
    <DiceTray
      roll={displayedRoll}
      {theme}
      {accent}
      {system}
      {selectedSides}
      {assimilation}
      {faceTable}
      {replayNonce}
      selectable={canKeepOnTray}
      kept={canKeepOnTray && selection ? selection.kept : []}
      onselectdie={toggleKept}
      onremove={(index) => {
        const die = selected[index]
        if (die) removeDie(die.id)
      }}
    >
      {#snippet fallback()}
        {#if selected.length && !current}
          <ul class="selected-dice" aria-label="Dados selecionados">
            {#each selected as die (die.id)}
              <li>
                <button
                  type="button"
                  class="secondary selected-die"
                  style:--float-delay={`${-(die.id % 7) * .23}s`}
                  aria-label={`Remover este d${die.symbol.sides}`}
                  onclick={() => removeDie(die.id)}
                >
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
    {:else if displayedRoll}
      <div class="table-caption result-badge">
        {#if displayedRoll.assimilation}
          {@render rolledFaces(diceResults(displayedRoll))}
        {:else}
          <strong>{displayedRoll.value}</strong>
        {/if}
        <span>{displayedRoll.author} · {rollExpression(displayedRoll)}</span>
      </div>
    {:else if !selected.length}
      <p class="table-caption muted-caption">Escolha os dados abaixo para rolar na mesa.</p>
    {/if}
  </div>

  {#if assimilation && selection && ownFaces.length && !current}
    {@const kept = selection.kept}
    <section class="private-result" aria-label="Seleção de dados mantidos">
      <div class="keep-bar">
        <span>Clique nos dados 3D ou nos botões para manter (<strong>{kept.length}/{selection.limit}</strong>)</span>
        <label class="keep-limit">
          Limite
          <input
            type="number"
            min="1"
            max={ownFaces.length}
            value={selection.limit}
            onchange={(event) => {
              if (!selection) return
              selection.limit = Math.min(ownFaces.length, Math.max(1, Number(event.currentTarget.value) || 1))
              selection.kept = selection.kept.slice(0, selection.limit)
            }}
          />
        </label>
      </div>
      <div class="keep-chips">
        {#each ownFaces as die, index}
          <button
            type="button"
            class="secondary face-pick"
            aria-pressed={kept.includes(index)}
            onclick={() => toggleKept(index)}
          >
            <span class="die-tag">d{die.sides}</span>
            {@render faceMarks(die.face)}
          </button>
        {/each}
      </div>
      {#if kept.length}
        <div class="keep-summary">
          <p role="status"><strong>{symbolCounts(kept.map(index => ownFaces[index].face), selection.adjustments)}</strong></p>
          <details class="manual-adjust">
            <summary>Ajustar símbolos</summary>
            <div class="adjust-grid">
              <label>Sucessos <input type="number" step="1" bind:value={selection.adjustments.S} /></label>
              <label>Adaptações <input type="number" step="1" bind:value={selection.adjustments.A} /></label>
              <label>Pressões <input type="number" step="1" bind:value={selection.adjustments.P} /></label>
            </div>
          </details>
        </div>
      {/if}
    </section>
  {/if}

  <form class="dice-dock" onsubmit={submitRoll}>
    <fieldset aria-label="Tipos de dado" disabled={submitting || Boolean(current)}>
      <div class="dice-picker">
        {#each symbols as symbol, index (symbol.sides)}
          <div class="die-option">
            <button
              type="button"
              class="secondary add-die"
              aria-label={`Adicionar d${symbol.sides}`}
              disabled={selected.length >= maxDice}
              onclick={() => addDie(symbol)}
            >
              {@render dieIcon(symbol)}
              <span>d{symbol.sides}</span>
              {#if groups[index].count}
                <em class="die-count">{groups[index].count}</em>
              {/if}
            </button>
            {#if groups[index].count}
              <button
                type="button"
                class="subtract-die remove-action"
                aria-label={`Remover um d${symbol.sides}`}
                onclick={() => removeLastDie(symbol.sides)}
              >−</button>
            {/if}
          </div>
        {/each}
      </div>
    </fieldset>
    <div class="dice-actions">
      <button class="roll-button" disabled={submitting || Boolean(current) || selected.length === 0}>
        Rolar {selected.length ? `(${selected.length})` : ''}
      </button>
      <button
        type="button"
        class="secondary"
        disabled={submitting || Boolean(current) || selected.length === 0}
        onclick={() => {
          selected = []
          showPreview = false
        }}
      >Limpar</button>
    </div>
    {#if assimilation}
      <ul class="face-legend muted" aria-label="Símbolos de Assimilação">
        <li>{@render faceIcon(assimilationIcons.S)} <span aria-hidden="true">Sucesso</span></li>
        <li>{@render faceIcon(assimilationIcons.A)} <span aria-hidden="true">Adaptação</span></li>
        <li>{@render faceIcon(assimilationIcons.P)} <span aria-hidden="true">Pressão</span></li>
        <li>{@render faceIcon()} <span aria-hidden="true">Vazia</span></li>
      </ul>
    {/if}
  </form>

  <p class="sr-only" aria-live="polite">
    {#if history[0]}{history[0].author} · {rollExpression(history[0])} · {rollResult(history[0])}{/if}
  </p>
</section>

<style>
  .workbench {
    display: grid;
    grid-template-rows: auto auto auto auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
  }
  .dice-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    padding: .55rem .8rem;
    background: var(--surface-recess);
    border-bottom: 1px solid var(--line);
  }
  .header-left, .header-actions { display: flex; align-items: center; gap: .45rem; }
  .status-dot { width: .5rem; height: .5rem; border-radius: 50%; background: var(--accent); flex: none; }
  button.compact { min-height: 1.85rem; padding: .2rem .55rem; font-size: .8rem; }
  .history { position: relative; }
  .history summary {
    cursor: pointer;
    padding: .25rem .6rem;
    border-radius: 999px;
    background: var(--control);
    border: 1px solid var(--line);
    font-size: .8rem;
    font-weight: 600;
    list-style: none;
  }
  .history summary::-webkit-details-marker { display: none; }
  .history-panel {
    position: absolute;
    z-index: 5;
    inset-inline-end: 0;
    top: calc(100% + .45rem);
    width: min(22rem, 84vw);
    max-height: min(22rem, 52svh);
    overflow: auto;
    padding: .75rem;
    background: var(--surface-elevated);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
  }
  .history-panel h4 { margin: 0 0 .45rem; font-size: .88rem; }
  .roll-table {
    position: relative;
    display: grid;
    place-items: center;
    height: clamp(13.5rem, 30svh, 17.5rem);
    isolation: isolate;
    background: var(--dice-tray-outer);
  }
  .table-caption {
    position: absolute;
    inset-block-start: .55rem;
    max-width: 90%;
    padding: .3rem .75rem;
    border: 1px solid var(--hud-border);
    border-radius: 999px;
    background: var(--hud-bg);
    backdrop-filter: blur(8px);
    color: var(--text);
    text-align: center;
    font-size: .82rem;
    overflow-wrap: anywhere;
    pointer-events: none;
    box-shadow: var(--shadow-paper);
  }
  .muted-caption { color: var(--muted); }
  .result-badge { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: .35rem .6rem; }
  .result-badge strong { color: var(--accent); font-size: 1.35rem; line-height: 1; }
  .result-badge span { font-size: .78rem; }

  .private-result {
    display: grid;
    gap: .5rem;
    padding: .65rem .8rem;
    background: var(--surface-elevated);
    border-top: 1px solid var(--line);
  }
  .keep-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .4rem;
    font-size: .8rem;
    color: var(--muted);
  }
  .keep-limit { display: inline-flex; align-items: center; gap: .35rem; }
  .keep-limit input { width: 3.6rem; min-height: 1.75rem; padding: .15rem .35rem; text-align: center; }
  .keep-chips { display: flex; flex-wrap: wrap; gap: .35rem; }
  .face-pick {
    min-height: 1.95rem;
    padding: .2rem .55rem;
    font-size: .8rem;
    display: inline-flex;
    align-items: center;
    gap: .3rem;
  }
  .face-pick[aria-pressed="true"] {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--text);
  }
  .keep-summary {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    font-size: .85rem;
  }
  .manual-adjust summary { cursor: pointer; font-size: .8rem; color: var(--muted); }
  .adjust-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .4rem; margin-top: .35rem; }
  .adjust-grid label { display: grid; gap: .15rem; font-size: .76rem; }
  .adjust-grid input { min-height: 1.8rem; padding: .15rem .35rem; }

  .dice-dock {
    display: grid;
    justify-items: center;
    gap: .55rem;
    padding: .7rem .8rem;
    background: var(--surface);
    border-top: 1px solid var(--line);
  }
  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  .dice-picker, .selected-dice { display: flex; justify-content: center; flex-wrap: wrap; gap: .35rem; }
  .die-option { display: flex; align-items: center; gap: .15rem; }
  .die-option button { padding: .24rem .5rem; border-radius: 999px; font-size: .82rem; }
  .die-count {
    font-style: normal;
    font-size: .74rem;
    font-weight: 700;
    padding: 0 .35rem;
    border-radius: 999px;
    background: var(--accent);
    color: var(--on-accent);
  }
  .die-option .subtract-die { min-width: 1.9rem; padding: .24rem .35rem; }
  .dice-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: .45rem; width: 100%; }
  .remove-action { background: var(--danger); color: var(--on-accent); border-color: transparent; }
  .remove-action:hover:not(:disabled) { background: var(--danger-hover); }
  .roll-button { min-height: 2.45rem; min-width: min(12rem, 100%); border-radius: 999px; font-size: .96rem; }
  .add-die, .selected-die { display: inline-flex; align-items: center; gap: .25rem; }
  svg { width: 1.35rem; height: 1.35rem; }
  .face-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: .3rem .85rem; list-style: none; margin: 0; padding: 0; font-size: .78rem; }
  .face-legend li { display: inline-flex; align-items: center; gap: .25rem; }
  .face-icon { width: 1.05rem; height: 1.05rem; flex: none; }
  .rolled-faces { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .2rem; }
  .die-tag { font-size: .74rem; font-weight: 700; color: var(--muted); }
  .rolled-face { display: inline-flex; padding: .08rem .18rem; border: 1px solid var(--line); border-radius: .3rem; background: var(--surface-elevated); }
  .selected-dice { z-index: 0; padding: 3.2rem .4rem .5rem; margin: 0; list-style: none; }
  .selected-die { padding: .22rem .45rem; }
  .selected-die svg { animation: float-die 2s ease-in-out var(--float-delay) infinite; }
  @keyframes float-die { 50% { transform: translateY(-.24rem); } }
  .results { display: grid; gap: .35rem; padding: 0; margin: 0; list-style: none; }
  .results li {
    display: grid;
    gap: .15rem;
    padding: .4rem .55rem;
    overflow-wrap: anywhere;
    border-radius: var(--radius-sm);
    border: 1px solid var(--line);
    background: var(--surface);
    font-size: .82rem;
  }
  .results li:first-child { border-color: var(--accent); background: var(--accent-soft); }
  .result-author { font-weight: 700; }
  .result-value { font-weight: 600; }
  .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
