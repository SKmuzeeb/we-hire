import { connectDatabase } from '../src/db/client.ts'
import { SEED } from '../src/db/seed.ts'

/**
 * One-off: the product was renamed to Resilient Interview Swarm. Seeding never overwrites
 * existing rows, so update the operator tenant's display name in place.
 * Touches exactly one field of one document. Usage: npx tsx --env-file=.env scripts/rename-platform-tenant.ts
 */
const database = await connectDatabase(process.env.MONGODB_URI!, process.env.MONGODB_DB_NAME ?? 'resilient_interview_swarm')
try {
  const r = await database.db.collection('tenants').updateOne({ tenantId: SEED.tenants.platform }, { $set: { name: 'Resilient Interview Swarm (product admin)', updatedAt: new Date() } })
  console.log(`tenant: matched ${r.matchedCount}, updated ${r.modifiedCount}`)
  // The product admin's demo email follows the product name too (seeding never overwrites existing rows).
  const email = 'product-admin@resilient-interview-swarm.example.test'
  const u = await database.db.collection('users').updateOne({ userId: SEED.users.platformAdmin }, { $set: { email, emailNormalized: email, updatedAt: new Date() } })
  console.log(`product admin user: matched ${u.matchedCount}, updated ${u.modifiedCount}`)
} finally {
  await database.close()
}
