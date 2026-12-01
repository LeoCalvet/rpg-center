<script lang="ts">
  import type { Character, CharacterRules, DiceGroup, RPGSettings } from './types'

  let { character, rules, settings, isMaster, onprepare }: {
    character: Character
    rules: CharacterRules
    settings: RPGSettings
    isMaster: boolean
    onprepare: (dice: DiceGroup[]) => void
  } = $props()

  const steps = ['Conceito e origens', 'Propósitos', 'Aptidões', 'Saúde e Cabo de Guerra', 'Características e equipamento']
  let step = $state(0)
  let instinct = $state('')
  let aptitude = $state('')
  const training = $derived([...rules.knowledge, ...rules.practices])
  const instinctPoints = $derived(rules.instincts.reduce((sum, name) => sum + (character.instincts[name] ?? 1), 0))
  const trainingPoints = $derived(training.reduce((sum, name) => sum + (character.training[name] ?? 0), 0))
  const assimilation = $derived(character.ready ? character.assimilation : Math.min(10, settings.initialAssimilation +
    Number(character.advancedApproved && character.features.includes('Estágio Avançado'))))
  const health = $derived(1 + (character.instincts['Potência'] ?? 1) + (character.instincts['Resolução'] ?? 1))
  const experience = $derived(
    rules.features.filter(feature => character.features.includes(feature.name)).reduce((sum, feature) => sum + feature.cost, 0) +
    training.reduce((sum, name) => {
      const bonus = character.upgrades[name] ?? 0
      return sum + bonus * (2 * (character.training[name] ?? 0) + bonus + 1)
    }, 0),
  )

  function value(name: string) {
    if (name === 'Assimilação') return assimilation
    return (character.instincts[name] ?? 0) + (character.training[name] ?? 0) + (character.upgrades[name] ?? 0)
  }

  function prepare() {
    if (!instinct || !aptitude) return
    const groups = [{ sides: 6, count: value(instinct) }, { sides: 10, count: value(aptitude) }]
    onprepare(groups.filter(group => group.count > 0))
  }
</script>

