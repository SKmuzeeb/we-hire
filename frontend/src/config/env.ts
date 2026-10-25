/**
 * Non-secret build-time configuration. Every VITE_* value ships in the browser
 * bundle — never put keys here. Provider keys live only in backend/.env.
 */
export type SpeechInputId = 'whisper' | 'browser' | 'none'

function pick<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}

function num(value: string | undefined, fallback: number, min: number, max: number) {
  const n = Number(value)
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback
}

export const env = {
  /** The Resilient Interview Swarm backend (Node.js + MongoDB). */
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, ''),
  /** Speech input: server Whisper (via the backend), the browser recogniser, or typing only. */
  speechInput: pick<SpeechInputId>(import.meta.env.VITE_SPEECH_INPUT, ['whisper', 'browser', 'none'], 'browser'),
  silenceSeconds: num(import.meta.env.VITE_SILENCE_SECONDS, 20, 5, 300),
} as const
