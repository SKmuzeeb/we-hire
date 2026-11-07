import { createHmac, timingSafeEqual } from 'node:crypto'
import type { z } from 'zod'
import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, conflict, notFound } from '../app/errors.ts'
import { requireUser } from '../auth/auth.ts'
import type { PitchSessionDoc, SalesCallDoc, SalesProspectDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { escapeHtml, PRODUCT_NAME } from '../email/sender.ts'
import { callFeedbackSchema, callTurnSchema, practiceScoreSchema, practiceTurnSchema, proposalSchema, type SalesProspectBrief, type SalesTask } from '../llm/types.ts'
import { audit } from './audit.ts'
import { recordLlmCall } from './costs.ts'
import { hangUp, mapStatus, placeCall, sayAndHangUp, sayAndListen, VOICES, type TwilioKeys } from './twilio.ts'

/**
 * B2B sales room — the product admin selling VivaXAI to companies. Only the product admin can use
 * it; everything lives in the product admin's own tenant.
 *
 * Calls: "Call now" places a real phone call through Twilio. Each time the other side speaks,
 * Twilio posts the recognised text here, our AI (Groq) picks the next line and Twilio reads it
 * out. When the call ends, the AI writes feedback: what they said, objections, what to improve and
 * the next step. "Rehearse" runs the same agent in the browser with the product admin playing the
 * company, so a brief can be tried without a phone call. Honesty rules: the agent says it is an AI
 * on its first line, never claims to be human, and stops when asked; "do not call" is remembered.
 *
 * Proposal: an AI-drafted email (editable) sent through the app's own email account.
 * Global business discussions: pitch practice against an AI buyer, scored at the end.
 */
const MAX_AGENT_TURNS = 12
const CALL_TIME_LIMIT_S = 600
const hide = { projection: { _id: 0 } } as const
const FINAL: SalesCallDoc['status'][] = ['completed', 'busy', 'no_answer', 'failed', 'canceled']
const DO_NOT_CALL = /\b(do not|don't|dont|never) call\b|\bstop calling\b|\bremove (my|our|this) number\b|\bnot interested\b.*\bagain\b/i

const twilioKeys = (ctx: AppContext): TwilioKeys => ({ accountSid: ctx.config.TWILIO_ACCOUNT_SID, authToken: ctx.config.TWILIO_AUTH_TOKEN, from: ctx.config.TWILIO_FROM_NUMBER })
const callsEnabled = (ctx: AppContext) => !!(ctx.config.TWILIO_ACCOUNT_SID && ctx.config.TWILIO_AUTH_TOKEN && ctx.config.TWILIO_FROM_NUMBER)
const publicBase = (ctx: AppContext) => (/^https:\/\//.test(ctx.config.FRONTEND_URL) ? `${ctx.config.FRONTEND_URL.replace(/\/$/, '')}/api` : null)

/** Per-call secret in the webhook URLs: only Twilio (which we told) knows it. */
const callKey = (ctx: AppContext, callId: string) => createHmac('sha256', ctx.config.AUTH_SECRET).update(`twilio-call:${callId}`).digest('hex').slice(0, 40)
function keyValid(ctx: AppContext, callId: string, key: string | undefined) {
  if (!key) return false
  const a = Buffer.from(callKey(ctx, callId))
  const b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}
const hookUrl = (ctx: AppContext, base: string, step: 'voice' | 'turn' | 'status', callId: string) => `${base}/sales/twilio/${step}?callId=${encodeURIComponent(callId)}&k=${callKey(ctx, callId)}`

const briefOf = (p: SalesProspectDoc): SalesProspectBrief => ({ company: p.company, contactName: p.contactName, brief: p.brief, region: p.region })

/** Run one sales AI task, record its cost, and validate the JSON. Null when the AI is unavailable or answers badly. */
async function ai<S extends z.ZodTypeAny>(ctx: AppContext, tenantId: string, task: SalesTask, schema: S): Promise<z.infer<S> | null> {
  try {
    const r = await ctx.llm.sales(task)
    await recordLlmCall(ctx, { tenantId, interviewId: null, purpose: 'sales', pricedModel: task.kind === 'call_feedback' || task.kind === 'practice_score' ? ctx.llm.evalModel : ctx.llm.chatModel }, r)
    const parsed = schema.safeParse(r.value)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Accepts +<country><number>, 00<country><number>, or a 10-digit Indian mobile (→ +91). */
export function normalizePhone(raw: string, region: 'india' | 'global') {
  let s = raw.replace(/[\s().-]/g, '')
  if (s.startsWith('00')) s = `+${s.slice(2)}`
  if (!s.startsWith('+') && region === 'india') s = `+91${s.replace(/^0/, '')}`
  if (!/^\+[1-9]\d{7,14}$/.test(s)) throw badRequest('Enter the phone number with its country code, e.g. +91 98765 43210')
  return s
}

// ---------- prospects

export interface ProspectInput {
  company: string
  contactName?: string | null
  phone: string
  email?: string | null
  brief: string
  region: 'india' | 'global'
  consent: boolean
}

export async function salesStatus(ctx: AppContext, p: Principal) {
  requireUser(p, ['platform_admin'])
  const from = ctx.config.TWILIO_FROM_NUMBER
  return { callsEnabled: callsEnabled(ctx), publicUrl: !!publicBase(ctx), fromNumber: from ? `${from.slice(0, 4)}…${from.slice(-3)}` : null, emailEnabled: true }
}

export async function listProspects(ctx: AppContext, p: Principal) {
  requireUser(p, ['platform_admin'])
  const prospects = await ctx.cols.salesProspects.find({ tenantId: p.tenantId }, hide).sort({ updatedAt: -1 }).limit(500).toArray()
  const calls = await ctx.cols.salesCalls
    .aggregate<{ _id: string; n: number }>([{ $match: { tenantId: p.tenantId } }, { $group: { _id: '$prospectId', n: { $sum: 1 } } }])
    .toArray()
  return { prospects: prospects.map((x) => ({ ...x, calls: calls.find((c) => c._id === x.prospectId)?.n ?? 0 })) }
}

export async function createProspect(ctx: AppContext, p: Principal, correlationId: string, input: ProspectInput) {
  requireUser(p, ['platform_admin'])
  const now = ctx.now()
  const doc: SalesProspectDoc = {
    prospectId: newId('prs'),
    tenantId: p.tenantId,
    company: input.company,
    contactName: input.contactName || null,
    phone: normalizePhone(input.phone, input.region),
    email: input.email || null,
    brief: input.brief,
    region: input.region,
    consent: input.consent,
    doNotCall: false,
    stage: 'new',
    lastInterest: null,
    lastCallAt: null,
    emails: [],
    createdBy: p.userId,
    createdAt: now,
    updatedAt: now,
  }
  await ctx.cols.salesProspects.insertOne({ ...doc })
  await audit(ctx, p, correlationId, { action: 'sales.prospect_created', resourceType: 'sales_prospect', resourceId: doc.prospectId })
  return doc
}

async function prospectOrThrow(ctx: AppContext, p: Principal, prospectId: string) {
  const x = await ctx.cols.salesProspects.findOne({ tenantId: p.tenantId, prospectId }, hide)
  if (!x) throw notFound('Company')
  return x
}

export async function updateProspect(ctx: AppContext, p: Principal, correlationId: string, prospectId: string, input: Partial<ProspectInput> & { stage?: SalesProspectDoc['stage']; doNotCall?: boolean }) {
  requireUser(p, ['platform_admin'])
  const current = await prospectOrThrow(ctx, p, prospectId)
  const region = input.region ?? current.region
  const set: Partial<SalesProspectDoc> = { updatedAt: ctx.now() }
  if (input.company !== undefined) set.company = input.company
  if (input.contactName !== undefined) set.contactName = input.contactName || null
  if (input.phone !== undefined) set.phone = normalizePhone(input.phone, region)
  if (input.email !== undefined) set.email = input.email || null
  if (input.brief !== undefined) set.brief = input.brief
  if (input.region !== undefined) set.region = input.region
  if (input.consent !== undefined) set.consent = input.consent
  if (input.stage !== undefined) set.stage = input.stage
  if (input.doNotCall !== undefined) set.doNotCall = input.doNotCall
  await ctx.cols.salesProspects.updateOne({ tenantId: p.tenantId, prospectId }, { $set: set })
  await audit(ctx, p, correlationId, { action: 'sales.prospect_updated', resourceType: 'sales_prospect', resourceId: prospectId, metadata: { fields: Object.keys(set).filter((k) => k !== 'updatedAt').join(',') } })
  return getProspect(ctx, p, prospectId)
}

export async function deleteProspect(ctx: AppContext, p: Principal, correlationId: string, prospectId: string) {
  requireUser(p, ['platform_admin'])
  await prospectOrThrow(ctx, p, prospectId)
  await Promise.all([ctx.cols.salesProspects.deleteOne({ tenantId: p.tenantId, prospectId }), ctx.cols.salesCalls.deleteMany({ tenantId: p.tenantId, prospectId })])
  await audit(ctx, p, correlationId, { action: 'sales.prospect_deleted', resourceType: 'sales_prospect', resourceId: prospectId })
  return { deleted: true }
}

export async function getProspect(ctx: AppContext, p: Principal, prospectId: string) {
  requireUser(p, ['platform_admin'])
  const prospect = await prospectOrThrow(ctx, p, prospectId)
  const calls = await ctx.cols.salesCalls.find({ tenantId: p.tenantId, prospectId }, hide).sort({ createdAt: -1 }).limit(30).toArray()
  return { prospect, calls }
}

// ---------- calls (shared by the phone and the rehearsal)

async function newCall(ctx: AppContext, p: Principal, prospect: SalesProspectDoc, mode: SalesCallDoc['mode']) {
  if (p.kind !== 'user') throw badRequest('Product admin only')
  const opening = (await ai(ctx, p.tenantId, { kind: 'call_turn', prospect: briefOf(prospect), transcript: [], turnsLeft: MAX_AGENT_TURNS }, callTurnSchema)) ?? {
    say: `Hello, this is Viva, an AI assistant calling from ${PRODUCT_NAME}. We help hiring teams run first-round interviews with AI. Is this a good time for two minutes?`,
    end: false,
  }
  const now = ctx.now()
  const call: SalesCallDoc = {
    callId: newId('call'),
    tenantId: p.tenantId,
    prospectId: prospect.prospectId,
    mode,
    providerCallId: null,
    status: mode === 'rehearsal' ? 'in_progress' : 'queued',
    turns: [{ role: 'agent', text: opening.say, at: now }],
    silences: 0,
    feedback: null,
    durationS: null,
    error: null,
    startedBy: p.userId,
    createdAt: now,
    endedAt: null,
  }
  await ctx.cols.salesCalls.insertOne({ ...call })
  return call
}

/** The other side spoke (or stayed silent): pick the agent's next line. */
async function nextAgentLine(ctx: AppContext, call: SalesCallDoc, prospect: SalesProspectDoc, heard: string) {
  const text = heard.trim().slice(0, 1000)
  const now = ctx.now()
  const transcript = [...call.turns.map((t) => ({ role: t.role, text: t.text })), ...(text ? [{ role: 'prospect' as const, text }] : [])]
  const silences = text ? 0 : call.silences + 1
  if (text && DO_NOT_CALL.test(text)) await ctx.cols.salesProspects.updateOne({ prospectId: prospect.prospectId }, { $set: { doNotCall: true, updatedAt: now } })
  const agentTurns = call.turns.filter((t) => t.role === 'agent').length
  // The call is also capped in time here (Twilio's own TimeLimit is not allowed on trial accounts).
  const nearTimeLimit = now.getTime() - call.createdAt.getTime() >= (CALL_TIME_LIMIT_S - 60) * 1000
  const turnsLeft = nearTimeLimit ? 1 : MAX_AGENT_TURNS - agentTurns
  let line: { say: string; end: boolean }
  if (silences >= 2) line = { say: 'I cannot hear you, so I will send the details by email instead. Thank you, goodbye.', end: true }
  else if (!text) line = { say: 'Sorry, I did not catch that. Could you say it again?', end: false }
  else
    line = (await ai(ctx, call.tenantId, { kind: 'call_turn', prospect: briefOf(prospect), transcript, turnsLeft }, callTurnSchema)) ?? {
      say: 'Thank you for your time. Our team will email you the details today. Goodbye.',
      end: true,
    }
  if (turnsLeft <= 1) line.end = true
  const push = [...(text ? [{ role: 'prospect' as const, text, at: now }] : []), { role: 'agent' as const, text: line.say, at: now }]
  await ctx.cols.salesCalls.updateOne({ callId: call.callId }, { $push: { turns: { $each: push } }, $set: { silences, status: 'in_progress' } })
  return line
}

/** After a call: AI feedback, and the company's stage and interest updated. Idempotent per call. */
async function finishCall(ctx: AppContext, callId: string, status: SalesCallDoc['status'], durationS: number | null) {
  const call = await ctx.cols.salesCalls.findOne({ callId }, hide)
  if (!call) return null
  const prospect = await ctx.cols.salesProspects.findOne({ prospectId: call.prospectId }, hide)
  const now = ctx.now()
  const spoke = call.turns.some((t) => t.role === 'prospect')
  let feedback = call.feedback
  if (!feedback && prospect) {
    const unreached = { busy: 'The line was busy.', no_answer: 'Nobody answered.', failed: 'The call could not be connected.', canceled: 'The call was cancelled.' } as Record<string, string>
    feedback = !spoke
      ? { summary: unreached[status] ?? 'They did not say anything on the call.', interest: 'not_reached' as const, theySaid: [], objections: [], improvements: [], nextStep: 'Try again at a different time, or email them.' }
      : ((await ai(ctx, call.tenantId, { kind: 'call_feedback', prospect: briefOf(prospect), transcript: call.turns.map((t) => ({ role: t.role, text: t.text })) }, callFeedbackSchema)) ?? {
          summary: 'The call finished but the AI feedback could not be written. Read the transcript below.',
          interest: 'warm' as const,
          theySaid: [],
          objections: [],
          improvements: [],
          nextStep: 'Read the transcript and decide the follow-up.',
        })
  }
  await ctx.cols.salesCalls.updateOne({ callId }, { $set: { status, endedAt: call.endedAt ?? now, durationS: durationS ?? call.durationS ?? Math.round((now.getTime() - call.createdAt.getTime()) / 1000), feedback } })
  if (prospect && feedback) {
    const stage = feedback.interest === 'hot' && (prospect.stage === 'new' || prospect.stage === 'contacted') ? 'interested' : prospect.stage === 'new' ? 'contacted' : prospect.stage
    await ctx.cols.salesProspects.updateOne({ prospectId: prospect.prospectId }, { $set: { lastInterest: feedback.interest, lastCallAt: now, stage, updatedAt: now } })
  }
  return ctx.cols.salesCalls.findOne({ callId }, hide)
}

function assertCallable(prospect: SalesProspectDoc) {
  if (prospect.doNotCall) throw conflict('This company asked not to be called again. Remove the "do not call" flag only if they agreed to be contacted again.')
  if (!prospect.consent) throw new AppError(400, 'consent_required', 'Confirm that this company agreed to be contacted before an AI call.')
}

/** Place a real phone call with the AI agent. */
export async function startPhoneCall(ctx: AppContext, p: Principal, correlationId: string, prospectId: string) {
  requireUser(p, ['platform_admin'])
  const prospect = await prospectOrThrow(ctx, p, prospectId)
  assertCallable(prospect)
  if (!callsEnabled(ctx)) throw new AppError(503, 'calls_not_configured', 'Phone calls are not set up yet: add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER. You can rehearse in the browser meanwhile.')
  const base = publicBase(ctx)
  if (!base) throw new AppError(503, 'calls_need_https', 'Phone calls work from the deployed site (https), where Twilio can reach the app.')
  const open = await ctx.cols.salesCalls.findOne({ tenantId: p.tenantId, prospectId, mode: 'twilio', status: { $in: ['queued', 'ringing', 'in_progress'] }, createdAt: { $gt: new Date(ctx.now().getTime() - CALL_TIME_LIMIT_S * 1000) } }, hide)
  if (open) throw conflict('A call to this company is already in progress.')
  const call = await newCall(ctx, p, prospect, 'twilio')
  try {
    const placed = await placeCall(twilioKeys(ctx), { to: prospect.phone, url: hookUrl(ctx, base, 'voice', call.callId), statusCallback: hookUrl(ctx, base, 'status', call.callId), timeLimitS: CALL_TIME_LIMIT_S })
    await ctx.cols.salesCalls.updateOne({ callId: call.callId }, { $set: { providerCallId: placed.sid } })
  } catch (err) {
    await ctx.cols.salesCalls.updateOne({ callId: call.callId }, { $set: { status: 'failed', endedAt: ctx.now(), error: err instanceof Error ? err.message.slice(0, 300) : 'Call failed' } })
    throw err
  }
  await audit(ctx, p, correlationId, { action: 'sales.call_started', resourceType: 'sales_call', resourceId: call.callId, metadata: { prospectId } })
  return (await ctx.cols.salesCalls.findOne({ callId: call.callId }, hide))!
}

export async function getCall(ctx: AppContext, p: Principal, callId: string) {
  requireUser(p, ['platform_admin'])
  const call = await ctx.cols.salesCalls.findOne({ tenantId: p.tenantId, callId }, hide)
  if (!call) throw notFound('Call')
  return call
}

/** End a call: hangs up a phone call, or finishes a rehearsal and writes the feedback. */
export async function endCall(ctx: AppContext, p: Principal, callId: string) {
  const call = await getCall(ctx, p, callId)
  if (FINAL.includes(call.status)) return call
  if (call.mode === 'twilio') {
    if (call.providerCallId) await hangUp(twilioKeys(ctx), call.providerCallId).catch(() => undefined)
    return (await finishCall(ctx, callId, 'completed', null))!
  }
  return (await finishCall(ctx, callId, 'completed', null))!
}

/** Write the AI feedback again (e.g. after the AI was briefly unavailable). */
export async function redoFeedback(ctx: AppContext, p: Principal, callId: string) {
  const call = await getCall(ctx, p, callId)
  if (!FINAL.includes(call.status)) throw conflict('The call has not finished yet.')
  await ctx.cols.salesCalls.updateOne({ callId }, { $set: { feedback: null } })
  return (await finishCall(ctx, callId, call.status, call.durationS))!
}

// ---------- rehearsal in the browser

export async function startRehearsal(ctx: AppContext, p: Principal, prospectId: string) {
  requireUser(p, ['platform_admin'])
  return newCall(ctx, p, await prospectOrThrow(ctx, p, prospectId), 'rehearsal')
}

export async function rehearsalReply(ctx: AppContext, p: Principal, callId: string, text: string) {
  const call = await getCall(ctx, p, callId)
  if (call.mode !== 'rehearsal') throw badRequest('Only a rehearsal takes typed replies.')
  if (FINAL.includes(call.status)) throw conflict('This rehearsal has ended.')
  const prospect = await prospectOrThrow(ctx, p, call.prospectId)
  const line = await nextAgentLine(ctx, call, prospect, text)
  if (line.end) return (await finishCall(ctx, callId, 'completed', null))!
  return getCall(ctx, p, callId)
}

// ---------- Twilio webhooks (public; trusted only with the per-call key and our account SID)

async function hookCall(ctx: AppContext, q: { callId?: string; k?: string }, form: Record<string, string>) {
  if (!callsEnabled(ctx) || !q.callId || !keyValid(ctx, q.callId, q.k)) throw new AppError(403, 'forbidden', 'Forbidden')
  if (form.AccountSid && form.AccountSid !== ctx.config.TWILIO_ACCOUNT_SID) throw new AppError(403, 'forbidden', 'Forbidden')
  const call = await ctx.cols.salesCalls.findOne({ callId: q.callId, mode: 'twilio' }, hide)
  if (!call) throw new AppError(404, 'not_found', 'Not found')
  const prospect = await ctx.cols.salesProspects.findOne({ prospectId: call.prospectId }, hide)
  if (!prospect) throw new AppError(404, 'not_found', 'Not found')
  return { call, prospect, voice: VOICES[prospect.region] }
}

/** Call answered: say the opening line and listen. */
export async function twilioVoice(ctx: AppContext, q: { callId?: string; k?: string }, form: Record<string, string>) {
  const { call, voice } = await hookCall(ctx, q, form)
  await ctx.cols.salesCalls.updateOne({ callId: call.callId }, { $set: { status: 'in_progress' } })
  return sayAndListen(voice, call.turns[0]?.text ?? 'Hello, this is Viva, an AI assistant from VivaXAI.', hookUrl(ctx, publicBase(ctx)!, 'turn', call.callId))
}

/** They spoke (SpeechResult) or stayed silent: reply, or say goodbye and hang up. */
export async function twilioTurn(ctx: AppContext, q: { callId?: string; k?: string }, form: Record<string, string>) {
  const { call, prospect, voice } = await hookCall(ctx, q, form)
  const line = await nextAgentLine(ctx, call, prospect, form.SpeechResult ?? '')
  return line.end ? sayAndHangUp(voice, line.say) : sayAndListen(voice, line.say, hookUrl(ctx, publicBase(ctx)!, 'turn', call.callId))
}

/** Status changes; on the final one, write the feedback. */
export async function twilioStatus(ctx: AppContext, q: { callId?: string; k?: string }, form: Record<string, string>) {
  const { call } = await hookCall(ctx, q, form)
  const status = mapStatus(form.CallStatus)
  if (!status || FINAL.includes(call.status)) return { ok: true }
  if (FINAL.includes(status)) await finishCall(ctx, call.callId, status, form.CallDuration ? Number(form.CallDuration) : null)
  else await ctx.cols.salesCalls.updateOne({ callId: call.callId }, { $set: { status } })
  return { ok: true }
}

// ---------- proposal email

export async function draftProposal(ctx: AppContext, p: Principal, prospectId: string, previousSubjects: string[]) {
  requireUser(p, ['platform_admin'])
  const prospect = await prospectOrThrow(ctx, p, prospectId)
  const last = await ctx.cols.salesCalls.findOne({ tenantId: p.tenantId, prospectId, feedback: { $ne: null } }, { sort: { createdAt: -1 }, projection: { _id: 0, feedback: 1 } })
  const lastCall = last?.feedback ? `${last.feedback.summary} They said: ${last.feedback.theySaid.join('; ')}. Objections: ${last.feedback.objections.join('; ') || 'none'}. Next step: ${last.feedback.nextStep}` : null
  const draft = await ai(ctx, p.tenantId, { kind: 'proposal', prospect: briefOf(prospect), lastCall, avoid: previousSubjects.slice(0, 10) }, proposalSchema)
  if (!draft) throw new AppError(503, 'ai_unavailable', 'The AI could not write a proposal right now. Try again in a moment.')
  return draft
}

const toHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, '<br>').replace(/https:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`)}</p>`)
    .join('')

export async function sendProposal(ctx: AppContext, p: Principal, correlationId: string, prospectId: string, input: { to: string; subject: string; body: string }) {
  requireUser(p, ['platform_admin'])
  const prospect = await prospectOrThrow(ctx, p, prospectId)
  const footer = `You are receiving this because you spoke with ${PRODUCT_NAME}. Reply "unsubscribe" and we will not email you again.`
  const now = ctx.now()
  await ctx.email.send({
    to: input.to,
    subject: input.subject,
    text: `${input.body}\n\n--\n${footer}`,
    html: `${toHtml(input.body)}<hr><p style="color:#64748b;font-size:12px">${escapeHtml(footer)}</p>`,
    messageId: `<${prospectId}.${now.getTime()}@vivaxai.local>`,
  })
  await ctx.cols.salesProspects.updateOne(
    { tenantId: p.tenantId, prospectId },
    { $push: { emails: { $each: [{ subject: input.subject, to: input.to, sentAt: now }], $slice: -50 } }, $set: { stage: prospect.stage === 'won' || prospect.stage === 'lost' ? prospect.stage : 'proposal_sent', email: prospect.email ?? input.to, updatedAt: now } },
  )
  await audit(ctx, p, correlationId, { action: 'sales.proposal_sent', resourceType: 'sales_prospect', resourceId: prospectId })
  return getProspect(ctx, p, prospectId)
}

// ---------- global business discussions: pitch practice

export async function listPractice(ctx: AppContext, p: Principal) {
  requireUser(p, ['platform_admin'])
  return { sessions: await ctx.cols.pitchSessions.find({ tenantId: p.tenantId }, hide).sort({ updatedAt: -1 }).limit(100).toArray() }
}

async function sessionOrThrow(ctx: AppContext, p: Principal, sessionId: string) {
  requireUser(p, ['platform_admin'])
  const s = await ctx.cols.pitchSessions.findOne({ tenantId: p.tenantId, sessionId }, hide)
  if (!s) throw notFound('Discussion')
  return s
}
export const getPractice = sessionOrThrow

export async function startPractice(ctx: AppContext, p: Principal, input: { title: string; scenario: string }) {
  requireUser(p, ['platform_admin'])
  if (p.kind !== 'user') throw badRequest('Product admin only')
  const opening = (await ai(ctx, p.tenantId, { kind: 'practice_turn', scenario: input.scenario, transcript: [] }, practiceTurnSchema)) ?? { reply: 'Hello. I have about ten minutes. Tell me why I should look at VivaXAI.', end: false }
  const now = ctx.now()
  const doc: PitchSessionDoc = { sessionId: newId('pitch'), tenantId: p.tenantId, title: input.title, scenario: input.scenario, turns: [{ role: 'buyer', text: opening.reply, at: now }], ended: false, score: null, createdBy: p.userId, createdAt: now, updatedAt: now }
  await ctx.cols.pitchSessions.insertOne({ ...doc })
  return doc
}

export async function practiceReply(ctx: AppContext, p: Principal, sessionId: string, text: string) {
  const s = await sessionOrThrow(ctx, p, sessionId)
  if (s.ended) throw conflict('This discussion has ended. Get the score or start a new one.')
  const transcript = [...s.turns.map((t) => ({ role: t.role, text: t.text })), { role: 'me' as const, text }]
  const reply = (await ai(ctx, p.tenantId, { kind: 'practice_turn', scenario: s.scenario, transcript }, practiceTurnSchema)) ?? { reply: 'Sorry, I need to step away. Send me something in writing.', end: true }
  const now = ctx.now()
  await ctx.cols.pitchSessions.updateOne(
    { sessionId },
    { $push: { turns: { $each: [{ role: 'me' as const, text, at: now }, { role: 'buyer' as const, text: reply.reply, at: now }] } }, $set: { ended: reply.end || transcript.length >= 40, updatedAt: now } },
  )
  return sessionOrThrow(ctx, p, sessionId)
}

export async function scorePractice(ctx: AppContext, p: Principal, sessionId: string) {
  const s = await sessionOrThrow(ctx, p, sessionId)
  if (!s.turns.some((t) => t.role === 'me')) throw badRequest('Say something to the buyer first.')
  const score = await ai(ctx, p.tenantId, { kind: 'practice_score', scenario: s.scenario, transcript: s.turns.map((t) => ({ role: t.role, text: t.text })) }, practiceScoreSchema)
  if (!score) throw new AppError(503, 'ai_unavailable', 'The AI could not score this right now. Try again in a moment.')
  await ctx.cols.pitchSessions.updateOne({ sessionId }, { $set: { score, ended: true, updatedAt: ctx.now() } })
  return sessionOrThrow(ctx, p, sessionId)
}

export async function deletePractice(ctx: AppContext, p: Principal, sessionId: string) {
  await sessionOrThrow(ctx, p, sessionId)
  await ctx.cols.pitchSessions.deleteOne({ tenantId: p.tenantId, sessionId })
  return { deleted: true }
}
