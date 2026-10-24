import { env } from '@/config/env'
import { MockConversationProvider } from './ai/MockConversationProvider'
import { OllamaConversationProvider } from './ai/OllamaConversationProvider'
import { ProviderChain } from './ai/ProviderChain'
import { ProxyLLMConversationProvider } from './ai/ProxyLLMConversationProvider'
import type { AIConversationProvider } from './ai/types'
import { createPersistenceAdapter, type PersistenceAdapter } from './persistence'
import { demoSessionConfigSource, httpSessionConfigSource, type SessionConfigSource } from './session/sessionConfigSource'
import { BrowserSpeechRecognitionProvider, BrowserSpeechSynthesisProvider } from './speech/BrowserSpeechProvider'
import type { SpeechToTextProvider, TextToSpeechProvider } from './speech/types'
import { WhisperTranscriptionProvider } from './speech/WhisperTranscriptionProvider'

export interface Services {
  persistence: PersistenceAdapter
  sessionConfigs: SessionConfigSource
  conversation: ProviderChain
  /** Speech-to-text providers in preference order; the room uses the first supported one. */
  speechInputs: SpeechToTextProvider[]
  speechOutput: TextToSpeechProvider
  /** Mock provider instance, exposed so the Simulation Lab can inject failures. */
  mock: MockConversationProvider
}

export function createServices(): Services {
  const mock = new MockConversationProvider()
  const byId: Record<string, AIConversationProvider> = {
    proxy: new ProxyLLMConversationProvider(env.aiProxyUrl),
    ollama: new OllamaConversationProvider(env.ollamaUrl, env.ollamaModel),
    mock,
  }
  const providers = env.aiProviderChain.map((id) => byId[id]!).filter(Boolean)

  const browserStt = new BrowserSpeechRecognitionProvider()
  const speechInputs: SpeechToTextProvider[] =
    env.speechInput === 'none'
      ? []
      : env.speechInput === 'whisper'
        ? [new WhisperTranscriptionProvider(env.aiProxyUrl), browserStt]
        : [browserStt]

  return {
    persistence: createPersistenceAdapter(),
    sessionConfigs: env.apiMode === 'http' ? httpSessionConfigSource(env.apiBaseUrl) : demoSessionConfigSource,
    conversation: new ProviderChain(providers, { timeoutMs: env.aiTimeoutMs, retries: 1, baseDelayMs: 500, cooldownMs: 60_000 }),
    speechInputs,
    speechOutput: new BrowserSpeechSynthesisProvider(),
    mock,
  }
}
