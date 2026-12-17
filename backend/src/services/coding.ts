import type { AppContext, Principal } from '../app/context.ts'
import { AppError, notFound } from '../app/errors.ts'
import { requireInterviewAccess, requireUser } from '../auth/auth.ts'
import type { CodingQuestion, CodingRoundDoc, CodingSubmissionDoc, CodingTestCase } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { codingProblemsSchema, codingReviewSchema, stripSections, type CodingProblem } from '../llm/coding.ts'
import { audit } from './audit.ts'
import { recordLlmCall } from './costs.ts'
import { LANGUAGES, languageLabel, RUN_TIMEOUT_MS, runCode, runnableLanguages, RunnerUnavailableError, sameOutput, STARTERS, codeRunner, type CodeLanguage, type RunOutput } from './codeRunner.ts'

/**
 * Round 2: the technical coding round. The recruiter adds it when scheduling (1–3 problems, 1–3 visible tests
 * each); the AI writes DSA problems for the job — different from those other candidates for the same job got —
 * and their reference solution is RUN to produce every expected output. The candidate solves them after the voice
 * round: Run = visible tests (+ own input), Submit = all tests. Score = average share of tests passed by each
 * problem's best submission; an AI review of the final code goes to the recruiter. People make the decision.
 */
const HIDDEN_TESTS = 4
const STALE_CLAIM_MS = 5 * 60_000
const hide = { projection: { _id: 0 } } as const

export type TestStatus = 'passed' | 'wrong_answer' | 'runtime_error' | 'time_limit' | 'compile_error'
export interface TestResult {
  index: number
  visible: boolean
  status: TestStatus
  input?: string
  expected?: string
  output?: string
  stderr?: string
  ms: number
}

export function codingAvailability(ctx: AppContext) {
  const languages = runnableLanguages(ctx.config)
  return { available: languages.length > 0, runner: codeRunner(ctx.config), languages, allLanguages: LANGUAGES.map((l) => ({ id: l, label: languageLabel(l), runnable: languages.includes(l) })) }
}

/** A new round for a just-scheduled interview (called inside the scheduling transaction). */
export function newCodingRound(tenantId: string, interviewId: string, jobDescriptionId: string, cfg: { questionCount: number; visibleTests: number }, now: Date): CodingRoundDoc {
  return { tenantId, interviewId, jobDescriptionId, questionCount: cfg.questionCount, visibleTests: cfg.visibleTests, status: 'pending', error: null, questions: [], claimedAt: null, startedAt: null, completedAt: null, score: null, review: null, modelId: null, createdAt: now, updatedAt: now }
}

/** Writes the problems in the background (after scheduling, and again on demand if that failed). */
export function prepareCodingRound(ctx: AppContext, tenantId: string, interviewId: string) {
  void ensureQuestions(ctx, tenantId, interviewId).catch((e: unknown) => console.warn('[coding] question writing failed:', (e as Error).message))
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i]!)
      }
    }),
  )
  return out
}

/** Recompute expected outputs by running the reference solution; tests where it fails are dropped. */
async function checkedTests(ctx: AppContext, p: CodingProblem): Promise<Omit<CodingTestCase, 'visible'>[]> {
  const tests = p.tests.map((t) => ({ input: t.input.replace(/\r\n/g, '\n'), expected: t.expected.trim(), explanation: t.explanation ?? '' }))
  if (!runnableLanguages(ctx.config).includes('javascript')) return tests
  const computed = await mapLimit(tests, 4, async (t) => {
    try {
      const out = await runCode(ctx.config, 'javascript', p.referenceSolution, t.input)
      if (out.compileError || out.exitCode !== 0 || out.timedOut || !out.stdout.trim()) return null
      const expected = out.stdout.trim()
      // The model's explanation was written for ITS answer: keep it only if that answer was right and it reads cleanly.
      const clean = sameOutput(t.expected, expected) && Boolean(t.explanation) && !/\?|\bactually\b|\bwait\b/i.test(t.explanation)
      return { ...t, expected, explanation: clean ? t.explanation : '' }
    } catch {
      return null
    }
  })
  const ok = computed.filter((t): t is NonNullable<typeof t> => t !== null)
  if (ok.length < Math.min(3, tests.length)) throw new Error(`reference solution for "${p.title}" failed on its own tests`)
  return ok
}

