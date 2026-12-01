<script lang="ts">
  import { onMount } from 'svelte'
  import type { Snippet } from 'svelte'
  import { diceResults, rollDuration } from './roll'
  import type { DiceScene } from './dice-scene'
  import type { Roll } from './types'

  let { roll, theme, accent, assimilation, faceTable, selectedSides, onremove, fallback }: {
    roll?: Roll
    theme: 'light' | 'dark'
    accent: string
    assimilation: boolean
    faceTable: string[]
    selectedSides?: number[]
    onremove?: (index: number) => void
    fallback?: Snippet
  } = $props()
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
        if (current === revision) scene = createDiceScene(viewport, onremove)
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
    if (theme && accent) scene?.refreshColors()
  })

  $effect(() => {
    if (selectedSides) scene?.preview(selectedSides, assimilation ? faceTable : undefined)
  })

  $effect(() => {
    if (roll) scene?.play(diceResults(roll), rollDuration, roll.assimilation ? faceTable : undefined)
  })
</script>

<div class="tray" bind:this={viewport} hidden={!scene} aria-hidden="true"></div>
{#if !scene}{@render fallback?.()}{/if}

<style>
  .tray {
    border-radius: .55rem;
    overflow: hidden;
    position: absolute;
    inset: 0;
  }
</style>
