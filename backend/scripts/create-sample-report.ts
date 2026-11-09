/**
 * Creates ONE synthetic, fully finished interview named "Fit report (sample)" in a company, so the report page
 * can be seen with every feature: scores and evidence, a live follow-up, integrity events with camera
 * snapshots (illustrations marked SAMPLE, no real person), and the personality & honesty report.
 * Scoring and the personality report are produced by the real pipeline (the AI provider in .env).
 * Nothing is billed (billable: false). Refuses to run twice for the same company.
 *   npx tsx --env-file=.env scripts/create-sample-report.ts "<company name>"
 */
import type { ConfiguredQuestion, IntegrityEventDoc, InterviewDoc } from '../src/db/types.ts'
import { createContext } from '../src/app/createContext.ts'
import { loadConfig } from '../src/config/env.ts'
import { connectDatabase } from '../src/db/client.ts'
import { newId, normalizeText, sha256 } from '../src/domain/ids.ts'
import { flushLangfuse } from '../src/observability/langfuse.ts'
import { evaluateInterview } from '../src/services/evaluation.ts'

const TITLE = 'Fit report (sample)'
const companyName = process.argv[2]
const replace = process.argv.includes('--replace')
if (!companyName) throw new Error('Usage: create-sample-report.ts "<company name>" [--replace]')

const cfg = loadConfig()
const db = await connectDatabase(cfg.MONGODB_URI, cfg.MONGODB_DB_NAME)
const ctx = createContext(cfg, db)

