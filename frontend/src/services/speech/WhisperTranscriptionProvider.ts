import { SpeechError, type SpeechToTextProvider, type TranscriptionStartOptions } from './types'

const CHUNK_MS = 6_000
/** RMS level (0–1) above which a chunk is considered to contain speech. */
const SPEECH_LEVEL = 0.04

export type TranscribeFn = (audio: Blob, language: 'en' | 'hi' | 'te') => Promise<{ text: string; confidence?: number | null }>

/**
 * Records short audio chunks with MediaRecorder and sends each one to the
 * backend (`POST /candidate/transcribe`), which calls Groq Whisper with the
 * server-side key. Silent chunks are not sent (Whisper tends to hallucinate
 * text on silence). Better Hindi/Telugu accuracy than the browser recogniser.
 */
export class WhisperTranscriptionProvider implements SpeechToTextProvider {
  readonly id = 'whisper' as const
  readonly label = 'Whisper (server)'
  readonly privacyNote = 'Audio chunks are sent to the Resilient Interview Swarm backend, which transcribes them with Groq Whisper.'
  private recorder: MediaRecorder | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private levelTimer: ReturnType<typeof setInterval> | null = null
  private audioCtx: AudioContext | null = null
  private peak = 0
  private active = false
  private inFlight = 0

  constructor(private readonly send: TranscribeFn) {}

  isSupported() {
    return typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined'
  }

  start(opts: TranscriptionStartOptions) {
    if (!this.isSupported()) {
      opts.onError(new SpeechError('unsupported', 'MediaRecorder is not supported in this browser'))
      return
    }
    const audioTracks = opts.stream.getAudioTracks().filter((t) => t.readyState === 'live')
    if (audioTracks.length === 0) {
      opts.onError(new SpeechError('no_microphone', 'No live microphone track'))
      return
    }
    this.stop()
    this.active = true
    const audioStream = new MediaStream(audioTracks)
    this.watchLevel(audioStream, opts.onActivity)
    this.recordChunk(audioStream, opts)
    this.timer = setInterval(() => {
      if (this.recorder?.state === 'recording') this.recorder.stop()
      if (this.active) this.recordChunk(audioStream, opts)
    }, CHUNK_MS)
  }

  private watchLevel(stream: MediaStream, onActivity: () => void) {
    const ctx = new AudioContext()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const buf = new Float32Array(analyser.fftSize)
    this.audioCtx = ctx
    this.levelTimer = setInterval(() => {
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (const v of buf) sum += v * v
      const rms = Math.sqrt(sum / buf.length)
      this.peak = Math.max(this.peak, rms)
      if (rms > SPEECH_LEVEL) onActivity()
    }, 100)
  }

  private recordChunk(stream: MediaStream, opts: TranscriptionStartOptions) {
    const recorder = new MediaRecorder(stream)
    const parts: Blob[] = []
    this.peak = 0
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) parts.push(e.data)
    }
    recorder.onstop = () => {
      if (this.peak <= SPEECH_LEVEL || parts.length === 0) return
      void this.transcribe(new Blob(parts, { type: recorder.mimeType || 'audio/webm' }), opts)
    }
    recorder.start()
    this.recorder = recorder
  }

  private async transcribe(blob: Blob, opts: TranscriptionStartOptions) {
    this.inFlight++
    opts.onInterim('Transcribing…')
    try {
      const r = await this.send(blob, opts.language)
      if (this.active && r.text.trim()) opts.onFinal(r.text.trim(), r.confidence ?? null)
    } catch (err) {
      const status = (err as { status?: number }).status
      // 501 = the backend runs the stub LLM (no server transcription) → fall back to the browser recogniser.
      opts.onError(new SpeechError(status === 501 ? 'unsupported' : 'network', err instanceof Error ? err.message : 'Transcription failed'))
    } finally {
      this.inFlight--
      if (this.inFlight === 0) opts.onInterim('')
    }
  }

  stop() {
    this.active = false
    if (this.timer) clearInterval(this.timer)
    if (this.levelTimer) clearInterval(this.levelTimer)
    this.timer = this.levelTimer = null
    if (this.recorder?.state === 'recording') {
      this.recorder.onstop = null
      this.recorder.stop()
    }
    this.recorder = null
    void this.audioCtx?.close().catch(() => {})
    this.audioCtx = null
  }
}
