import { seedDatabase } from '../src/db/seed.ts'
import { checkDatabase } from '../src/db/setup.ts'
import { connectFromEnv } from './_connect.ts'

// Inserts deterministic SYNTHETIC data with $setOnInsert. Re-running never overwrites or deletes.
const database = await connectFromEnv()
try {
  const check = await checkDatabase(database.db)
  if (!check.ok) {
    console.error('Schema is not set up. Run `npm run db:setup` first.')
    process.exitCode = 1
  } else {
    const r = await seedDatabase(database.db, {
      billingAmount: Number(process.env.BILLING_UNIT_AMOUNT ?? 100),
      currency: process.env.BILLING_CURRENCY ?? 'USD',
    })
    console.log(`Seed complete: ${r.inserted} new document(s) inserted (0 on a re-run).`)
    console.log('Document counts:', r.counts)
  }
} finally {
  await database.close()
}
