/**
 * Live check that Cashfree's webhook reaches a deployed site and passes the signature check:
 * creates a SANDBOX order whose notify_url is <site>/api/billing/cashfree/webhook, pays it with
 * Cashfree's test UPI id, and never confirms it from here — the credits only appear if the
 * webhook settled it. Deletes everything it created.
 *   npx tsx --env-file=.env scripts/cashfree-webhook-check.ts https://<site>
 */
import type { Principal } from '../src/app/context.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { createPurchase } from '../src/services/billing.ts'

const site = process.argv[2]
if (!site?.startsWith('https://')) throw new Error('Pass the https:// site address')
const cfg = { ...loadConfig(), FRONTEND_URL: site.replace(/\/$/, '') }
if (cfg.CASHFREE_ENV !== 'sandbox') throw new Error('Only runs against the Cashfree sandbox')
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
const tenantId = `tnt_cfhook_${Date.now()}`
const p: Principal = { kind: 'user', userId: 'usr_cfhook', tenantId, role: 'admin' }

try {
  const started = await createPurchase(ctx, p, 'cf-webhook-check', 'custom', '9876543210')
  const checkout = started.checkout as { paymentSessionId: string }
  const pay = await fetch('https://sandbox.cashfree.com/pg/orders/sessions', {
    method: 'POST',
    headers: { 'x-client-id': cfg.CASHFREE_APP_ID, 'x-client-secret': cfg.CASHFREE_SECRET_KEY, 'x-api-version': '2025-01-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({ payment_session_id: checkout.paymentSessionId, payment_method: { upi: { channel: 'collect', upi_id: 'testsuccess@gocash' } } }),
  })
  console.log('test UPI payment sent:', pay.status, '| waiting for the webhook at', site)
  const t0 = Date.now()
  let doc = null
  while (Date.now() - t0 < 120_000) {
    await new Promise((r) => setTimeout(r, 3000))
    doc = await ctx.cols.purchases.findOne({ purchaseId: started.purchaseId, status: 'approved' })
    if (doc) break
  }
  const by = await ctx.cols.auditLogs.findOne({ tenantId, action: 'billing.purchase_paid' })
  console.log(doc ? `SETTLED BY WEBHOOK after ${Math.round((Date.now() - t0) / 1000)} s (actor ${by?.actorId ?? "?"})` : 'not settled by the webhook within 2 minutes')
} finally {
  await Promise.all([ctx.cols.purchases.deleteMany({ tenantId }), ctx.cols.auditLogs.deleteMany({ tenantId })])
  console.log('cleaned up synthetic company', tenantId)
  await db.close()
}
