import type { BillingStatus, EvaluationStatus, Interview, InterviewState } from '@/types/domain'
import { DEMO_TENANT_ID } from './tenant'
import { minutesAgo } from './clock'

/** Synthetic stand-in for the backend's billing decision (the UI never computes billing). */
function demoBilling(state: InterviewState, evaluation: EvaluationStatus): BillingStatus {
  if (state !== 'completed') return 'not_applicable'
  if (evaluation === 'failed') return 'not_billable_platform_failure'
  return evaluation === 'completed' ? 'billable' : 'pending'
}

type Row = [
  name: string,
  role: string,
  state: InterviewState,
  evaluation: EvaluationStatus,
  answered: number,
  total: number,
  lastActivityMinutesAgo: number,
]

// Synthetic candidates only. No real people.
const rows: Row[] = [
  ['Avery Lin', 'Senior Backend Engineer', 'in_progress', 'not_started', 3, 10, 4],
  ['Jordan Okafor', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 35],
  ['Riya Desai', 'Backend Engineer', 'interrupted', 'not_started', 5, 8, 52],
  ['Mateo Silva', 'Senior Backend Engineer', 'completed', 'processing', 10, 10, 70],
  ['Hana Kobayashi', 'Backend Engineer', 'completed', 'completed', 8, 8, 140],
  ['Samir Haddad', 'Senior Backend Engineer', 'in_progress', 'not_started', 7, 10, 9],
  ['Elena Petrova', 'Senior Backend Engineer', 'completed', 'queued', 10, 10, 95],
  ['Kwame Mensah', 'Backend Engineer', 'scheduled', 'not_started', 0, 8, 300],
  ['Lucía Romero', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 420],
  ['Noah Fischer', 'Backend Engineer', 'abandoned', 'not_started', 2, 8, 1500],
  ['Priya Nair', 'Senior Backend Engineer', 'interrupted', 'not_started', 6, 10, 180],
  ['Daniel Kim', 'Backend Engineer', 'completed', 'failed', 8, 8, 610],
  ['Fatima Zahra', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 900],
  ['Oliver Brandt', 'Backend Engineer', 'in_progress', 'not_started', 1, 8, 2],
  ['Grace Mwangi', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 1300],
  ['Tomás Ortega', 'Backend Engineer', 'scheduled', 'not_started', 0, 8, 2000],
  ['Ines Duarte', 'Senior Backend Engineer', 'completed', 'processing', 10, 10, 60],
  ['Yusuf Aydın', 'Backend Engineer', 'completed', 'completed', 8, 8, 2600],
  ['Mei Chen', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 3100],
  ['Leo Moreau', 'Backend Engineer', 'interrupted', 'not_started', 4, 8, 3900],
  ['Sofia Rossi', 'Senior Backend Engineer', 'completed', 'queued', 10, 10, 120],
  ['Arjun Mehta', 'Backend Engineer', 'completed', 'completed', 8, 8, 4400],
  ['Chloe Martin', 'Senior Backend Engineer', 'abandoned', 'not_started', 1, 10, 5200],
  ['Ethan Brooks', 'Senior Backend Engineer', 'completed', 'completed', 10, 10, 6100],
]

export const demoInterviews: Interview[] = rows.map(
  ([candidateName, role, state, evaluationStatus, answeredCount, totalQuestions, ago], index) => {
    const n = String(1042 - index).padStart(4, '0')
    return {
      id: `INT-${n}`,
      tenantId: DEMO_TENANT_ID,
      billingStatus: demoBilling(state, evaluationStatus),
      candidateRef: `CAND-${String(7310 + index * 7)}`,
      candidateName,
      role,
      questionSetId: totalQuestions === 10 ? 'qs-node-senior-v3' : 'qs-node-mid-v1',
      state,
      evaluationStatus,
      answeredCount,
      totalQuestions,
      startedAt: state === 'scheduled' ? null : minutesAgo(ago + 45),
      lastActivityAt: minutesAgo(ago),
    }
  },
)

/** Interviews completed vs interrupted per day, last 14 days (synthetic). */
export const demoCompletionSeries = [
  { day: '11 Oct', completed: 6, interrupted: 1 },
  { day: '12 Oct', completed: 4, interrupted: 0 },
  { day: '13 Oct', completed: 9, interrupted: 2 },
  { day: '14 Oct', completed: 11, interrupted: 1 },
  { day: '15 Oct', completed: 8, interrupted: 3 },
  { day: '16 Oct', completed: 7, interrupted: 1 },
  { day: '17 Oct', completed: 3, interrupted: 0 },
  { day: '18 Oct', completed: 5, interrupted: 1 },
  { day: '19 Oct', completed: 10, interrupted: 2 },
  { day: '20 Oct', completed: 12, interrupted: 1 },
  { day: '21 Oct', completed: 9, interrupted: 4 },
  { day: '22 Oct', completed: 13, interrupted: 2 },
  { day: '23 Oct', completed: 10, interrupted: 1 },
  { day: '24 Oct', completed: 4, interrupted: 1 },
]
