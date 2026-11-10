import { useEffect, useState } from 'react'
import { Camera, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react'
import type { ApiClient } from '@/api/client'
import type { IntegrityEvent, IntegrityKind, IntegrityReport, IntegrityVerdict } from '@/api/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatDateTime } from '@/utils/format'

export const KIND_LABEL: Record<IntegrityKind, string> = {
  tab_hidden: 'Switched to another browser tab',
  window_blur: 'Switched to another app or window',
  fullscreen_exited: 'Left full screen',
  answer_pasted: 'Pasted text into an answer',
  device_lost: 'Camera or microphone disconnected',
  permission_revoked: 'Camera or microphone permission turned off',
  phone_detected: 'Phone visible on camera',
  multiple_people: 'Another person on camera',
  candidate_absent: 'Nobody in front of the camera',
}

const VERDICT: Record<IntegrityVerdict, { label: string; tone: BadgeTone; icon: typeof ShieldCheck; note: string }> = {
  likely_cheating: { label: 'Possible cheating', tone: 'danger', icon: ShieldAlert, note: 'Strong signs the candidate may have used outside help. Check the snapshots and timeline before deciding.' },
  some_concerns: { label: 'Some concerns', tone: 'warning', icon: ShieldQuestion, note: 'A few moments worth a look. These often have innocent explanations.' },
  no_concerns: { label: 'No concerns', tone: 'success', icon: ShieldCheck, note: 'The candidate stayed in the interview the whole time.' },
}

const seconds = (ms: number | null) => (ms === null ? '' : ` · ${Math.round(ms / 1000)} s away`)

/** A snapshot fetched with the reviewer's token (an <img src> cannot send it) and shown from an object URL. */
function Snapshot({ api, reportId, event, onOpen }: { api: ApiClient; reportId: string; event: IntegrityEvent; onOpen: (url: string, e: IntegrityEvent) => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    api
      .snapshot(reportId, event.snapshot!.snapshotId)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [api, reportId, event.snapshot])
  return (
    <button type="button" disabled={!url} onClick={() => url && onOpen(url, event)} className="group block w-full overflow-hidden rounded-md border border-border bg-surface-muted text-left">
      <div className="flex aspect-[4/3] items-center justify-center">
        {url ? <img src={url} alt={`Camera snapshot: ${KIND_LABEL[event.kind]}`} className="size-full object-cover transition group-hover:opacity-90" /> : <p className="px-2 text-center text-xs text-ink-muted">{failed ? 'Snapshot unavailable' : 'Loading…'}</p>}
      </div>
      <p className="px-2 py-1.5 text-[11px] leading-tight text-ink-secondary">
        {KIND_LABEL[event.kind]}
        <span className="block text-ink-muted">{formatDateTime(event.occurredAt)}</span>
      </p>
    </button>
  )
}

/** Integrity summary for the reviewer: verdict with reasons, camera snapshots and the full timeline. */
export function IntegrityCard({ api, reportId, integrity, questionOrdinal }: { api: ApiClient; reportId: string; integrity: IntegrityReport; questionOrdinal: (questionId: string | null) => number | null }) {
  const [open, setOpen] = useState<{ url: string; event: IntegrityEvent } | null>(null)
  const v = VERDICT[integrity.verdict]
  const Icon = v.icon
  const snaps = integrity.events.filter((e) => e.snapshot)
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <Icon aria-hidden className="size-4" />
            Integrity
          </CardTitle>
          <CardDescription>Signals from the interview room, for a person to review. They never change the score.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <Badge tone={v.tone}>{v.label}</Badge>
          <p className="mt-1.5 text-sm text-ink-secondary">{v.note}</p>
          {integrity.reasons.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-secondary" aria-label="Reasons">
              {integrity.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
        </div>
        {snaps.length > 0 && (
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-ink-muted">
              <Camera aria-hidden className="size-3.5" />
              Camera snapshots ({snaps.length})
            </p>
            <div className="grid grid-cols-2 gap-2">
              {snaps.map((e) => (
                <Snapshot key={e.integrityId} api={api} reportId={reportId} event={e} onOpen={(url, event) => setOpen({ url, event })} />
              ))}
            </div>
          </div>
        )}
        {integrity.events.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium text-ink-muted">Timeline</p>
            <ol className="space-y-1.5 border-l border-border pl-3 text-sm" aria-label="Integrity timeline">
              {integrity.events.map((e) => {
                const q = questionOrdinal(e.questionId)
                return (
                  <li key={e.integrityId}>
                    <span className="text-ink">{KIND_LABEL[e.kind]}</span>
                    <span className="text-xs text-ink-muted">
                      {' '}
                      · {formatDateTime(e.occurredAt)}
                      {q !== null && ` · during Q${q}`}
                      {seconds(e.awayMs)}
                      {e.chars !== null && ` · ${e.chars} characters`}
                      {e.snapshot && ' · photo'}
                    </span>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
      </CardContent>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{open && KIND_LABEL[open.event.kind]}</DialogTitle>
            <DialogDescription>
              {open && formatDateTime(open.event.occurredAt)}
              {open && seconds(open.event.awayMs)}
            </DialogDescription>
          </DialogHeader>
          {open && <img src={open.url} alt={`Camera snapshot: ${KIND_LABEL[open.event.kind]}`} className="w-full rounded-md" />}
        </DialogContent>
      </Dialog>
    </Card>
  )
}