/** Writes the problems once; a second caller sees "generating" and leaves it (a stale claim is taken over). */
export async function ensureQuestions(ctx: AppContext, tenantId: string, interviewId: string): Promise<void> {
  const now = ctx.now()
  const claimed = await ctx.cols.codingRounds.findOneAndUpdate(
    { tenantId, interviewId, $or: [{ status: { $in: ['pending', 'failed'] } }, { status: 'generating', claimedAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] },
    { $set: { status: 'generating', error: null, claimedAt: now, updatedAt: now } },
    { returnDocument: 'after', projection: { _id: 0 } },
  )
  if (!claimed) return
  try {
    const jd = await ctx.cols.jobDescriptions.findOne({ tenantId, jobDescriptionId: claimed.jobDescriptionId }, hide)
    if (!jd) throw new Error('job description not found')
    // Different problems for every candidate of the same job: the titles of the latest rounds are avoided.
    const others = await ctx.cols.codingRounds.find({ tenantId, jobDescriptionId: claimed.jobDescriptionId, interviewId: { $ne: interviewId }, 'questions.0': { $exists: true } }, { projection: { _id: 0, 'questions.title': 1 } }).sort({ createdAt: -1 }).limit(10).toArray()
    const avoid = others.flatMap((o) => o.questions.map((q) => q.title))
    const variant = await ctx.cols.codingRounds.countDocuments({ tenantId, jobDescriptionId: claimed.jobDescriptionId, createdAt: { $lt: claimed.createdAt } })
    let problems: CodingProblem[] | null = null
    let reason = 'model unavailable'
    let modelId = ''
    for (let attempt = 0; attempt < 2 && !problems; attempt++) {
      try {
        const r = await ctx.llm.coding({ kind: 'problems', title: jd.title, seniority: jd.seniority, skills: jd.requiredSkills, description: jd.description, count: claimed.questionCount, testsPerProblem: claimed.visibleTests + HIDDEN_TESTS, avoid, variant })
        await recordLlmCall(ctx, { tenantId, interviewId, purpose: 'coding', pricedModel: ctx.llm.evalModel }, r)
        const parsed = codingProblemsSchema.safeParse(r.value)
        if (!parsed.success) reason = `invalid problems: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`
        else {
          problems = parsed.data.problems.slice(0, claimed.questionCount)
          modelId = r.modelId
        }
      } catch (err) {
        reason = err instanceof Error ? err.message : 'model error'
      }
    }
    if (!problems) throw new Error(reason)
    const questions: CodingQuestion[] = []
    for (const [i, p] of problems.entries()) {
      const tests = await checkedTests(ctx, p)
      const visible = Math.min(claimed.visibleTests, Math.max(1, tests.length - 1))
      questions.push({
        questionId: `${interviewId}_c${i + 1}`,
        position: i + 1,
        title: p.title,
        difficulty: p.difficulty,
        topic: p.topic,
        statement: stripSections(p.statement),
        inputFormat: p.inputFormat,
        outputFormat: p.outputFormat,
        constraints: p.constraints,
        tests: tests.map((t, k) => ({ ...t, visible: k < visible })),
        referenceCode: p.referenceSolution,
      })
    }
    await ctx.cols.codingRounds.updateOne({ tenantId, interviewId, status: 'generating' }, { $set: { status: 'ready', questions, modelId, updatedAt: ctx.now() } })
  } catch (e) {
    await ctx.cols.codingRounds.updateOne({ tenantId, interviewId, status: 'generating' }, { $set: { status: 'failed', error: (e as Error).message.slice(0, 300), updatedAt: ctx.now() } })
    throw e
  }
}

async function roundFor(ctx: AppContext, p: Principal, interviewId: string) {
  requireInterviewAccess(p, interviewId)
  const r = await ctx.cols.codingRounds.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!r) throw new AppError(404, 'no_coding_round', 'This interview has no coding round.')
  return r
}

async function bestSubmissions(ctx: AppContext, tenantId: string, interviewId: string) {
  const subs = await ctx.cols.codingSubmissions.find({ tenantId, interviewId, kind: 'submit' }, hide).sort({ passed: -1, createdAt: -1 }).toArray()
  const best = new Map<string, CodingSubmissionDoc>()
  for (const s of subs) if (!best.has(s.questionId)) best.set(s.questionId, s)
  return best
}

