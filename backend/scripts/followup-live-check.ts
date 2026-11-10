/**
 * Live check of the follow-up assessment against the real AI provider in .env (no database writes). Each
 * synthetic conversation is played round by round, and the route the graph's conditional edges would take is
 * printed (askFollowUp / finish), so the decisions can be checked end to end.
 *   npx tsx --env-file=.env scripts/followup-live-check.ts
 */
import { loadConfig } from '../src/config/env.ts'
import { GroqProvider } from '../src/llm/GroqProvider.ts'
import { followUpSchema, type FollowUpContext } from '../src/llm/types.ts'
import { MAX_FOLLOW_UPS, novelty, revealsKeyPoint } from '../src/services/followUpGraph.ts'

const cfg = loadConfig()
if (cfg.LLM_PROVIDER !== 'groq') throw new Error('Set LLM_PROVIDER=groq in .env for a live check')
const llm = new GroqProvider({ apiKey: cfg.GROQ_API_KEY, baseUrl: cfg.GROQ_BASE_URL, chatModel: cfg.GROQ_CHAT_MODEL, evalModel: cfg.GROQ_EVAL_MODEL, sttModel: cfg.GROQ_STT_MODEL, timeoutMs: cfg.LLM_TIMEOUT_MS })

const question = { text: 'How would you make a payment API safe to retry?', competency: 'API design', keyPoints: ['idempotency key', 'unique index or stored result', 'same response on retry'] }
/** Each conversation: the candidate's answers in order (the graph decides whether the next one is ever asked). */
const conversations: [string, string[]][] = [
  ['complete at once', ['The client sends an idempotency key with each request. The server stores the key with the result under a unique index in the same transaction as the charge, so a retry with the same key returns the stored result instead of charging again.']],
  ['partial, then fills the gap', ['I would make it idempotent so retries are safe.', 'The client sends a unique key with the payment. We save that key with the result, and if the same key arrives again we return the saved result instead of charging twice.']],
  ['partial, then no progress', ['I would make it idempotent so retries are safe.', 'Yes, idempotent, so it is safe to retry it.']],
  ['wrong, then corrects', ['Retries are always safe for POST because HTTP guarantees POST is idempotent.', 'Actually POST is not idempotent. I would have the client send an idempotency key and store it with the response, so a repeated request gets the same response.']],
]

for (const [label, answers] of conversations) {
  console.log(`\n=== ${label}`)
  const transcript: FollowUpContext['transcript'] = []
  let asked = 0
  for (let round = 0; round < answers.length; round++) {
    transcript.push({ role: 'candidate', text: answers[round]! })
    const r = await llm.followUp({ title: 'Backend Engineer', question, transcript, round, language: 'en', jobSkills: ['API design'] })
    const p = followUpSchema.safeParse(r.value)
    if (!p.success) {
      console.log(`  round ${round}: INVALID ${JSON.stringify(r.value).slice(0, 300)}`)
      break
    }
    // Same progress rule as the graph: the model's view, checked against how much the answer adds.
    const fresh = novelty(answers[round]!, answers.slice(0, round))
    const o = { ...p.data, progress: round === 0 ? 'first' : fresh < 0.15 ? 'no_change' : p.data.progress === 'first' ? (fresh >= 0.3 ? 'improved' : 'no_change') : p.data.progress }
    const route = o.assessment === 'complete' ? 'finish (complete)' : round > 0 && o.progress === 'no_change' ? 'finish (no progress)' : asked >= MAX_FOLLOW_UPS ? 'finish (limit)' : 'askFollowUp'
    console.log(`  round ${round}: ${o.assessment}, progress ${o.progress} → ${route}  (${r.latencyMs} ms)`)
    console.log(`    gaps: ${o.gaps.join(' | ') || '-'}`)
    const leaks = revealsKeyPoint(o.followUp ?? '', question.keyPoints, question.text)
    if (route === 'askFollowUp') {
      console.log(`    asks: ${o.followUp}${leaks ? '   [LEAKS A KEY POINT → fixed wording would be used]' : ''}`)
      transcript.push({ role: 'interviewer', text: o.followUp ?? '' })
      asked++
    } else break
  }
}
