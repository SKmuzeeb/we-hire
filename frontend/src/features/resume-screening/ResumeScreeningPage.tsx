import { useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, Download, FileUp, Loader2, Mail, MinusCircle, PlayCircle, RefreshCw, ShieldAlert, Trash2, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label, Select } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/misc'
import { Notice } from '@/components/feedback/Notices'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { AtsCheck, FitTier, JobDescription, ResumeRow } from '@/api/types'
import { cn } from '@/utils/cn'

const MAX_BYTES = 4 * 1024 * 1024
const TIER: Record<FitTier, { label: string; tone: BadgeTone; icon: typeof CheckCircle2 }> = {
  best: { label: 'Best fit', tone: 'success', icon: CheckCircle2 },
  moderate: { label: 'Moderate fit', tone: 'warning', icon: MinusCircle },
  not_fit: { label: 'Not a fit', tone: 'danger', icon: XCircle },
}
const CHECK_ICON: Record<AtsCheck['status'], { icon: typeof CheckCircle2; className: string }> = {
  pass: { icon: CheckCircle2, className: 'text-success' },
  warn: { icon: AlertTriangle, className: 'text-warning' },
  fail: { icon: XCircle, className: 'text-danger' },
}
type Filter = 'all' | FitTier
interface QueueItem {
  key: string
  name: string
  state: 'waiting' | 'reading' | 'done' | 'failed'
  note?: string
}

const scoreTone = (n: number) => (n >= 75 ? 'text-success' : n >= 50 ? 'text-warning' : 'text-danger')

function Score({ value, label }: { value: number; label: string }) {
  return (
    <div className="text-center">
      <p className={cn('text-2xl font-semibold tabular-nums', scoreTone(value))}>{value}</p>
      <p className="text-[11px] tracking-wide text-ink-muted uppercase">{label}</p>
    </div>
  )
}

function Bullets({ items, icon: Icon, className }: { items: string[]; icon: typeof CheckCircle2; className: string }) {
  if (!items.length) return null
  return (
    <ul className="space-y-1">
      {items.map((s) => (
        <li key={s} className="flex gap-2 text-sm text-ink-secondary">
          <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', className)} />
          <span>{s}</span>
        </li>
      ))}
    </ul>
  )
}

