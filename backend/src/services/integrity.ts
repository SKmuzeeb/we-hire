import type { AppContext, Principal } from '../app/context.ts'
import { AppError, badRequest, notFound } from '../app/errors.ts'
import { requireInterviewAccess, requireUser } from '../auth/auth.ts'
import type { IntegrityEventDoc, IntegrityKind, SnapshotRef } from '../db/types.ts'
import { newId } from '../domain/ids.ts'
import { getObject, putObject, type StratusKeys } from './stratus.ts'

/**
 * Interview-room integrity signals: leaving the tab or window, exiting fullscreen, pasting into the
 * answer box, losing the camera or microphone, and what the in-browser camera check sees (a phone, another
 * person, or nobody in view). Moments that may mean outside help also get one camera
 * snapshot, kept in Catalyst Stratus (or MongoDB when Stratus is not configured). This is evidence for
 * a human reviewer: it never fails, scores or rejects an interview by itself.
 */
const SNAPSHOT_KINDS = new Set<IntegrityKind>(['tab_hidden', 'window_blur', 'fullscreen_exited', 'answer_pasted', 'phone_detected', 'multiple_people', 'candidate_absent'])
/** Caps per interview, so a misbehaving client cannot fill the database or the Stratus free quota. */
const MAX_EVENTS = 300
const MAX_SNAPSHOTS = 15
const MAX_SNAPSHOT_BYTES = 400 * 1024

export const stratusKeys = (ctx: AppContext): StratusKeys | null => {
  const c = ctx.config
  if (!c.STRATUS_BUCKET_URL || !c.ZOHO_CLIENT_ID || !c.ZOHO_CLIENT_SECRET || !c.ZOHO_REFRESH_TOKEN) return null
  return { bucketUrl: c.STRATUS_BUCKET_URL, clientId: c.ZOHO_CLIENT_ID, clientSecret: c.ZOHO_CLIENT_SECRET, refreshToken: c.ZOHO_REFRESH_TOKEN, accountsUrl: c.ZOHO_ACCOUNTS_URL }
}

export interface IntegrityInput {
  kind: IntegrityKind
  questionId?: string | null
  awayMs?: number | null
  chars?: number | null
  detail?: string | null
  occurredAt?: string
}

export async function recordIntegrity(ctx: AppContext, p: Principal, interviewId: string, input: IntegrityInput): Promise<{ integrityId: string; snapshot: boolean }> {
  requireInterviewAccess(p, interviewId)
  const iv = await ctx.cols.interviews.findOne({ tenantId: p.tenantId, interviewId }, { projection: { _id: 0, questions: 1, status: 1 } })
  if (!iv) throw notFound('Interview')
  if (input.questionId && !iv.questions.some((q) => q.questionId === input.questionId)) throw badRequest('questionId must be a configured question of this interview')
  const [events, snaps] = await Promise.all([
    ctx.cols.integrityEvents.countDocuments({ tenantId: p.tenantId, interviewId }),
    ctx.cols.integrityEvents.countDocuments({ tenantId: p.tenantId, interviewId, snapshot: { $ne: null } }),
  ])
  if (events >= MAX_EVENTS) throw new AppError(429, 'too_many_events', 'Too many integrity events for this interview')
  const now = ctx.now()
  const at = input.occurredAt ? new Date(input.occurredAt) : now
  // The client clock may be off; never store a time in the future.
  const occurredAt = Number.isNaN(at.getTime()) || at > now ? now : at
  const doc: IntegrityEventDoc = {
    integrityId: newId('int'),
    tenantId: p.tenantId,
    interviewId,
    kind: input.kind,
    questionId: input.questionId ?? null,
    awayMs: input.awayMs ?? null,
    chars: input.chars ?? null,
    detail: input.detail ?? null,
    occurredAt,
    receivedAt: now,
    snapshot: null,
  }
  await ctx.cols.integrityEvents.insertOne({ ...doc })
  return { integrityId: doc.integrityId, snapshot: SNAPSHOT_KINDS.has(input.kind) && snaps < MAX_SNAPSHOTS }
}

