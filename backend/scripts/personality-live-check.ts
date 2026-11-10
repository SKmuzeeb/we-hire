/**
 * Live check of the personality report prompt against the real AI provider in .env (no database writes).
 * One synthetic interview: solid answers, one honest "I don't know", and a follow-up that contradicts its answer.
 *   npx tsx --env-file=.env scripts/personality-live-check.ts
 */
import { loadConfig } from '../src/config/env.ts'
import { GroqProvider } from '../src/llm/GroqProvider.ts'
import { personalitySchema, type PersonalityContext } from '../src/llm/types.ts'

const cfg = loadConfig()
if (cfg.LLM_PROVIDER !== 'groq') throw new Error('Set LLM_PROVIDER=groq in .env for a live check')
const llm = new GroqProvider({ apiKey: cfg.GROQ_API_KEY, baseUrl: cfg.GROQ_BASE_URL, chatModel: cfg.GROQ_CHAT_MODEL, evalModel: cfg.GROQ_EVAL_MODEL, sttModel: cfg.GROQ_STT_MODEL, timeoutMs: cfg.LLM_TIMEOUT_MS })

const ctx: PersonalityContext = {
  title: 'Backend Engineer',
  answers: [
    { ordinal: 1, question: 'Tell me about a production incident you handled.', answer: 'Our payment emails stopped during a provider outage. I noticed the error rate in our dashboard, paused the sender, and wrote a retry queue with backoff. Afterwards I ran a short review with my team and we added an alert so we would hear about it within five minutes.', followUps: [] },
    { ordinal: 2, question: 'How do database indexes slow down writes?', answer: "Honestly I don't know the internals well enough to explain that.", followUps: [] },
    { ordinal: 3, question: 'Have you designed a system that handles a million users?', answer: 'Yes, I have designed many systems for millions of users, it is very easy for me.', followUps: [{ question: 'Could you walk me through one of those designs and how it scaled?', answer: 'I have not really designed one myself, I mostly fixed small bugs in an existing app.' }] },
    { ordinal: 4, question: 'How do you work with a teammate who disagrees with your approach?', answer: 'I ask them to explain their concerns, we compare both options on a small example, and we go with whichever is simpler to maintain. If we still disagree I ask our lead.', followUps: [] },
  ],
}

const r = await llm.personality(ctx)
const out = personalitySchema.safeParse(r.value)
console.log(`${r.latencyMs} ms, ${r.modelId}`)
if (!out.success) {
  console.log('INVALID:', JSON.stringify(r.value).slice(0, 2000))
  process.exit(1)
}
const said = ctx.answers.flatMap((a) => [a.answer, ...a.followUps.map((f) => f.answer)]).join(' ').toLowerCase().replace(/\s+/g, ' ')
for (const t of out.data.traits) {
  const kept = t.evidence.filter((q) => said.includes(q.toLowerCase().replace(/\s+/g, ' ').replace(/^["'“‘]+|["'”’.,!?]+$/g, '')))
  console.log(`- ${t.trait}: ${t.level} — ${t.summary} (quotes kept ${kept.length}/${t.evidence.length})`)
}
console.log('work style:', out.data.workStyle)
console.log('strengths:', out.data.strengths.join(' | '))
console.log('watch-outs:', out.data.watchouts.join(' | '))
console.log('candor:', out.data.honesty.candor, '—', out.data.honesty.reasons.join(' | '))
