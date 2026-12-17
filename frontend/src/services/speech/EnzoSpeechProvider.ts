import type { KokoroTTS } from 'kokoro-js'
import type { Language } from '@/api/types'
import { BrowserSpeechSynthesisProvider } from './BrowserSpeechProvider'
import type { TextToSpeechProvider } from './types'

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX'
const LOCAL_MODEL_PATH = '/models/'
const LOCAL_VOICE_PATH = '/models/kokoro/voices/am_fenrir.bin'
const REMOTE_VOICE_URL = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/am_fenrir.bin'
const ENZO_VOICE = 'am_fenrir'
const ENZO_SPEED = 0.95

const isAudioContextRunning = (context: AudioContext) => context.state === 'running'

/** Enzo's English voice runs locally in the browser; it never sends interview text to a speech API. */
export class EnzoSpeechProvider implements TextToSpeechProvider {
  private readonly browserVoice = new BrowserSpeechSynthesisProvider()
  private model: Promise<KokoroTTS> | null = null
  private audioContext: AudioContext | null = null
  private source: AudioBufferSourceNode | null = null
  private resolvePlayback: (() => void) | null = null
  private request = 0

  isSupported() {
    return this.canPlayLocalAudio() || this.browserVoice.isSupported()
  }

  async preload(language: Language) {
    if (language === 'en' && this.canPlayLocalAudio()) await this.loadModel()
  }

  async unlock() {
    if (!this.canPlayLocalAudio()) return
    const context = this.audioContext ?? new window.AudioContext()
    this.audioContext = context
    if (isAudioContextRunning(context)) return
    await context.resume()
    if (!isAudioContextRunning(context)) throw new Error('The browser kept Enzo audio suspended.')
  }

  async speak(text: string, language: Language) {
    this.cancel()
    const request = this.request
    if (language !== 'en' || !this.canPlayLocalAudio()) {
      await this.browserVoice.speak(text, language)
      return
    }

    try {
      const model = await this.loadModel()
      if (request !== this.request) return
      const generated = await model.generate(text, { voice: ENZO_VOICE, speed: ENZO_SPEED })
      if (request !== this.request) return
      await this.play(generated.audio, generated.sampling_rate, request)
    } catch (error) {
      if (request !== this.request) return
      this.stopPlayback()
      if (this.browserVoice.isSupported()) {
        console.warn('Local Enzo speech failed; using the browser voice instead.', error)
        await this.browserVoice.speak(text, language)
        return
      }
      throw error
    }
  }

  cancel() {
    this.request++
    this.browserVoice.cancel()
    this.stopPlayback()
  }

  dispose() {
    this.cancel()
    const context = this.audioContext
    this.audioContext = null
    if (context && context.state !== 'closed') {
      void context.close().catch((error) => console.warn('Could not close Enzo audio playback.', error))
    }
  }

  private canPlayLocalAudio() {
    return typeof window !== 'undefined' && typeof window.AudioContext === 'function'
  }

  private loadModel() {
    if (!this.model) {
      const pending = this.loadLocalModel()
      this.model = pending
      void pending.then(undefined, () => {
        if (this.model === pending) this.model = null
      })
    }
    return this.model
  }

  private async loadLocalModel() {
    const [{ KokoroTTS }, { env: transformersEnv }] = await Promise.all([import('kokoro-js'), import('@huggingface/transformers')])
    await this.cacheLocalVoice()
    const previous = {
      allowLocalModels: transformersEnv.allowLocalModels,
      allowRemoteModels: transformersEnv.allowRemoteModels,
      localModelPath: transformersEnv.localModelPath,
      remoteHost: transformersEnv.remoteHost,
    }
    transformersEnv.allowLocalModels = true
    transformersEnv.allowRemoteModels = false
    transformersEnv.localModelPath = LOCAL_MODEL_PATH
    transformersEnv.remoteHost = `${window.location.origin}${LOCAL_MODEL_PATH}`
    try {
      return await KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm' })
    } finally {
      Object.assign(transformersEnv, previous)
    }
  }

  private async play(audio: Float32Array, sampleRate: number, request: number) {
    const context = this.audioContext ?? new window.AudioContext()
    this.audioContext = context
    try {
      if (!isAudioContextRunning(context)) {
        await context.resume()
        if (!isAudioContextRunning(context)) throw new Error('The browser kept Enzo audio suspended.')
      }
      if (request !== this.request) return
      const buffer = context.createBuffer(1, audio.length, sampleRate)
      buffer.copyToChannel(audio, 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      this.source = source

      await new Promise<void>((resolve, reject) => {
        this.resolvePlayback = resolve
        source.onended = () => this.resolvePlayback?.()
        try {
          source.start()
        } catch (error) {
          this.resolvePlayback = null
          reject(error)
        }
      })
    } finally {
      this.source = null
      this.resolvePlayback = null
    }
  }

  private async cacheLocalVoice() {
    if (typeof window === 'undefined' || !('caches' in window)) {
      throw new Error('This browser does not support local Enzo voice assets.')
    }
    const cache = await window.caches.open('kokoro-voices')
    const response = await fetch(LOCAL_VOICE_PATH)
    if (!response.ok) throw new Error(`Could not load the local Enzo voice asset (${response.status}).`)
    await cache.put(REMOTE_VOICE_URL, response)
  }

  private stopPlayback() {
    const source = this.source
    this.source = null
    if (source) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // A source can already have ended when cancellation arrives.
      }
    }
    const resolve = this.resolvePlayback
    this.resolvePlayback = null
    resolve?.()
  }
}
