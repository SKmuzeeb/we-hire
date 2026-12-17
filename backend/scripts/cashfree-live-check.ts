/**
 * Live check of Cashfree payments against the SANDBOX keys and database in .env: buys a plan for a
 * throw-away synthetic company, pays it with Cashfree's test UPI id (no real money), confirms it and
 * checks the credits. Deletes everything it created. Refuses to run with production keys.
 *   npx tsx --env-file=.env scripts/cashfree-live-check.ts
 */
import type { Principal } from '../src/app/context.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { confirmCashfreePayment, createPurchase } from '../src/services/billing.ts'

const cfg = loadConfig()
if (cfg.CASHFREE_ENV !== 'sandbox') throw new Error('Only runs against the Cashfree sandbox')
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
const tenantId = `tnt_cfcheck_${Date.now()}`
const p: Principal = { kind: 'user', userId: 'usr_cfcheck', tenantId, role: 'admin' }
const headers = { 'x-client-id': cfg.CASHFREE_APP_ID, 'x-client-secret': cfg.CASHFREE_SECRET_KEY, 'x-api-version': '2025-01-01', 'Content-Type': 'application/json' }

try {
  console.log('payment mode:', (await import('../src/services/billing.ts')).paymentMode(ctx))
  const started = await createPurchase(ctx, p, 'cf-live-check', 'custom', '9876543210')
  const checkout = started.checkout as { provider: string; orderId: string; paymentSessionId: string }
  console.log('order created at Cashfree:', checkout.provider, checkout.orderId, '| session id received:', !!checkout.paymentSessionId)

  const early = await confirmCashfreePayment(ctx, p, 'cf-live-check', started.purchaseId).catch((e: { code?: string }) => e.code)
  console.log('confirm before paying ->', early)

  const pay = await fetch('https://sandbox.cashfree.com/pg/orders/sessions', { method: 'POST', headers, body: JSON.stringify({ payment_session_id: checkout.paymentSessionId, payment_method: { upi: { channel: 'collect', upi_id: 'testsuccess@gocash' } } }) })
  console.log('test UPI payment sent:', pay.status)

  let result: unknown = null
  for (let i = 0; i < 12 && !result; i++) {
    await new Promise((r) => setTimeout(r, 5000))
    result = await confirmCashfreePayment(ctx, p, 'cf-live-check', started.purchaseId).catch(() => null)
  }
  const r = result as { status?: string; interviews?: number } | null
  console.log('after paying ->', r ? `${r.status}, ${r.interviews} interview credit(s)` : 'not confirmed within 60 s')
  const doc = await ctx.cols.purchases.findOne({ purchaseId: started.purchaseId })
  console.log('stored: method', doc?.method, '| payment id', doc?.gatewayPaymentId?.slice(0, 6) + '…', '| reviewedBy', doc?.reviewedBy)
} finally {
  await Promise.all([ctx.cols.purchases.deleteMany({ tenantId }), ctx.cols.auditLogs.deleteMany({ tenantId })])
  console.log('cleaned up synthetic company', tenantId)
  await db.close()
}
