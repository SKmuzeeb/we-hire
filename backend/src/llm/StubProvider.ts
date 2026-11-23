import { evaluationPrompt, followUpPrompt, jdDraftPrompt, personalityPrompt, planPrompt, screenPrompt, turnPrompt } from './prompts.ts'
import { salesPrompt } from './salesPrompts.ts'
import { codingPrompt, STUB_CODING_PROBLEMS, type CodingTask } from './coding.ts'
import { estimateTokens, LLMError, MAX_SCORE, type EvaluationContext, type FollowUpContext, type JdDraftContext, type LLMProvider, type LLMResult, type PersonalityContext, type PlanContext, type PlanQuestion, type SalesTask, type ScreenContext, type TurnContext, type Usage } from './types.ts'

const usageFor = (messages: { content: string }[], output: unknown): Usage => ({
  inputTokens: estimateTokens(messages.map((m) => m.content).join('\n')),
  outputTokens: estimateTokens(JSON.stringify(output)),
  audioSeconds: 0,
  estimated: true,
})

const lower = (s: string) => s.toLowerCase()

/** Split into sentences, keeping the exact original text of each sentence. */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?।])\s+|\n+/).map((s) => s.trim()).filter(Boolean)
}

/**
 * Deterministic, offline provider: same input → same output, always. Default
 * in tests and load runs, and the fallback when no key is configured. Its
 * scoring is a transparent rubric check — how many key points the answer
 * mentions — and its evidence is always a verbatim sentence from the answer.
 */
export class StubProvider implements LLMProvider {
  readonly id = 'stub' as const
  readonly modelId = 'stub-deterministic@2'
  constructor(
    readonly chatModel = 'openai/gpt-oss-20b',
    readonly evalModel = 'openai/gpt-oss-120b',
  ) {}

