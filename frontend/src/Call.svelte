<script lang="ts">
  import { onMount } from 'svelte'
  import { CallPeer, mediaElement, type Device, type Signal, type Tracks } from './call-media'
  import type { Role } from './types'

  type Member = { id: string; name: string; role: Role; mic: boolean; camera: boolean }
  type Participant = Member & { stream: MediaStream }
  type Message = { name: string; text: string }
  type CallEvent =
    | { type: 'ready'; id: string; participants: Member[]; iceServers: RTCIceServer[] }
    | { type: 'joined'; participant: Member }
    | { type: 'left'; id: string }
    | ({ type: 'media' } & Pick<Member, 'id' | 'name' | 'mic' | 'camera'>)
    | ({ type: 'chat' } & Message)
    | { type: 'signal'; id: string; signal: Signal }
    | { type: 'moderate'; device: Device }
    | { type: 'error'; text: string }

  let {
    visible,
    inTable,
    name,
    isMaster,
    active = $bindable(false),
    participantCount = $bindable(0),
    onopen,
  }: {
    visible: boolean
    inTable: boolean
    name: string
    isMaster: boolean
    active?: boolean
    participantCount?: number
    onopen?: () => void
  } = $props()

  let socket: WebSocket | undefined
  let ownID = $state('')
  let iceServers: RTCIceServer[] = []
  let audioContext: AudioContext | undefined
  const analysers = new Map<string, { source: MediaStreamAudioSourceNode; analyser: AnalyserNode; samples: Float32Array<ArrayBuffer> }>()
  const peers = new Map<string, { media: CallPeer; work: Promise<void> }>()
  const tracks: Tracks = {}
  const deviceVersion = { mic: 0, camera: 0 }
  let participants = $state.raw<Participant[]>([])
  let speaking = $state.raw(new Set<string>())
  let messages = $state.raw<Message[]>([])
  let draft = $state('')
  let connecting = $state(false)
  let mic = $state(false)
  let camera = $state(false)
  let localVideo = $state.raw<MediaStream>()
  let notice = $state('')
  let error = $state('')
  let audioBlocked = $state(false)
  let remoteAudio: HTMLDivElement

  $effect(() => {
    participantCount = active ? participants.length + 1 : 0
  })

  onMount(() => {
    const timer = window.setInterval(updateSpeaking, 120)
    return () => {
      window.clearInterval(timer)
      leave()
    }
  })

  function send(event: object) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event))
  }

  function join() {
    if (socket) return
    if (!window.isSecureContext || !window.RTCPeerConnection || !navigator.mediaDevices) {
      error = 'Abra a mesa em HTTPS ou localhost para usar a chamada.'
      return
    }
    error = ''
    notice = ''
    connecting = true
    if (window.AudioContext) {
      audioContext = new AudioContext()
      void audioContext.resume().catch(() => undefined)
    }
    const url = new URL('/api/chamada', window.location.href)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const connection = new WebSocket(url)
    socket = connection
    connection.onmessage = ({ data }) => {
      if (socket === connection) receive(JSON.parse(data) as CallEvent)
    }
    connection.onclose = () => {
      if (socket !== connection) return
      leave()
      error = 'A conexão com a chamada foi encerrada. Entre novamente para continuar.'
    }
  }

  function leave() {
    const connection = socket
    socket = undefined
    connection?.close()
    for (const id of peers.keys()) removePeer(id)
    removeAnalyser(ownID)
    for (const device of ['mic', 'camera'] as const) {
      deviceVersion[device]++
      tracks[device]?.stop()
      delete tracks[device]
    }
    if (audioContext) void audioContext.close().catch(() => undefined)
    audioContext = undefined
    ownID = ''
    speaking = new Set()
    participants = []
    messages = []
    draft = ''
    mic = false
    camera = false
    localVideo = undefined
    audioBlocked = false
    connecting = false
    active = false
  }

  function addPeer(member: Member) {
    const media = new CallPeer(iceServers, signal => send({ type: 'signal', target: member.id, signal }),
      () => trackActivity(member.id, media.stream))
    peers.set(member.id, { media, work: Promise.resolve() })
    participants = [...participants, { ...member, stream: media.stream }]
  }

  function removePeer(id: string) {
    peers.get(id)?.media.close()
    peers.delete(id)
    removeAnalyser(id)
    participants = participants.filter(member => member.id !== id)
  }

  function queue(id: string, work: (media: CallPeer) => Promise<void>) {
    const peer = peers.get(id)
    if (!peer) return
    peer.work = peer.work.then(async () => {
      if (peers.get(id) === peer) await work(peer.media)
    }).catch(() => {
      if (peers.get(id) === peer) error = 'Não foi possível conectar a mídia de um participante.'
    })
  }

  function receive(event: CallEvent) {
    switch (event.type) {
      case 'ready':
        ownID = event.id
        iceServers = event.iceServers
        connecting = false
        active = true
        for (const member of event.participants) {
          addPeer(member)
          queue(member.id, media => media.offer(tracks))
        }
        break
      case 'joined':
        addPeer(event.participant)
        break
      case 'left':
        removePeer(event.id)
        break
      case 'signal':
        queue(event.id, media => media.receive(event.signal, tracks))
        break
      case 'media':
        participants = participants.map(member => member.id === event.id
          ? { ...member, name: event.name, mic: event.mic, camera: event.camera }
          : member)
        break
      case 'chat':
        messages = [...messages.slice(-199), { name: event.name, text: event.text }]
        break
      case 'moderate':
        void setDevice(event.device, false)
        notice = event.device === 'mic' ? 'O mestre silenciou seu microfone.' : 'O mestre desligou sua câmera.'
        break
      case 'error':
        error = event.text
    }
  }

  async function setDevice(device: Device, enabled: boolean) {
    const version = ++deviceVersion[device]
    if (enabled) {
      if (!active || tracks[device]) return
      try {
        await audioContext?.resume().catch(() => undefined)
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: device === 'mic',
          video: device === 'camera' && {
            width: { ideal: 1280, max: 1280 },
            height: { ideal: 720, max: 720 },
            frameRate: { ideal: 30, max: 30 },
          },
        })
        const [track] = stream.getTracks()
        if (!active || deviceVersion[device] !== version) {
          track.stop()
          return
        }
        tracks[device] = track
        track.addEventListener('ended', () => {
          if (tracks[device] === track) void setDevice(device, false)
        })
        if (device === 'mic') trackActivity(ownID, stream)
        else localVideo = stream
      } catch {
        if (active && deviceVersion[device] === version) {
          error = device === 'mic' ? 'Não foi possível acessar o microfone.' : 'Não foi possível acessar a câmera.'
        }
        return
      }
    } else {
      tracks[device]?.stop()
      delete tracks[device]
      if (device === 'mic') removeAnalyser(ownID)
      else localVideo = undefined
    }
    mic = Boolean(tracks.mic)
    camera = Boolean(tracks.camera)
    send({ type: 'media', mic, camera })
    const track = tracks[device] ?? null
    for (const id of peers.keys()) queue(id, media => media.replace(device, track))
  }

  function toggleDevice(device: Device) {
    error = ''
    notice = ''
    void setDevice(device, !tracks[device])
  }

  function trackActivity(id: string, stream: MediaStream) {
    if (!audioContext || analysers.has(id) || !stream.getAudioTracks().length) return
    const source = audioContext.createMediaStreamSource(stream)
    const analyser = audioContext.createAnalyser()
    analyser.fftSize = 256
    source.connect(analyser)
    analysers.set(id, { source, analyser, samples: new Float32Array(analyser.fftSize) })
  }

  function removeAnalyser(id: string) {
    analysers.get(id)?.source.disconnect()
    analysers.delete(id)
  }

  function updateSpeaking() {
    const next = new Set<string>()
    for (const [id, { analyser, samples }] of analysers) {
      if (!(id === ownID ? mic : participants.some(member => member.id === id && member.mic))) continue
      analyser.getFloatTimeDomainData(samples)
      const level = samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length
      if (level > .0004) next.add(id)
    }
    if (next.size !== speaking.size || [...next].some(id => !speaking.has(id))) speaking = next
  }

  function attachAudio(element: HTMLAudioElement, stream: MediaStream) {
    element.srcObject = stream
    void element.play().catch(() => { if (active && element.isConnected) audioBlocked = true })
    return { destroy: () => { element.srcObject = null } }
  }

  async function enableAudio() {
    const results = await Promise.allSettled([...remoteAudio.querySelectorAll('audio')].map(element => element.play()))
    audioBlocked = results.some(result => result.status === 'rejected')
  }

  function sendChat(event: SubmitEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || !active) return
    send({ type: 'chat', text })
    draft = ''
  }
