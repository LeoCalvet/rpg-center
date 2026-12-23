// Efeitos sonoros táteis via Web Audio API (sem arquivos de áudio externos).
const storageKey = 'mesa-rpg-som-mudo'

let audioCtx: AudioContext | null = null
let masterGain: GainNode | null = null
let unlocked = false

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!audioCtx) {
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtor) return null
    audioCtx = new AudioCtor()
    const compressor = audioCtx.createDynamicsCompressor()
    compressor.threshold.value = -12
    compressor.ratio.value = 6
    masterGain = audioCtx.createGain()
    masterGain.gain.value = 0.68
    masterGain.connect(compressor)
    compressor.connect(audioCtx.destination)
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => undefined)
  }
  return audioCtx
}

export function unlockAudio() {
  const ctx = ensureContext()
  if (!ctx || unlocked) return
  unlocked = true
  try {
    const buffer = ctx.createBuffer(1, 1, 22050)
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(ctx.destination)
    source.start(0)
  } catch {
    // O navegador pode adiar o áudio até o próximo gesto.
  }
}

if (typeof window !== 'undefined') {
  const autoUnlock = () => {
    unlockAudio()
    window.removeEventListener('pointerdown', autoUnlock, true)
    window.removeEventListener('keydown', autoUnlock, true)
  }
  window.addEventListener('pointerdown', autoUnlock, true)
  window.addEventListener('keydown', autoUnlock, true)
}

export function isMuted(): boolean {
  try {
    return localStorage.getItem(storageKey) === '1'
  } catch {
    return false
  }
}

export function setMuted(muted: boolean) {
  try {
    localStorage.setItem(storageKey, muted ? '1' : '0')
  } catch {
    // Continua funcionando na sessão atual mesmo sem localStorage.
  }
  if (!muted) {
    unlockAudio()
    playClick(true)
  }
}

function getOutput(): { ctx: AudioContext; out: AudioNode } | null {
  if (isMuted()) return null
  const ctx = ensureContext()
  if (!ctx || !masterGain) return null
  return { ctx, out: masterGain }
}

export function playClick(accent = false) {
  const audio = getOutput()
  if (!audio) return
  const { ctx, out } = audio
  const now = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(accent ? 700 : 500, now)
  osc.frequency.exponentialRampToValueAtTime(accent ? 960 : 280, now + 0.06)
  gain.gain.setValueAtTime(0.28, now)
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07)
  osc.connect(gain).connect(out)
  osc.start(now)
  osc.stop(now + 0.075)
}

export function playDiceRoll(diceCount = 3) {
  const audio = getOutput()
  if (!audio) return
  const { ctx, out } = audio
  const now = ctx.currentTime
  const hits = Math.min(14, Math.max(7, diceCount * 2 + 4))

  const burstLen = Math.floor(ctx.sampleRate * 0.045)
  const noiseBuf = ctx.createBuffer(1, burstLen, ctx.sampleRate)
  const nd = noiseBuf.getChannelData(0)
  for (let i = 0; i < burstLen; i++) {
    nd[i] = (Math.random() * 2 - 1) * Math.exp(-i / (burstLen * 0.28))
  }

  let cursor = 0.02
  for (let i = 0; i < hits; i++) {
    const progress = i / (hits - 1)
    const t = now + cursor
    cursor += 0.042 + progress * progress * 0.11 + Math.random() * 0.022
    const intensity = (1 - progress * 0.55) * (0.75 + Math.random() * 0.35)

    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    const baseFreq = 260 + Math.random() * 260
    osc.frequency.setValueAtTime(baseFreq, t)
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.42, t + 0.055)
    gain.gain.setValueAtTime(0.36 * intensity, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.065)
    osc.connect(gain).connect(out)
    osc.start(t)
    osc.stop(t + 0.07)

    const noise = ctx.createBufferSource()
    noise.buffer = noiseBuf
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(1100 + Math.random() * 1400, t)
    filter.Q.value = 1.6
    const ng = ctx.createGain()
    ng.gain.setValueAtTime(0.42 * intensity, t)
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.045)
    noise.connect(filter).connect(ng).connect(out)
    noise.start(t)
  }
}
