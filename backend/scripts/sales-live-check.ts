/**
 * Live check of the B2B sales room against the real AI provider in .env (no phone call is placed):
 * a rehearsed call with a synthetic company, its feedback, a proposal draft, and a pitch practice
 * round. Uses a throw-away tenant and deletes everything it created.
 *   npx tsx --env-file=.env scripts/sales-live-check.ts
 */
import type { Principal } from '../src/app/context.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { flushLangfuse } from '../src/observability/langfuse.ts'
import { createProspect, draftProposal, practiceReply, rehearsalReply, scorePractice, startPractice, startRehearsal } from '../src/services/sales.ts'

const cfg = loadConfig()
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)
const tenantId = `tnt_salescheck_${Date.now()}`
const p: Principal = { kind: 'user', userId: 'usr_salescheck', tenantId, role: 'platform_admin' }
const show = (who: string, text: string) => console.log(`  ${who}: ${text}`)

try {
  console.log('AI provider:', ctx.llm.id)
  const prospect = await createProspect(ctx, p, 'sales-check', {
    company: 'Example Logistics (synthetic)',
    contactName: 'Asha',
    phone: '+910000000000',
    brief: 'Logistics firm in Hyderabad hiring about 40 drivers and 10 dispatchers a month. HR head Asha does all phone screens herself. Open by asking how they screen candidates today; offer 3 free interview credits to try.',
    region: 'india',
    consent: true,
  })
  console.log('\nREHEARSED CALL')
  let call = await startRehearsal(ctx, p, prospect.prospectId)
  show('Viva', call.turns[0]!.text)
  for (const said of ['Yes, two minutes. We do phone screens ourselves, it takes a lot of time.', 'Hmm, drivers are not very tech-savvy. Can they do it on a basic phone? And what is the price?', 'Okay, sounds useful. Please email me the details and the free trial.']) {
    show('Them', said)
    call = await rehearsalReply(ctx, p, call.callId, said)
    show('Viva', call.turns.at(-1)!.text)
    if (call.status === 'completed') break
  }
  if (call.status !== 'completed') call = (await (await import('../src/services/sales.ts')).endCall(ctx, p, call.callId))!
  console.log('\nFEEDBACK', JSON.stringify(call.feedback, null, 2))

  console.log('\nPROPOSAL')
  const d1 = await draftProposal(ctx, p, prospect.prospectId, [])
  const d2 = await draftProposal(ctx, p, prospect.prospectId, [d1.subject])
  console.log('  subject 1:', d1.subject)
  console.log('  subject 2:', d2.subject)
  console.log('  body 1 (first 400 chars):', d1.body.slice(0, 400).replace(/\n/g, ' / '))

  console.log('\nPITCH PRACTICE')
  let s = await startPractice(ctx, p, { title: 'Dubai bank', scenario: 'Head of HR at a mid-size bank in Dubai, UAE. 3,000 staff, hires about 50 people a month. Worried about data privacy and cost; uses an agency for first rounds today.' })
  show('Buyer', s.turns[0]!.text)
  for (const said of ['Thanks for the time. How do you run first-round interviews today, and how long does it take per hire?', 'VivaXAI would run that first round for you: questions from your job description, spoken interviews in the browser, and every answer scored with quotes. Candidate data stays inside your company. Could we try it on one role with free credits?']) {
    show('Me', said)
    s = await practiceReply(ctx, p, s.sessionId, said)
    show('Buyer', s.turns.at(-1)!.text)
  }
  s = await scorePractice(ctx, p, s.sessionId)
  console.log('  SCORE', JSON.stringify(s.score, null, 2))
} finally {
  const c = ctx.cols
  await Promise.all([c.salesProspects.deleteMany({ tenantId }), c.salesCalls.deleteMany({ tenantId }), c.pitchSessions.deleteMany({ tenantId }), c.llmCalls.deleteMany({ tenantId }), c.auditLogs.deleteMany({ tenantId })])
  console.log('\ncleaned up', tenantId)
  await flushLangfuse()
  await db.close()
}
