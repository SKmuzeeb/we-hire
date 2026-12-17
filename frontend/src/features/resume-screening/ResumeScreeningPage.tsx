import { useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, Download, FileUp, Loader2, Mail, MinusCircle, PlayCircle, RefreshCw, ShieldAlert, Sparkles, Trash2, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge, type BadgeTone } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label, Select } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/misc'
import { Notice } from '@/components/feedback/Notices'
import { EmptyState } from '@/components/feedback/EmptyState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { AtsCheck, FitTier, JobDescription, ResumeMatch, ResumeRow } from '@/api/types'
import { cn } from '@/utils/cn'
import { formatDateTime } from '@/utils/format'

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
  state: 'waiting' | 'reading' | 'screening' | 'done' | 'failed'
  note?: string
  resume?: ResumeRow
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

function ResumeResultCard({
  resume,
  match,
  state,
  note,
  selected,
  expanded,
  canUpload,
  hasJob,
  busy,
  onSelect,
  onExpand,
  onScreen,
  onDelete,
}: {
  resume: ResumeRow
  match: ResumeMatch | null
  state: QueueItem['state'] | undefined
  note?: string
  selected: boolean
  expanded: boolean
  canUpload: boolean
  hasJob: boolean
  busy: boolean
  onSelect: () => void
  onExpand: () => void
  onScreen: () => void
  onDelete: () => void
}) {
  const tier = match ? TIER[match.tier] : null
  return (
    <li className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-4 shrink-0 accent-[var(--color-primary)] disabled:opacity-40"
          aria-label={`Select ${resume.candidateName ?? resume.fileName} for an interview`}
          title={resume.email ? 'Select for an interview' : 'No email found in this resume'}
          disabled={!resume.email}
          checked={selected}
          onChange={onSelect}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-ink">{resume.candidateName ?? resume.fileName}</p>
            {tier && <Badge tone={tier.tone}><tier.icon aria-hidden /> {tier.label}</Badge>}
            {hasJob && !match && (
              <Badge tone={state === 'failed' ? 'danger' : 'neutral'}>
                {state === 'failed' ? 'Needs retry' : state === 'screening' ? 'Matching…' : 'Not screened'}
              </Badge>
            )}
            {resume.injectionFlag && (
              <Badge tone="danger" title="The resume contains text addressed to an AI. It was removed before scoring.">
                <ShieldAlert aria-hidden /> Hidden AI instructions removed
              </Badge>
            )}
            {match && !match.aiUsed && <Badge tone="warning">Skills only</Badge>}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-ink-secondary">
            {resume.email ? (
              <a className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline" href={`mailto:${resume.email}`}>
                <Mail aria-hidden className="size-3.5" /> {resume.email}
              </a>
            ) : (
              <span className="text-danger">No email found</span>
            )}
            {resume.phone && <span>{resume.phone}</span>}
            <span className="text-xs text-ink-muted">{resume.fileName}</span>
          </p>
          <p className="mt-2 text-sm text-ink-secondary">{match?.summary ?? resume.review?.summary ?? `${resume.ats.checks.filter((c) => c.status === 'pass').length} of ${resume.ats.checks.length} ATS checks passed.`}</p>
          <p className="mt-1 text-xs text-ink-muted">Uploaded {formatDateTime(resume.createdAt)}</p>
          {state === 'failed' && note && <p className="mt-2 text-xs text-danger">{note}</p>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-5">
          {match && <Score value={match.score} label="Match" />}
          <Score value={resume.ats.score} label="ATS" />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={onExpand}>
          <ChevronDown aria-hidden className={cn('transition-transform', expanded && 'rotate-180')} />
          {expanded ? 'Hide details' : match ? 'Why this match?' : 'ATS details'}
        </Button>
        {canUpload && hasJob && (
          <Button variant="ghost" size="sm" onClick={onScreen} disabled={busy}>
            <RefreshCw aria-hidden /> {match ? 'Re-screen' : 'Screen'}
          </Button>
        )}
        {canUpload && (
          <Button variant="ghost" size="sm" onClick={onDelete} disabled={busy} aria-label={`Delete ${resume.fileName}`}>
            <Trash2 aria-hidden /> Remove
          </Button>
        )}
      </div>

      {expanded && (
        <div className="mt-3 grid gap-5 border-t border-border pt-4 md:grid-cols-2">
          {match && (
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-ink">Why {tier?.label.toLowerCase()}</h4>
              <Bullets items={match.strengths} icon={CheckCircle2} className="text-success" />
              <Bullets items={match.gaps} icon={XCircle} className="text-danger" />
              <div className="flex flex-wrap gap-1.5">
                {match.matchedSkills.map((s) => <Badge key={s} tone="success"><CheckCircle2 aria-hidden /> {s}</Badge>)}
                {match.missingSkills.map((s) => <Badge key={s} tone="danger"><XCircle aria-hidden /> {s}</Badge>)}
              </div>
              <p className="text-xs text-ink-muted">
                Skill match {match.keywordScore}%{match.fitScore !== null && ` · AI experience fit ${match.fitScore}`}{match.yearsOfExperience !== null && ` · about ${match.yearsOfExperience} years' experience`}
              </p>
            </div>
          )}
          {!match && resume.review && (
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-ink">Review</h4>
              <Bullets items={resume.review.strengths} icon={CheckCircle2} className="text-success" />
              <Bullets items={resume.review.gaps} icon={XCircle} className="text-danger" />
            </div>
          )}
          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-ink">ATS checks ({resume.ats.score}/100)</h4>
            <ul className="space-y-1.5">
              {resume.ats.checks.map((c) => {
                const I = CHECK_ICON[c.status]
                return (
                  <li key={c.id} className="flex gap-2 text-sm">
                    <I.icon aria-label={c.status} className={cn('mt-0.5 size-4 shrink-0', I.className)} />
                    <span><span className="font-medium text-ink">{c.label}.</span> <span className="text-ink-secondary">{c.detail}</span></span>
                  </li>
                )
              })}
            </ul>
            {resume.review && resume.review.improvements.length > 0 && (
              <>
                <h4 className="pt-1 text-sm font-semibold text-ink">How to improve this resume</h4>
                <Bullets items={resume.review.improvements} icon={AlertTriangle} className="text-warning" />
              </>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * Upload a batch, then open a focused shortlist to compare, review and schedule the newly uploaded profiles.
 * The saved resume library stays out of this screen.
 */
export function ResumeScreeningPage() {
  const { api } = useServices()
  const { me } = useAuth()
  const [params, setParams] = useSearchParams()
  const jobDescriptionId = params.get('job') ?? ''
  const jds = useAsync(() => api.jobDescriptions(), [])
  const billing = useAsync(() => api.billing(), [])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [busy, setBusy] = useState(false)
  const [filtering, setFiltering] = useState(false)
  const [resultsOpen, setResultsOpen] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const atsIncluded = billing.data?.plans.find((plan) => plan.planId === 'custom')?.features?.includeResumeAts !== false
  const canUpload = (me?.role === 'admin' || me?.role === 'recruiter') && atsIncluded
  const jd: JobDescription | undefined = jds.data?.find((j) => j.jobDescriptionId === jobDescriptionId)

  const chooseJob = (id: string) => {
    setFilter('all')
    setPicked(new Set())
    setReviewError(null)
    setParams(id ? { job: id } : {}, { replace: true })
  }

  const patch = (key: string, changes: Partial<QueueItem>) => setQueue((current) => current.map((item) => item.key === key ? { ...item, ...changes } : item))

  const uploadFiles = async (files: File[]) => {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    if (pdfs.length < files.length) toast.error(`${files.length - pdfs.length} file(s) skipped`, { description: 'Only PDF resumes can be uploaded.' })
    if (!pdfs.length || !canUpload || busy || filtering) return

    const items = pdfs.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, state: 'waiting' as const }))
    setQueue(items)
    setPicked(new Set())
    setFilter('all')
    setResultsOpen(false)
    setBusy(true)
    let uploaded = 0
    for (const [i, file] of pdfs.entries()) {
      const key = items[i]!.key
      if (file.size > MAX_BYTES) {
        patch(key, { state: 'failed', note: 'Larger than 4 MB' })
        continue
      }
      patch(key, { state: 'reading' })
      try {
        const result = await api.uploadResume(file, jobDescriptionId || undefined)
        uploaded++
        patch(key, {
          state: 'done',
          note: result.duplicate ? 'Already in your library' : 'Uploaded',
          resume: { ...result.resume, match: result.match },
        })
      } catch (error) {
        patch(key, { state: 'failed', note: error instanceof ApiError ? error.message : 'Upload failed' })
      }
    }
    setBusy(false)
    if (uploaded) toast.success(`${uploaded} resume${uploaded === 1 ? '' : 's'} uploaded`, { description: 'Open the shortlist to review the profiles and schedule interviews.' })
  }

  const allRows = useMemo(() => {
    const unique = new Map<string, ResumeRow>()
    for (const item of queue) {
      if (!item.resume) continue
      const previous = unique.get(item.resume.resumeId)
      unique.set(item.resume.resumeId, previous?.match && !item.resume.match ? previous : item.resume)
    }
    return [...unique.values()]
  }, [queue])
  const matchForJob = (resume: ResumeRow) => resume.match?.jobDescriptionId === jobDescriptionId ? resume.match : null
  const rows = useMemo(
    () => allRows
      .filter((resume) => filter === 'all' || matchForJob(resume)?.tier === filter)
      .sort((a, b) => (matchForJob(b)?.score ?? -1) - (matchForJob(a)?.score ?? -1)),
    [allRows, filter, jobDescriptionId],
  )
  const pickable = rows.filter((resume) => resume.email)
  const pickedRows = allRows.filter((resume) => resume.email && picked.has(resume.resumeId))
  const emails = rows.map((resume) => resume.email).filter((email): email is string => Boolean(email))
  const allPicked = pickable.length > 0 && pickable.every((resume) => picked.has(resume.resumeId))
  const uploadedCount = allRows.length
  const jobMatches = allRows.map(matchForJob)
  const bestCount = jobMatches.filter((match) => match?.tier === 'best').length
  const moderateCount = jobMatches.filter((match) => match?.tier === 'moderate').length
  const notFitCount = jobMatches.filter((match) => match?.tier === 'not_fit').length
  const unmatchedCount = jobMatches.filter((match) => !match).length

  const filterProfiles = async (profiles: ResumeRow[] = allRows, refresh = false) => {
    if (!jobDescriptionId) {
      setReviewError('Choose a job description first to find the best-fit profiles.')
      return
    }
    const profilesToMatch = profiles.filter((resume) => refresh || matchForJob(resume) === null)
    if (!profilesToMatch.length) return
    setReviewError(null)
    setFiltering(true)
    let failed = 0
    for (const resume of profilesToMatch) {
      setQueue((current) => current.map((item) => item.resume?.resumeId === resume.resumeId ? { ...item, state: 'screening', note: 'Matching profile…' } : item))
      try {
        const match = await api.screenResume(resume.resumeId, jobDescriptionId, refresh)
        setQueue((current) => current.map((item) =>
          item.resume?.resumeId === resume.resumeId
            ? { ...item, state: 'done', note: `${TIER[match.tier].label} · ${match.score}`, resume: { ...item.resume!, match } }
            : item,
        ))
      } catch (error) {
        failed++
        const note = error instanceof ApiError ? error.message : 'Could not match this profile'
        setQueue((current) => current.map((item) => item.resume?.resumeId === resume.resumeId ? { ...item, state: 'failed', note } : item))
      }
    }
    setFiltering(false)
    if (failed) {
      const message = `${failed} profile${failed === 1 ? '' : 's'} could not be matched. You can retry from the results.`
      setReviewError(message)
      toast.error(message)
    } else toast.success('Best-fit profiles are ready')
  }

  const openShortlist = () => {
    setReviewError(null)
    setFilter('all')
    setResultsOpen(true)
    if (jobDescriptionId) void filterProfiles()
  }

  const remove = async (resume: ResumeRow) => {
    try {
      await api.deleteResume(resume.resumeId)
      toast.success('Resume removed')
      setQueue((current) => current.filter((item) => item.resume?.resumeId !== resume.resumeId))
      setPicked((current) => {
        const next = new Set(current)
        next.delete(resume.resumeId)
        return next
      })
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : 'Could not remove this resume')
    }
  }

  const togglePick = (id: string) => setPicked((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const scheduleSelected = () => navigate('/interview-room', {
    state: {
      jobDescriptionId: jd?.jobDescriptionId,
      candidates: pickedRows.map((resume) => ({ name: resume.candidateName ?? resume.email!.split('@')[0], email: resume.email! })),
    },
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
    const lines = rows.map((resume) => {
      const match = matchForJob(resume)
      return [
        resume.candidateName,
        resume.email,
        resume.phone,
        resume.ats.score,
        ...(jd ? [match?.score ?? null, match ? TIER[match.tier].label : 'Not screened', match?.summary ?? null, match?.matchedSkills.join('; ') ?? null, match?.missingSkills.join('; ') ?? null] : []),
        resume.fileName,
      ].map(csvCell).join(',')
    })
    const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: `${jd ? jd.title.replace(/[^A-Za-z0-9]+/g, '-') : 'resumes'}-shortlist.csv` })
    link.click()
    URL.revokeObjectURL(url)
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    if (canUpload && !busy && !filtering) void uploadFiles([...event.dataTransfer.files])
  }

  const queueNeedsAttention = queue.some((item) => item.state === 'waiting' || item.state === 'reading' || item.state === 'failed')
  const queueStateText = (item: QueueItem) => {
    if (item.state === 'waiting') return 'Waiting'
    if (item.state === 'reading') return 'Uploading…'
    if (item.state === 'screening') return 'Matching…'
    return item.note ?? 'Ready'
  }

  return (
    <>
      <PageHeader
        title="Resume Screening"
        description="Upload a batch, find the strongest profiles for a role, and schedule interviews without leaving the shortlist."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Resume Screening' }]}
      />

      <section className="grid gap-5 lg:grid-cols-[minmax(280px,0.82fr)_minmax(0,1.18fr)]">
        <Card className="h-full border border-border">
          <CardHeader>
            <div>
              <Badge tone="neutral">01 · Choose a role</Badge>
              <CardTitle className="mt-3">What are you hiring for?</CardTitle>
              <CardDescription>Choose a job description to rank profiles against. You can still run an ATS-only review without one.</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <Label htmlFor="rs-job">Job description</Label>
            <Select id="rs-job" value={jobDescriptionId} onChange={(event) => chooseJob(event.target.value)} disabled={busy || filtering}>
              <option value="">No job · ATS review only</option>
              {(jds.data ?? []).map((job) => (
                <option key={job.jobDescriptionId} value={job.jobDescriptionId}>{job.title} · {job.seniority}</option>
              ))}
            </Select>
            {jd ? (
              <>
                <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Required skills">
                  {jd.requiredSkills.map((skill) => <Badge key={skill} tone="neutral">{skill}</Badge>)}
                </div>
                <p className="rounded-xl bg-surface-muted/50 p-3 text-xs leading-relaxed text-ink-secondary">
                  Your shortlist will be ranked against <b className="font-medium text-ink">{jd.title}</b> and its {jd.requiredSkills.length} scored competencies.
                </p>
              </>
            ) : (
              <p className="text-sm text-ink-secondary">
                <Link className="font-medium text-primary underline-offset-4 hover:underline" to="/job-descriptions">Create a job description</Link> to get a best-fit ranking, or upload now for ATS checks.
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border border-border">
          <CardHeader>
            <div>
              <Badge tone="neutral">02 · Add profiles</Badge>
              <CardTitle className="mt-3">Upload resumes</CardTitle>
              <CardDescription>Choose multiple PDF files or drag them into the drop area. Maximum 4 MB per file.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {!atsIncluded ? (
              <p role="status" className="rounded-lg border border-border bg-surface-muted p-4 text-sm text-ink-secondary">Resume ATS screening is not included in your custom plan. Contact your account owner to update the plan.</p>
            ) : canUpload ? (
              <div
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragging(true)
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                className={cn('flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-border bg-surface-muted/30 px-5 py-7 text-center transition-colors', dragging && 'border-primary bg-primary-soft')}
              >
                <span className="flex size-12 items-center justify-center rounded-full bg-surface text-ink shadow-[var(--shadow-card)]">
                  {busy ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <FileUp aria-hidden className="size-5" />}
                </span>
                <div>
                  <p className="font-medium text-ink">{busy ? 'Uploading your profiles…' : 'Drop PDF resumes here'}</p>
                  <p className="mt-1 text-sm text-ink-secondary">or choose files from your device</p>
                </div>
                <Button type="button" onClick={() => input.current?.click()} disabled={busy || filtering}>
                  <FileUp aria-hidden />
                  Choose PDF files
                </Button>
                <input
                  ref={input}
                  type="file"
                  accept="application/pdf,.pdf"
                  multiple
                  className="sr-only"
                  aria-label="Choose PDF resumes"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])]
                    event.target.value = ''
                    void uploadFiles(files)
                  }}
                />
              </div>
            ) : (
              <Notice title="View only">Admins and recruiters can upload resumes.</Notice>
            )}
            {queueNeedsAttention && queue.length > 0 && (
              <ul className="mt-4 max-h-36 space-y-1 overflow-y-auto text-sm" aria-label="Upload progress">
                {queue.map((item) => (
                  <li key={item.key} className="flex items-center justify-between gap-3 rounded-lg bg-surface-muted px-3 py-2">
                    <span className="min-w-0 truncate text-ink">{item.name}</span>
                    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs', item.state === 'failed' ? 'text-danger' : 'text-ink-muted')}>
                      {(item.state === 'reading' || item.state === 'waiting' || item.state === 'screening') && <Loader2 aria-hidden className="size-3 animate-spin" />}
                      {queueStateText(item)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      {uploadedCount > 0 && (
        <Card className="mt-5 overflow-hidden border border-border">
          <CardContent className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-black text-white">
              <Sparkles aria-hidden className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">{uploadedCount} {uploadedCount === 1 ? 'profile' : 'profiles'} ready to review</p>
              <p className="mt-1 text-sm text-ink-secondary">
                {jd ? `Find the best matches for ${jd.title}, review the evidence, and schedule candidates from one popup.` : 'Review ATS checks now, or choose a job in the popup to find the best-fit profiles.'}
              </p>
            </div>
            <Button onClick={openShortlist} disabled={busy || filtering} className="sm:shrink-0">
              <Sparkles aria-hidden />
              {jd ? 'Filter best profiles' : 'Review profiles'}
            </Button>
          </CardContent>
        </Card>
      )}

      <Dialog open={resultsOpen} onOpenChange={setResultsOpen}>
        <DialogContent className="flex max-h-[92dvh] max-w-6xl flex-col overflow-hidden p-0">
          <DialogHeader className="mb-0 shrink-0 border-b border-border bg-surface px-5 py-4 pr-14 sm:px-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full bg-black text-white', filtering && 'animate-pulse')}>
                  <Sparkles aria-hidden className="size-5" />
                </span>
                <div>
                  <DialogTitle className="text-xl">Profile shortlist</DialogTitle>
                  <DialogDescription className="mt-1">Review match evidence and choose who to schedule. The AI supports your decision; it does not reject candidates.</DialogDescription>
                </div>
              </div>
              <Badge tone="neutral">{uploadedCount} uploaded</Badge>
            </div>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
            {jd ? (
              <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl bg-black px-4 py-3.5 text-white">
                <Sparkles aria-hidden className={cn('size-5 shrink-0 text-white/90', filtering && 'animate-pulse')} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{filtering ? 'Finding the best-fit profiles…' : `Ranked shortlist · ${jd.title}`}</p>
                  <p className="mt-0.5 text-xs text-white/65">
                    {filtering ? `Comparing ${uploadedCount} uploaded ${uploadedCount === 1 ? 'profile' : 'profiles'} with the role requirements.` : 'Profiles are ordered by match score. Review the evidence before scheduling.'}
                  </p>
                </div>
                {filtering ? (
                  <Loader2 aria-label="Matching profiles" className="size-4 animate-spin" />
                ) : unmatchedCount > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => void filterProfiles()} disabled={busy}>
                    <Sparkles aria-hidden /> {bestCount + moderateCount + notFitCount > 0 ? 'Match remaining' : 'Filter best profiles'}
                  </Button>
                )}
              </div>
            ) : (
              <Card className="border border-border">
                <CardHeader>
                  <CardTitle>Choose a role to find the best profiles</CardTitle>
                  <CardDescription>You can review ATS results without a role, or match this batch against a saved job description.</CardDescription>
                </CardHeader>
                <CardContent className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="rs-shortlist-job">Job description</Label>
                    <Select id="rs-shortlist-job" value={jobDescriptionId} onChange={(event) => chooseJob(event.target.value)} disabled={filtering}>
                      <option value="">Choose a job description</option>
                      {(jds.data ?? []).map((job) => (
                        <option key={job.jobDescriptionId} value={job.jobDescriptionId}>{job.title} · {job.seniority}</option>
                      ))}
                    </Select>
                  </div>
                  <Button onClick={() => void filterProfiles()} disabled={!jobDescriptionId || filtering}>
                    <Sparkles aria-hidden className={filtering ? 'animate-pulse' : undefined} />
                    {filtering ? 'Finding best profiles…' : 'Filter best profiles'}
                  </Button>
                </CardContent>
              </Card>
            )}

            {reviewError && <p role="alert" className="rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{reviewError}</p>}

            {jd && (
              <Tabs value={filter} onValueChange={(value) => setFilter(value as Filter)}>
                <TabsList>
                  <TabsTrigger value="all">All ({allRows.length})</TabsTrigger>
                  <TabsTrigger value="best">Best fit ({bestCount})</TabsTrigger>
                  <TabsTrigger value="moderate">Moderate ({moderateCount})</TabsTrigger>
                  <TabsTrigger value="not_fit">Not a fit ({notFitCount})</TabsTrigger>
                </TabsList>
              </Tabs>
            )}

            {rows.length === 0 ? (
              <Card className="border border-border">
                <EmptyState
                  icon={FileUp}
                  title={uploadedCount ? 'No profiles in this group' : 'No uploaded profiles'}
                  description={uploadedCount ? 'Choose another result filter or try matching the profiles again.' : 'Upload PDF resumes to create a shortlist.'}
                />
              </Card>
            ) : (
              <ul className="space-y-3" aria-label="Uploaded profile results">
                {rows.map((resume) => {
                  const item = queue.find((queued) => queued.resume?.resumeId === resume.resumeId)
                  return (
                    <ResumeResultCard
                      key={resume.resumeId}
                      resume={resume}
                      match={matchForJob(resume)}
                      state={item?.state}
                      note={item?.note}
                      selected={picked.has(resume.resumeId)}
                      expanded={open === resume.resumeId}
                      canUpload={canUpload}
                      hasJob={Boolean(jd)}
                      busy={busy || filtering}
                      onSelect={() => togglePick(resume.resumeId)}
                      onExpand={() => setOpen(open === resume.resumeId ? null : resume.resumeId)}
                      onScreen={() => void filterProfiles([resume], true)}
                      onDelete={() => void remove(resume)}
                    />
                  )
                })}
              </ul>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              {pickable.length > 0 && (
                <label className="flex items-center gap-2 px-1 text-xs font-medium text-ink-secondary">
                  <input
                    type="checkbox"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={allPicked}
                    onChange={() => setPicked(allPicked ? new Set() : new Set(pickable.map((resume) => resume.resumeId)))}
                  />
                  Select all
                </label>
              )}
              <Button variant="secondary" size="sm" onClick={copyEmails} disabled={!emails.length}>
                <Copy aria-hidden /> Copy emails
              </Button>
              <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!rows.length}>
                <Download aria-hidden /> Export
              </Button>
            </div>
            <Button onClick={scheduleSelected} disabled={!pickedRows.length || busy || filtering}>
              <PlayCircle aria-hidden /> Schedule interviews ({pickedRows.length})
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
