/**
 * What the app has recorded for AI calls: calls, tokens and the cost ESTIMATED from Groq's public
 * price list (the app never receives a bill; Groq's own console shows what is really charged).
 *   npx tsx --env-file=.env scripts/llm-spend.ts
 */
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { createContext } from '../src/app/createContext.ts'

const cfg = loadConfig()
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
try {
  const rows = await ctx.cols.llmCalls
    .aggregate<{ _id: { model: string; estimated: boolean }; calls: number; usd: number; inTok: number; outTok: number; first: Date; last: Date }>([
      { $group: { _id: { model: '$modelId', estimated: '$estimated' }, calls: { $sum: 1 }, usd: { $sum: '$costUsd' }, inTok: { $sum: '$inputTokens' }, outTok: { $sum: '$outputTokens' }, first: { $min: '$createdAt' }, last: { $max: '$createdAt' } } },
      { $sort: { usd: -1 } },
    ])
    .toArray()
  let total = 0
  for (const r of rows) {
    total += r.usd
    console.log(`${r._id.model} ${r._id.estimated ? '(stub, projected)' : '(real Groq call)'}: ${r.calls} calls, ${r.inTok} in + ${r.outTok} out tokens, $${r.usd.toFixed(4)}  [${r.first?.toISOString().slice(0, 10)} → ${r.last?.toISOString().slice(0, 10)}]`)
  }
  console.log(`TOTAL recorded estimate: $${total.toFixed(4)}`)
} finally {
  await db.close()
}
