import { env } from '@/config/env'
import { HttpPersistenceAdapter } from './HttpPersistenceAdapter'
import { LocalDemoPersistenceAdapter } from './LocalDemoPersistenceAdapter'
import type { PersistenceAdapter } from './types'

export * from './types'
export { LocalDemoPersistenceAdapter, memoryStore } from './LocalDemoPersistenceAdapter'
export { HttpPersistenceAdapter } from './HttpPersistenceAdapter'

export function createPersistenceAdapter(): PersistenceAdapter {
  return env.apiMode === 'http' ? new HttpPersistenceAdapter(env.apiBaseUrl) : new LocalDemoPersistenceAdapter()
}
