import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MongoMemoryReplSet } from 'mongodb-memory-server'

/**
 * Local development database: a REAL single-node mongod replica set (supports
 * transactions) with data persisted under backend/.local-mongo. For use when
 * Atlas is not configured. Not used automatically — the backend never falls
 * back to it on its own.
 */
const dbPath = fileURLToPath(new URL('../.local-mongo', import.meta.url))
mkdirSync(dbPath, { recursive: true })
const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27018, dbPath }],
})
console.log(`Local MongoDB replica set running. Put this in backend/.env:\nMONGODB_URI=${replSet.getUri()}\nPress Ctrl+C to stop.`)
const stop = async () => {
  await replSet.stop({ doCleanup: false })
  process.exit(0)
}
process.on('SIGINT', () => void stop())
process.on('SIGTERM', () => void stop())
