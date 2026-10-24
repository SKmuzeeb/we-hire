import { createContext, useContext, useState, type ReactNode } from 'react'
import { ApiClient } from '@/api/client'
import { env } from '@/config/env'
import { BrowserSpeechRecognitionProvider, BrowserSpeechSynthesisProvider } from '@/services/speech/BrowserSpeechProvider'
import type { SpeechToTextProvider, TextToSpeechProvider } from '@/services/speech/types'
import { WhisperTranscriptionProvider } from '@/services/speech/WhisperTranscriptionProvider'

export const TOKEN_KEY = 'exterview.token'

export function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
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
}

export function createServices(overrides: Partial<Services> = {}): Services {
  const browserStt = new BrowserSpeechRecognitionProvider()
  return {
    api: new ApiClient(readToken),
    candidateApi: (token) => new ApiClient(() => token),
    speechInputs: (api) =>
      env.speechInput === 'none' ? [] : env.speechInput === 'whisper' ? [new WhisperTranscriptionProvider((blob, lang) => api.transcribe(blob, lang)), browserStt] : [browserStt],
    speechOutput: new BrowserSpeechSynthesisProvider(),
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
