<script lang="ts">
  import type { Board3DEntity, Board3DEntityKind } from './board3d-blocks'
  import type { TablePlayer } from './types'

  type SheetOption = { id: string; name: string; owner?: string }

  let {
    entity,
    isMaster,
    playerRef,
    players = [],
    sheets = [],
    busy = false,
    moving = false,
    onClose,
    onSave,
    onStartMove,
    onRotate,
    onDemote,
    onDelete,
    onOpenSheet,
    onSendItem,
  }: {
    entity: Board3DEntity
    isMaster: boolean
    playerRef: string
    players?: TablePlayer[]
    sheets?: SheetOption[]
    busy?: boolean
    moving?: boolean
    onClose: () => void
    onSave: (patch: Record<string, unknown>) => void | Promise<void>
    onStartMove: () => void
    onRotate: () => void | Promise<void>
    onDemote: () => void | Promise<void>
    onDelete: () => void | Promise<void>
    onOpenSheet: (sheetId?: string) => void
    onSendItem: (defaultTarget?: string) => void
  } = $props()

  let name = $state('')
  let kind = $state<Board3DEntityKind>('criatura')
  let owner = $state('')
  let sheetId = $state('')
  let hasHP = $state(false)
  let hp = $state(10)
  let maxHp = $state(10)
  let locked = $state(false)
  let hidden = $state(false)
  let publicNotes = $state('')
  let privateNotes = $state('')
  let lastSyncedId = ''

  $effect(() => {
    const id = entity.id
    // Sincroniza campos quando troca a entidade selecionada ou recebe atualização de PV/estado.
    if (id !== lastSyncedId) {
      lastSyncedId = id
      name = entity.name
      kind = entity.kind
      owner = entity.owner ?? ''
      sheetId = entity.sheetId ?? ''
      publicNotes = entity.publicNotes ?? ''
      privateNotes = entity.privateNotes ?? ''
    }
    hasHP = entity.maxHp !== undefined || entity.hp !== undefined
    hp = entity.hp ?? entity.maxHp ?? 10
    maxHp = entity.maxHp ?? entity.hp ?? 10
    locked = Boolean(entity.locked)
    hidden = Boolean(entity.hidden)
  })

  const canPlayerMove = $derived(
    !isMaster && Boolean(entity.owner) && (entity.owner === '*' || entity.owner === playerRef),
  )

  const hpPercent = $derived(
    hasHP && maxHp > 0 ? Math.max(0, Math.min(100, Math.round((hp / maxHp) * 100))) : 0,
  )

  const kindLabel = $derived(
    entity.kind === 'jogador' ? 'Jogador' : entity.kind === 'criatura' ? 'Criatura / NPC' : 'Objeto',
  )

  function adjustHP(delta: number) {
    const nextMax = Math.max(1, maxHp || 10)
    const nextHp = Math.max(0, Math.min(99999, (hp || 0) + delta))
    hp = nextHp
    maxHp = nextMax
    hasHP = true
    void onSave({ hp: nextHp, maxHp: nextMax })
  }

  function submitMasterChanges(event: SubmitEvent) {
    event.preventDefault()
    const payload: Record<string, unknown> = {
      name: name.trim(),
      kind,
      owner,
      sheetId,
      locked,
      hidden,
      publicNotes,
      privateNotes,
    }
    if (hasHP) {
      payload.hp = Math.max(0, Math.round(Number(hp) || 0))
      payload.maxHp = Math.max(1, Math.round(Number(maxHp) || 1))
    } else {
      payload.clearHp = true
    }
    void onSave(payload)
  }

  function toggleQuickFlag(field: 'locked' | 'hidden') {
    if (field === 'locked') {
      locked = !locked
      void onSave({ locked })
    } else {
      hidden = !hidden
      void onSave({ hidden })
    }
  }
</script>

