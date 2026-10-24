import type { Principal } from '../src/app/context.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { rescoreInterview } from '../src/services/evaluation.ts'
import { connectFromEnv } from './_connect.ts'

/**
 * Re-score one interview from stored data and diff against the stored result (A6).
 *   npm run replay -- <interviewId>            cached re-score (must be identical)
 *   npm run replay -- <interviewId> --fresh    bypass the cache: fresh model calls, nothing written
 */
const interviewId = process.argv.slice(2).find((a) => !a.startsWith('--'))
if (!interviewId) {
  console.error('Usage: npm run replay -- <interviewId> [--fresh]')
  process.exit(1)
}
const database = await connectFromEnv()
try {
  const ctx = createContext(loadConfig(), database)
  const iv = await ctx.cols.interviews.findOne({ interviewId })
  if (!iv) throw new Error(`Interview ${interviewId} not found`)
  const admin = await ctx.cols.users.findOne({ tenantId: iv.tenantId, role: 'admin', status: 'active' })
  if (!admin) throw new Error('No admin user in that tenant')
  const p: Principal = { kind: 'user', userId: admin.userId, tenantId: iv.tenantId, role: 'admin' }
  const fresh = process.argv.includes('--fresh')
  const r = await rescoreInterview(ctx, p, interviewId, { bypassCache: fresh })
  console.log(`Mode: ${fresh ? 'replay (cache bypassed, fresh model calls)' : 'cached re-score'}; LLM: ${ctx.llm.id}`)
  console.table(r.labels)
  console.log('stored:    ', r.stored)
  console.log('recomputed:', r.recomputed)
  console.log(r.identical ? 'IDENTICAL ✅' : `DIFFERENT ❌ ${JSON.stringify(r.diffs)}`)
  process.exitCode = r.identical ? 0 : 1
} finally {
  await database.close()
}
