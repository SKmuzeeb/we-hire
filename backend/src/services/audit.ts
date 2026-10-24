import type { ClientSession } from 'mongodb'
import { actorId, type AppContext, type Principal } from '../app/context.ts'
import type { AuditLogDoc } from '../db/types.ts'
import { newId } from '../domain/ids.ts'

export interface AuditEntry {
  action: string
  resourceType: string
  resourceId: string
  interviewId?: string | null
  metadata?: AuditLogDoc['metadata']
}

/** Append an audit record. Metadata must contain identifiers/status values only — never answer text or PII. */
export async function audit(ctx: AppContext, principal: Principal, correlationId: string, entry: AuditEntry, session?: ClientSession) {
  await ctx.cols.auditLogs.insertOne(
    {
      auditLogId: newId('aud'),
      tenantId: principal.tenantId,
      actorId: actorId(principal),
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId,
      interviewId: entry.interviewId ?? null,
      correlationId,
      metadata: entry.metadata ?? {},
      createdAt: ctx.now(),
    },
    { session },
  )
}

export async function listAudit(ctx: AppContext, tenantId: string, filter: { interviewId?: string; resourceId?: string }, limit = 100) {
  const q: Record<string, string> = { tenantId }
  if (filter.interviewId) q.interviewId = filter.interviewId
  if (filter.resourceId) q.resourceId = filter.resourceId
  return ctx.cols.auditLogs.find(q, { projection: { _id: 0 } }).sort({ createdAt: -1 }).limit(Math.min(limit, 500)).toArray()
}
