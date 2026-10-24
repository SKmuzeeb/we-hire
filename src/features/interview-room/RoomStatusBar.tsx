import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleDot, HardDrive, LogOut, Wifi } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress, Tooltip } from '@/components/ui/misc'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogClose } from '@/components/ui/dialog'

export function RoomStatusBar({
  title,
  candidateRef,
  answered,
  total,
  currentNumber,
}: {
  title: string
  candidateRef: string
  answered: number
  total: number
  currentNumber: number
}) {
  const [confirmExit, setConfirmExit] = useState(false)
  const navigate = useNavigate()

  return (
    <div className="border-b border-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 md:flex-row md:items-center">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{title}</p>
          <p className="text-xs text-ink-muted">
            Candidate <span className="font-mono">{candidateRef}</span>
          </p>
        </div>
        <div className="w-full md:w-56">
          <div className="mb-1 flex justify-between text-xs text-ink-secondary">
            <span>
              Question {currentNumber} of {total}
            </span>
            <span className="tabular-nums">{answered} answered</span>
          </div>
          <Progress value={answered} max={total} label="Interview progress" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tooltip content="Mock interviewer — scripted responses, no AI model is called.">
            <span tabIndex={0} className="inline-flex rounded-full">
              <Badge tone="accent">
                <CircleDot aria-hidden />
                Mock interviewer
              </Badge>
            </span>
          </Tooltip>
          <Badge tone="success">
            <Wifi aria-hidden />
            Connected
          </Badge>
          <Tooltip content="UI preview: answers are kept in memory only and are lost on refresh. Persistence adapters arrive in the next phase.">
            <span tabIndex={0} className="inline-flex rounded-full">
              <Badge tone="warning">
                <HardDrive aria-hidden />
                Not persisted (preview)
              </Badge>
            </span>
          </Tooltip>
          <Button variant="secondary" size="sm" onClick={() => setConfirmExit(true)}>
            <LogOut aria-hidden />
            Exit
          </Button>
        </div>
      </div>

      <Dialog open={confirmExit} onOpenChange={setConfirmExit}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Exit the interview?</DialogTitle>
            <DialogDescription>
              In this preview, answers are held in memory only and will be lost. In the full product you will be able to
              resume where you left off.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Continue interview</Button>
            </DialogClose>
            <Button variant="danger" onClick={() => navigate('/interview-room')}>
              Exit interview
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
