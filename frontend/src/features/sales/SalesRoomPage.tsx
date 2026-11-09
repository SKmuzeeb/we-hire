import { useMemo, useState } from 'react'
import { Building2, Globe2, Mail, Phone, PhoneCall, Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState } from '@/components/feedback/EmptyState'
import { Notice } from '@/components/feedback/Notices'
import { QueryState } from '@/components/feedback/QueryState'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import type { SalesInterest, SalesProspect, SalesStage } from '@/api/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import { cn } from '@/utils/cn'
import { CompanyDetail, ProspectFormDialog } from './CompanyDetail'
import { PracticeTab } from './PracticeTab'

export const STAGES: Record<SalesStage, { label: string; tone: BadgeTone }> = {
  new: { label: 'New', tone: 'neutral' },
  contacted: { label: 'Contacted', tone: 'info' },
  interested: { label: 'Interested', tone: 'primary' },
  proposal_sent: { label: 'Proposal sent', tone: 'accent' },
  won: { label: 'Won', tone: 'success' },
  lost: { label: 'Lost', tone: 'danger' },
}
export const INTEREST: Record<SalesInterest, { label: string; tone: BadgeTone }> = {
  hot: { label: 'Hot', tone: 'success' },
  warm: { label: 'Warm', tone: 'warning' },
  cold: { label: 'Cold', tone: 'danger' },
  not_reached: { label: 'Not reached', tone: 'neutral' },
}

/**
 * B2B sales room (product admin): companies to sell HIRENZO to, AI phone calls with feedback,
 * proposal emails, and "Global business discussions" — pitch practice against an AI buyer.
 */
export function SalesRoomPage() {
  const { api } = useServices()
  const status = useAsync(() => api.salesStatus(), [])
  const list = useAsync(() => api.prospects(), [])
  const [selected, setSelected] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('calls')

  const prospects = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (list.data?.prospects ?? []).filter((p) => !q || p.company.toLowerCase().includes(q) || p.phone.includes(q) || (p.email ?? '').toLowerCase().includes(q))
  }, [list.data, query])
  const current = selected ?? prospects[0]?.prospectId ?? null

  return (
    <>
      <PageHeader
        title="B2B Sales Room"
        description="Call companies with the AI agent, read what they said, send proposals, and practise global pitches."
        breadcrumbs={[{ label: 'Product admin' }, { label: 'B2B Sales Room' }]}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add company
          </Button>
        }
      />
      {status.data && !status.data.callsEnabled && (
        <Notice tone="info" title="Real phone calls are not switched on yet" className="mb-5">
          Add your Twilio account SID, auth token and phone number to switch on <b>Call now</b>. Until then, use <b>Rehearse</b> to try the AI agent in the browser with you playing the company. Proposals and pitch practice work already.
        </Notice>
      )}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-5">
          <TabsTrigger value="calls">
            <PhoneCall aria-hidden className="mr-1.5 inline size-3.5" /> Companies & calls
          </TabsTrigger>
          <TabsTrigger value="emails">
            <Mail aria-hidden className="mr-1.5 inline size-3.5" /> Proposals sent
          </TabsTrigger>
          <TabsTrigger value="global">
            <Globe2 aria-hidden className="mr-1.5 inline size-3.5" /> Global business discussions
          </TabsTrigger>
        </TabsList>

        <TabsContent value="calls">
          <QueryState state={list} rows={6}>
            {(l) =>
              l.prospects.length === 0 ? (
                <Card>
                  <EmptyState icon={Building2} title="No companies yet" description="Add a company with its phone number and a short brief on how to open the call." action={<Button onClick={() => setAdding(true)}>Add company</Button>} />
                </Card>
              ) : (
                <div className="grid gap-6 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
                  <Card className="self-start">
                    <CardHeader>
                      <div className="relative w-full">
                        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" />
                        <Input aria-label="Search companies" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" />
                      </div>
                    </CardHeader>
                    <CardContent className="px-2">
                      <ul aria-label="Companies" className="space-y-1">
                        {prospects.map((p) => (
                          <li key={p.prospectId}>
                            <button
                              onClick={() => setSelected(p.prospectId)}
                              aria-current={current === p.prospectId}
                              className={cn('w-full rounded-lg px-3 py-2.5 text-left transition-colors', current === p.prospectId ? 'bg-primary-soft' : 'hover:bg-surface-muted')}
                            >
                              <span className="flex items-center justify-between gap-2">
                                <span className="truncate font-medium text-ink">{p.company}</span>
                                <Badge tone={STAGES[p.stage].tone}>{STAGES[p.stage].label}</Badge>
                              </span>
                              <span className="mt-0.5 flex items-center gap-2 text-xs text-ink-muted">
                                <Phone aria-hidden className="size-3" /> {p.phone}
                                {p.region === 'global' && <Globe2 aria-label="Global" className="size-3" />}
                                {p.lastInterest && <span className="ml-auto">{INTEREST[p.lastInterest].label}</span>}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                  {current && <CompanyDetail key={current} prospectId={current} callsEnabled={!!status.data?.callsEnabled} onChanged={() => void list.reload(true)} onDeleted={() => { setSelected(null); void list.reload(true) }} />}
                </div>
              )
            }
          </QueryState>
        </TabsContent>

        <TabsContent value="emails">
          <SentProposals prospects={list.data?.prospects ?? []} onOpen={(id) => { setSelected(id); setTab('calls') }} />
        </TabsContent>

        <TabsContent value="global">
          <PracticeTab />
        </TabsContent>
      </Tabs>
      <ProspectFormDialog open={adding} onOpenChange={setAdding} onSaved={(p) => { setSelected(p.prospectId); void list.reload(true) }} />
    </>
  )
}

function SentProposals({ prospects, onOpen }: { prospects: SalesProspect[]; onOpen: (id: string) => void }) {
  const rows = prospects.flatMap((p) => p.emails.map((e) => ({ ...e, prospect: p }))).sort((a, b) => b.sentAt.localeCompare(a.sentAt))
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Proposals sent</CardTitle>
          <CardDescription>Every proposal email, newest first. Open a company to send another or follow up.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-0">
        {rows.length === 0 ? (
          <EmptyState icon={Mail} title="No proposals sent yet" description="Open a company and press Email proposal: the AI drafts it from your brief and the last call." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Subject</TableHead>
                <TableHead className="hidden md:table-cell">To</TableHead>
                <TableHead>Sent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.prospect.prospectId}-${r.sentAt}`} className="cursor-pointer" tabIndex={0} onClick={() => onOpen(r.prospect.prospectId)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.prospect.prospectId)}>
                  <TableCell className="font-medium text-ink">{r.prospect.company}</TableCell>
                  <TableCell className="text-sm">{r.subject}</TableCell>
                  <TableCell className="hidden text-xs text-ink-muted md:table-cell">{r.to}</TableCell>
                  <TableCell className="text-xs text-ink-muted" title={formatDateTime(r.sentAt)}>
                    {formatRelative(r.sentAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}