  async generatePlan(ctx: PlanContext): Promise<LLMResult<unknown>> {
    const skills = ctx.jd.requiredSkills.length ? ctx.jd.requiredSkills : ['Problem solving']
    // With questions to avoid, start further along the templates and skip any exact repeat.
    const avoid = new Set((ctx.avoid ?? []).map((q) => q.trim().toLowerCase()))
    const make = (i: number): PlanQuestion => {
      const skill = skills[i % skills.length]!
      const words = skill.toLowerCase().split(/[^a-z0-9.+#]+/).filter((w) => w.length > 2)
      const closed = i % 4 === 3
      return {
        text: closed
          ? `In one sentence: what is the single most important practice for ${skill} in a ${ctx.jd.seniority} ${ctx.jd.title} role?`
          : [
              `Walk me through a real situation where you applied ${skill}. What trade-offs did you make?`,
              `How would you design a reliable solution that depends on ${skill}? Explain the main failure modes.`,
              `What is a common mistake engineers make with ${skill}, and how do you detect and prevent it?`,
            ][i % 3]!,
        competency: skill,
        weight: closed ? 1 : 2,
        answerType: closed ? 'closed' : 'open',
        keyPoints: [...new Set([...words, 'trade-off', 'failure', 'test'])].slice(0, 4),
      }
    }
    const questions: PlanQuestion[] = []
    for (let i = avoid.size; questions.length < ctx.count && i < avoid.size + ctx.count * 10; i++) {
      const q = make(i)
      if (!avoid.has(q.text.toLowerCase()) && !questions.some((x) => x.text === q.text)) questions.push(q)
    }
    const value = { questions }
    return { value, modelId: this.modelId, usage: usageFor(planPrompt(ctx), value), latencyMs: 0 }
  }

  async evaluateAnswer(ctx: EvaluationContext): Promise<LLMResult<unknown>> {
    const sents = sentences(ctx.answerText)
    const kps = ctx.keyPoints.map(lower)
    const matched = kps.filter((kp) => lower(ctx.answerText).includes(kp))
    const relevant = sents.filter((s) => kps.some((kp) => lower(s).includes(kp)))
    const score = ctx.answerType === 'closed' ? (matched.length > 0 ? MAX_SCORE : 0) : Math.min(MAX_SCORE, Math.round((MAX_SCORE * matched.length) / Math.max(1, kps.length)))
    const label = matched.length === 0 ? 'off_topic' : relevant.length / Math.max(1, sents.length) < 0.5 ? 'partial' : 'answered'
    const evidence = relevant.length
      ? relevant.slice(0, 3).map((quote) => ({ quote, type: 'supporting' as const }))
      : [{ quote: sents[0] ?? ctx.answerText, type: 'gap' as const }]
    const value = {
      label,
      score,
      reasoning: `Rubric check: mentions ${matched.length} of ${kps.length} key points${matched.length ? ` (${matched.join(', ')})` : ''}. ${relevant.length} of ${sents.length} sentences are relevant.`,
      confidence: 0.6,
      evidence,
    }
    return { value, modelId: this.modelId, usage: usageFor(evaluationPrompt(ctx), value), latencyMs: 0 }
  }

  async interviewerTurn(ctx: TurnContext): Promise<LLMResult<unknown>> {
    const say =
      ctx.kind === 'greeting'
        ? ctx.resumed
          ? 'Welcome back. Your earlier answers are kept; we will continue where you left off.'
          : `Welcome to the ${ctx.title} interview. There are ${ctx.questionCount} questions. You can answer in English, Hindi or Telugu, and it is fine to say you don't know.`
        : ctx.kind === 'present_question'
          ? `Question ${ctx.question!.ordinal} of ${ctx.questionCount}. ${ctx.question!.text}`
          : ctx.kind === 'acknowledge'
            ? 'Thank you. Your answer has been saved.'
            : 'Thank you. The interview is complete. A human reviewer will make the decision.'
    const value = { ...(ctx.previous && ctx.kind === 'present_question' ? { reaction: ctx.previous.nonAnswer ? (ctx.previous.lead ?? "Let's move on to the next one.") : 'Thanks for walking me through that.' } : {}), say, questionId: ctx.kind === 'present_question' ? ctx.question!.questionId : null }
    return { value, modelId: this.modelId, usage: usageFor(turnPrompt(ctx), value), latencyMs: 0 }
  }

  /**
   * Deterministic, judging all candidate answers so far: "wrong answer" in the text is "wrong"; under 25 words in
   * total is "partial". In later rounds, an answer of 8+ words counts as progress, a shorter one as no change.
   */
  async followUp(ctx: FollowUpContext): Promise<LLMResult<unknown>> {
    const said = ctx.transcript.filter((t) => t.role === 'candidate').map((t) => t.text)
    const latest = said.at(-1) ?? ''
    const total = said.join(' ').split(/\s+/).filter(Boolean).length
    const progress = ctx.round === 0 ? 'first' : latest.split(/\s+/).filter(Boolean).length >= 8 ? 'improved' : 'no_change'
    const value = /\bwrong answer\b/i.test(said.join(' '))
      ? { assessment: 'wrong', progress, gaps: ['states something incorrect'], followUp: 'Could you walk me through how you would check that, step by step?', reason: 'The answer contains a statement that does not hold.' }
      : total < 25
        ? { assessment: 'partial', progress, gaps: ['no concrete example'], followUp: ctx.round === 0 ? 'Could you give a specific example from your own work?' : 'What would you do differently if it happened again?', reason: 'The answer is short and stays general.' }
        : { assessment: 'complete', progress, gaps: [], followUp: null, reason: 'The answer addresses the question with detail.' }
    return { value, modelId: this.modelId, usage: usageFor(followUpPrompt(ctx), value), latencyMs: 0 }
  }

  /** Deterministic: trait levels from answer length; candor high when the candidate admits not knowing something. */
  async personality(ctx: PersonalityContext): Promise<LLMResult<unknown>> {
    const answered = ctx.answers.filter((a) => a.answer.trim())
    const words = answered.reduce((n, a) => n + a.answer.split(/\s+/).filter(Boolean).length, 0) / Math.max(1, answered.length)
    const level = answered.length === 0 ? 'not_enough_evidence' : words >= 30 ? 'high' : words >= 12 ? 'moderate' : 'low'
    const quote = answered[0] ? sentences(answered[0].answer)[0] ?? '' : ''
    const admits = ctx.answers.some((a) => /\b(i don'?t know|not sure)\b/i.test(a.answer))
    const traits = (['communication', 'structured_thinking', 'ownership', 'collaboration', 'adaptability', 'confidence'] as const).map((trait) => ({ trait, level, summary: `Answers average ${Math.round(words)} words.`, evidence: trait === 'communication' && quote ? [quote] : [] }))
    const value = {
      traits,
      workStyle: 'Answers are direct and stay on the question.',
      strengths: ['Stays on topic'],
      watchouts: words < 12 ? ['Very short answers'] : [],
      honesty: { candor: admits ? 'high' : answered.length ? 'moderate' : 'unclear', reasons: admits ? ['Admits what they do not know instead of guessing.'] : ['No clear signs either way.'] },
    }
    return { value, modelId: this.modelId, usage: usageFor(personalityPrompt(ctx), value), latencyMs: 0 }
  }

  async draftJobDescription(ctx: JdDraftContext): Promise<LLMResult<unknown>> {
    const openings = [
      `We are hiring a ${ctx.seniority} ${ctx.title} to own important parts of our product from design to production.`,
      `As our next ${ctx.title}, you will join a small team that ships often and cares about quality.`,
      `This ${ctx.seniority} ${ctx.title} role is for someone who enjoys turning unclear problems into reliable software.`,
      `Our ${ctx.title} team is growing, and we need a ${ctx.seniority} engineer who can raise the bar for everyone.`,
    ]
    // Pick an opening not used by the drafts already shown, so "Try another" always changes.
    const used = new Set(ctx.avoid.map((a) => a.slice(0, 40)))
    const opening = openings.find((o) => !used.has(o.slice(0, 40))) ?? openings[Math.floor(Math.random() * openings.length)]!
    const skills = ctx.requiredSkills.length ? ctx.requiredSkills : ['Problem solving']
    const description = [
      opening,
      `You will work closely with product and design, take ownership of your work and help the team deliver (${ctx.angle}).`,
      '',
      'Responsibilities',
      `- Design, build and maintain features end to end as a ${ctx.title}.`,
      '- Review code, write tests and keep the system reliable in production.',
      '- Break large problems into small, shippable steps and communicate trade-offs clearly.',
      '- Improve performance, monitoring and developer experience over time.',
      '- Mentor teammates and share what you learn.',
      '',
      'Required skills',
      ...skills.map((s) => `- ${s}: hands-on experience applying ${s} to real production work.`),
      '',
      'Nice to have',
      '- Experience in a fast-moving product team.',
      '- Written communication that makes complex topics easy to follow.',
      '',
      'What success looks like in the first 6 months',
      `- You have shipped meaningful work using ${skills.slice(0, 3).join(', ')} and are a go-to person for at least one area.`,
    ].join('\n')
    const value = { description }
    return { value, modelId: this.modelId, usage: usageFor(jdDraftPrompt(ctx), value), latencyMs: 0 }
  }

  async screenResume(ctx: ScreenContext): Promise<LLMResult<unknown>> {
    const total = ctx.matchedSkills.length + ctx.missingSkills.length
    const fitScore = ctx.jd ? Math.round((100 * ctx.matchedSkills.length) / Math.max(1, total)) : null
    const value = {
      fitScore,
      summary: ctx.jd ? `Shows ${ctx.matchedSkills.length} of ${total} required skills for ${ctx.jd.title}.` : 'General resume review.',
      strengths: ctx.matchedSkills.slice(0, 3).map((s) => `Mentions ${s}.`),
      gaps: ctx.missingSkills.slice(0, 3).map((s) => `No evidence of ${s}.`),
      improvements: ['Add measurable results (numbers, %) to each role.'],
      yearsOfExperience: null,
    }
    return { value, modelId: this.modelId, usage: usageFor(screenPrompt(ctx), value), latencyMs: 0 }
  }

  async coding(task: CodingTask): Promise<LLMResult<unknown>> {
    let value: unknown
    if (task.kind === 'problems') {
      // Rotated by the candidate's number for this job, so consecutive (and simultaneous) rounds differ.
      const n = STUB_CODING_PROBLEMS.length
      const pool = STUB_CODING_PROBLEMS.map((_, i) => STUB_CODING_PROBLEMS[(i + task.variant) % n]!)
      value = { problems: pool.slice(0, task.count).map((p) => ({ ...p, tests: p.tests.slice(0, Math.max(3, task.testsPerProblem)) })) }
    } else {
      value = {
        summary: `${task.work.filter((w) => w.total && w.passed === w.total).length} of ${task.work.length} problems pass every test.`,
        problems: task.work.map((w) => ({
          title: w.title,
          verdict: !w.code ? 'Not attempted' : w.passed === w.total ? 'Correct on all tests' : `Passes ${w.passed} of ${w.total} tests`,
          timeComplexity: w.code ? 'O(n)' : '—',
          spaceComplexity: w.code ? 'O(n)' : '—',
          strengths: w.code && w.passed ? ['Produces correct output on the passing tests'] : [],
          improvements: w.passed === w.total ? [] : ['Check the edge cases in the failing tests'],
        })),
      }
    }
    return { value, modelId: this.modelId, usage: usageFor(codingPrompt(task), value), latencyMs: 0 }
  }

  async sales(task: SalesTask): Promise<LLMResult<unknown>> {
    const said = (t: { role: string; text: string }[], role: string) => t.filter((l) => l.role === role).map((l) => l.text.toLowerCase())
    const declined = (texts: string[]) => texts.some((s) => /not interested|stop calling|don't call|do not call|remove me/.test(s))
    const keen = (texts: string[]) => texts.some((s) => /interested|send|trial|demo|yes/.test(s) && !/not interested/.test(s))
    let value: unknown
    switch (task.kind) {
      case 'call_turn': {
        const them = said(task.transcript, 'prospect')
        if (!task.transcript.length) value = { say: `Hello, this is Hira, an AI assistant calling from HIRENZO about AI interviews for ${task.prospect.company}. Is this a good time for two minutes?`, end: false }
        else if (declined(them)) value = { say: 'I understand, sorry to disturb you. We will not call again. Have a good day.', end: true }
        else if (keen(them) || task.turnsLeft <= 1) value = { say: 'Thank you! I will email you a proposal and a free trial today. Have a great day.', end: true }
        else value = { say: 'HIRENZO runs the first-round interview for you from your job description and scores every answer with evidence. How do you screen candidates today?', end: false }
        break
      }
      case 'call_feedback': {
        const them = said(task.transcript, 'prospect')
        const interest = !them.length ? 'not_reached' : declined(them) ? 'cold' : keen(them) ? 'hot' : 'warm'
        value = {
          summary: them.length ? `Spoke with ${task.prospect.company}; they were ${interest}.` : 'No conversation took place.',
          interest,
          theySaid: them.slice(0, 5),
          objections: them.filter((s) => /price|cost|expensive|privacy|busy/.test(s)).slice(0, 3),
          improvements: ['Ask how they screen candidates today before pitching.'],
          nextStep: interest === 'cold' ? 'Do not contact again.' : interest === 'not_reached' ? 'Call again later.' : 'Email the proposal.',
        }
        break
      }
      case 'proposal':
        value = {
          subject: `${['AI interviews', 'Faster first-round hiring', 'Screen candidates in minutes'][task.avoid.length % 3]} for ${task.prospect.company}`,
          body: `Hello${task.prospect.contactName ? ` ${task.prospect.contactName}` : ''},\n\nThank you for your time. HIRENZO runs the first interview round for you: it writes questions from your job description, interviews candidates by voice in the browser and scores every answer with quoted evidence, so your team only meets the best people.\n\nIt also screens PDF resumes against a job and ranks them as best, moderate or not a fit, with reasons.\n\nPlans: Basic ₹50 for 1 interview, Growth ₹1000 for 30, Scale ₹3500 for 100. Credits never expire.\n\nStart a free trial at https://vivaxai.vercel.app or reply to book a 15-minute demo.\n\nThe HIRENZO team`,
        }
        break
      case 'practice_turn': {
        const mine = said(task.transcript, 'me')
        value = !task.transcript.length
          ? { reply: 'I run hiring at a 200-person logistics firm. You have five minutes: why should I change how we screen people?', end: false }
          : mine.length >= 4
            ? { reply: 'Alright, send me a trial for one role and we will see.', end: true }
            : { reply: mine.at(-1)?.includes('?') ? 'Good question: we hire about 40 people a quarter. But what does it cost and is candidate data safe?' : 'That sounds generic. How is this different from a phone screen by my recruiter?', end: false }
        break
      }
      case 'practice_score': {
        const mine = said(task.transcript, 'me')
        const questions = mine.filter((s) => s.includes('?')).length
        const score = Math.min(95, 35 + questions * 15 + Math.min(mine.length, 4) * 5)
        value = {
          score,
          verdict: score >= 75 ? 'convinced' : score >= 55 ? 'interested' : 'unconvinced',
          summary: `You sent ${mine.length} message(s) and asked ${questions} question(s).`,
          strengths: questions ? ['You asked about their situation.'] : [],
          improvements: questions ? ['Quote the plan price that fits their volume.'] : ['Ask discovery questions before pitching.'],
          betterLines: ['Instead of listing features, say "How many people do you interview each month?"'],
        }
        break
      }
    }
    return { value, modelId: this.modelId, usage: usageFor(salesPrompt(task), value), latencyMs: 0 }
  }

  async transcribe(): Promise<LLMResult<{ text: string; confidence: number | null }>> {
    throw new LLMError('unsupported', 'Server transcription needs LLM_PROVIDER=groq; the browser recogniser or typed answers are used instead.')
  }

  async health() {
    return { ok: true, detail: 'Deterministic stub (no network). Costs are projected at Groq prices.' }
  }
}
