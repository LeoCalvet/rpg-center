<script lang="ts">
  import { onMount } from 'svelte'
  import type { Snippet } from 'svelte'
  import { diceResults, rollDuration } from './roll'
  import { playDiceRoll } from './sfx'
  import type { DiceScene } from './dice-scene'
  import type { Roll, System } from './types'

  let {
    roll,
    theme,
    accent,
    system = 'generico',
    assimilation,
    faceTable,
    selectedSides,
    selectable = false,
    kept = [],
    replayNonce = 0,
    onremove,
    onselectdie,
    fallback,
  }: {
    roll?: Roll
    theme: 'light' | 'dark'
    accent: string
    system?: System
    assimilation: boolean
    faceTable: string[]
    selectedSides?: number[]
    selectable?: boolean
    kept?: number[]
    replayNonce?: number
    onremove?: (index: number) => void
    onselectdie?: (index: number) => void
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
        if (current === revision) {
          scene = createDiceScene(
            viewport,
            index => onremove?.(index),
            index => onselectdie?.(index),
          )
        }
      } catch {
        // O resultado e o histórico continuam legíveis sem WebGL.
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
    if (theme && accent && system) scene?.refreshColors()
  })

  $effect(() => {
    if (!scene) return
    const activeRoll = roll
    const _replay = replayNonce
    void _replay
    if (activeRoll) {
      const results = diceResults(activeRoll)
      const count = results.reduce((sum, group) => sum + group.values.length, 0)
      playDiceRoll(count)
      scene.play(results, rollDuration, activeRoll.assimilation ? faceTable : undefined)
      return
    }
    if (selectedSides) {
      scene.preview(selectedSides, assimilation ? faceTable : undefined)
    }
  })

  $effect(() => {
    if (!scene) return
    scene.setSelectable(selectable)
    scene.setKept(kept, selectable || kept.length > 0)
  })
</script>

<div class="tray" bind:this={viewport} hidden={!scene} aria-hidden="true"></div>
{#if !scene}{@render fallback?.()}{/if}

<style>
  .tray {
    border-radius: .6rem;
    overflow: hidden;
    position: absolute;
    inset: 0;
  }
</style>
