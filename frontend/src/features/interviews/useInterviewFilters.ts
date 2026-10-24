import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Interview, InterviewState } from '@/types/domain'

export const PAGE_SIZE = 10

export type EvaluationFilter = 'all' | 'pending' | 'completed' | 'failed' | 'not_started'

/** Filter state lives in the URL so dashboard metrics can deep-link to filtered views. */
export function useInterviewFilters(source: Interview[]) {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const state = (params.get('state') ?? 'all') as InterviewState | 'all'
  const evaluation = (params.get('evaluation') ?? 'all') as EvaluationFilter
  const role = params.get('role') ?? 'all'
  const page = Math.max(1, Number(params.get('page') ?? '1') || 1)

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value === '' || value === 'all') next.delete(key)
    else next.set(key, value)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: true })
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return source
      .filter((i) => state === 'all' || i.state === state)
      .filter((i) => role === 'all' || i.role === role)
      .filter((i) => {
        if (evaluation === 'all') return true
        if (evaluation === 'pending') return i.evaluationStatus === 'queued' || i.evaluationStatus === 'processing'
        return i.evaluationStatus === evaluation
      })
      .filter(
        (i) =>
          !q ||
          i.id.toLowerCase().includes(q) ||
          i.candidateName.toLowerCase().includes(q) ||
          i.candidateRef.toLowerCase().includes(q),
      )
      .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
  }, [source, query, state, role, evaluation])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const rows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const hasFilters = query !== '' || state !== 'all' || evaluation !== 'all' || role !== 'all'

  return {
    query,
    state,
    evaluation,
    role,
    page: safePage,
    pageCount,
    total: filtered.length,
    rows,
    hasFilters,
    update,
    clear: () => setParams(new URLSearchParams(), { replace: true }),
  }
}
