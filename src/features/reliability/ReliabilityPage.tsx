import { useMemo } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Search, SearchX, X } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/input'
import { Dialog, SheetContent } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { DemoDataBadge, Notice } from '@/components/feedback/Notices'
import { EventStatusBadge } from '@/components/feedback/StatusBadge'
import { eventStatusLabel } from '@/config/labels'
import { demoEvents } from '@/data/demo/events'
import type { ReliabilityEvent, ReliabilityEventStatus } from '@/types/domain'
import { formatDateTime } from '@/utils/format'

const types = [...new Set(demoEvents.map((e) => e.type))].sort()
const statuses = Object.keys(eventStatusLabel) as ReliabilityEventStatus[]

function EventDetail({ event }: { event: ReliabilityEvent }) {
  const rows: [string, string][] = [
    ['Event ID', event.id],
    ['Interview ID', event.interviewId],
    ['Type', event.type],
    ['Timestamp', new Date(event.timestamp).toISOString()],
    ['Attempt', `${event.attempt} of ${event.maxAttempts}`],
    ['Correlation ID', event.correlationId],
  ]
  return (
    <div className="flex-1 overflow-y-auto p-6">
      <DialogPrimitive.Title className="text-base font-semibold text-ink">Event detail</DialogPrimitive.Title>
      <DialogPrimitive.Description className="mt-1 text-sm text-ink-secondary">
        Synthetic event · not from a live system
      </DialogPrimitive.Description>
      <div className="mt-4">
        <EventStatusBadge status={event.status} />
      </div>
      <dl className="mt-4 divide-y divide-border rounded-md border border-border">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-3 gap-2 px-3 py-2 text-sm">
            <dt className="text-ink-muted">{k}</dt>
            <dd className="col-span-2 font-mono text-xs break-all text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <h3 className="mt-5 mb-1 text-xs font-medium text-ink-secondary">Error summary</h3>
      <p className="rounded-md bg-surface-muted px-3 py-2 text-sm text-ink-secondary">{event.errorSummary ?? 'None'}</p>
      <Button asChild variant="secondary" className="mt-5">
        <Link to={`/interviews/${event.interviewId}`}>Open interview {event.interviewId}</Link>
      </Button>
    </div>
  )
}

export function ReliabilityPage() {
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const type = params.get('type') ?? 'all'
  const status = params.get('status') ?? 'all'
  const selected = demoEvents.find((e) => e.id === params.get('event'))

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (!value || value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase()
    return demoEvents
      .filter((e) => type === 'all' || e.type === type)
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => !term || [e.id, e.interviewId, e.correlationId].some((v) => v.toLowerCase().includes(term)))
  }, [q, type, status])

  const hasFilters = q !== '' || type !== 'all' || status !== 'all'

  return (
    <>
      <PageHeader
        title="Reliability Center"
        description="Event timeline for answer persistence, session recovery, provider calls, and evaluation jobs."
        meta={<DemoDataBadge />}
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Reliability Center' }]}
      />

      <Notice tone="accent" title="Synthetic events" className="mb-4">
        In demo mode this timeline is seed data. Once the Node.js backend is connected it will show persisted events.
      </Notice>

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 md:flex-row">
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
            <Input
              aria-label="Search events"
              placeholder="Search event, interview, or correlation ID"
              className="pl-9"
              value={q}
              onChange={(e) => set('q', e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 md:w-96">
            <Select aria-label="Filter by event type" value={type} onChange={(e) => set('type', e.target.value)}>
              <option value="all">All types</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by status" value={status} onChange={(e) => set('status', e.target.value)}>
              <option value="all">All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {eventStatusLabel[s]}
                </option>
              ))}
            </Select>
          </div>
          {hasFilters && (
            <Button variant="ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
              <X aria-hidden />
              Clear
            </Button>
          )}
        </div>

        {rows.length === 0 ? (
          <EmptyState icon={SearchX} title="No events match these filters" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Interview</TableHead>
                <TableHead className="hidden sm:table-cell">Retry</TableHead>
                <TableHead className="hidden lg:table-cell">Correlation</TableHead>
                <TableHead className="hidden xl:table-cell">Error</TableHead>
                <TableHead>Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow
                  key={e.id}
                  tabIndex={0}
                  className="cursor-pointer focus-visible:bg-surface-muted"
                  onClick={() => set('event', e.id)}
                  onKeyDown={(ev) => ev.key === 'Enter' && set('event', e.id)}
                  aria-label={`Open event ${e.id}`}
                >
                  <TableCell className="font-mono text-xs text-ink">{e.id}</TableCell>
                  <TableCell className="font-mono text-xs">{e.type}</TableCell>
                  <TableCell>
                    <EventStatusBadge status={e.status} />
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs md:table-cell">{e.interviewId}</TableCell>
                  <TableCell className="hidden text-xs tabular-nums sm:table-cell">
                    {e.attempt}/{e.maxAttempts}
                  </TableCell>
                  <TableCell className="hidden font-mono text-xs lg:table-cell">{e.correlationId}</TableCell>
                  <TableCell className="hidden max-w-56 truncate text-xs xl:table-cell">{e.errorSummary ?? '—'}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{formatDateTime(e.timestamp)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="border-t border-border px-4 py-3 text-xs text-ink-muted">
          {rows.length} of {demoEvents.length} events
        </div>
      </Card>

      <Dialog open={!!selected} onOpenChange={(open) => !open && set('event', null)}>
        {selected && (
          <SheetContent>
            <EventDetail event={selected} />
          </SheetContent>
        )}
      </Dialog>
    </>
  )
}
