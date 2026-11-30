<script lang="ts">
  import { onMount } from 'svelte'
  import { diceResults } from './roll'
  import type { DiceScene } from './dice-scene'
  import type { Roll } from './types'

  let { roll, theme, duration }: { roll?: Roll; theme: 'light' | 'dark'; duration: number } = $props()
  let viewport: HTMLDivElement
  let scene = $state.raw<DiceScene>()

  onMount(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let revision = 0
    async function setup() {
      const current = ++revision
      scene?.dispose()
      scene = undefined
      if (motion.matches) return
      try {
        const { createDiceScene } = await import('./dice-scene')
        if (current === revision) scene = createDiceScene(viewport)
      } catch {
        // The roll status and history also work without WebGL.
      }
    }
    motion.addEventListener('change', setup)
    void setup()
    return () => {
      revision++
      motion.removeEventListener('change', setup)
      scene?.dispose()
    }
  })

  $effect(() => {
    if (theme) scene?.refreshColors()
  })

  $effect(() => {
    if (roll) scene?.play(diceResults(roll), duration)
  })
</script>

<div class="tray" bind:this={viewport} hidden={!scene} aria-hidden="true"></div>

<style>
  .tray {
    width: 100%;
    aspect-ratio: 16 / 10;
    max-height: 25rem;
    margin-block: .65rem;
    background: var(--background);
    border: 1px solid var(--line);
    border-radius: .55rem;
    overflow: hidden;
  }
</style>
