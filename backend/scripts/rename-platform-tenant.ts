import { connectDatabase } from '../src/db/client.ts'
import { SEED } from '../src/db/seed.ts'

/**
 * One-off: the product was renamed to We Hire. Seeding never overwrites
 * existing rows, so update the operator tenant's display name in place.
 * Touches exactly one field of one document. Usage: npx tsx --env-file=.env scripts/rename-platform-tenant.ts
 */
const database = await connectDatabase(process.env.MONGODB_URI!, process.env.MONGODB_DB_NAME ?? 'exterview_v2')
try {
  const r = await database.db.collection('tenants').updateOne({ tenantId: SEED.tenants.platform }, { $set: { name: 'We Hire (product admin)', updatedAt: new Date() } })
  console.log(`matched ${r.matchedCount}, updated ${r.modifiedCount}`)
} finally {
  await database.close()
}