const publicQuestion = (q: CodingQuestion) => ({
  questionId: q.questionId,
  position: q.position,
  title: q.title,
  difficulty: q.difficulty,
  topic: q.topic,
  statement: q.statement,
  inputFormat: q.inputFormat,
  outputFormat: q.outputFormat,
  constraints: q.constraints,
  examples: q.tests.filter((t) => t.visible).map((t) => ({ input: t.input, expected: t.expected, explanation: t.explanation })),
  hiddenTests: q.tests.filter((t) => !t.visible).length,
})

/** Whether an interview has a coding round, and where it stands (for the candidate session). */
export async function codingStatus(ctx: AppContext, tenantId: string, interviewId: string) {
  const r = await ctx.cols.codingRounds.findOne({ tenantId, interviewId }, { projection: { _id: 0, status: 1, questionCount: 1 } })
  return r ? { status: r.status, questionCount: r.questionCount } : null
}

/** The candidate's view of round 2 (asks for the problems to be written if they aren't yet). */
export async function getCodingRound(ctx: AppContext, p: Principal, interviewId: string) {
  const r = await roundFor(ctx, p, interviewId)
  if (r.status === 'pending' || r.status === 'generating') prepareCodingRound(ctx, p.tenantId, interviewId)
  const ready = !['pending', 'generating', 'failed'].includes(r.status)
  const best = ready ? await bestSubmissions(ctx, p.tenantId, interviewId) : new Map<string, CodingSubmissionDoc>()
  return {
    status: r.status,
    error: r.status === 'failed' ? 'The problems could not be prepared. Press “Try again”.' : null,
    questionCount: r.questionCount,
    visibleTests: r.visibleTests,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    score: r.score,
    timeLimitS: RUN_TIMEOUT_MS / 1000,
    availability: codingAvailability(ctx),
    starters: STARTERS,
    questions: ready ? r.questions.map((q) => ({ ...publicQuestion(q), best: best.has(q.questionId) ? { language: best.get(q.questionId)!.language, code: best.get(q.questionId)!.code, passed: best.get(q.questionId)!.passed, total: best.get(q.questionId)!.total, status: best.get(q.questionId)!.status } : null })) : [],
  }
}

export async function startCodingRound(ctx: AppContext, p: Principal, interviewId: string) {
  const r = await roundFor(ctx, p, interviewId)
  // "Try again" after the problems couldn't be written.
  if (r.status === 'failed') prepareCodingRound(ctx, p.tenantId, interviewId)
  if (r.status === 'ready') await ctx.cols.codingRounds.updateOne({ tenantId: p.tenantId, interviewId, status: 'ready' }, { $set: { status: 'in_progress', startedAt: ctx.now(), updatedAt: ctx.now() } })
  return getCodingRound(ctx, p, interviewId)
}

function judge(t: CodingTestCase, out: RunOutput): TestStatus {
  if (out.compileError) return 'compile_error'
  if (out.timedOut) return 'time_limit'
  if (out.exitCode !== 0) return 'runtime_error'
  return sameOutput(out.stdout, t.expected) ? 'passed' : 'wrong_answer'
}

async function runTests(ctx: AppContext, language: CodeLanguage, code: string, tests: CodingTestCase[]) {
  // A compile error is the same for every test: run the first one and stop early if it doesn't compile.
  const first = await runCode(ctx.config, language, code, tests[0]!.input)
  if (first.compileError) return { compileError: first.compileError, results: [] as TestResult[] }
  const outs = [first, ...(await mapLimit(tests.slice(1), 4, (t) => runCode(ctx.config, language, code, t.input)))]
  const results: TestResult[] = tests.map((t, i) => {
    const out = outs[i]!
    return { index: i + 1, visible: t.visible, status: judge(t, out), ms: out.ms, input: t.input, expected: t.expected, output: out.stdout, stderr: out.stderr || (out.timedOut ? `Time limit exceeded (${RUN_TIMEOUT_MS / 1000} s)` : '') }
  })
  return { compileError: null, results }
}

async function questionFor(ctx: AppContext, p: Principal, interviewId: string, questionId: string) {
  if (p.kind !== 'candidate') throw new AppError(403, 'forbidden', 'Only the candidate can run code in this round')
  const r = await roundFor(ctx, p, interviewId)
  if (r.status === 'completed') throw new AppError(409, 'round_finished', 'The coding round is finished.')
  if (r.status !== 'ready' && r.status !== 'in_progress') throw new AppError(409, 'not_ready', 'The problems are still being prepared.')
  const q = r.questions.find((x) => x.questionId === questionId)
  if (!q) throw notFound('Coding question')
  if (r.status === 'ready') await ctx.cols.codingRounds.updateOne({ tenantId: p.tenantId, interviewId, status: 'ready' }, { $set: { status: 'in_progress', startedAt: ctx.now(), updatedAt: ctx.now() } })
  return q
}

