import { vi } from 'vitest'

/** Minimal MediaStreamTrack stand-in for jsdom. */
export class FakeTrack extends EventTarget {
  enabled = true
  readyState: MediaStreamTrackState = 'live'
  readonly stop = vi.fn(() => {
    this.readyState = 'ended'
  })
  constructor(
    readonly kind: 'audio' | 'video',
    readonly label = `${kind} device`,
  ) {
    super()
  }
  getSettings() {
    return { deviceId: `${this.kind}-1` }
  }
  /** Simulate an unplugged device. */
  unplug() {
    this.readyState = 'ended'
    this.dispatchEvent(new Event('ended'))
  }
}

export class FakeStream {
  readonly tracks = [new FakeTrack('video'), new FakeTrack('audio')]
  getTracks() {
    return this.tracks
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video')
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio')
  }
}

export interface FakeMedia {
  getUserMedia: ReturnType<typeof vi.fn>
  streams: FakeStream[]
}

/** Install fake navigator.mediaDevices. `fail` makes the first N calls reject with the given DOMException name. */
export function installFakeMedia(opts: { failWith?: string; failTimes?: number; secure?: boolean } = {}): FakeMedia {
  const streams: FakeStream[] = []
  let failures = opts.failTimes ?? (opts.failWith ? 1 : 0)
  const getUserMedia = vi.fn(async () => {
    if (failures > 0) {
      failures--
      throw new DOMException('fake failure', opts.failWith ?? 'NotAllowedError')
    }
    const s = new FakeStream()
    streams.push(s)
    return s as unknown as MediaStream
  })
  Object.defineProperty(window, 'isSecureContext', { value: opts.secure ?? true, configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => [
        { kind: 'videoinput', deviceId: 'video-1', label: 'Fake Camera', groupId: '' },
        { kind: 'audioinput', deviceId: 'audio-1', label: 'Fake Mic', groupId: '' },
      ]),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  })
  return { getUserMedia, streams }
}