</script>

<div hidden bind:this={remoteAudio}>
  {#each participants as member (member.id)}
    <audio autoplay use:attachAudio={member.stream}></audio>
  {/each}
</div>

<section class="panel call" hidden={!visible} aria-label="Chamada">
  <div class="section-title">
    <h2>Chamada</h2>
    {#if active}<span class="muted">{participants.length + 1} na chamada</span>{/if}
  </div>
  {#if error}<p class="banner" role="alert">{error}</p>{/if}
  {#if notice && active}<p class="banner" role="status">{notice} Você pode religar quando quiser.</p>{/if}
  {#if active}
    {#if audioBlocked}
      <button type="button" class="secondary" onclick={enableAudio}>Ativar áudio da chamada</button>
    {/if}
    <div class="call-layout">
      <div class="video-area">
        {#if visible}{@render participantList(false)}{/if}
        <div class="controls call-controls">
          <button type="button" class="secondary" aria-pressed={mic} onclick={() => toggleDevice('mic')}>
            {mic ? 'Silenciar meu microfone' : 'Ligar meu microfone'}
          </button>
          <button type="button" class="secondary" aria-pressed={camera} onclick={() => toggleDevice('camera')}>
            {camera ? 'Desligar minha câmera' : 'Ligar minha câmera'}
          </button>
          <button type="button" class="leave" onclick={leave}>Sair da chamada</button>
        </div>
      </div>
      <div class="chat">
        <h3>Chat da chamada</h3>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (keyboard users need to scroll the message log) -->
        <div class="messages" role="log" aria-label="Mensagens da chamada" tabindex="0">
          {#each messages as message (message)}
            <p><strong>{message.name}:</strong> {message.text}</p>
          {:else}
            <p class="muted">Nenhuma mensagem ainda.</p>
          {/each}
        </div>
        <form class="controls" onsubmit={sendChat}>
          <input aria-label="Mensagem da chamada" bind:value={draft} maxlength="500" autocomplete="off" />
          <button disabled={!draft.trim()}>Enviar</button>
        </form>
      </div>
    </div>
  {:else}
    <p class="entry-description">Entre para conversar com o grupo. Seu microfone e sua câmera começam desligados.</p>
    <button type="button" onclick={join} disabled={connecting}>{connecting ? 'Conectando…' : 'Entrar na chamada'}</button>
  {/if}
</section>

{#if inTable && active && !visible}
  <aside class="call-side" aria-label="Vídeos da chamada">
    <div class="call-side-header">
      <span class="live-dot" aria-hidden="true"></span>
      <strong>Chamada ({participants.length + 1})</strong>
      {#if onopen}
        <button type="button" class="secondary expand-call" onclick={onopen}>Chat</button>
      {/if}
    </div>
    {#if audioBlocked}
      <button type="button" class="secondary" onclick={enableAudio}>Ativar áudio</button>
    {/if}
    {#if error}<p class="banner" role="alert">{error}</p>{/if}
    {@render participantList(true)}
  </aside>
{/if}

{#snippet participantList(compact: boolean)}
  <ul class="participants" class:compact aria-label="Participantes da chamada">
    <li class:speaking={speaking.has(ownID)}>
      {#if compact}
        <button class="self" type="button" aria-label={mic ? 'Silenciar meu microfone' : 'Ligar meu microfone'}
          onclick={() => toggleDevice('mic')}>
          {@render ownCard()}
        </button>
      {:else}
        {@render ownCard()}
      {/if}
    </li>
    {#each participants as member (member.id)}
      <li class:speaking={speaking.has(member.id)}>
        {@render cameraFrame(member.name, member.camera ? member.stream : undefined)}
        <div class="participant-info">
          {#if member.role !== 'mestre' || member.name !== 'Mestre'}<strong>{member.name}</strong>{/if}
          {#if member.role === 'mestre'}<span class="role-label" aria-label="Mestre da mesa">Mestre</span>{/if}
          {@render activity(member.mic, member.camera, speaking.has(member.id))}
          {#if isMaster && !compact}
            <div class="controls">
              <button type="button" class="secondary" aria-label={`Silenciar ${member.name}`} disabled={!member.mic}
                onclick={() => send({ type: 'moderate', target: member.id, device: 'mic' })}>Silenciar</button>
              <button type="button" class="secondary" aria-label={`Desligar câmera de ${member.name}`} disabled={!member.camera}
                onclick={() => send({ type: 'moderate', target: member.id, device: 'camera' })}>Desligar câmera</button>
            </div>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet ownCard()}
  {@render cameraFrame(name, localVideo)}
  <span class="participant-info">
    <strong>{name} (você)</strong>
    {@render activity(mic, camera, speaking.has(ownID))}
  </span>
{/snippet}

{#snippet cameraFrame(displayName: string, stream?: MediaStream)}
  <span class="camera-frame">
    {#if stream}
      <video autoplay muted playsinline use:mediaElement={stream}></video>
    {:else}
      <span class="avatar" aria-hidden="true">{displayName.slice(0, 1).toUpperCase()}</span>
    {/if}
  </span>
{/snippet}

{#snippet activity(microphone: boolean, video: boolean, talking: boolean)}
  <span class="muted activity">
    {talking ? 'Falando' : microphone ? 'Microfone ligado' : 'Microfone silenciado'}
    · Câmera {video ? 'ligada' : 'desligada'}
  </span>
{/snippet}

<style>
  .call-side {
    position: fixed;
    inset: 4.35rem .85rem auto auto;
    z-index: 4;
    width: min(14.5rem, 34vw);
    max-height: calc(100dvh - 10rem);
    overflow: auto;
    overscroll-behavior: contain;
    pointer-events: auto;
    padding: .6rem;
    display: grid;
    gap: .5rem;
    background: var(--hud-bg);
    backdrop-filter: blur(12px);
    border: 1px solid var(--hud-border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-lifted);
  }
  .call-side-header {
    display: flex;
    align-items: center;
    gap: .4rem;
    font-size: .82rem;
  }
  .live-dot {
    width: .5rem;
    height: .5rem;
    border-radius: 50%;
    background: var(--success);
    flex: none;
  }
  .expand-call {
    margin-inline-start: auto;
    min-height: 1.65rem;
    padding: .15rem .5rem;
    font-size: .76rem;
  }
  .participants.compact { grid-template-columns: minmax(0, 1fr); }
  button.self {
    display: block; width: 100%; text-align: start; padding: 0; border: 0; border-radius: 0;
    background: var(--surface); color: var(--text); font-weight: inherit;
  }
  button.self:hover:not(:disabled) { background: var(--control-hover); }
  button.self:focus-visible { outline-offset: -2px; }
  .entry-description { margin-block-end: .75rem; }
  .call-layout { display: grid; gap: 1rem; margin-block-start: .75rem; }
  .video-area, .chat { display: grid; align-content: start; gap: .65rem; min-width: 0; }
  .participants { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr)); gap: .65rem; list-style: none; margin: 0; padding: 0; }
  .participants li { border: 2px solid var(--line); border-radius: .7rem; overflow: hidden; }
  .participants li.speaking { border-color: var(--accent); }
  .camera-frame { aspect-ratio: 16 / 9; display: grid; place-items: center; background: var(--control); overflow: hidden; }
  .camera-frame video { width: 100%; height: 100%; object-fit: cover; }
  .avatar { display: grid; place-items: center; width: 3.2rem; height: 3.2rem; border-radius: 50%; background: var(--accent); color: var(--on-accent); font-size: 1.5rem; }
  .participant-info { display: block; padding: .5rem; overflow-wrap: anywhere; }
  .activity { display: block; }
  .role-label {
    display: inline-block; margin-inline: .2rem; padding-inline: .35rem; border-radius: .3rem;
    background: var(--control); font-size: .8rem; font-weight: 650;
  }
  .controls { display: flex; flex-wrap: wrap; gap: .4rem; }
  .participant-info .controls { margin-block-start: .4rem; }
  .call-controls { justify-content: center; }
  .leave, .leave:hover:not(:disabled) { background: var(--danger); }
  .messages { display: grid; align-content: start; gap: .4rem; min-height: 8rem; max-height: 19rem; overflow: auto; padding: .55rem; background: var(--background); border: 1px solid var(--line); border-radius: .45rem; overflow-wrap: anywhere; }
  .chat input { flex: 1; }
  @media (min-width: 60rem) {
    .call-layout { grid-template-columns: minmax(0, 1fr) minmax(15rem, 21rem); }
  }
</style>