const summarize = (compileError: string | null, results: TestResult[], total: number) => {
  const passed = results.filter((x) => x.status === 'passed').length
  const status: CodingSubmissionDoc['status'] = compileError ? 'compile_error' : passed === results.length ? 'accepted' : (results.find((x) => x.status !== 'passed')!.status as CodingSubmissionDoc['status'])
  return { passed, total: compileError ? total : results.length, status }
}

const asRunnerError = (e: unknown) =>
  e instanceof AppError ? e : e instanceof RunnerUnavailableError ? new AppError(503, 'runner_unavailable', e.message) : new AppError(502, 'runner_failed', 'The code runner did not respond. Try again in a moment.')

async function save(ctx: AppContext, p: Principal, interviewId: string, q: CodingQuestion, kind: 'run' | 'submit', language: CodeLanguage, code: string, s: { passed: number; total: number; status: CodingSubmissionDoc['status'] }) {
  await ctx.cols.codingSubmissions.insertOne({ submissionId: newId('sub'), tenantId: p.tenantId, interviewId, questionId: q.questionId, kind, language, code, passed: s.passed, total: s.total, status: s.status, createdAt: ctx.now() })
}

/** Run: the visible tests, plus the candidate's own input when given. */
export async function runCodingAttempt(ctx: AppContext, p: Principal, interviewId: string, questionId: string, input: { language: CodeLanguage; code: string; customInput?: string | null }) {
  const q = await questionFor(ctx, p, interviewId, questionId)
  try {
    const visible = q.tests.filter((t) => t.visible)
    const tested = await runTests(ctx, input.language, input.code, visible)
    let custom: { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; ms: number } | null = null
    if (input.customInput != null && !tested.compileError) {
      const o = await runCode(ctx.config, input.language, input.code, input.customInput)
      custom = { stdout: o.stdout, stderr: o.stderr, exitCode: o.exitCode, timedOut: o.timedOut, ms: o.ms }
    }
    const s = summarize(tested.compileError, tested.results, visible.length)
    await save(ctx, p, interviewId, q, 'run', input.language, input.code, s)
    return { kind: 'run' as const, ...s, compileError: tested.compileError, results: tested.results, custom }
  } catch (e) {
    throw asRunnerError(e)
  }
}

/** Submit: every test, hidden ones included. Kept for the report; the best submission per problem counts. */
export async function submitCodingAttempt(ctx: AppContext, p: Principal, interviewId: string, questionId: string, input: { language: CodeLanguage; code: string }) {
  const q = await questionFor(ctx, p, interviewId, questionId)
  try {
    const tested = await runTests(ctx, input.language, input.code, q.tests)
    // Hidden tests show pass/fail only: their input and expected output stay private (they are reused for scoring).
    const results = tested.results.map((r) => (r.visible ? r : { index: r.index, visible: false, status: r.status, ms: r.ms }))
    const s = summarize(tested.compileError, tested.results, q.tests.length)
    await save(ctx, p, interviewId, q, 'submit', input.language, input.code, s)
    return { kind: 'submit' as const, ...s, compileError: tested.compileError, results, custom: null }
  } catch (e) {
    throw asRunnerError(e)
  }
}

/** Finish round 2: the score (average of each problem's best submission) and an AI review of the code. */
export async function finishCodingRound(ctx: AppContext, p: Principal, interviewId: string) {
  const r = await roundFor(ctx, p, interviewId)
  if (r.status === 'completed') return getCodingRound(ctx, p, interviewId)
  if (r.status !== 'ready' && r.status !== 'in_progress') throw new AppError(409, 'not_ready', 'The problems are still being prepared.')
  const best = await bestSubmissions(ctx, p.tenantId, interviewId)
  const per = r.questions.map((q) => {
    const b = best.get(q.questionId)
    return { q, b, score: b && b.total ? (b.passed / b.total) * 100 : 0 }
  })
  const score = per.length ? Math.round((per.reduce((a, x) => a + x.score, 0) / per.length) * 10) / 10 : 0
  const now = ctx.now()
  // Close the round first so the candidate never waits on the review; the review follows in the background.
  await ctx.cols.codingRounds.updateOne({ tenantId: p.tenantId, interviewId, status: { $in: ['ready', 'in_progress'] } }, { $set: { status: 'completed', completedAt: now, score, updatedAt: now } })
  void reviewRound(ctx, p.tenantId, interviewId, per.map(({ q, b }) => ({ title: q.title, statement: q.statement, language: b ? languageLabel(b.language) : '—', code: b?.code ?? '', passed: b?.passed ?? 0, total: b?.total ?? q.tests.length }))).catch((e: unknown) => console.warn('[coding] review failed:', (e as Error).message))
  return getCodingRound(ctx, p, interviewId)
}

