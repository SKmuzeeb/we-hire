import { checkDatabase } from '../src/db/setup.ts'
import { connectFromEnv } from './_connect.ts'

const started = performance.now()
const database = await connectFromEnv()
try {
  const r = await checkDatabase(database.db)
  console.log(`Connected to database "${database.db.databaseName}" in ${Math.round(performance.now() - started)} ms`)
  console.log(`Transactions: ${database.transactionsSupported ? 'supported' : 'NOT supported — the backend requires a replica set'}`)
  console.log(`Missing collections: ${r.missingCollections.join(', ') || 'none'}`)
  console.log(`Missing validators: ${r.validatorsMissing.join(', ') || 'none'}`)
  console.log(`Missing indexes: ${r.missingIndexes.join(', ') || 'none'}`)
  const ok = r.ok && database.transactionsSupported
  console.log(ok ? 'CHECK PASSED' : 'CHECK FAILED — run `npm run db:setup`')
  process.exitCode = ok ? 0 : 1
} finally {
  await database.close()
}
