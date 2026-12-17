import type { Language as InterviewLanguage } from '@/api/types'

export type SpeechErrorCode = 'unsupported' | 'permission_denied' | 'no_microphone' | 'network' | 'service' | 'aborted'

export class SpeechError extends Error {
  constructor(
    readonly code: SpeechErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'SpeechError'
  }
}

export interface TranscriptionCallbacks {
  /** Provisional text for the current utterance (replaced on each call). */
  onInterim: (text: string) => void
  /** Finalised text to append to the answer, with the recogniser's confidence (0–1) when it reports one. */
  onFinal: (text: string, confidence?: number | null) => void
  /** Called whenever speech is detected (used for silence detection). */
  onActivity: () => void
  onError: (error: SpeechError) => void
}

export interface TranscriptionStartOptions extends TranscriptionCallbacks {
  language: InterviewLanguage
  stream: MediaStream
}

export type SpeechInputProviderId = 'browser' | 'whisper'

export interface SpeechToTextProvider {
  readonly id: SpeechInputProviderId
  readonly label: string
  /** Shown to candidates: whether audio leaves the device. */
  readonly privacyNote: string
  isSupported(): boolean
  start(options: TranscriptionStartOptions): void
  stop(): void
}

export interface TextToSpeechProvider {
  isSupported(): boolean
  speak(text: string, language: InterviewLanguage): Promise<void>
  cancel(): void
  /** Unlock browser audio during a user gesture before asynchronous speech/model work starts. */
  unlock?(): Promise<void>
  /** Release long-lived audio resources when the interview room unmounts. */
  dispose?(): void
  /** Optionally load the speech model before the first interviewer response. */
  preload?(language: InterviewLanguage): Promise<void>
}

export const speechLocale: Record<InterviewLanguage, string> = { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' }
