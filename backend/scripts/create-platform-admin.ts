/**
 * Create (or reset the password of) the product admin account. The password is read from the
 * ADMIN_PASSWORD environment variable so it never lands in source code or shell history files.
 *   $env:ADMIN_PASSWORD='...'; npx tsx --env-file=.env scripts/create-platform-admin.ts you@example.com "Your Name"
 * The account is marked email-verified (you are setting it up yourself) and lives in the product
 * admin tenant. An existing account with this email in a COMPANY is not touched.
 */
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { createContext } from '../src/app/createContext.ts'
import { hashPassword, passwordProblem } from '../src/auth/passwords.ts'
import { newId, normalizeEmail } from '../src/domain/ids.ts'
import { PLATFORM_TENANT_ID } from '../src/services/accounts.ts'
import { PRODUCT_NAME } from '../src/email/sender.ts'

const [email, name = 'Product Admin'] = process.argv.slice(2)
const password = process.env.ADMIN_PASSWORD ?? ''
if (!email) throw new Error('Pass the email address')
const problem = passwordProblem(password)
if (problem) throw new Error(`ADMIN_PASSWORD: ${problem}`)

const cfg = loadConfig()
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
try {
  const now = ctx.now()
  const emailNormalized = normalizeEmail(email)
  const existing = await ctx.cols.users.findOne({ emailNormalized })
  if (existing && existing.role !== 'platform_admin') throw new Error(`${email} already belongs to a company account (role ${existing.role}); not changed.`)
  await ctx.cols.tenants.updateOne({ tenantId: PLATFORM_TENANT_ID }, { $setOnInsert: { tenantId: PLATFORM_TENANT_ID, name: `${PRODUCT_NAME} (product admin)`, status: 'active', createdAt: now, updatedAt: now } }, { upsert: true })
  const passwordHash = await hashPassword(password)
  if (existing) {
    // A new password signs out older sessions (tokenVersion) and clears any lockout.
    await ctx.cols.users.updateOne({ userId: existing.userId }, { $set: { passwordHash, status: 'active', emailVerifiedAt: existing.emailVerifiedAt ?? now, failedLogins: 0, lockedUntil: null, updatedAt: now }, $inc: { tokenVersion: 1 } })
    console.log('Product admin password updated for', email)
  } else {
    await ctx.cols.users.insertOne({ userId: newId('usr'), tenantId: PLATFORM_TENANT_ID, email: email.trim(), emailNormalized, displayName: name, role: 'platform_admin', status: 'active', passwordHash, emailVerifiedAt: now, tokenVersion: 0, failedLogins: 0, lockedUntil: null, lastLoginAt: null, createdAt: now, updatedAt: now })
    console.log('Product admin created for', email)
  }
} finally {
  await db.close()
}
