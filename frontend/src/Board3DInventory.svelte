<script module lang="ts">
  export type HotbarSlot = {
    modelId: string
    color: string
    label: string
  }

  export const cubeWorldColors = [
    { name: 'Grama', color: '#58a846' },
    { name: 'Folhagem', color: '#3b8c42' },
    { name: 'Terra', color: '#8c5d3c' },
    { name: 'Pedra', color: '#8c96a6' },
    { name: 'Pedra escura', color: '#535d6e' },
    { name: 'Madeira', color: '#b07846' },
    { name: 'Madeira escura', color: '#63412a' },
    { name: 'Areia', color: '#dfc17b' },
    { name: 'Água', color: '#38a6d9' },
    { name: 'Tijolo', color: '#b55245' },
    { name: 'Mármore', color: '#eef2f6' },
    { name: 'Bordô', color: '#9e3445' },
    { name: 'Ouro', color: '#e0ac38' },
    { name: 'Ardósia', color: '#3f5e7d' },
  ] as const

  export const cubeWorldShapes = [
    { id: '', name: 'Cubo' },
    { id: 'escada', name: 'Escada' },
    { id: 'laje', name: 'Laje' },
    { id: 'parede', name: 'Parede' },
    { id: 'parede-lateral', name: 'Parede lateral' },
    { id: 'vazado', name: 'Vazado' },
  ] as const
</script>

<script lang="ts">
  import Board3DLibrary from './Board3DLibrary.svelte'
  import Board3DMapJSON from './Board3DMapJSON.svelte'
  import type { Board3D } from './board3d-blocks'
  import type { Board3DLibraryModel } from './board3d-blueprint'

  type InventoryTab = 'blocos' | 'modelos' | 'json'

  let {
    marker,
    open = false,
    saving = false,
    hotbar,
    activeSlot,
    catalogModels,
    onSelectSlot,
    onAssignSlot,
    onCatalog,
    onAppliedMap,
    onClose,
  }: {
    marker: string | null
    open: boolean
    saving: boolean
    hotbar: HotbarSlot[]
    activeSlot: number
    catalogModels: Board3DLibraryModel[]
    onSelectSlot: (index: number) => void
    onAssignSlot: (index: number, slot: HotbarSlot) => void
    onCatalog: (models: Board3DLibraryModel[]) => void
    onAppliedMap: (board: Board3D) => void
    onClose: (resumeLock: boolean) => void
  } = $props()

  let tab = $state<InventoryTab>('blocos')
  let chosenShape = $state('')
  let chosenColor = $state<string>(cubeWorldColors[0].color)

  $effect(() => {
    if (!open) return
    const current = hotbar[activeSlot]
    if (!current) return
    chosenColor = current.color || cubeWorldColors[0].color
    if (cubeWorldShapes.some(s => s.id === current.modelId)) {
      chosenShape = current.modelId
    }
  })

  function colorName(hex: string) {
    return cubeWorldColors.find(c => c.color.toLowerCase() === hex.toLowerCase())?.name ?? hex
  }

  function shapeName(id: string) {
    return cubeWorldShapes.find(s => s.id === id)?.name
      ?? catalogModels.find(m => m.id === id)?.name
      ?? id
  }

  function formatLabel(modelId: string, color: string) {
    if (!modelId) return colorName(color)
    if (cubeWorldShapes.some(s => s.id === modelId)) {
      return `${shapeName(modelId)} · ${colorName(color)}`
    }
    return shapeName(modelId)
  }

  function applyShapeColor(shapeId: string, color: string) {
    chosenShape = shapeId
    chosenColor = color
    onAssignSlot(activeSlot, {
      modelId: shapeId,
      color,
      label: formatLabel(shapeId, color),
    })
  }

  function assignModelFromLibrary(modelId: string) {
    onAssignSlot(activeSlot, {
      modelId,
      color: chosenColor,
      label: formatLabel(modelId, chosenColor),
    })
  }
</script>

