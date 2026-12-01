import type { Action } from 'svelte/action'

export type Device = 'mic' | 'camera'
export type Signal = { description: RTCSessionDescriptionInit } | { candidate: RTCIceCandidateInit }
export type Tracks = Partial<Record<Device, MediaStreamTrack>>

export const mediaElement: Action<HTMLMediaElement, MediaStream> = (element, stream) => {
  element.srcObject = stream
  return { destroy: () => { element.srcObject = null } }
}

export class CallPeer {
  readonly stream = new MediaStream()
  readonly connection: RTCPeerConnection
  private senders: Partial<Record<Device, RTCRtpSender>> = {}
  private candidates: RTCIceCandidateInit[] = []

  constructor(iceServers: RTCIceServer[], send: (signal: Signal) => void, receiveTrack: () => void) {
    this.signals = send
    this.connection = new RTCPeerConnection({ iceServers })
    this.connection.onicecandidate = ({ candidate }) => {
      if (candidate) send({ candidate: candidate.toJSON() })
    }
    this.connection.ontrack = ({ track }) => {
      this.stream.addTrack(track)
      receiveTrack()
    }
  }

  private readonly signals: (signal: Signal) => void

  private async describe(description: RTCSessionDescriptionInit) {
    await this.connection.setLocalDescription(description)
    if (this.connection.localDescription) this.signals({ description: this.connection.localDescription.toJSON() })
  }

  async offer(tracks: Tracks) {
    for (const device of ['mic', 'camera'] as const) {
      const media = device === 'mic' ? 'audio' : 'video'
      this.senders[device] = this.connection.addTransceiver(tracks[device] ?? media, { direction: 'sendrecv' }).sender
    }
    await this.describe(await this.connection.createOffer())
  }

  async receive(signal: Signal, tracks: Tracks) {
    if ('candidate' in signal) {
      if (this.connection.remoteDescription) await this.connection.addIceCandidate(signal.candidate)
      else this.candidates.push(signal.candidate)
      return
    }
    const { description } = signal
    if (description.type !== 'offer' && description.type !== 'answer') return
    await this.connection.setRemoteDescription(description)
    for (const candidate of this.candidates) await this.connection.addIceCandidate(candidate)
    this.candidates = []
    if (description.type === 'offer') {
      for (const transceiver of this.connection.getTransceivers()) {
        const device = transceiver.receiver.track.kind === 'audio' ? 'mic' : 'camera'
        transceiver.direction = 'sendrecv'
        this.senders[device] = transceiver.sender
        await transceiver.sender.replaceTrack(tracks[device] ?? null)
      }
      await this.describe(await this.connection.createAnswer())
    }
  }

  async replace(device: Device, track: MediaStreamTrack | null) {
    await this.senders[device]?.replaceTrack(track)
  }

  close() {
    this.connection.ontrack = null
    this.connection.onicecandidate = null
    this.connection.close()
  }
}
