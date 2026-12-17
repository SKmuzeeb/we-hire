import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { BadgeIndianRupee } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import { formatDateTime } from '@/utils/format'

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

/**
 * Product admin: give one company its own plan — N interviews for ₹X. While it is on, the company's
 * Billing page offers only this plan, and the payment (Cashfree / UPI) is for exactly this amount.
 */
export function CustomPlanCard({ tenantId }: { tenantId: string }) {
  const { api } = useServices()
  const state = useAsync(() => api.customPlan(tenantId), [tenantId])
  const current = state.data?.customPlan ?? null
  const [enabled, setEnabled] = useState(false)
  const [interviews, setInterviews] = useState('')
  const [amount, setAmount] = useState('')
  const [includeCodingRound, setIncludeCodingRound] = useState(true)
  const [codingQuestionLimit, setCodingQuestionLimit] = useState<number | null>(null)
  const [questionLimit, setQuestionLimit] = useState<number | null>(null)
  const [includeResumeAts, setIncludeResumeAts] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setEnabled(Boolean(current))
    setInterviews(current ? String(current.interviews) : '')
    setAmount(current ? String(current.amount) : '')
    setIncludeCodingRound(current?.includeCodingRound ?? true)
    setCodingQuestionLimit(current?.codingQuestionLimit ?? null)
    setQuestionLimit(current?.questionLimit ?? null)
    setIncludeResumeAts(current?.includeResumeAts ?? true)
  }, [current])

  const n = Number(interviews)
  const a = Number(amount)
  const valid = Number.isInteger(n) && n >= 1 && n <= 10_000 && Number.isInteger(a) && a >= 1 && a <= 10_000_000
  const changed =
    enabled !== Boolean(current) ||
    (enabled &&
      (n !== current?.interviews ||
        a !== current?.amount ||
        includeCodingRound !== (current?.includeCodingRound ?? true) ||
        codingQuestionLimit !== (current?.codingQuestionLimit ?? null) ||
        questionLimit !== (current?.questionLimit ?? null) ||
        includeResumeAts !== (current?.includeResumeAts ?? true)))

  async function save(e: FormEvent) {
    e.preventDefault()
    if (enabled && !valid) return
    setSaving(true)
    try {
      const r = await api.setCustomPlan(tenantId, enabled ? { interviews: n, amount: a, includeCodingRound, codingQuestionLimit, questionLimit, includeResumeAts } : null)
      toast.success(r.customPlan ? `Custom plan saved: ${r.customPlan.interviews} interviews for ${inr(r.customPlan.amount)}` : 'Custom plan turned off — standard plans are back')
      state.reload()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not save the custom plan')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex w-full items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <BadgeIndianRupee aria-hidden className="size-4 text-primary" /> Custom plan
            </CardTitle>
            <CardDescription>Set how many interviews this company buys and the price. They will see and pay only for this plan.</CardDescription>
          </div>
          <Badge tone={current ? 'success' : 'neutral'}>{current ? 'On' : 'Off'}</Badge>
        </div>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-4">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border p-3">
            <span>
              <span className="block text-sm font-medium">Enable custom plan</span>
              <span className="block text-xs text-ink-muted">Off = the company sees the standard plans.</span>
            </span>
            <input type="checkbox" role="switch" aria-label="Enable custom plan" className="size-5 accent-[var(--color-primary)]" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={state.loading || saving} />
          </label>
          {enabled && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cp-interviews">Number of interviews</Label>
                  <Input id="cp-interviews" type="number" inputMode="numeric" min={1} max={10000} step={1} placeholder="e.g. 50" value={interviews} onChange={(e) => setInterviews(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-amount">Total amount (₹)</Label>
                  <Input id="cp-amount" type="number" inputMode="numeric" min={1} step={1} placeholder="e.g. 15000" value={amount} onChange={(e) => setAmount(e.target.value)} required />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex items-start gap-3 rounded-md border border-border p-3">
                  <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={includeCodingRound} onChange={(e) => setIncludeCodingRound(e.target.checked)} />
                  <span><span className="block text-sm font-medium">Include coding round</span><span className="block text-xs text-ink-muted">Candidates may be assigned a coding round during scheduling.</span></span>
                </label>
                <label className="flex items-start gap-3 rounded-md border border-border p-3">
                  <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={includeResumeAts} onChange={(e) => setIncludeResumeAts(e.target.checked)} />
                  <span><span className="block text-sm font-medium">Include resume ATS screening</span><span className="block text-xs text-ink-muted">Allow resume upload and job matching.</span></span>
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cp-question-limit">Interview question limit</Label>
                  <select id="cp-question-limit" value={questionLimit ?? ''} onChange={(e) => setQuestionLimit(e.target.value ? Number(e.target.value) : null)} className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink">
                    <option value="">No plan cap (system max 30)</option>
                    {Array.from({ length: 30 }, (_, i) => i + 1).map((count) => <option key={count} value={count}>{count} questions</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="cp-coding-limit">Coding problems per round</Label>
                  <select id="cp-coding-limit" value={codingQuestionLimit ?? ''} onChange={(e) => setCodingQuestionLimit(e.target.value ? Number(e.target.value) : null)} disabled={!includeCodingRound} className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm text-ink disabled:opacity-50">
                    <option value="">No plan cap (system max 3)</option>
                    {[1, 2, 3].map((count) => <option key={count} value={count}>{count} problem{count === 1 ? '' : 's'}</option>)}
                  </select>
                </div>
              </div>
            </div>
          )}
          {enabled && valid && (
            <div className="rounded-md bg-surface-muted p-3 text-sm">
              Company pays <strong>{inr(a)}</strong> for <strong>{n}</strong> interviews · <span className="text-ink-muted">{inr(Math.round((a / n) * 100) / 100)} per interview</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-ink-muted">{current ? `Last saved ${formatDateTime(current.updatedAt)}` : 'Not set'}</span>
            <Button type="submit" disabled={saving || !changed || (enabled && !valid)}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
