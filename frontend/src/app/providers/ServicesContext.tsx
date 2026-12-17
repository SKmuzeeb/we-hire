import { createContext, useContext, useState, type ReactNode } from 'react'
import { ApiClient } from '@/api/client'
import { env } from '@/config/env'
import { BrowserSpeechRecognitionProvider } from '@/services/speech/BrowserSpeechProvider'
import { EnzoSpeechProvider } from '@/services/speech/EnzoSpeechProvider'
import type { SpeechToTextProvider, TextToSpeechProvider } from '@/services/speech/types'
import { WhisperTranscriptionProvider } from '@/services/speech/WhisperTranscriptionProvider'
import { loadDetector, type Detector } from '@/features/candidate-interview/room/cameraCheck'

/** The name under which the staff session token is kept in localStorage (it expires on the server after 12 hours). */
export const TOKEN_KEY = 'vivaxai.token'

/** If storage is blocked (private mode, strict settings) the token lives in memory for this page only. */
let memoryToken: string | null = null

/** The stored session token, or null. ApiClient calls this before every request, so it always uses the latest one. */
export function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? memoryToken
  } catch {
    return memoryToken
  }
}

export function saveToken(token: string) {
  memoryToken = token
  try {
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    /* memory only */
  }
}

export function clearToken() {
  memoryToken = null
  try {
    localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* ignore */
  }
}

export interface Services {
  /** Recruiter/reviewer API (staff token). */
  api: ApiClient
  /** API bound to a candidate's interview token. */
  candidateApi(token: string): ApiClient
  /** Speech-to-text providers in preference order for a candidate client. */
  speechInputs(api: ApiClient): SpeechToTextProvider[]
  speechOutput: TextToSpeechProvider
  /** In-browser camera check (phone / another person / nobody in view) for the interview room. */
  cameraDetector: () => Promise<Detector>
}

export function createServices(overrides: Partial<Services> = {}): Services {
  const browserStt = new BrowserSpeechRecognitionProvider()
  return {
    api: new ApiClient(readToken),
    candidateApi: (token) => new ApiClient(() => token),
    speechInputs: (api) =>
      env.speechInput === 'none' ? [] : env.speechInput === 'whisper' ? [new WhisperTranscriptionProvider((blob, lang) => api.transcribe(blob, lang)), browserStt] : [browserStt],
    speechOutput: new EnzoSpeechProvider(),
    cameraDetector: loadDetector,
    ...overrides,
  }
}

const ServicesContext = createContext<Services | null>(null)

export function ServicesProvider({ services, children }: { services?: Services; children: ReactNode }) {
  const [value] = useState(() => services ?? createServices())
  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>
}

export function useServices(): Services {
  const value = useContext(ServicesContext)
  if (!value) throw new Error('useServices must be used inside <ServicesProvider>')
  return value
}