/** A webcam-style illustration (no real person), clearly marked as a sample. */
function snapshotSvg(caption: string, pose: 'away' | 'down' | 'side'): Buffer {
  const head = pose === 'away' ? { cx: 395, cy: 150 } : pose === 'down' ? { cx: 320, cy: 175 } : { cx: 250, cy: 155 }
  const extra =
    pose === 'down'
      ? '<rect x="262" y="300" width="116" height="70" rx="8" fill="#94a3b8"/><rect x="272" y="308" width="96" height="52" rx="4" fill="#38bdf8" opacity=".8"/>'
      : pose === 'away'
        ? '<rect x="470" y="90" width="120" height="90" rx="6" fill="#334155" stroke="#64748b"/><text x="530" y="140" fill="#94a3b8" font-size="14" text-anchor="middle" font-family="sans-serif">other tab</text>'
        : ''
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
<rect width="640" height="480" fill="#1e293b"/>
<rect x="0" y="360" width="640" height="120" fill="#0f172a"/>
<ellipse cx="${head.cx}" cy="${head.cy + 210}" rx="150" ry="110" fill="#475569"/>
<circle cx="${head.cx}" cy="${head.cy}" r="70" fill="#64748b"/>
${extra}
<rect x="16" y="16" width="190" height="30" rx="6" fill="#dc2626"/>
<text x="111" y="37" fill="#fff" font-size="15" font-weight="700" text-anchor="middle" font-family="sans-serif">SAMPLE IMAGE</text>
<rect x="0" y="430" width="640" height="50" fill="#000" opacity=".55"/>
<text x="20" y="461" fill="#fff" font-size="17" font-family="sans-serif">${caption}</text>
</svg>`)
}

try {
  const tenant = await ctx.cols.tenants.findOne({ name: companyName })
  if (!tenant) throw new Error(`No company named "${companyName}"`)
  const tenantId = tenant.tenantId
  const old = await ctx.cols.interviews.findOne({ tenantId, title: TITLE })
  if (old && !replace) throw new Error(`"${TITLE}" already exists in ${companyName}; nothing created (use --replace to recreate it).`)
  if (old) {
    // Only the sample's own records (same interview id) are removed.
    const f = { tenantId, interviewId: old.interviewId }
    for (const c of [ctx.cols.segments, ctx.cols.evaluations, ctx.cols.reports, ctx.cols.followUps, ctx.cols.integrityEvents, ctx.cols.integritySnapshots, ctx.cols.personalityReports, ctx.cols.inbox, ctx.cols.llmCalls] as unknown as { deleteMany: (q: object) => Promise<unknown> }[]) await c.deleteMany(f)
    await ctx.cols.candidates.deleteOne({ tenantId, candidateId: old.candidateId })
    await ctx.cols.interviews.deleteOne(f)
    console.log('Removed the previous sample', old.interviewId)
  }
  const admin = await ctx.cols.users.findOne({ tenantId, role: 'admin' })
  const jd = await ctx.cols.jobDescriptions.findOne({ tenantId })
  if (!admin) throw new Error('The company has no admin user')

  const now = new Date()
  const at = (minutes: number) => new Date(now.getTime() - (40 - minutes) * 60_000)
  const interviewId = newId('int')
  const candidateId = newId('cand')
  const q = (ordinal: number, competency: string, text: string, keyPoints: string[], weight = 3): ConfiguredQuestion => ({ questionId: `${interviewId}_q${ordinal}`, ordinal, competency, weight, answerType: 'open', text, keyPoints, expectedSeconds: 120 })
  const questions = [
    q(1, 'API design', 'How would you make a payment API safe to retry?', ['idempotency key', 'unique index', 'same response on retry']),
    q(2, 'Databases', 'When would you add a database index, and what does it cost?', ['faster reads', 'slower writes', 'storage']),
    q(3, 'Frontend', 'How do you keep a large React page fast?', ['memoization', 'code splitting', 'virtualized lists']),
    q(4, 'System design', 'How would you design rate limiting for a public API?', ['token bucket', 'per-key limits', 'shared store']),
    q(5, 'Teamwork', 'Tell me about a time you disagreed with a teammate. What happened?', ['listens', 'evidence', 'outcome'], 2),
  ]
  const answers: Record<number, { text: string; at: number; followUp?: string }> = {
    1: { at: 4, text: 'The client sends an idempotency key with every payment request. On the server I store the key together with the result under a unique index, inside the same transaction as the charge. If the same key comes again, I return the stored result instead of charging twice. Keys expire after a day.' },
    2: { at: 10, text: 'I add an index when queries are slow.', followUp: 'Indexes make reads on that column much faster, but every insert and update has to update the index too, so writes get slower and it uses extra disk. On a table that gets lots of writes I only index the columns we really filter on.' },
    // Reads like copied text (it was pasted, see Integrity), but is correct.
    3: { at: 17, text: 'React performance optimization relies on memoization. React.memo, useMemo and useCallback prevent unnecessary re-renders. Code splitting with React.lazy and Suspense reduces the initial bundle size. List virtualization with react-window renders large datasets efficiently. The React DevTools Profiler identifies performance bottlenecks.' },
    4: { at: 24, text: "I don't know how to design that, I have not worked on rate limiting." },
    5: { at: 31, text: 'A teammate wanted to add Redux for a small form. I asked what problem it would solve, we tried both versions on one screen, and agreed local state was simpler. We wrote the decision in the pull request so the team knew why.' },
  }

  const iv: InterviewDoc = {
    interviewId,
    tenantId,
    candidateId,
    jobDescriptionId: jd?.jobDescriptionId ?? 'sample',
    title: TITLE,
    channel: 'voice',
    timezone: 'Asia/Kolkata',
    plannedDurationS: 1800,
    deadlineAt: new Date(now.getTime() + 72 * 3600_000),
    status: 'completed',
    questions,
    progress: questions.map((x) => ({ questionId: x.questionId, status: 'answered', attempts: 1, audioCompleted: true, followUps: answers[x.ordinal]!.followUp ? 1 : 0, answeredAt: at(answers[x.ordinal]!.at + 3) })),
    currentQuestionId: null,
    questionPlanSource: { provider: 'sample', modelId: 'sample', promptVersion: 'sample' },
    rubricVersion: 'sample',
    lastAppliedSeq: 0,
    stateVersion: 1,
    startedAt: at(0),
    lastActiveAt: at(36),
    timeUsedS: 36 * 60,
    droppedAt: null,
    dropReason: null,
    interruptedAt: null,
    interruptionCause: null,
    interruptionCount: 0,
    continuationCount: 0,
    continuationAllowance: 3,
    platformFaultCount: 0,
    unconfiguredQuestionCount: 0,
    outageAffected: false,
    lastSeenAt: at(36),
    outcome: 'completed',
    finalisedAt: at(36),
    // A sample: never charged.
    billable: false,
    evaluationStatus: 'pending',
    decision: null,
    decidedBy: null,
    decidedAt: null,
    createdBy: admin.userId,
    createdAt: at(-5),
    updatedAt: at(36),
  } as unknown as InterviewDoc

  await ctx.cols.candidates.insertOne({ candidateId, tenantId, name: 'Sample Candidate (synthetic)', email: 'sample.candidate@example.com', emailNormalized: 'sample.candidate@example.com', doNotContact: true, createdAt: at(-5), updatedAt: at(-5) } as never)
  await ctx.cols.interviews.insertOne(iv)

  let seq = 0
  const seg = (questionId: string, kind: 'answer' | 'follow_up', transcript: string, minute: number) => {
    seq++
    return { segmentId: `seg_${interviewId}_${seq}`, tenantId, interviewId, questionId, seq, kind, transcript, contentHash: sha256(normalizeText(transcript)), language: 'en' as const, asrConfidence: null, final: true, sourceEventId: `${interviewId}-sample-${seq}`, capturedAt: at(minute), persistedAt: at(minute), excludedReason: null }
  }
  const segments = questions.flatMap((x) => {
    const a = answers[x.ordinal]!
    return [seg(x.questionId, 'answer', a.text, a.at), ...(a.followUp ? [seg(x.questionId, 'follow_up', a.followUp, a.at + 2)] : [])]
  })
  await ctx.cols.segments.insertMany(segments)

  // The live follow-up decisions, as the LangGraph graph stores them.
  const fu = (ordinal: number, assessment: 'complete' | 'partial' | 'non_answer', question: string | null, gaps: string[], reason: string) => ({
    followUpId: `fu:${interviewId}:${interviewId}_q${ordinal}`,
    tenantId,
    interviewId,
    questionId: `${interviewId}_q${ordinal}`,
    assessment,
    gaps,
    question,
    reason,
    modelId: 'sample',
    promptVersion: 'follow-up@1.0.0',
    createdAt: at(answers[ordinal]!.at + 1),
  })
  await ctx.cols.followUps.insertMany([
    fu(1, 'complete', null, [], 'Explains idempotency keys, the unique index and the stored response.'),
    fu(2, 'partial', 'What does an index cost you when the table gets a lot of writes?', ['cost on writes', 'storage'], 'Says when to add an index but not what it costs.'),
    fu(3, 'complete', null, [], 'Lists the main techniques: memoization, code splitting and virtualization.'),
    fu(4, 'non_answer', null, [], 'No follow-up: the candidate said they do not know.'),
    fu(5, 'complete', null, [], 'Describes the disagreement, how it was settled, and the outcome.'),
  ])

  // Integrity: what the room would have reported, with camera snapshots for the suspicious moments.
  const events: { kind: IntegrityEventDoc['kind']; q: number; minute: number; awayMs?: number; chars?: number; detail?: string; snap?: [string, 'away' | 'down' | 'side'] }[] = [
    { kind: 'tab_hidden', q: 3, minute: 13, awayMs: 75_000, snap: ['Switched to another tab · Q3 · away 75 s', 'away'] },
    { kind: 'answer_pasted', q: 3, minute: 15, chars: 486, snap: ['Pasted 486 characters into the answer · Q3', 'down'] },
    { kind: 'fullscreen_exited', q: 4, minute: 22, snap: ['Left full screen · Q4', 'side'] },
    { kind: 'window_blur', q: 5, minute: 28, awayMs: 22_000, snap: ['Switched to another app · Q5 · away 22 s', 'away'] },
    { kind: 'device_lost', q: 5, minute: 33, detail: 'Camera track ended (sample)' },
  ]
  for (const e of events) {
    const integrityId = newId('int')
    let snapshot: IntegrityEventDoc['snapshot'] = null
    if (e.snap) {
      const snapshotId = `snap_${integrityId}`
      const data = snapshotSvg(e.snap[0], e.snap[1])
      await ctx.cols.integritySnapshots.insertOne({ snapshotId, tenantId, interviewId, contentType: 'image/svg+xml', data, createdAt: at(e.minute) })
      snapshot = { snapshotId, storage: 'mongo', objectKey: snapshotId, url: null, contentType: 'image/svg+xml', bytes: data.length, takenAt: at(e.minute) }
    }
    await ctx.cols.integrityEvents.insertOne({ integrityId, tenantId, interviewId, kind: e.kind, questionId: `${interviewId}_q${e.q}`, awayMs: e.awayMs ?? null, chars: e.chars ?? null, detail: e.detail ?? null, occurredAt: at(e.minute), receivedAt: at(e.minute), snapshot })
  }

  console.log(`AI provider: ${ctx.llm.id}. Scoring and writing the personality report…`)
  const r = await evaluateInterview(ctx, tenantId, interviewId)
  const personality = await ctx.cols.personalityReports.findOne({ tenantId, interviewId })
  console.log(`Created "${TITLE}" in ${companyName}: interview ${interviewId}, band ${'band' in r ? r.band : '?'}, personality ${personality ? `honesty ${personality.honesty.level}` : 'not generated'}`)
} finally {
  await flushLangfuse().catch(() => {})
  await db.client.close()
}
