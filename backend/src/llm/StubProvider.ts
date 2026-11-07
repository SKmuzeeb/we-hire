import { evaluationPrompt, jdDraftPrompt, planPrompt, screenPrompt, turnPrompt } from './prompts.ts'
import { estimateTokens, LLMError, MAX_SCORE, type EvaluationContext, type JdDraftContext, type LLMProvider, type LLMResult, type PlanContext, type PlanQuestion, type ScreenContext, type TurnContext, type Usage } from './types.ts'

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
    const questions: PlanQuestion[] = Array.from({ length: ctx.count }, (_, i) => {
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
    })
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

  async transcribe(): Promise<LLMResult<{ text: string; confidence: number | null }>> {
    throw new LLMError('unsupported', 'Server transcription needs LLM_PROVIDER=groq; the browser recogniser or typed answers are used instead.')
  }

  async health() {
    return { ok: true, detail: 'Deterministic stub (no network). Costs are projected at Groq prices.' }
  }
}