<aside class="entity-card" aria-label={`Detalhes de ${entity.name}`}>
  <header class="entity-head">
    <div class="title-block">
      <span class="kind-pill" data-kind={entity.kind}>{kindLabel}</span>
      <h3>{entity.name}</h3>
      {#if isMaster && hidden}<span class="tag hidden-tag">Oculto</span>{/if}
      {#if isMaster && locked}<span class="tag lock-tag">Travado</span>{/if}
    </div>
    <button type="button" class="secondary close-mini" aria-label="Fechar cartão" onclick={onClose}>×</button>
  </header>

  {#if hasHP}
    <div class="hp-panel">
      <div class="hp-top">
        <span class="hp-label">Pontos de Vida</span>
        <strong class="hp-nums">{hp} / {maxHp}</strong>
      </div>
      <div class="hp-track" role="progressbar" aria-valuenow={hp} aria-valuemin={0} aria-valuemax={maxHp}>
        <div class="hp-fill" style:width={`${hpPercent}%`} class:low={hpPercent <= 30}></div>
      </div>
      {#if isMaster}
        <div class="hp-quick">
          <button type="button" class="secondary mini-btn" disabled={busy} onclick={() => adjustHP(-5)}>-5</button>
          <button type="button" class="secondary mini-btn" disabled={busy} onclick={() => adjustHP(-1)}>-1</button>
          <button type="button" class="secondary mini-btn" disabled={busy} onclick={() => adjustHP(1)}>+1</button>
          <button type="button" class="secondary mini-btn" disabled={busy} onclick={() => adjustHP(5)}>+5</button>
        </div>
      {/if}
    </div>
  {/if}

  <div class="quick-actions">
    {#if isMaster || canPlayerMove}
      <button
        type="button"
        class:active-action={moving}
        disabled={busy}
        onclick={onStartMove}
      >{moving ? 'Clique no destino…' : isMaster ? 'Mover na mesa' : 'Mover meu boneco'}</button>
    {/if}
    {#if isMaster}
      <button type="button" class="secondary" disabled={busy} onclick={onRotate}>Girar 90°</button>
    {/if}
    {#if isMaster && entity.sheetId}
      <button type="button" class="secondary" onclick={() => onOpenSheet(entity.sheetId)}>Abrir ficha</button>
    {:else if !isMaster && canPlayerMove}
      <button type="button" class="secondary" onclick={() => onOpenSheet(entity.sheetId || undefined)}>Minha ficha</button>
    {/if}
    {#if isMaster}
      <button type="button" class="secondary" onclick={() => onSendItem(entity.owner && entity.owner !== '*' ? entity.owner : undefined)}>Enviar item/pista</button>
    {/if}
  </div>

  {#if !isMaster}
    <div class="player-body">
      {#if entity.publicNotes}
        <p class="notes-read">{entity.publicNotes}</p>
      {:else}
        <p class="muted small-copy">Posição ({entity.x}, {entity.y}, {entity.z}).</p>
      {/if}
    </div>
  {:else}
    <form class="master-form" onsubmit={submitMasterChanges}>
      <div class="flags-row">
        <button type="button" class="secondary mini-btn" aria-pressed={hidden} disabled={busy} onclick={() => toggleQuickFlag('hidden')}>
          {hidden ? 'Oculto dos jogadores' : 'Visível aos jogadores'}
        </button>
        <button type="button" class="secondary mini-btn" aria-pressed={locked} disabled={busy} onclick={() => toggleQuickFlag('locked')}>
          {locked ? 'Movimento travado' : 'Movimento livre'}
        </button>
      </div>

      <div class="field-grid">
        <label>
          Nome
          <input bind:value={name} maxlength="120" required />
        </label>
        <label>
          Tipo
          <select bind:value={kind}>
            <option value="criatura">Criatura / NPC</option>
            <option value="jogador">Jogador</option>
            <option value="objeto">Objeto interativo</option>
          </select>
        </label>
      </div>

      <div class="field-grid">
        <label>
          Controle (Dono)
          <select bind:value={owner}>
            <option value="">Só o Mestre</option>
            <option value="*">Qualquer jogador</option>
            {#each players as p (p.reference)}
              <option value={p.reference}>{p.name} ({p.reference}){p.online ? ' · online' : ''}</option>
            {/each}
          </select>
        </label>
        <label>
          Ficha vinculada
          <select bind:value={sheetId}>
            <option value="">Nenhuma ficha</option>
            {#each sheets as s (s.id)}
              <option value={s.id}>{s.name}</option>
            {/each}
          </select>
        </label>
      </div>

      <div class="hp-config">
        <label class="check-row">
          <input type="checkbox" bind:checked={hasHP} />
          <span>Usar Pontos de Vida (PV)</span>
        </label>
        {#if hasHP}
          <div class="hp-inputs">
            <label>PV <input type="number" min="0" max="99999" bind:value={hp} /></label>
            <label>Máx <input type="number" min="1" max="99999" bind:value={maxHp} /></label>
          </div>
        {/if}
      </div>

      <label>
        Descrição pública (jogadores veem ao clicar)
        <textarea rows="2" bind:value={publicNotes} maxlength="2000" placeholder="Aparência, estado, detalhes visíveis…"></textarea>
      </label>

      <label>
        Notas do Mestre (privadas)
        <textarea rows="2" bind:value={privateNotes} maxlength="2000" placeholder="Segredos, tática, pistas escondidas…"></textarea>
      </label>

      <div class="form-foot">
        <button disabled={busy}>Salvar alterações</button>
        <div class="danger-group">
          <button type="button" class="secondary mini-btn" disabled={busy} title="Voltar a ser cenário estático" onclick={onDemote}>Virar cenário</button>
          <button type="button" class="secondary mini-btn danger-btn" disabled={busy} onclick={onDelete}>Remover</button>
        </div>
      </div>
    </form>
  {/if}
</aside>

<style>
  .entity-card {
    position: absolute;
    inset: 4.1rem .85rem auto auto;
    z-index: 6;
    width: min(23rem, calc(100vw - 1.7rem));
    max-height: calc(100dvh - 9.2rem);
    overflow: auto;
    display: grid;
    gap: .65rem;
    padding: .75rem .85rem;
    background: var(--surface-elevated);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-lifted);
  }
  .entity-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: .4rem;
  }
  .title-block {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .32rem;
    min-width: 0;
  }
  .title-block h3 {
    margin: 0;
    font-size: .98rem;
    line-height: 1.2;
  }
  .kind-pill {
    font-size: .66rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .04em;
    padding: .1rem .4rem;
    border-radius: 999px;
    background: var(--control);
    color: var(--text);
  }
  .kind-pill[data-kind='jogador'] { background: color-mix(in srgb, #22c55e 22%, transparent); color: #16a34a; }
  .kind-pill[data-kind='criatura'] { background: color-mix(in srgb, #f59e0b 24%, transparent); color: #d97706; }
  .kind-pill[data-kind='objeto'] { background: color-mix(in srgb, #06b6d4 22%, transparent); color: #0891b2; }
  .tag {
    font-size: .66rem;
    font-weight: 700;
    padding: .08rem .36rem;
    border-radius: 999px;
  }
  .hidden-tag { background: color-mix(in srgb, #a855f7 22%, transparent); color: #9333ea; }
  .lock-tag { background: color-mix(in srgb, var(--danger) 20%, transparent); color: var(--danger); }
  .close-mini { min-height: 1.75rem; min-width: 1.75rem; padding: 0; font-size: 1rem; line-height: 1; }

  .hp-panel {
    display: grid;
    gap: .32rem;
    padding: .5rem .6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }
  .hp-top { display: flex; justify-content: space-between; align-items: center; font-size: .78rem; }
  .hp-label { color: var(--muted); font-weight: 600; }
  .hp-nums { font-variant-numeric: tabular-nums; }
  .hp-track {
    height: .55rem;
    border-radius: 999px;
    background: var(--control);
    overflow: hidden;
  }
  .hp-fill {
    height: 100%;
    background: #22c55e;
    transition: width .15s ease;
  }
  .hp-fill.low { background: var(--danger); }
  .hp-quick { display: grid; grid-template-columns: repeat(4, 1fr); gap: .25rem; }

  .quick-actions {
    display: flex;
    flex-wrap: wrap;
    gap: .32rem;
  }
  .quick-actions button {
    flex: 1 1 auto;
    min-height: 2rem;
    padding: .24rem .55rem;
    font-size: .78rem;
  }
  .active-action {
    box-shadow: 0 0 0 2px var(--accent-soft);
  }

  .player-body { display: grid; gap: .35rem; }
  .notes-read { margin: 0; font-size: .84rem; line-height: 1.45; white-space: pre-wrap; }
  .small-copy { margin: 0; font-size: .78rem; }

  .master-form { display: grid; gap: .5rem; font-size: .8rem; }
  .master-form label { display: grid; gap: .2rem; color: var(--muted); font-weight: 600; font-size: .74rem; }
  .master-form input, .master-form select, .master-form textarea {
    font-size: .82rem;
    color: var(--text);
  }
  .flags-row { display: grid; grid-template-columns: 1fr 1fr; gap: .3rem; }
  .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
  .hp-config { display: grid; gap: .35rem; }
  .check-row {
    display: flex !important;
    align-items: center;
    gap: .4rem;
    font-size: .78rem !important;
    color: var(--text) !important;
    cursor: pointer;
  }
  .check-row input { width: auto; }
  .hp-inputs { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; }
  .mini-btn { min-height: 1.85rem; padding: .15rem .45rem; font-size: .74rem; }
  .flags-row .mini-btn[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .form-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: .35rem;
    padding-top: .25rem;
    border-top: 1px solid var(--line);
  }
  .danger-group { display: flex; gap: .25rem; }
  .danger-btn { color: var(--danger); }
</style>