async function reviewRound(ctx: AppContext, tenantId: string, interviewId: string, work: { title: string; statement: string; language: string; code: string; passed: number; total: number }[]) {
  const r = await ctx.llm.coding({ kind: 'review', work })
  await recordLlmCall(ctx, { tenantId, interviewId, purpose: 'coding', pricedModel: ctx.llm.evalModel }, r)
  const review = codingReviewSchema.parse(r.value)
  await ctx.cols.codingRounds.updateOne({ tenantId, interviewId }, { $set: { review, updatedAt: ctx.now() } })
}

/** For the recruiter: problems, the candidate's best code per problem, test results, score and the AI review. */
export async function getCodingResult(ctx: AppContext, p: Principal, interviewId: string) {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const r = await ctx.cols.codingRounds.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!r) return null
  const best = await bestSubmissions(ctx, p.tenantId, interviewId)
  const attempts = await ctx.cols.codingSubmissions.countDocuments({ tenantId: p.tenantId, interviewId })
  return {
    status: r.status,
    score: r.score,
    review: r.review,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    attempts,
    questions: r.questions.map((q) => {
      const b = best.get(q.questionId)
      return {
        questionId: q.questionId,
        position: q.position,
        title: q.title,
        difficulty: q.difficulty,
        topic: q.topic,
        statement: q.statement,
        totalTests: q.tests.length,
        tests: q.tests.map((test) => ({ ...test })),
        best: b ? { language: b.language, code: b.code, passed: b.passed, total: b.total, status: b.status } : null,
      }
    }),
  }
}

/** Recruiters may tune visible and hidden tests until the candidate starts the coding round. */
export async function updateCodingTests(
  ctx: AppContext,
  p: Principal,
  correlationId: string,
  interviewId: string,
  input: { questions: { questionId: string; tests: CodingTestCase[] }[] },
) {
  requireUser(p, ['admin', 'recruiter'])
  const round = await ctx.cols.codingRounds.findOne({ tenantId: p.tenantId, interviewId }, hide)
  if (!round) throw notFound('Coding round')
  if (round.startedAt || !['ready'].includes(round.status)) {
    throw new AppError(409, 'coding_tests_locked', 'Test cases can only be edited while the coding round is ready and before the candidate starts.')
  }
  const testsByQuestion = new Map(input.questions.map((q) => [q.questionId, q.tests]))
  if (testsByQuestion.size !== round.questions.length || round.questions.some((q) => !testsByQuestion.has(q.questionId))) {
    throw new AppError(400, 'invalid_test_cases', 'Include the test cases for every coding problem.')
  }
  const questions = round.questions.map((question) => {
    const tests = testsByQuestion.get(question.questionId)!
    if (tests.length < 2 || tests.length > 30 || !tests.some((test) => test.visible) || !tests.some((test) => !test.visible)) {
      throw new AppError(400, 'invalid_test_cases', 'Each problem needs 2–30 test cases, including at least one visible and one hidden case.')
    }
    return { ...question, tests }
  })
  const now = ctx.now()
  const updated = await ctx.cols.codingRounds.updateOne(
    { tenantId: p.tenantId, interviewId, status: 'ready', startedAt: null },
    { $set: { questions, updatedAt: now } },
  )
  if (!updated.matchedCount) throw new AppError(409, 'coding_tests_locked', 'The coding round has already started.')
  await audit(ctx, p, correlationId, { action: 'coding.test_cases_updated', resourceType: 'interview', resourceId: interviewId, interviewId, metadata: { questions: questions.length, testCases: questions.reduce((n, q) => n + q.tests.length, 0) } })
  return getCodingResult(ctx, p, interviewId)
}
