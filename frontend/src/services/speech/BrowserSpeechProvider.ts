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
    // Right after a stop the browser can still be shutting the previous session down ("already started"):
    // try again shortly instead of reporting voice as broken.
    const begin = (triesLeft: number) => {
      if (!this.active || this.recognition !== rec) return
      try {
        rec.start()
      } catch {
        if (triesLeft > 0) setTimeout(() => begin(triesLeft - 1), 300)
        else opts.onError(new SpeechError('service', 'Could not start speech recognition'))
      }
    }
    begin(5)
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
/**
 * Ranks the browser's voices so the interviewer sounds human rather than robotic: natural/neural voices first
 * (Edge's "Online (Natural)", Apple's enhanced ones), then Google's network voices, then the right accent.
 * The older offline desktop voices are the last choice.
 */
export function rankVoice(v: Pick<SpeechSynthesisVoice, 'name' | 'lang' | 'localService'>, language: InterviewLanguage) {
  const lang = v.lang.replace('_', '-').toLowerCase()
  if (!lang.startsWith(language)) return -1
  let score = 0
  if (/natural|neural|online|enhanced|premium/i.test(v.name)) score += 100
  if (/google/i.test(v.name)) score += 60
  if (!v.localService) score += 20
  if (lang === speechLocale[language].toLowerCase()) score += 15
  else if (language === 'en' && /en-(gb|us|au)/.test(lang)) score += 8
  if (/female|aria|jenny|neerja|heera|samantha|sonia|libby|ava/i.test(v.name)) score += 3
  return score
}

/** A sentence ends at . ! ? followed by a space or the end, so "Node.js" or "React.memo" stays in one piece. */
export const toSentences = (text: string) => (text.match(/[\s\S]*?(?:[.!?]+(?=\s|$)|$)/g) ?? [text]).map((s) => s.trim()).filter(Boolean)

/** Keep short answers in one utterance for natural phrasing; split only when a line gets long. */
export function toSpeechChunks(text: string, maxLength = 220) {
  const chunks: string[] = []
  let chunk = ''
  const flush = () => {
    if (chunk) chunks.push(chunk)
    chunk = ''
  }
  for (const sentence of toSentences(text)) {
    if (sentence.length > maxLength) {
      flush()
      for (const word of sentence.split(/\s+/)) {
        if (chunk && chunk.length + word.length + 1 > maxLength) flush()
        chunk = chunk ? `${chunk} ${word}` : word
      }
      flush()
    } else if (chunk && chunk.length + sentence.length + 1 > maxLength) {
      flush()
      chunk = sentence
    } else {
      chunk = chunk ? `${chunk} ${sentence}` : sentence
    }
  }
  flush()
  return chunks
}

export class BrowserSpeechSynthesisProvider implements TextToSpeechProvider {
  isSupported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'
  }

  /** The best voice for the language; voices load late in some browsers, so this is asked on every line. */
  private voiceFor(language: InterviewLanguage): SpeechSynthesisVoice | undefined {
    let best: SpeechSynthesisVoice | undefined
    let bestScore = -1
    for (const v of window.speechSynthesis.getVoices()) {
      const s = rankVoice(v, language)
      if (s > bestScore) [best, bestScore] = [v, s]
    }
    return best
  }

  speak(text: string, language: InterviewLanguage) {
    if (!this.isSupported()) return Promise.resolve()
    const synth = window.speechSynthesis
    synth.cancel()
    const voice = this.voiceFor(language)
    const parts = toSpeechChunks(text)
    return new Promise<void>((resolve) => {
      let finished = false
      const done = () => {
        if (finished) return
        finished = true
        clearTimeout(safety)
        resolve()
      }
      // Some browsers never fire `end`; never block the interview on TTS.
      const safety = setTimeout(done, Math.max(4_000, text.length * 90))
      parts.forEach((part, i) => {
        const u = new SpeechSynthesisUtterance(part)
        u.lang = voice?.lang ?? speechLocale[language]
        if (voice) u.voice = voice
        // Natural voices sound best at their own pace; the robotic ones a touch slower.
        u.rate = voice && /natural|neural|online|google/i.test(voice.name) ? 1 : 0.95
        u.pitch = language === 'en' ? 0.88 : 1
        if (i === parts.length - 1) u.onend = done
        u.onerror = done
        synth.speak(u)
      })
    })
  }

  cancel() {
    if (this.isSupported()) window.speechSynthesis.cancel()
  }
}
