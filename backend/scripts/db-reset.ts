import { collectionNames } from '../src/db/schema.ts'
import { connectFromEnv } from './_connect.ts'

/**
 * DESTRUCTIVE. Drops Resilient Interview Swarm's collections in the configured database.
 * Never run automatically. Requires --confirm=<database name>.
 */
const dbName = process.env.MONGODB_DB_NAME ?? 'resilient_interview_swarm'
const confirm = process.argv.find((a) => a.startsWith('--confirm='))?.slice('--confirm='.length)
if (confirm !== dbName) {
  console.error(`Refusing to reset. This DELETES ALL DATA in database "${dbName}".\nRe-run with: npm run db:reset:DANGEROUS -- --confirm=${dbName}`)
  process.exit(1)
}
const database = await connectFromEnv()
try {
  const existing = new Set((await database.db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name))
  for (const name of collectionNames) {
    if (existing.has(name)) {
      await database.db.collection(name).drop()
      console.log(`dropped ${name}`)
    }
  }
  console.log('Reset complete. Run `npm run db:setup` and optionally `npm run db:seed`.')
} finally {
  await database.close()
}
