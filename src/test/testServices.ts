import { MockConversationProvider } from '@/services/ai/MockConversationProvider'
import { ProviderChain } from '@/services/ai/ProviderChain'
import type { AIConversationProvider } from '@/services/ai/types'
import type { Services } from '@/services'
import { LocalDemoPersistenceAdapter, memoryStore, type KeyValueStore } from '@/services/persistence/LocalDemoPersistenceAdapter'
import type { PersistenceAdapter } from '@/services/persistence'
import { demoSessionConfigSource } from '@/services/session/sessionConfigSource'
import type { TextToSpeechProvider } from '@/services/speech/types'

const silentTts: TextToSpeechProvider = { isSupported: () => false, speak: async () => {}, cancel: () => {} }

/** Deterministic services for tests: zero latency, in-memory storage, text-only speech. */
export function createTestServices(
  overrides: { store?: KeyValueStore; persistence?: PersistenceAdapter; providers?: AIConversationProvider[] } = {},
): Services {
  const mock = new MockConversationProvider(0)
  const store = overrides.store ?? memoryStore()
  return {
    persistence: overrides.persistence ?? new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }),
    sessionConfigs: demoSessionConfigSource,
    conversation: new ProviderChain([...(overrides.providers ?? []), mock], {
      timeoutMs: 200,
      retries: 0,
      baseDelayMs: 1,
      cooldownMs: 60_000,
    }),
    speechInputs: [],
    speechOutput: silentTts,
    mock,
  }
}
