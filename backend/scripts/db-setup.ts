import { setupDatabase } from '../src/db/setup.ts'
import { connectFromEnv } from './_connect.ts'

// Non-destructive: creates missing collections/indexes, refreshes validators. Never drops anything.
const database = await connectFromEnv()
try {
  const r = await setupDatabase(database.db)
  console.log(`Database: ${database.db.databaseName} (transactions ${database.transactionsSupported ? 'supported' : 'NOT supported'})`)
  console.log(`Collections created: ${r.createdCollections.length ? r.createdCollections.join(', ') : 'none (all existed)'}`)
  console.log(`Validators refreshed: ${r.updatedValidators.length}`)
  console.log(`Indexes created: ${r.createdIndexes.length}; already present: ${r.existingIndexes.length}`)
  if (r.conflicts.length) {
    console.error('Conflicts (nothing was changed for these):\n  - ' + r.conflicts.join('\n  - '))
    process.exitCode = 2
  }
} finally {
  await database.close()
}
