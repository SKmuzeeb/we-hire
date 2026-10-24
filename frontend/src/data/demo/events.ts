import type { ReliabilityEvent, ReliabilityEventStatus, ReliabilityEventType } from '@/types/domain'
import { minutesAgo } from './clock'

type Row = [
  interviewId: string,
  type: ReliabilityEventType,
  status: ReliabilityEventStatus,
  minutesAgo: number,
  attempt: number,
  maxAttempts: number,
  error: string | null,
]

const rows: Row[] = [
  ['INT-1042', 'answer.submitted', 'ok', 4, 1, 1, null],
  ['INT-1042', 'answer.persisted', 'ok', 4, 1, 3, null],
  ['INT-1037', 'provider.timeout', 'retrying', 9, 2, 3, 'Interviewer response exceeded 15 000 ms'],
  ['INT-1037', 'provider.reconnected', 'ok', 8, 1, 1, null],
  ['INT-1041', 'evaluation.completed', 'ok', 30, 1, 3, null],
  ['INT-1041', 'event.duplicate_ignored', 'deduplicated', 36, 1, 1, 'Idempotency key already processed'],
  ['INT-1040', 'session.interrupted', 'ok', 52, 1, 1, 'Client heartbeat missed for 30 s'],
  ['INT-1039', 'evaluation.requested', 'ok', 70, 1, 1, null],
  ['INT-1036', 'evaluation.requested', 'ok', 95, 1, 1, null],
  ['INT-1032', 'session.interrupted', 'ok', 180, 1, 1, 'Browser tab closed'],
  ['INT-1031', 'evaluation.completed', 'failed', 610, 3, 3, 'Provider timeout after 3 attempts'],
  ['INT-1028', 'event.reordered', 'ok', 700, 1, 1, 'answer.persisted arrived before answer.submitted; reordered by sequence'],
  ['INT-1032', 'session.resumed', 'ok', 170, 1, 1, null],
  ['INT-1025', 'answer.persisted', 'retrying', 820, 2, 3, 'Write timeout'],
  ['INT-1025', 'answer.persisted', 'ok', 819, 3, 3, null],
]

export const demoEvents: ReliabilityEvent[] = rows
  .map(([interviewId, type, status, ago, attempt, maxAttempts, errorSummary], i) => ({
    id: `EVT-${String(90000 - i * 13)}`,
    interviewId,
    type,
    status,
    timestamp: minutesAgo(ago),
    attempt,
    maxAttempts,
    correlationId: `corr-${interviewId.slice(4)}-${(i * 2654435761) % 0xffff}`.toLowerCase(),
    errorSummary,
  }))
  .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