{#if open}
  <div
    class="inventory-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Inventário da Mesa 3D"
    tabindex="-1"
    onclick={(event) => { if (event.target === event.currentTarget) onClose(false) }}
    onkeydown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(false) } }}
  >
    <div class="inventory-card">
      <header class="inventory-head">
        <div class="tabs" role="tablist" aria-label="Categorias do inventário">
          <button type="button" role="tab" class="secondary" aria-selected={tab === 'blocos'} onclick={() => { tab = 'blocos' }}>
            Blocos e Formas
          </button>
          <button type="button" role="tab" class="secondary" aria-selected={tab === 'modelos'} onclick={() => { tab = 'modelos' }}>
            Modelos 3D / IA
          </button>
          <button type="button" role="tab" class="secondary" aria-selected={tab === 'json'} onclick={() => { tab = 'json' }}>
            Mapa JSON
          </button>
        </div>
        <button type="button" onclick={() => onClose(true)}>Voltar a construir</button>
      </header>

      <div class="inventory-body">
        {#if tab === 'blocos'}
          <div class="picker-section">
            <p class="section-title">1. Escolha a forma (grade inteira 1×1×1, rotação automática ao mirar)</p>
            <div class="shape-grid">
              {#each cubeWorldShapes as shape (shape.id)}
                <button
                  type="button"
                  class="secondary shape-tile"
                  aria-pressed={chosenShape === shape.id}
                  onclick={() => applyShapeColor(shape.id, chosenColor)}
                >
                  <span class="shape-preview" style:--tile={chosenColor} data-shape={shape.id || 'cubo'}></span>
                  <span>{shape.name}</span>
                </button>
              {/each}
            </div>
          </div>

          <div class="picker-section">
            <p class="section-title">2. Escolha a cor do material (equipa direto no espaço {activeSlot + 1})</p>
            <div class="color-grid">
              {#each cubeWorldColors as swatch (swatch.color)}
                <button
                  type="button"
                  class="secondary color-tile"
                  aria-pressed={chosenColor.toLowerCase() === swatch.color.toLowerCase()}
                  onclick={() => applyShapeColor(chosenShape, swatch.color)}
                >
                  <span class="color-dot" style:background={swatch.color}></span>
                  <span>{swatch.name}</span>
                </button>
              {/each}
              <label class="color-custom">
                <input
                  type="color"
                  value={chosenColor}
                  oninput={(event) => applyShapeColor(chosenShape, (event.currentTarget as HTMLInputElement).value)}
                />
                <span>Cor livre</span>
              </label>
            </div>
          </div>
        {:else if tab === 'modelos'}
          <p class="section-title">Clique em um modelo (incluindo a pasta <code>modelos-ia/</code>) para equipar no espaço {activeSlot + 1}.</p>
          <div class="embedded-panel">
            <Board3DLibrary
              {marker}
              selected={hotbar[activeSlot]?.modelId ?? ''}
              open={open && tab === 'modelos'}
              onselect={assignModelFromLibrary}
              oncatalog={onCatalog}
            />
          </div>
        {:else}
          <div class="embedded-panel">
            <Board3DMapJSON
              {marker}
              disabled={saving}
              onapplied={(board) => {
                onAppliedMap(board)
                onClose(false)
              }}
            />
          </div>
        {/if}
      </div>

      <footer class="inventory-hotbar" aria-label="Barra rápida do inventário">
        <span class="bar-caption">Clique em um espaço (1–9) para trocar onde equipar:</span>
        <div class="mini-slots">
          {#each hotbar as slot, index (index)}
            <button
              type="button"
              class="mini-slot"
              class:active={index === activeSlot}
              aria-pressed={index === activeSlot}
              title={`${index + 1}: ${slot.label}`}
              onclick={() => onSelectSlot(index)}
            >
              <span class="slot-num">{index + 1}</span>
              <span class="slot-swatch" style:background={slot.modelId && !cubeWorldShapes.some(s => s.id === slot.modelId) ? 'var(--accent)' : slot.color}>
                {#if slot.modelId && !cubeWorldShapes.some(s => s.id === slot.modelId)}3D{/if}
              </span>
              <span class="slot-name">{slot.label}</span>
            </button>
          {/each}
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .inventory-backdrop {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: grid;
    place-items: center;
    padding: 3.8rem 1rem 1rem;
    background: color-mix(in srgb, var(--background) 52%, transparent);
    backdrop-filter: blur(8px);
  }
  .inventory-card {
    width: min(56rem, 100%);
    max-height: min(42rem, calc(100dvh - 4.8rem));
    display: grid;
    grid-template-rows: auto 1fr auto;
    background: var(--surface-elevated);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
    overflow: hidden;
  }
  .inventory-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .5rem;
    padding: .75rem 1rem;
    border-bottom: 1px solid var(--line);
    background: var(--surface);
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: .35rem;
  }
  .tabs button[aria-selected='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 650;
  }
  .inventory-body {
    overflow: auto;
    padding: 1rem;
    display: grid;
    gap: 1rem;
    align-content: start;
  }
  .section-title {
    margin: 0 0 .45rem;
    font-size: .82rem;
    color: var(--muted);
    font-weight: 600;
  }
  .shape-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7.4rem, 1fr));
    gap: .45rem;
  }
  .shape-tile {
    display: flex;
    align-items: center;
    gap: .5rem;
    padding: .5rem .65rem;
    text-align: start;
  }
  .shape-tile[aria-pressed='true'],
  .color-tile[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--text);
  }
  .shape-preview {
    width: 1.3rem;
    height: 1.3rem;
    border-radius: .25rem;
    background: var(--tile);
    border: 1px solid color-mix(in srgb, var(--text) 20%, transparent);
    flex: none;
    position: relative;
  }
  .shape-preview[data-shape='laje'] {
    background: linear-gradient(to bottom, transparent 48%, var(--tile) 48%);
  }
  .shape-preview[data-shape='escada'] {
    background: linear-gradient(to top right, var(--tile) 55%, transparent 56%);
  }
  .shape-preview[data-shape='parede'] {
    background: linear-gradient(to right, transparent 28%, var(--tile) 28%, var(--tile) 72%, transparent 72%);
  }
  .shape-preview[data-shape='parede-lateral'] {
    background: linear-gradient(to right, transparent 55%, var(--tile) 55%);
  }
  .shape-preview[data-shape='vazado'] {
    background: radial-gradient(circle, transparent 36%, var(--tile) 38%);
  }
  .color-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
    gap: .4rem;
  }
  .color-tile {
    display: flex;
    align-items: center;
    gap: .5rem;
    padding: .42rem .6rem;
    font-size: .82rem;
    text-align: start;
  }
  .color-dot {
    width: 1.15rem;
    height: 1.15rem;
    border-radius: .25rem;
    border: 1px solid color-mix(in srgb, var(--text) 22%, transparent);
    flex: none;
  }
  .color-custom {
    display: flex;
    align-items: center;
    gap: .45rem;
    padding: .35rem .6rem;
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius-sm);
    font-size: .82rem;
    color: var(--muted);
    cursor: pointer;
  }
  .color-custom input[type='color'] {
    width: 1.35rem;
    height: 1.35rem;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
  }
  .embedded-panel {
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .inventory-hotbar {
    padding: .65rem 1rem .8rem;
    border-top: 1px solid var(--line);
    background: var(--surface);
    display: grid;
    gap: .4rem;
  }
  .bar-caption {
    font-size: .75rem;
    color: var(--muted);
  }
  .mini-slots {
    display: grid;
    grid-template-columns: repeat(9, minmax(0, 1fr));
    gap: .3rem;
  }
  .mini-slot {
    position: relative;
    display: grid;
    justify-items: center;
    gap: .2rem;
    padding: .36rem .2rem .3rem;
    min-height: 3.1rem;
    background: var(--surface-elevated);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
  }
  .mini-slot.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }
  .slot-num {
    position: absolute;
    inset: .12rem auto auto .24rem;
    font-size: .64rem;
    color: var(--muted);
    font-weight: 700;
  }
  .slot-swatch {
    width: 1.25rem;
    height: 1.25rem;
    border-radius: .22rem;
    border: 1px solid color-mix(in srgb, var(--text) 20%, transparent);
    display: grid;
    place-items: center;
    font-size: .56rem;
    font-weight: 800;
    color: #fff;
  }
  .slot-name {
    font-size: .64rem;
    line-height: 1.1;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
  }
  @media (max-width: 680px) {
    .mini-slots {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
