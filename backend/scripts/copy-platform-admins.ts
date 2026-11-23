/**
 * Copy the product admin account(s) from the production database into a dev / qa database, so the same
 * admin login works in every environment. Only the product-admin tenant and its platform_admin users are
 * copied; nothing in the target is overwritten (insert-if-missing), and nothing in production changes.
 *   npx tsx --env-file=.env scripts/copy-platform-admins.ts wehire_dev
 */
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { PLATFORM_TENANT_ID } from '../src/services/accounts.ts'

const targetName = process.argv[2]
if (!targetName || !/_(dev|qa)$/.test(targetName)) throw new Error('Pass the target database, e.g. wehire_dev or wehire_qa')
const cfg = loadConfig()
if (targetName === cfg.MONGODB_DB_NAME) throw new Error('The target must not be the production database')
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
try {
  const source = db.db
  const target = db.client.db(targetName)
  const tenant = await source.collection('tenants').findOne({ tenantId: PLATFORM_TENANT_ID }, { projection: { _id: 0 } })
  if (tenant) await target.collection('tenants').updateOne({ tenantId: PLATFORM_TENANT_ID }, { $setOnInsert: tenant }, { upsert: true })
  const admins = await source.collection('users').find({ role: 'platform_admin' }, { projection: { _id: 0 } }).toArray()
  let added = 0
  for (const u of admins) {
    const r = await target.collection('users').updateOne({ userId: u.userId }, { $setOnInsert: u }, { upsert: true })
    added += r.upsertedCount
  }
  console.log(`${targetName}: ${admins.length} product admin account(s) found, ${added} added`)
} finally {
  await db.close()
}
