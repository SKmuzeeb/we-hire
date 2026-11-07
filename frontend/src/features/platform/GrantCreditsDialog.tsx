import { useMemo, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Gift } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Label } from '@/components/ui/input'
import { useServices } from '@/app/providers/ServicesContext'
import { ApiError } from '@/api/client'
import { cn } from '@/utils/cn'

const PRESETS = [1, 3, 5, 10]
const NOTES = ['Free trial', 'Demo for the hiring team', 'Goodwill credit']

/**
 * Give a company free interview credits so it can try VivaXAI before paying. The company sees the
 * credits (and the note) on its Plans & billing page. One key per open dialog: a double click credits once.
 */
export function GrantCreditsDialog({ company, open, onOpenChange, onGranted }: { company: { tenantId: string; name: string; credits: number } | null; open: boolean; onOpenChange: (open: boolean) => void; onGranted: () => void }) {
  const { api } = useServices()
  const [credits, setCredits] = useState(3)
  const [note, setNote] = useState(NOTES[0]!)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = useMemo(() => `grant-${company?.tenantId ?? 'x'}-${Date.now()}`.replace(/[^A-Za-z0-9:_-]/g, '-'), [company?.tenantId, open])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!company) return
    if (!Number.isInteger(credits) || credits < 1 || credits > 500) return setError('Give between 1 and 500 credits.')
    if (note.trim().length < 3) return setError('Add a short note (at least 3 characters). The company sees it.')
    setBusy(true)
    setError(null)
    try {
      const r = await api.grantCredits(company.tenantId, key, { credits, note: note.trim() })
      toast.success(r.replayed ? 'Those credits were already given' : `${credits} free ${credits === 1 ? 'credit' : 'credits'} given to ${company.name}`, { description: `They now have ${r.credits} interview ${r.credits === 1 ? 'credit' : 'credits'}.` })
      onOpenChange(false)
      onGranted()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not give the credits')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Gift aria-hidden className="size-4 text-primary" /> Give free interview credits
            </DialogTitle>
            <DialogDescription>
              {company ? (
                <>
                  <b className="text-ink">{company.name}</b> has {company.credits} {company.credits === 1 ? 'credit' : 'credits'} now. One credit schedules one interview.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="grant-credits">Credits</Label>
              <div className="flex flex-wrap items-center gap-2">
                {PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setCredits(n)}
                    className={cn('h-9 min-w-11 rounded-md border px-3 text-sm font-medium tabular-nums transition-colors', credits === n ? 'border-primary bg-primary-soft text-primary-ink' : 'border-border text-ink-secondary hover:bg-surface-muted')}
                    aria-pressed={credits === n}
                  >
                    {n}
                  </button>
                ))}
                <Input id="grant-credits" type="number" min={1} max={500} step={1} value={credits} onChange={(e) => setCredits(Math.floor(Number(e.target.value)))} className="h-9 w-24 tabular-nums" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="grant-note">Note (the company sees this)</Label>
              <Input id="grant-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap gap-1.5">
                {NOTES.map((n) => (
                  <button key={n} type="button" onClick={() => setNote(n)} className="rounded-full border border-border px-2.5 py-0.5 text-xs text-ink-secondary hover:bg-surface-muted">
                    {n}
                  </button>
                ))}
              </div>
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !company}>
              {busy ? 'Giving…' : `Give ${credits} ${credits === 1 ? 'credit' : 'credits'}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
