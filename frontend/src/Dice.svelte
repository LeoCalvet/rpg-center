<script lang="ts">
  import DiceTray from './DiceTray.svelte'
  import { rollExpression, rollResult } from './roll'
  import type { DiceGroup, Roll } from './types'

  let { title, pending, history, maxDice, theme, onroll, oncomplete }: {
    title: string
    pending: Roll[]
    history: Roll[]
    maxDice: number
    theme: 'light' | 'dark'
    onroll?: (dice: DiceGroup[]) => Promise<boolean>
    oncomplete: (roll: Roll) => void
  } = $props()

  const dice = [4, 6, 8, 10, 12, 20, 100]
  let counts = $state<Partial<Record<number, number>>>(Object.fromEntries(dice.map(sides => [sides, 0])))
  let submitting = $state(false)
  const groups = $derived(dice.map(sides => ({ sides, count: counts[sides] ?? 0 })))
  const total = $derived(groups.reduce((sum, group) => sum + group.count, 0))
  const invalid = $derived(groups.some(group => group.count < 0 || !Number.isInteger(group.count)))
  const current = $derived(pending[0])
  const duration = $derived(onroll ? 1450 : 550)

  async function submitRoll(event: SubmitEvent) {
    event.preventDefault()
    if (!onroll || submitting || invalid || total < 1 || total > maxDice) return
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
    const timer = window.setTimeout(() => oncomplete(result), duration)
    return () => window.clearTimeout(timer)
  })
</script>

<section class="panel" aria-label={title}>
  <h2>{title}</h2>
  {#if onroll}
    <form onsubmit={submitRoll}>
      <fieldset>
        <legend>Quantidade por tipo de dado</legend>
        <div class="dice-counts">
          {#each dice as sides}
            <label>
              d{sides}
              <input type="number" min="0" max={maxDice} step="1" aria-label={`Quantidade de d${sides}`} bind:value={counts[sides]} />
            </label>
          {/each}
        </div>
      </fieldset>
      <p class="muted">Selecione até {maxDice} dados por rolagem. Selecionados: {total}.</p>
      <button disabled={submitting || invalid || total < 1 || total > maxDice}>Rolar</button>
    </form>
    <DiceTray roll={current} {theme} {duration} />
  {/if}
  <div class="roll-status">
    {#if current}
      {#key current}
        <span class="die spinning" aria-hidden="true">◆</span>
        <span>{current.author} rolando {rollExpression(current)}…</span>
      {/key}
    {:else if history.length === 0}
      <span class="muted">Nenhuma rolagem para mostrar.</span>
    {/if}
  </div>
  {#if onroll}
    <h3>Histórico de rolagens</h3>
    {#if history.length}
      <ul class="results" aria-label="Histórico de rolagens">
        {#each history as result (result)}
          <li>{result.author} · {rollExpression(result)} · {rollResult(result)}</li>
        {/each}
      </ul>
    {/if}
  {/if}
  <p class:sr-only={Boolean(onroll)} class="latest" aria-live="polite">
    {#if history[0]}{history[0].author} · {rollExpression(history[0])} · {rollResult(history[0])}{/if}
  </p>
</section>

<style>
  form { display: grid; gap: .45rem; margin-block: .65rem; }
  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  legend { margin-bottom: .35rem; }
  .dice-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(3.6rem, 1fr)); gap: .4rem; }
  .dice-counts label { display: grid; gap: .2rem; }
  .roll-status { display: flex; align-items: center; gap: .65rem; min-height: 2rem; overflow-wrap: anywhere; }
  .die { color: var(--die); font-size: 1.35rem; display: inline-block; }
  .spinning { animation: roll 550ms ease-out; }
  @keyframes roll {
    0% { transform: rotate(0) scale(.7); }
    55% { transform: rotate(245deg) scale(1.45); }
    100% { transform: rotate(360deg) scale(1); }
  }
  @media (prefers-reduced-motion: reduce) { .spinning { animation: none; } }
  .results { display: grid; gap: .4rem; padding: 0; margin: .35rem 0 0; }
  .results li, .latest { padding: .3rem .55rem; overflow-wrap: anywhere; }
  .results li { list-style-position: inside; border-radius: .4rem; border: 1px solid var(--line); }
  .results li:first-child { border-color: var(--accent); font-weight: 700; }
  .latest:empty { padding: 0; }
  .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
