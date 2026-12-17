import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fromPretrained: vi.fn(),
  generate: vi.fn(),
  transformersEnv: {
    allowLocalModels: false,
    allowRemoteModels: true,
    localModelPath: '/models/',
    remoteHost: 'https://huggingface.co/',
    useBrowserCache: true,
  },
  cache: {
    open: vi.fn(),
    match: vi.fn(),
    put: vi.fn(),
  },
}))

vi.mock('kokoro-js', () => ({
  KokoroTTS: { from_pretrained: mocks.fromPretrained },
}))
vi.mock('@huggingface/transformers', () => ({ env: mocks.transformersEnv }))

import { EnzoSpeechProvider } from './EnzoSpeechProvider'

const audioContextDescriptor = Object.getOwnPropertyDescriptor(window, 'AudioContext')
const cachesDescriptor = Object.getOwnPropertyDescriptor(window, 'caches')
const speechSynthesisDescriptor = Object.getOwnPropertyDescriptor(window, 'speechSynthesis')
const speechUtteranceDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance')

class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  state: AudioContextState = 'suspended'
  destination = {}
  buffer = { copyToChannel: vi.fn() }
  source = {
    buffer: null as AudioBuffer | null,
    connect: vi.fn(),
    onended: null as (() => void) | null,
    start() {
      this.onended?.()
    },
    stop: vi.fn(),
  }
  constructor() {
    FakeAudioContext.instances.push(this)
  }
  createBuffer = vi.fn(() => this.buffer as unknown as AudioBuffer)
  createBufferSource = vi.fn(() => this.source as unknown as AudioBufferSourceNode)
  resume = vi.fn(async () => {
    this.state = 'running'
  })
  close = vi.fn(async () => {
    this.state = 'closed'
  })
}

class FakeSpeechSynthesisUtterance {
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  lang = ''
  voice: SpeechSynthesisVoice | null = null
  rate = 1
  pitch = 1
  constructor(readonly text: string) {}
}

describe('Enzo local speech', () => {
  beforeEach(() => {
    FakeAudioContext.instances = []
    mocks.fromPretrained.mockReset()
    mocks.generate.mockReset()
    Object.assign(mocks.transformersEnv, { allowLocalModels: false, allowRemoteModels: true, localModelPath: '/models/', remoteHost: 'https://huggingface.co/', useBrowserCache: true })
    mocks.cache.open.mockReset().mockResolvedValue({ match: mocks.cache.match, put: mocks.cache.put })
    mocks.cache.match.mockReset().mockResolvedValue(undefined)
    mocks.cache.put.mockReset().mockResolvedValue(undefined)
    mocks.generate.mockResolvedValue({ audio: new Float32Array([0, 0.1, 0]), sampling_rate: 24_000 })
    mocks.fromPretrained.mockResolvedValue({ generate: mocks.generate })
    Object.defineProperty(window, 'AudioContext', { configurable: true, value: FakeAudioContext })
    Object.defineProperty(window, 'caches', { configurable: true, value: { open: mocks.cache.open } })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0]))))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (audioContextDescriptor) Object.defineProperty(window, 'AudioContext', audioContextDescriptor)
    else Reflect.deleteProperty(window, 'AudioContext')
    if (cachesDescriptor) Object.defineProperty(window, 'caches', cachesDescriptor)
    else Reflect.deleteProperty(window, 'caches')
    if (speechSynthesisDescriptor) Object.defineProperty(window, 'speechSynthesis', speechSynthesisDescriptor)
    else Reflect.deleteProperty(window, 'speechSynthesis')
    if (speechUtteranceDescriptor) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', speechUtteranceDescriptor)
    else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance')
  })

  it('generates English speech locally with the lower-pitched Enzo voice preset', async () => {
    const provider = new EnzoSpeechProvider()
    mocks.fromPretrained.mockImplementation(async () => {
      expect(mocks.transformersEnv).toMatchObject({
        allowLocalModels: true,
        allowRemoteModels: false,
        localModelPath: '/models/',
        remoteHost: `${window.location.origin}/models/`,
      })
      return { generate: mocks.generate }
    })
    await provider.speak('Welcome. How would you solve this?', 'en')

    expect(mocks.fromPretrained).toHaveBeenCalledWith('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'q8', device: 'wasm' })
    expect(mocks.generate).toHaveBeenCalledWith('Welcome. How would you solve this?', { voice: 'am_fenrir', speed: 0.95 })
    expect(fetch).toHaveBeenCalledWith('/models/kokoro/voices/am_fenrir.bin')
    expect(mocks.cache.put).toHaveBeenCalledWith(
      'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_fenrir.bin',
      expect.any(Response),
    )
    expect(mocks.transformersEnv).toMatchObject({ allowLocalModels: false, allowRemoteModels: true, localModelPath: '/models/', remoteHost: 'https://huggingface.co/', useBrowserCache: true })
  })

  it('unlocks audio before async model work and reuses the unlocked context for playback', async () => {
    const provider = new EnzoSpeechProvider()
    await provider.unlock()
    await provider.speak('Welcome.', 'en')

    expect(FakeAudioContext.instances).toHaveLength(1)
    expect(FakeAudioContext.instances[0]!.resume).toHaveBeenCalledOnce()
    expect(FakeAudioContext.instances[0]!.close).not.toHaveBeenCalled()
  })

  it('releases the unlocked audio context when disposed', async () => {
    const provider = new EnzoSpeechProvider()
    await provider.unlock()
    provider.dispose()

    expect(FakeAudioContext.instances[0]!.close).toHaveBeenCalledOnce()
  })

  it('uses the browser voice for languages the local English model does not support', async () => {
    await new EnzoSpeechProvider().speak('नमस्ते', 'hi')
    expect(mocks.fromPretrained).not.toHaveBeenCalled()
  })

  it('uses the browser voice when local English speech fails', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const speech = {
      cancel: vi.fn(),
      getVoices: vi.fn(() => []),
      speak: vi.fn((utterance: FakeSpeechSynthesisUtterance) => utterance.onend?.()),
    }
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: speech })
    vi.stubGlobal('SpeechSynthesisUtterance', FakeSpeechSynthesisUtterance)
    mocks.fromPretrained.mockRejectedValueOnce(new Error('model unavailable'))

    await new EnzoSpeechProvider().speak('Welcome.', 'en')

    expect(speech.speak).toHaveBeenCalledOnce()
    expect(speech.speak.mock.calls[0]![0].text).toBe('Welcome.')
    expect(warning).toHaveBeenCalledWith('Local Enzo speech failed; using the browser voice instead.', expect.any(Error))
    warning.mockRestore()
  })
})
