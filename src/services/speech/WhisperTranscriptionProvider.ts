import { SpeechError, type SpeechToTextProvider, type TranscriptionStartOptions } from './types'

const CHUNK_MS = 6_000
/** RMS level (0–1) above which a chunk is considered to contain speech. */
const SPEECH_LEVEL = 0.04

/**
 * Records short audio chunks with MediaRecorder and sends each one through the
 * local proxy to Groq Whisper. Silent chunks are not sent (Whisper tends to
 * hallucinate text on silence). Better multilingual accuracy than the browser
 * recogniser, at the cost of ~1 chunk of latency.
 */
export class WhisperTranscriptionProvider implements SpeechToTextProvider {
  readonly id = 'whisper' as const
  readonly label = 'Whisper via local proxy'
  readonly privacyNote = 'Audio chunks are sent through your local proxy to the configured transcription provider (Groq).'
  private recorder: MediaRecorder | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private levelTimer: ReturnType<typeof setInterval> | null = null
  private audioCtx: AudioContext | null = null
  private peak = 0
  private active = false
  private inFlight = new Set<AbortController>()

  constructor(private readonly proxyUrl: string) {}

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
      this.recorder?.state === 'recording' && this.recorder.stop()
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
    recorder.ondataavailable = (e) => e.data.size > 0 && parts.push(e.data)
    recorder.onstop = () => {
      const hadSpeech = this.peak > SPEECH_LEVEL
      if (!hadSpeech || parts.length === 0) return
      void this.transcribe(new Blob(parts, { type: recorder.mimeType || 'audio/webm' }), opts)
    }
    recorder.start()
    this.recorder = recorder
  }

  private async transcribe(blob: Blob, opts: TranscriptionStartOptions) {
    const ac = new AbortController()
    this.inFlight.add(ac)
    opts.onInterim('Transcribing…')
    try {
      const res = await fetch(`${this.proxyUrl}/api/ai/transcribe?language=${opts.language}`, {
        method: 'POST',
        headers: { 'Content-Type': blob.type },
        body: blob,
        signal: ac.signal,
      })
      if (!res.ok) throw new SpeechError(res.status === 503 ? 'service' : 'network', `Transcription failed (${res.status})`)
      const data = (await res.json()) as { text?: string }
      if (this.active && data.text?.trim()) opts.onFinal(data.text.trim())
    } catch (err) {
      if (ac.signal.aborted) return
      opts.onError(err instanceof SpeechError ? err : new SpeechError('network', 'Transcription proxy unreachable'))
    } finally {
      this.inFlight.delete(ac)
      if (this.inFlight.size === 0) opts.onInterim('')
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
    this.inFlight.forEach((ac) => ac.abort())
    this.inFlight.clear()
  }
}