const isImage = (b: Buffer) =>
  (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || // JPEG
  (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || // PNG
  (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP')

/** One snapshot per integrity event, uploaded right after it. */
export async function storeSnapshot(ctx: AppContext, p: Principal, interviewId: string, integrityId: string, data: Buffer, contentType: string): Promise<{ snapshotId: string; storage: SnapshotRef['storage'] }> {
  requireInterviewAccess(p, interviewId)
  if (data.length === 0 || data.length > MAX_SNAPSHOT_BYTES) throw badRequest(`The snapshot must be between 1 byte and ${MAX_SNAPSHOT_BYTES / 1024} KB`)
  if (!isImage(data)) throw badRequest('The snapshot must be a JPEG, PNG or WebP image')
  const ev = await ctx.cols.integrityEvents.findOne({ tenantId: p.tenantId, interviewId, integrityId }, { projection: { _id: 0, kind: 1, snapshot: 1 } })
  if (!ev) throw notFound('Integrity event')
  if (ev.snapshot) return { snapshotId: ev.snapshot.snapshotId, storage: ev.snapshot.storage }
  if (!SNAPSHOT_KINDS.has(ev.kind)) throw badRequest('This event does not take a snapshot')
  if ((await ctx.cols.integrityEvents.countDocuments({ tenantId: p.tenantId, interviewId, snapshot: { $ne: null } })) >= MAX_SNAPSHOTS) throw new AppError(429, 'too_many_snapshots', 'Snapshot limit reached for this interview')

  const snapshotId = `snap_${integrityId}`
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg'
  const keys = stratusKeys(ctx)
  let ref: SnapshotRef
  if (keys) {
    const objectKey = `integrity/${p.tenantId}/${interviewId}/${snapshotId}.${ext}`
    const url = await putObject(keys, objectKey, data, contentType)
    ref = { snapshotId, storage: 'stratus', objectKey, url, contentType, bytes: data.length, takenAt: ctx.now() }
  } else {
    await ctx.cols.integritySnapshots.updateOne({ tenantId: p.tenantId, snapshotId }, { $setOnInsert: { snapshotId, tenantId: p.tenantId, interviewId, contentType, data, createdAt: ctx.now() } }, { upsert: true })
    ref = { snapshotId, storage: 'mongo', objectKey: snapshotId, url: null, contentType, bytes: data.length, takenAt: ctx.now() }
  }
  await ctx.cols.integrityEvents.updateOne({ tenantId: p.tenantId, interviewId, integrityId, snapshot: null }, { $set: { snapshot: ref } })
  return { snapshotId, storage: ref.storage }
}

/** The image bytes, for reviewers only (read through the API so the bucket can stay private). */
export async function readSnapshot(ctx: AppContext, p: Principal, interviewId: string, snapshotId: string): Promise<{ data: Buffer; contentType: string }> {
  requireUser(p, ['admin', 'recruiter', 'reviewer'])
  const ev = await ctx.cols.integrityEvents.findOne({ tenantId: p.tenantId, interviewId, 'snapshot.snapshotId': snapshotId }, { projection: { _id: 0, snapshot: 1 } })
  if (!ev?.snapshot) throw notFound('Snapshot')
  if (ev.snapshot.storage === 'stratus') {
    const keys = stratusKeys(ctx)
    if (!keys) throw new AppError(503, 'storage_not_configured', 'This snapshot is in Catalyst Stratus, which is not configured on this deployment.')
    return getObject(keys, ev.snapshot.objectKey)
  }
  const doc = await ctx.cols.integritySnapshots.findOne({ tenantId: p.tenantId, snapshotId })
  if (!doc) throw notFound('Snapshot')
  // The driver returns BSON Binary for stored buffers.
  const raw = doc.data as unknown as Buffer | { buffer: Uint8Array }
  return { data: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer), contentType: doc.contentType }
}

export type IntegrityVerdict = 'no_concerns' | 'some_concerns' | 'likely_cheating'

/**
 * A plain-language summary for the reviewer. Thresholds are deliberately simple and shown as reasons,
 * so a person can check each one against the timeline and snapshots.
 */
export function summarizeIntegrity(events: Pick<IntegrityEventDoc, 'kind' | 'awayMs' | 'chars'>[]) {
  const count = (k: IntegrityKind) => events.filter((e) => e.kind === k).length
  const leaves = count('tab_hidden') + count('window_blur')
  const awayMs = events.filter((e) => e.kind === 'tab_hidden' || e.kind === 'window_blur').reduce((n, e) => n + (e.awayMs ?? 0), 0)
  const pastes = count('answer_pasted')
  const pastedChars = events.filter((e) => e.kind === 'answer_pasted').reduce((n, e) => n + (e.chars ?? 0), 0)
  const fullscreenExits = count('fullscreen_exited')
  const deviceIssues = count('device_lost') + count('permission_revoked')
  const phones = count('phone_detected')
  const otherPeople = count('multiple_people')
  const absences = count('candidate_absent')

  const strong: string[] = []
  const weak: string[] = []
  const secs = Math.round(awayMs / 1000)
  const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`
  // Seen in the camera picture: a phone or another person is strong evidence on its own.
  if (phones > 0) strong.push(`A phone was visible on camera ${times(phones)}.`)
  if (otherPeople > 0) strong.push(`Another person appeared on camera ${times(otherPeople)}.`)
  if (absences >= 3) strong.push(`The candidate was out of the camera view ${times(absences)}.`)
  else if (absences > 0) weak.push(`The candidate was out of the camera view ${times(absences)}.`)
  if (pastedChars >= 200) strong.push(`Pasted ${pastedChars} characters into answers (${pastes} paste${pastes === 1 ? '' : 's'}): the text may have been copied from elsewhere.`)
  else if (pastes > 0) weak.push(`Pasted ${pastedChars} characters into answers (${pastes} paste${pastes === 1 ? '' : 's'}).`)
  if (leaves >= 5 || awayMs >= 60_000) strong.push(`Left the interview ${leaves} time${leaves === 1 ? '' : 's'} for ${secs} s in total (another tab or app).`)
  else if (leaves > 0) weak.push(`Left the interview ${leaves} time${leaves === 1 ? '' : 's'} for ${secs} s in total.`)
  if (fullscreenExits >= 3) strong.push(`Exited fullscreen ${fullscreenExits} times.`)
  else if (fullscreenExits > 0) weak.push(`Exited fullscreen ${fullscreenExits} time${fullscreenExits === 1 ? '' : 's'}.`)
  if (deviceIssues > 0) weak.push(`Camera or microphone stopped ${deviceIssues} time${deviceIssues === 1 ? '' : 's'}.`)

  const verdict: IntegrityVerdict = strong.length > 0 ? 'likely_cheating' : weak.length > 0 ? 'some_concerns' : 'no_concerns'
  return { verdict, reasons: [...strong, ...weak], counts: { leaves, awayMs, pastes, pastedChars, fullscreenExits, deviceIssues, phones, otherPeople, absences } }
}