{#snippet identity()}
  <div class="fields">
    <label>Idade <input type="number" min="1" bind:value={character.age} /></label>
    <label>Geração
      <select bind:value={character.generation}>
        <option value="">Selecione</option>
        {#each rules.generations as generation}<option>{generation}</option>{/each}
      </select>
    </label>
    <label>Evento Marcante <textarea rows="2" bind:value={character.origin}></textarea></label>
    <label>Ocupação <input bind:value={character.occupation} /></label>
  </div>
{/snippet}

{#snippet purposes()}
  <div class="fields">
    <label>Propósito pessoal 1 <input bind:value={character.personal[0]} /></label>
    <label>Propósito pessoal 2 <input bind:value={character.personal[1]} /></label>
    <label>Proposta de Propósito Coletivo <input bind:value={character.collective} /></label>
    <label>Outro Propósito Coletivo adotado <input bind:value={character.adoptedPurpose} /></label>
    <p class="muted">Combine a adesão às propostas com o grupo. Os Propósitos Pessoais são visíveis apenas para você e o mestre.</p>
  </div>
{/snippet}

{#snippet budget(names: string[], values: Record<string, number>, minimum: number, maximum: number)}
  <div class="aptitudes">
    {#each names as name}
      <label>{name}
        <input type="number" min={minimum} max={maximum} value={values[name] ?? minimum}
          onchange={(event) => values[name] = Math.max(minimum, Math.min(maximum, Number(event.currentTarget.value) || minimum))} />
      </label>
    {/each}
  </div>
{/snippet}

{#snippet healthAndResources()}
  <div class="fields">
    <p><strong>{health}</strong> pontos por nível de Saúde</p>
    <div class="aptitudes">
      {#each rules.health as level, index}
        <p>{level}: <strong>{Math.max(0, Math.min(health, (index + 1) * health - character.damage))}/{health}</strong></p>
      {/each}
    </div>
    {#if character.ready}
      <label>Dano acumulado <input type="number" min="0" max={health * 6} bind:value={character.damage} /></label>
      <label>Nível de Assimilação <input type="number" min="0" max="10" bind:value={character.assimilation} /></label>
      <label>Pontos de Determinação gastos <input type="number" min="0" max={10 - assimilation} bind:value={character.determinationSpent} /></label>
      <label>Pontos de Assimilação gastos <input type="number" min="0" max={assimilation} bind:value={character.assimilationSpent} /></label>
    {/if}
    <p>Determinação <strong>{10 - assimilation}</strong> · Assimilação <strong>{assimilation}</strong></p>
    {#if assimilation > 0 || character.ready}
      <label>Mutações e Teste de Assimilação
        <textarea rows="3" bind:value={character.mutations} placeholder="Registre o resultado do teste inicial, mesmo se não houver mutações."></textarea>
      </label>
    {/if}
  </div>
{/snippet}

{#if character.ready}
  <section class="fields" aria-label="Ficha em jogo">
    <h3>Aptidões e testes</h3>
    <dl class="aptitudes">
      {#each [...rules.instincts, ...training] as name}
        <div><dt>{name}</dt><dd>{value(name)}</dd></div>
      {/each}
    </dl>
    {#if !isMaster}
      <div class="fields">
        <label>Instinto para o teste
          <select bind:value={instinct}><option value="">Selecione</option>{#each rules.instincts as name}<option>{name}</option>{/each}</select>
        </label>
        <label>Conhecimento ou Prática para o teste
          <select bind:value={aptitude}><option value="">Selecione</option>{#each training as name}<option>{name}</option>{/each}</select>
        </label>
        <button type="button" disabled={!instinct || !aptitude} onclick={prepare}>Preparar teste</button>
      </div>
    {/if}
    <details open><summary>Saúde e Cabo de Guerra</summary>{@render healthAndResources()}</details>
    <details><summary>Conceito e origens</summary>{@render identity()}</details>
    <details><summary>Propósitos</summary>{@render purposes()}</details>
    <details><summary>Características e equipamento inicial</summary>
      <p>{character.features.join(', ') || 'Nenhuma característica'}</p>
      {#if character.featureNotes}<p>{character.featureNotes}</p>{/if}
      <p>{character.package}: {rules.packages[character.package]?.join(', ') ?? 'Nenhum item'}</p>
      {#each character.extras as item}<p>{item.name} · Escassez {item.scarcity}{item.artifact ? ' · Artefato' : ''}</p>{/each}
    </details>
    <label>Inventário atual <textarea rows="4" bind:value={character.inventory}></textarea></label>
    <label>Anotações <textarea rows="4" bind:value={character.notes}></textarea></label>
  </section>
{:else}
  <nav aria-label="Etapas da ficha">
    {#each steps as label, index}
      <button type="button" class="secondary" aria-current={step === index ? 'step' : undefined} onclick={() => step = index}>{index + 1}. {label}</button>
    {/each}
  </nav>
  <h3>{steps[step]}</h3>
  {#if step === 0}
    {@render identity()}
  {:else if step === 1}
    {@render purposes()}
  {:else if step === 2}
    <h4>Instintos · {instinctPoints}/9</h4>
    {@render budget(rules.instincts, character.instincts, 1, 3)}
    <h4>Conhecimentos e Práticas · {trainingPoints}/7</h4>
    {@render budget(training, character.training, 0, 2)}
  {:else if step === 3}
    {@render healthAndResources()}
  {:else}
    <p><strong>Experiência inicial: {experience}/7</strong></p>
    <details><summary>Melhorias de Conhecimentos e Práticas</summary>
      <p class="muted">Cada nível adicional custa o dobro do nível desejado.</p>
      {@render budget(training, character.upgrades, 0, 3)}
    </details>
    <details><summary>Características</summary>
      <div class="aptitudes">
        {#each rules.features as feature}
          {@const available = (feature.requires ?? []).every(group => Object.entries(group).some(([name, minimum]) => value(name) >= minimum))}
          <label class="inline">
            <input type="checkbox" value={feature.name} bind:group={character.features}
              disabled={!available && !character.features.includes(feature.name)} />
            <span>{feature.name} ({feature.cost} XP)
              {#if feature.requires}<small>{feature.requires.map(group => Object.entries(group).map(([name, n]) => `${name} ${n}+`).join(' ou ')).join(' e ')}</small>{/if}
            </span>
          </label>
        {/each}
      </div>
      {#if character.features.includes('Estágio Avançado')}
        {#if isMaster}<label class="inline"><input type="checkbox" bind:checked={character.advancedApproved} /> Aprovar Estágio Avançado</label>
        {:else}<p class="muted">{character.advancedApproved ? 'Aprovado pelo mestre.' : 'Salve o rascunho para o mestre aprovar Estágio Avançado.'}</p>{/if}
      {/if}
    </details>
    <label>Detalhes das Características <textarea rows="2" bind:value={character.featureNotes}></textarea></label>
    <label>Pacote de equipamento
      <select bind:value={character.package}>
        <option value="">Selecione</option>
        {#each Object.keys(rules.packages) as name}<option>{name}</option>{/each}
        <option>Sem equipamento</option>
      </select>
    </label>
    {#if rules.packages[character.package]}<p class="muted">{rules.packages[character.package].join(', ')}</p>{/if}
    {#if settings.extraEquipment || character.extras.length}
      <p class="muted">Até três itens comuns ou um artefato. Teto de Escassez: {settings.scarcity}.</p>
      {#each character.extras as item, index}
        <div class="aptitudes">
          <label>Equipamento extra <input bind:value={item.name} /></label>
          <label>Escassez <input type="number" min="0" max={settings.scarcity} bind:value={item.scarcity} /></label>
          <label class="inline"><input type="checkbox" bind:checked={item.artifact} /> Artefato</label>
          <button type="button" class="secondary" onclick={() => character.extras.splice(index, 1)}>Remover item</button>
        </div>
      {/each}
      <button type="button" class="secondary" disabled={!settings.extraEquipment || character.extras.length >= 3}
        onclick={() => character.extras.push({ name: '', scarcity: 0, artifact: false })}>Adicionar item</button>
    {/if}
  {/if}
  <div class="step-controls">
    {#if step > 0}<button type="button" class="secondary" onclick={() => step--}>Etapa anterior</button>{/if}
    {#if step < steps.length - 1}<button type="button" class="secondary" onclick={() => step++}>Próxima etapa</button>{/if}
  </div>
{/if}

<style>
  nav, .step-controls { display: flex; flex-wrap: wrap; gap: .4rem; }
  button[aria-current] { border-color: var(--accent); }
  .fields, label { display: grid; gap: .4rem; }
  .aptitudes { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 10rem),1fr)); gap: .55rem; }
  .aptitudes dd { margin: 0; font-weight: 700; }
  .inline { display: flex; align-items: flex-start; gap: .35rem; }
  input[type="checkbox"] { width: auto; min-height: 0; }
  details { padding: .55rem; border: 1px solid var(--line); border-radius: .45rem; }
  summary { cursor: pointer; margin-block-end: .4rem; }
  small { display: block; }
  h4 { margin: 0; }
</style>
