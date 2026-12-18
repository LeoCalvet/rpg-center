<script lang="ts">
  import { onMount } from 'svelte'
  import type { Board3DScene } from './board3d-scene'

  let { menuOpen }: { menuOpen: boolean } = $props()
  let viewport: HTMLDivElement
  let scene = $state.raw<Board3DScene>()
  let captured = $state(false)
  let error = $state('')

  onMount(() => {
    let mounted = true
    async function setup() {
      try {
        const { createBoard3DScene } = await import('./board3d-scene')
        if (mounted) {
          scene = createBoard3DScene(viewport, (locked) => { captured = locked }, (message) => { error = message })
        }
      } catch {
        if (mounted) error = 'Não foi possível abrir o editor 3D. Verifique se o navegador oferece WebGL 2.'
      }
    }
    void setup()
    return () => {
      mounted = false
      scene?.dispose()
    }
  })

  $effect(() => {
    if (menuOpen) scene?.pause()
  })

  function capture() {
    if (!scene || menuOpen || captured) return
    error = ''
    scene.capture()
  }
</script>

<section class="editor" aria-labelledby="board3d-title">
  <div class="editor-controls">
    <h2 id="board3d-title">Mesa 3D <span class="muted">Protótipo</span></h2>
    <button type="button" onclick={capture} disabled={!scene || menuOpen} aria-disabled={captured}>
      {captured ? 'Mouse capturado' : 'Capturar mouse'}
    </button>
    <p class="muted">WASD: voar · Espaço/Shift: subir · Control: descer · Clique esquerdo: remover · Direito: adicionar · Esc: liberar mouse</p>
    <p class="muted">As edições são temporárias e se perdem ao sair da aba ou recarregar.</p>
  </div>
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  <div class="viewport" bind:this={viewport}>
    {#if captured}<span class="reticle" aria-hidden="true"></span>{/if}
  </div>
</section>

<style>
  .editor { display: flex; flex: 1; flex-direction: column; min-height: 0; }
  .editor-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .45rem .75rem;
    padding: .65rem 0;
  }
  .editor-controls p { flex-basis: 100%; }
  .viewport {
    position: relative;
    flex: 1;
    min-height: 16rem;
    background: var(--board3d-background);
    border: 1px solid var(--line);
    border-radius: .55rem;
  }
  .reticle {
    position: absolute;
    z-index: 1;
    inset: 50% auto auto 50%;
    pointer-events: none;
  }
  .reticle::before, .reticle::after {
    content: '';
    position: absolute;
    transform: translate(-50%, -50%);
    background: var(--text);
    box-shadow: 0 0 2px 1px var(--background);
  }
  .reticle::before { width: 15px; height: 2px; }
  .reticle::after { width: 2px; height: 15px; }
</style>
