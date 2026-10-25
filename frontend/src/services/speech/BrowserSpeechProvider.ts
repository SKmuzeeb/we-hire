import type { Language as InterviewLanguage } from '@/api/types'
import { SpeechError, speechLocale, type SpeechToTextProvider, type TextToSpeechProvider, type TranscriptionStartOptions } from './types'
import type { SpeechRecognitionCtor, SpeechRecognitionLike } from './webSpeech'

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

const errorMap: Record<string, SpeechError['code']> = {
  'not-allowed': 'permission_denied',
  'service-not-allowed': 'permission_denied',
  'audio-capture': 'no_microphone',
  network: 'network',
  aborted: 'aborted',
}

/**
 * Speech-to-text with the Web Speech API. In Chrome, audio is sent to
 * Google's cloud speech service; the UI says so.
 */
export class BrowserSpeechRecognitionProvider implements SpeechToTextProvider {
  readonly id = 'browser' as const
  readonly label = 'Browser speech recognition'
  readonly privacyNote = 'In Chrome, speech recognition sends audio to Google’s cloud speech service.'
  private recognition: SpeechRecognitionLike | null = null
  private active = false

  isSupported() {
    return getSpeechRecognitionCtor() !== null
  }

  start(opts: TranscriptionStartOptions) {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      opts.onError(new SpeechError('unsupported', 'Speech recognition is not supported in this browser'))
      return
    }
    this.stop()
    const rec = new Ctor()
    rec.lang = speechLocale[opts.language]
    rec.continuous = true
    rec.interimResults = true
    rec.onspeechstart = () => opts.onActivity()
    rec.onresult = (e) => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!
        const text = result[0]?.transcript ?? ''
        if (result.isFinal) {
          // G6: pass the recogniser's confidence so mumbled speech is labelled "unintelligible", not scored as wrong.
          // A confidence of 0 means "no estimate" in Chrome, so it is sent as unknown.
          const c = result[0]?.confidence
          opts.onFinal(text.trim(), typeof c === 'number' && c > 0 ? c : null)
        } else interim += text
      }
      opts.onInterim(interim.trim())
      opts.onActivity()
    }
    rec.onerror = (e) => {
      if (e.error === 'no-speech') return // silence is handled by the room, not an error
      const code = errorMap[e.error] ?? 'service'
      if (code === 'aborted') return
      this.active = false
      opts.onError(new SpeechError(code, `Speech recognition error: ${e.error}`))
    }
    // Chrome ends recognition after pauses; restart while the session wants it.
    rec.onend = () => {
      if (this.active && this.recognition === rec) {
        try {
          rec.start()
        } catch {
          /* already started */
        }
      }
    }
    this.recognition = rec
    this.active = true
    try {
      rec.start()
    } catch {
      opts.onError(new SpeechError('service', 'Could not start speech recognition'))
    }
  }

  stop() {
    this.active = false
    const rec = this.recognition
    this.recognition = null
    if (rec) {
      rec.onend = null
      try {
        rec.abort()
      } catch {
        /* ignore */
      }
    }
  }
}

/** Text-to-speech with speechSynthesis. Resolves when speaking ends (or a safety timeout elapses). */
export class BrowserSpeechSynthesisProvider implements TextToSpeechProvider {
  isSupported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
  }

  speak(text: string, language: InterviewLanguage) {
    if (!this.isSupported()) return Promise.resolve()
    const synth = window.speechSynthesis
    synth.cancel()
    return new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(text)
      const locale = speechLocale[language]
      u.lang = locale
      const voice = synth.getVoices().find((v) => v.lang === locale) ?? synth.getVoices().find((v) => v.lang.startsWith(language))
      if (voice) u.voice = voice
      u.rate = 1
      const done = () => {
        clearTimeout(safety)
        resolve()
      }
      // Some browsers never fire `end`; never block the interview on TTS.
      const safety = setTimeout(done, Math.max(4_000, text.length * 90))
      u.onend = done
      u.onerror = done
      synth.speak(u)
    })
  }

  cancel() {
    if (this.isSupported()) window.speechSynthesis.cancel()
  }
}
