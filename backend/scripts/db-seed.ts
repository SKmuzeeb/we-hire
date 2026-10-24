import { seedDatabase } from '../src/db/seed.ts'
import { checkDatabase } from '../src/db/setup.ts'
import { connectFromEnv } from './_connect.ts'

// Inserts SYNTHETIC tenants, users and job descriptions with $setOnInsert. Re-running never overwrites or deletes.
const database = await connectFromEnv()
try {
  const check = await checkDatabase(database.db)
  if (!check.ok) {
    console.error('Schema is not set up. Run `npm run db:setup` first.')
    process.exitCode = 1
  } else {
    const r = await seedDatabase(database.db)
    console.log(`Seed complete: ${r.inserted} new document(s) inserted (0 on a re-run).`)
    console.log('Counts:', r.counts)
  }
} finally {
  await database.close()
}
