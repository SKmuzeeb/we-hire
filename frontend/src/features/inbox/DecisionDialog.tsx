import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Label, Textarea } from '@/components/ui/input'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Notice } from '@/components/feedback/Notices'
import { reviewDecisionLabel } from '@/config/labels'
import type { ReviewDecision, ReviewTask } from '@/types/domain'

const decisions = Object.keys(reviewDecisionLabel) as ReviewDecision[]

export function DecisionDialog({
  task,
  open,
  onOpenChange,
  onSubmit,
}: {
  task: ReviewTask
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (decision: ReviewDecision, notes: string) => void
}) {
  const [decision, setDecision] = useState<ReviewDecision | ''>('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<{ decision?: string; notes?: string }>({})
  const id = useId()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const next: typeof errors = {}
    if (!decision) next.decision = 'Choose a decision.'
    if (notes.trim().length < 10) next.notes = 'Add a justification of at least 10 characters.'
    setErrors(next)
    if (Object.keys(next).length > 0 || !decision) return
    onSubmit(decision, notes.trim())
    setDecision('')
    setNotes('')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Record decision for {task.candidateName}</DialogTitle>
          <DialogDescription>
            {task.id} · {task.interviewId}. Your decision is recorded against task version {task.version}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <fieldset>
            <legend className="mb-2 text-xs font-medium text-ink-secondary">Decision</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-invalid={errors.decision ? true : undefined}>
              {decisions.map((d) => (
                <label
                  key={d}
                  className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm text-ink has-[:checked]:border-primary has-[:checked]:bg-primary-soft"
                >
                  <input
                    type="radio"
                    name={`${id}-decision`}
                    value={d}
                    checked={decision === d}
                    onChange={() => setDecision(d)}
                    className="accent-primary"
                  />
                  {reviewDecisionLabel[d]}
                </label>
              ))}
            </div>
            {errors.decision && (
              <p role="alert" className="mt-1.5 text-sm text-danger">
                {errors.decision}
              </p>
            )}
          </fieldset>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-notes`}>Justification</Label>
            <Textarea
              id={`${id}-notes`}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain the evidence behind this decision."
              aria-invalid={errors.notes ? true : undefined}
            />
            {errors.notes && (
              <p role="alert" className="text-sm text-danger">
                {errors.notes}
              </p>
            )}
          </div>
          <Notice tone="warning" title="Simulated decision adapter">
            Stored in this tab only. Concurrency and exactly-once guarantees are not verified until the backend is connected.
          </Notice>
          <DialogFooter className="mt-2">
            <DialogClose asChild>
              <Button variant="secondary">Cancel</Button>
            </DialogClose>
            <Button type="submit">Record decision</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