function csvCell(v: string | number | null) {
  const s = v === null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Resume Screening: an ATS check for any resume, and — with a job chosen — a
 * ranked shortlist (best fit, moderate fit, not a fit) with the reasons.
 * It helps people shortlist; it never rejects anyone by itself.
 */
export function ResumeScreeningPage() {
  const { api } = useServices()
  const { me } = useAuth()
  const [params, setParams] = useSearchParams()
  const jobDescriptionId = params.get('job') ?? ''
  const jds = useAsync(() => api.jobDescriptions(), [])
  const list = useAsync(() => api.resumes(jobDescriptionId || undefined), [jobDescriptionId])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  // Candidates ticked for scheduling (resume ids); only resumes with an email can be ticked.
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const canUpload = me?.role === 'admin' || me?.role === 'recruiter'
  const jd: JobDescription | undefined = jds.data?.find((j) => j.jobDescriptionId === jobDescriptionId)

  const chooseJob = (id: string) => {
    setFilter('all')
    setParams(id ? { job: id } : {}, { replace: true })
  }

  const patch = (key: string, p: Partial<QueueItem>) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...p } : x)))

  /** One file at a time: each upload reads the PDF and asks the AI, which keeps within the free AI rate limit. */
  const uploadFiles = async (files: File[]) => {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    if (pdfs.length < files.length) toast.error(`${files.length - pdfs.length} file(s) skipped`, { description: 'Only PDF resumes can be uploaded.' })
    if (!pdfs.length) return
    const items = pdfs.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, state: 'waiting' as const }))
    setQueue((q) => [...items, ...q.filter((x) => x.state === 'waiting' || x.state === 'reading')])
    setBusy(true)
    let ok = 0
    for (const [i, file] of pdfs.entries()) {
      const key = items[i]!.key
      if (file.size > MAX_BYTES) {
        patch(key, { state: 'failed', note: 'Larger than 4 MB' })
        continue
      }
      patch(key, { state: 'reading' })
      try {
        const r = await api.uploadResume(file, jobDescriptionId || undefined)
        ok++
        patch(key, { state: 'done', note: r.match ? `${TIER[r.match.tier].label} · ${r.match.score}` : `ATS ${r.resume.ats.score}${r.duplicate ? ' · already uploaded' : ''}` })
        await list.reload(true)
      } catch (err) {
        patch(key, { state: 'failed', note: err instanceof ApiError ? err.message : 'Upload failed' })
      }
    }
    setBusy(false)
    if (ok) toast.success(`${ok} resume${ok === 1 ? '' : 's'} ${jd ? 'screened' : 'checked'}`)
  }

  /** Resumes uploaded earlier (or for another job) screened against the chosen job. */
  const screenRest = async (rows: ResumeRow[], refresh = false) => {
    if (!jobDescriptionId) return
    setBusy(true)
    let failed = 0
    for (const r of rows) {
      try {
        await api.screenResume(r.resumeId, jobDescriptionId, refresh)
      } catch {
        failed++
      }
      await list.reload(true)
    }
    setBusy(false)
    if (failed) toast.error(`${failed} resume${failed === 1 ? '' : 's'} could not be screened`, { description: 'Try again in a minute.' })
    else toast.success(`${rows.length} resume${rows.length === 1 ? '' : 's'} screened`)
  }

  const remove = async (r: ResumeRow) => {
    try {
      await api.deleteResume(r.resumeId)
      toast.success('Resume deleted')
      await list.reload(true)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not delete the resume')
    }
  }

  const rows = useMemo(() => (list.data?.resumes ?? []).filter((r) => filter === 'all' || r.match?.tier === filter), [list.data, filter])
  const emails = rows.map((r) => r.email).filter((e): e is string => Boolean(e))
  const pickable = rows.filter((r) => r.email)
  const pickedRows = pickable.filter((r) => picked.has(r.resumeId))
  const togglePick = (id: string) => setPicked((p) => {
    const n = new Set(p)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    return n
  })
  const allPicked = pickable.length > 0 && pickedRows.length === pickable.length
  /** Send the ticked candidates to the scheduler, with this job selected. */
  const scheduleSelected = () =>
    navigate('/interview-room', {
      state: { jobDescriptionId: jd?.jobDescriptionId, candidates: pickedRows.map((r) => ({ name: r.candidateName ?? r.email!.split('@')[0], email: r.email! })) },
    })

  const copyEmails = async () => {
    try {
      await navigator.clipboard.writeText(emails.join(', '))
      toast.success(`${emails.length} email address${emails.length === 1 ? '' : 'es'} copied`)
    } catch {
      toast.error('Could not copy. Select the addresses manually.')
    }
  }

  const exportCsv = () => {
    const head = ['Name', 'Email', 'Phone', 'ATS score', ...(jd ? ['Match score', 'Verdict', 'Why', 'Matched skills', 'Missing skills'] : []), 'File']
    const lines = rows.map((r) =>
      [r.candidateName, r.email, r.phone, r.ats.score, ...(jd ? [r.match?.score ?? null, r.match ? TIER[r.match.tier].label : 'Not screened', r.match?.summary ?? null, r.match?.matchedSkills.join('; ') ?? null, r.match?.missingSkills.join('; ') ?? null] : []), r.fileName].map(csvCell).join(','),
    )
    const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `${jd ? jd.title.replace(/[^A-Za-z0-9]+/g, '-') : 'resumes'}-shortlist.csv` })
    a.click()
    URL.revokeObjectURL(url)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (canUpload && !busy) void uploadFiles([...e.dataTransfer.files])
  }

  return (
    <>
      <PageHeader
        title="Resume Screening"
        description="Check any resume against ATS rules, or choose a job and upload many resumes at once: they are ranked best fit, moderate fit or not a fit, with the reasons."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Resume Screening' }]}
      />

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div>
              <CardTitle>1. Choose a job</CardTitle>
              <CardDescription>Optional. Without a job you get the ATS check and tips only.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <Label htmlFor="rs-job">Screen against</Label>
            <Select id="rs-job" value={jobDescriptionId} onChange={(e) => chooseJob(e.target.value)} disabled={busy}>
              <option value="">No job: ATS check only</option>
              {(jds.data ?? []).map((j) => (
                <option key={j.jobDescriptionId} value={j.jobDescriptionId}>
                  {j.title} ({j.seniority})
                </option>
              ))}
            </Select>
            {jd ? (
              <div className="flex flex-wrap gap-1.5" aria-label="Required skills">
                {jd.requiredSkills.map((s) => (
                  <Badge key={s} tone="primary">
                    {s}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="text-xs text-ink-muted">
                No job yet? <Link className="text-primary underline-offset-4 hover:underline" to="/job-descriptions">Create one</Link>. The description can be generated for you.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>2. Upload resumes</CardTitle>
              <CardDescription>PDF files, up to 4 MB each. Select as many as you like.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {canUpload ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn('flex flex-col items-center gap-3 rounded-lg border-2 border-dashed border-border px-4 py-8 text-center transition-colors', dragging && 'border-primary bg-primary-soft')}
              >
                <FileUp aria-hidden className="size-8 text-ink-muted" />
                <p className="text-sm text-ink-secondary">Drag PDF resumes here, or</p>
                <Button type="button" onClick={() => input.current?.click()} disabled={busy}>
                  {busy ? <Loader2 aria-hidden className="animate-spin" /> : <FileUp aria-hidden />}
                  {busy ? 'Working…' : 'Choose PDF files'}
                </Button>
                <input
                  ref={input}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="sr-only"
                  aria-label="Choose PDF resumes"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])]
                    e.target.value = ''
                    void uploadFiles(files)
                  }}
                />
                <p className="text-xs text-ink-muted">{jd ? `Each resume is scored against “${jd.title}”.` : 'Each resume gets an ATS score and tips.'}</p>
              </div>
            ) : (
              <Notice title="View only">Admins and recruiters can upload resumes.</Notice>
            )}
            {queue.length > 0 && (
              <ul className="max-h-48 space-y-1 overflow-y-auto text-sm" aria-label="Upload progress">
                {queue.map((q) => (
                  <li key={q.key} className="flex items-center justify-between gap-2 rounded-md bg-surface-muted px-3 py-1.5">
                    <span className="min-w-0 truncate">{q.name}</span>
                    <span className={cn('shrink-0 text-xs', q.state === 'failed' ? 'text-danger' : q.state === 'done' ? 'text-success' : 'text-ink-muted')}>
                      {q.state === 'reading' ? (
                        <span className="inline-flex items-center gap-1">
                          <Loader2 aria-hidden className="size-3 animate-spin" /> Reading…
                        </span>
                      ) : q.state === 'waiting' ? (
                        'Waiting'
                      ) : (
                        q.note
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader className="flex-wrap gap-3">
          <div>
            <CardTitle>{jd ? `Shortlist for ${jd.title}` : 'Uploaded resumes'}</CardTitle>
            <CardDescription>{jd ? 'Ranked by match score. A person reviews and decides who moves forward.' : 'Newest first. Choose a job above to rank them.'}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            {pickable.length > 0 && (
              <label className="flex items-center gap-2 px-1 text-xs font-medium text-ink-secondary">
                <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((r) => r.resumeId)))} />
                Select all
              </label>
            )}
            <Button size="sm" onClick={scheduleSelected} disabled={!pickedRows.length}>
              <PlayCircle aria-hidden /> Schedule interviews ({pickedRows.length})
            </Button>
            <Button variant="secondary" size="sm" onClick={copyEmails} disabled={!emails.length}>
              <Copy aria-hidden /> Copy emails ({emails.length})
            </Button>
            <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!rows.length}>
              <Download aria-hidden /> Export CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <QueryState state={list} rows={4}>
            {(data) => {
              const unscreened = data.resumes.filter((r) => !r.match)
              return (
                <>
                  {jd && unscreened.length > 0 && canUpload && (
                    <Notice title={`${unscreened.length} resume${unscreened.length === 1 ? ' has' : 's have'} not been screened for this job`}>
                      <div className="mt-2">
                        <Button size="sm" onClick={() => screenRest(unscreened)} disabled={busy}>
                          {busy ? <Loader2 aria-hidden className="animate-spin" /> : <RefreshCw aria-hidden />} Screen them now
                        </Button>
                      </div>
                    </Notice>
                  )}
                  {jd && (
                    <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
                      <TabsList>
                        <TabsTrigger value="all">All ({data.counts.total})</TabsTrigger>
                        <TabsTrigger value="best">Best fit ({data.counts.best})</TabsTrigger>
                        <TabsTrigger value="moderate">Moderate ({data.counts.moderate})</TabsTrigger>
                        <TabsTrigger value="not_fit">Not a fit ({data.counts.notFit})</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  )}
                  {rows.length === 0 ? (
                    <EmptyState icon={FileUp} title={data.resumes.length ? 'No resumes in this group' : 'No resumes yet'} description={data.resumes.length ? 'Pick another tab.' : 'Upload PDF resumes above to get started.'} />
                  ) : (
                    <ul className="space-y-3">
                      {rows.map((r) => {
                        const m = r.match
                        const tier = m ? TIER[m.tier] : null
                        const expanded = open === r.resumeId
                        return (
                          <li key={r.resumeId} className="rounded-lg border border-border p-4">
                            <div className="flex flex-wrap items-start gap-4">
                              <input
                                type="checkbox"
                                className="mt-1 size-4 shrink-0 accent-[var(--color-primary)] disabled:opacity-40"
                                aria-label={`Select ${r.candidateName ?? r.fileName} for an interview`}
                                title={r.email ? 'Select for an interview' : 'No email found in this resume'}
                                disabled={!r.email}
                                checked={picked.has(r.resumeId)}
                                onChange={() => togglePick(r.resumeId)}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <p className="font-medium text-ink">{r.candidateName ?? r.fileName}</p>
                                  {tier && (
                                    <Badge tone={tier.tone}>
                                      <tier.icon aria-hidden /> {tier.label}
                                    </Badge>
                                  )}
                                  {jd && !m && <Badge>Not screened</Badge>}
                                  {r.injectionFlag && (
                                    <Badge tone="danger" title="The resume contains text addressed to an AI. It was removed before scoring.">
                                      <ShieldAlert aria-hidden /> Hidden AI instructions removed
                                    </Badge>
                                  )}
                                  {m && !m.aiUsed && <Badge tone="warning">Skills only</Badge>}
                                </div>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-ink-secondary">
                                  {r.email ? (
                                    <a className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline" href={`mailto:${r.email}`}>
                                      <Mail aria-hidden className="size-3.5" /> {r.email}
                                    </a>
                                  ) : (
                                    <span className="text-danger">No email found</span>
                                  )}
                                  {r.phone && <span>{r.phone}</span>}
                                  <span className="text-xs text-ink-muted">{r.fileName}</span>
                                </p>
                                <p className="mt-2 text-sm text-ink-secondary">{m?.summary ?? r.review?.summary ?? `${r.ats.checks.filter((c) => c.status === 'pass').length} of ${r.ats.checks.length} ATS checks passed.`}</p>
                              </div>
                              <div className="flex shrink-0 items-center gap-5">
                                {m && <Score value={m.score} label="Match" />}
                                <Score value={r.ats.score} label="ATS" />
                              </div>
                            </div>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.resumeId)}>
                                <ChevronDown aria-hidden className={cn('transition-transform', expanded && 'rotate-180')} /> {expanded ? 'Hide details' : jd ? 'Why?' : 'ATS details'}
                              </Button>
                              {canUpload && jd && (
                                <Button variant="ghost" size="sm" onClick={() => screenRest([r], Boolean(m))} disabled={busy}>
                                  <RefreshCw aria-hidden /> {m ? 'Re-screen' : 'Screen'}
                                </Button>
                              )}
                              {canUpload && (
                                <Button variant="ghost" size="sm" onClick={() => remove(r)} disabled={busy} aria-label={`Delete ${r.fileName}`}>
                                  <Trash2 aria-hidden /> Delete
                                </Button>
                              )}
                            </div>
                            {expanded && (
                              <div className="mt-3 grid gap-5 border-t border-border pt-4 md:grid-cols-2">
                                {m && (
                                  <div className="space-y-3">
                                    <h4 className="text-sm font-semibold text-ink">Why {tier?.label.toLowerCase()}</h4>
                                    <Bullets items={m.strengths} icon={CheckCircle2} className="text-success" />
                                    <Bullets items={m.gaps} icon={XCircle} className="text-danger" />
                                    <div className="flex flex-wrap gap-1.5">
                                      {m.matchedSkills.map((s) => (
                                        <Badge key={s} tone="success">
                                          <CheckCircle2 aria-hidden /> {s}
                                        </Badge>
                                      ))}
                                      {m.missingSkills.map((s) => (
                                        <Badge key={s} tone="danger">
                                          <XCircle aria-hidden /> {s}
                                        </Badge>
                                      ))}
                                    </div>
                                    <p className="text-xs text-ink-muted">
                                      Skill match {m.keywordScore}%{m.fitScore !== null && ` · AI experience fit ${m.fitScore}`}{m.yearsOfExperience !== null && ` · about ${m.yearsOfExperience} years' experience`}
                                    </p>
                                  </div>
                                )}
                                {!m && r.review && (
                                  <div className="space-y-3">
                                    <h4 className="text-sm font-semibold text-ink">Review</h4>
                                    <Bullets items={r.review.strengths} icon={CheckCircle2} className="text-success" />
                                    <Bullets items={r.review.gaps} icon={XCircle} className="text-danger" />
                                  </div>
                                )}
                                <div className="space-y-3">
                                  <h4 className="text-sm font-semibold text-ink">ATS checks ({r.ats.score}/100)</h4>
                                  <ul className="space-y-1.5">
                                    {r.ats.checks.map((c) => {
                                      const I = CHECK_ICON[c.status]
                                      return (
                                        <li key={c.id} className="flex gap-2 text-sm">
                                          <I.icon aria-label={c.status} className={cn('mt-0.5 size-4 shrink-0', I.className)} />
                                          <span>
                                            <span className="font-medium text-ink">{c.label}.</span> <span className="text-ink-secondary">{c.detail}</span>
                                          </span>
                                        </li>
                                      )
                                    })}
                                  </ul>
                                  {r.review && r.review.improvements.length > 0 && (
                                    <>
                                      <h4 className="pt-1 text-sm font-semibold text-ink">How to improve this resume</h4>
                                      <Bullets items={r.review.improvements} icon={AlertTriangle} className="text-warning" />
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </>
              )
            }}
          </QueryState>
        </CardContent>
      </Card>
    </>
  )
}
