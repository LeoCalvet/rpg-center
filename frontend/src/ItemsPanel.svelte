<script lang="ts">
  import { errorText, request, sendJSON } from './api'
  import { imageURL } from './types'
  import type { Handout, InventoryItem, ItemsState, TablePlayer } from './types'

  let {
    isMaster,
    marker,
    stateData,
    players = [],
    defaultTarget = '',
    onRefresh,
  }: {
    isMaster: boolean
    marker: string | null
    stateData: ItemsState
    players?: TablePlayer[]
    defaultTarget?: string
    onRefresh: () => void | Promise<void>
  } = $props()

  let title = $state('')
  let description = $state('')
  let quantity = $state(1)
  let target = $state('')
  let addToInventory = $state(true)
  let showOnScreen = $state(true)
  let imageFile = $state<File | null>(null)
  let fileInput = $state<HTMLInputElement>()
  let zoomedImage = $state<{ title: string; imageId: string; text?: string } | null>(null)
  let busy = $state(false)
  let error = $state('')
  let notice = $state('')

  $effect(() => {
    if (defaultTarget) target = defaultTarget
  })

  function playerName(ref: string) {
    if (!ref) return 'Mestre'
    return players.find(p => p.reference === ref)?.name ?? ref
  }

  async function uploadImageIfSelected(): Promise<string> {
    if (!imageFile) return ''
    const res = await request('/itens/imagem', { method: 'POST', body: imageFile }, marker)
    const data: { imageId: string } = await res.json()
    return data.imageId
  }

  async function sendMasterItemOrHandout(event: SubmitEvent) {
    event.preventDefault()
    if (!title.trim() || busy) return
    busy = true
    error = ''
    notice = ''
    try {
      const imageId = await uploadImageIfSelected()
      const targetList = target ? [target] : []
      const allPlayerRefs = players.map(p => p.reference)

      if (showOnScreen) {
        await sendJSON('/pistas', {
          title: title.trim(),
          text: description.trim(),
          imageId,
          targets: targetList,
          active: true,
          addToInventory,
          inventoryOwners: targetList.length ? targetList : allPlayerRefs,
        }, 'POST', marker)
        notice = target
          ? `Pista enviada para ${playerName(target)}.`
          : 'Pista exibida para toda a mesa.'
      } else {
        const owners = targetList.length ? targetList : allPlayerRefs
        await sendJSON('/itens', {
          owners,
          name: title.trim(),
          quantity: Math.max(1, Math.round(Number(quantity) || 1)),
          description: description.trim(),
          imageId,
        }, 'POST', marker)
        notice = target
          ? `Item enviado para a mochila de ${playerName(target)}.`
          : 'Item enviado para a mochila dos jogadores.'
      }
      title = ''
      description = ''
      quantity = 1
      imageFile = null
      if (fileInput) fileInput.value = ''
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function createOwnItem(event: SubmitEvent) {
    event.preventDefault()
    if (!title.trim() || busy) return
    busy = true
    error = ''
    try {
      const imageId = await uploadImageIfSelected()
      await sendJSON('/itens', {
        name: title.trim(),
        quantity: Math.max(1, Math.round(Number(quantity) || 1)),
        description: description.trim(),
        imageId,
      }, 'POST', marker)
      title = ''
      description = ''
      quantity = 1
      imageFile = null
      if (fileInput) fileInput.value = ''
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function changeQuantity(item: InventoryItem, delta: number) {
    if (busy) return
    const nextQty = item.quantity + delta
    busy = true
    error = ''
    try {
      if (nextQty <= 0) {
        await request(`/itens/${encodeURIComponent(item.id)}`, { method: 'DELETE' }, marker)
      } else {
        await sendJSON(`/itens/${encodeURIComponent(item.id)}`, { quantity: nextQty }, 'PATCH', marker)
      }
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function removeItem(id: string) {
    if (busy) return
    busy = true
    error = ''
    try {
      await request(`/itens/${encodeURIComponent(id)}`, { method: 'DELETE' }, marker)
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function toggleHandout(handout: Handout) {
    if (busy) return
    busy = true
    error = ''
    try {
      await sendJSON(`/pistas/${encodeURIComponent(handout.id)}`, { active: !handout.active }, 'PATCH', marker)
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }

  async function removeHandout(id: string) {
    if (busy) return
    busy = true
    error = ''
    try {
      await request(`/pistas/${encodeURIComponent(id)}`, { method: 'DELETE' }, marker)
      await onRefresh()
    } catch (cause) {
      error = errorText(cause)
    } finally {
      busy = false
    }
  }
</script>

<div class="items-panel">
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if notice}<p class="ok-banner" role="status">{notice}</p>{/if}

  {#if isMaster}
    <form class="composer" onsubmit={sendMasterItemOrHandout}>
      <h3>Enviar item ou pista para jogador</h3>
      <div class="row-2">
        <label>
          Nome / título
          <input bind:value={title} placeholder="Ex.: Mapa do Pátio Antigo, Chave de Ferro…" maxlength="120" required />
        </label>
        <label>
          Destinatário
          <select bind:value={target}>
            <option value="">Todos os jogadores</option>
            {#each players as p (p.reference)}
              <option value={p.reference}>{p.name} ({p.reference}){p.online ? ' · online' : ''}</option>
            {/each}
          </select>
        </label>
      </div>
      <label>
        Descrição / texto da pista
        <textarea rows="2" bind:value={description} maxlength="2000" placeholder="O que o jogador encontra ao investigar…"></textarea>
      </label>
      <div class="row-2">
        <label>
          Imagem opcional (mapa, carta, desenho)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            bind:this={fileInput}
            onchange={(e) => { imageFile = (e.currentTarget as HTMLInputElement).files?.[0] ?? null }}
          />
        </label>
        {#if !showOnScreen}
          <label>
            Quantidade
            <input type="number" min="1" max="9999" bind:value={quantity} />
          </label>
        {/if}
      </div>
      <div class="check-group">
        <label class="check-inline">
          <input type="checkbox" bind:checked={addToInventory} />
          <span>Salvar na mochila do jogador</span>
        </label>
        <label class="check-inline">
          <input type="checkbox" bind:checked={showOnScreen} />
          <span>Exibir na tela agora (Pista / Mapa)</span>
        </label>
      </div>
      <button disabled={busy || (!addToInventory && !showOnScreen)}>
        {busy ? 'Enviando…' : showOnScreen ? 'Enviar e mostrar agora' : 'Enviar para mochila'}
      </button>
    </form>

    {#if stateData.handouts.length}
      <section class="section-block">
        <h3>Pistas e mapas compartilhados</h3>
        <div class="card-list">
          {#each stateData.handouts as handout (handout.id)}
            <article class="item-row">
              {#if handout.imageId}
                <button
                  type="button"
                  class="thumb-btn"
                  onclick={() => { zoomedImage = { title: handout.title, imageId: handout.imageId!, text: handout.text } }}
                >
                  <img src={imageURL(handout.imageId)} alt={handout.title} />
                </button>
              {/if}
              <div class="item-info">
                <div class="item-head">
                  <strong>{handout.title}</strong>
                  <span class="pill-mini" class:live={handout.active}>{handout.active ? 'Na tela' : 'Oculta'}</span>
                  <span class="pill-mini">
                    {handout.targets?.length ? handout.targets.map(playerName).join(', ') : 'Todos'}
                  </span>
                </div>
                {#if handout.text}<p class="item-desc">{handout.text}</p>{/if}
              </div>
              <div class="row-actions">
                <button type="button" class="secondary mini" disabled={busy} onclick={() => toggleHandout(handout)}>
                  {handout.active ? 'Tirar da tela' : 'Mostrar'}
                </button>
                <button type="button" class="secondary mini danger" disabled={busy} onclick={() => removeHandout(handout.id)}>×</button>
              </div>
            </article>
          {/each}
        </div>
      </section>
    {/if}

    <section class="section-block">
      <h3>Mochilas dos jogadores ({stateData.items.length})</h3>
      {#if !stateData.items.length}
        <p class="muted empty-copy">Nenhum item distribuído ou criado ainda.</p>
      {:else}
        <div class="card-list">
          {#each stateData.items as item (item.id)}
            <article class="item-row">
              {#if item.imageId}
                <button
                  type="button"
                  class="thumb-btn"
                  onclick={() => { zoomedImage = { title: item.name, imageId: item.imageId!, text: item.description } }}
                >
                  <img src={imageURL(item.imageId)} alt={item.name} />
                </button>
              {/if}
              <div class="item-info">
                <div class="item-head">
                  <strong>{item.name}</strong>
                  <span class="pill-mini">×{item.quantity}</span>
                  <span class="pill-mini">{playerName(item.owner)}</span>
                </div>
                {#if item.description}<p class="item-desc">{item.description}</p>{/if}
              </div>
              <button type="button" class="secondary mini danger" disabled={busy} onclick={() => removeItem(item.id)}>Remover</button>
            </article>
          {/each}
        </div>
      {/if}
    </section>
  {:else}
    <section class="section-block">
      <h3>Minha mochila ({stateData.items.length})</h3>
      {#if !stateData.items.length}
        <p class="muted empty-copy">Sua mochila está vazia. Itens e pistas enviados pelo Mestre aparecerão aqui.</p>
      {:else}
        <div class="card-list">
          {#each stateData.items as item (item.id)}
            <article class="item-row" class:highlight={item.fromMaster && !item.seen}>
              {#if item.imageId}
                <button
                  type="button"
                  class="thumb-btn"
                  title="Ampliar imagem"
                  onclick={() => { zoomedImage = { title: item.name, imageId: item.imageId!, text: item.description } }}
                >
                  <img src={imageURL(item.imageId)} alt={item.name} />
                </button>
              {/if}
              <div class="item-info">
                <div class="item-head">
                  <strong>{item.name}</strong>
                  {#if item.fromMaster}<span class="pill-mini live">Mestre</span>{/if}
                </div>
                {#if item.description}<p class="item-desc">{item.description}</p>{/if}
              </div>
              <div class="qty-controls">
                <button type="button" class="secondary mini" disabled={busy} onclick={() => changeQuantity(item, -1)}>-</button>
                <span class="qty-val">{item.quantity}</span>
                <button type="button" class="secondary mini" disabled={busy} onclick={() => changeQuantity(item, 1)}>+</button>
              </div>
            </article>
          {/each}
        </div>
      {/if}
    </section>

    <form class="composer" onsubmit={createOwnItem}>
      <h3>Adicionar item pessoal</h3>
      <div class="row-2">
        <label>
          Nome do item
          <input bind:value={title} placeholder="Ex.: Lanterna, Corda 10m, Anotações…" maxlength="120" required />
        </label>
        <label>
          Quantidade
          <input type="number" min="1" max="9999" bind:value={quantity} />
        </label>
      </div>
      <label>
        Descrição
        <textarea rows="2" bind:value={description} maxlength="2000" placeholder="Detalhes opcionais…"></textarea>
      </label>
      <button disabled={busy}>{busy ? 'Salvando…' : 'Adicionar à mochila'}</button>
    </form>
  {/if}
</div>

{#if zoomedImage}
  <div class="zoom-backdrop" role="dialog" aria-modal="true" aria-label={zoomedImage.title} tabindex="-1" onclick={(e) => { if (e.target === e.currentTarget) zoomedImage = null }} onkeydown={(e) => { if (e.key === 'Escape') zoomedImage = null }}>
    <div class="zoom-card">
      <header class="zoom-head">
        <h3>{zoomedImage.title}</h3>
        <button type="button" class="secondary mini" onclick={() => { zoomedImage = null }}>Fechar</button>
      </header>
      <img src={imageURL(zoomedImage.imageId)} alt={zoomedImage.title} />
      {#if zoomedImage.text}<p class="zoom-text">{zoomedImage.text}</p>{/if}
    </div>
  </div>
{/if}

<style>
  .items-panel { display: grid; gap: .9rem; }
  .ok-banner {
    margin: 0;
    padding: .5rem .7rem;
    border-radius: var(--radius-sm);
    background: color-mix(in srgb, #22c55e 16%, var(--surface));
    border: 1px solid color-mix(in srgb, #22c55e 45%, transparent);
    font-size: .82rem;
  }
  .composer {
    display: grid;
    gap: .55rem;
    padding: .75rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--surface);
  }
  .composer h3, .section-block h3 { margin: 0; font-size: .9rem; }
  .composer label { display: grid; gap: .22rem; font-size: .78rem; color: var(--muted); font-weight: 600; }
  .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: .5rem; }
  .check-group { display: flex; flex-wrap: wrap; gap: .8rem; }
  .check-inline {
    display: flex !important;
    align-items: center;
    gap: .35rem;
    color: var(--text) !important;
    font-weight: 500 !important;
    cursor: pointer;
  }
  .check-inline input { width: auto; }
  .section-block { display: grid; gap: .5rem; }
  .empty-copy { margin: 0; font-size: .84rem; }
  .card-list { display: grid; gap: .45rem; }
  .item-row {
    display: flex;
    align-items: flex-start;
    gap: .6rem;
    padding: .55rem .65rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }
  .item-row.highlight {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent-soft) 40%, var(--surface));
  }
  .thumb-btn {
    flex: none;
    width: 3.4rem;
    height: 3.4rem;
    padding: 0;
    border-radius: .35rem;
    overflow: hidden;
    border: 1px solid var(--line);
    background: var(--background);
  }
  .thumb-btn img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .item-info { flex: 1 1 auto; min-width: 0; display: grid; gap: .2rem; }
  .item-head { display: flex; flex-wrap: wrap; align-items: center; gap: .3rem; font-size: .86rem; }
  .item-desc { margin: 0; font-size: .78rem; color: var(--muted); white-space: pre-wrap; }
  .pill-mini {
    font-size: .68rem;
    font-weight: 700;
    padding: .06rem .38rem;
    border-radius: 999px;
    background: var(--control);
    color: var(--muted);
  }
  .pill-mini.live { background: var(--accent-soft); color: var(--accent); }
  .row-actions, .qty-controls { display: flex; align-items: center; gap: .25rem; flex: none; }
  .qty-val { min-width: 1.5rem; text-align: center; font-weight: 700; font-size: .84rem; font-variant-numeric: tabular-nums; }
  .mini { min-height: 1.85rem; padding: .15rem .48rem; font-size: .75rem; }
  .danger { color: var(--danger); }

  .zoom-backdrop {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    padding: 1.5rem;
    background: color-mix(in srgb, var(--background) 75%, transparent);
    backdrop-filter: blur(8px);
  }
  .zoom-card {
    max-width: min(56rem, 94vw);
    max-height: 90dvh;
    overflow: auto;
    display: grid;
    gap: .6rem;
    padding: .85rem;
    border-radius: var(--radius-lg);
    background: var(--surface-elevated);
    border: 1px solid var(--hud-border);
    box-shadow: var(--shadow-lifted);
  }
  .zoom-head { display: flex; justify-content: space-between; align-items: center; gap: .6rem; }
  .zoom-head h3 { margin: 0; font-size: 1rem; }
  .zoom-card img { max-width: 100%; max-height: 70dvh; object-fit: contain; border-radius: var(--radius-sm); }
  .zoom-text { margin: 0; font-size: .86rem; white-space: pre-wrap; }

  @media (max-width: 600px) {
    .row-2 { grid-template-columns: 1fr; }
  }
</style>
