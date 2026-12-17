import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { BriefcaseBusiness, ChevronDown, Clock3, FileText, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Label, Select, Textarea } from '@/components/ui/input'
import { Paginated } from '@/components/ui/pagination'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { JobDescription } from '@/api/types'
import { formatDateTime, formatRelative } from '@/utils/format'
import { cn } from '@/utils/cn'

const SENIORITY: JobDescription['seniority'][] = ['junior', 'mid', 'senior', 'staff']
const empty = { title: '', seniority: 'mid' as JobDescription['seniority'], skills: '', description: '' }

function JobPipeline({ jobDescriptionId }: { jobDescriptionId: string }) {
  const { api } = useServices()
  const interviews = useAsync(() => api.interviews({ jobDescriptionId, pageSize: 100 }), [jobDescriptionId])
  const resumes = useAsync(() => api.resumes(jobDescriptionId), [jobDescriptionId])

  return (
    <div className="mt-4 grid gap-4 border-t border-border pt-4 lg:grid-cols-2">
      <section aria-label="Scheduled interviews">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-ink">Scheduled candidates</h4>
          {interviews.data && <Badge>{interviews.data.total}</Badge>}
        </div>
        {interviews.loading && <p className="mt-2 text-xs text-ink-muted">Loading candidates…</p>}
        {interviews.error && <p role="alert" className="mt-2 text-xs text-danger">{interviews.error.message}</p>}
        {interviews.data?.items.length === 0 && <p className="mt-2 text-xs text-ink-muted">No candidates have been scheduled for this role yet.</p>}
        {interviews.data && interviews.data.items.length > 0 && (
          <ul className="mt-2 divide-y divide-border rounded-md border border-border">
            {interviews.data.items.map((item) => (
              <li key={item.interviewId} className="flex items-center justify-between gap-3 p-2.5">
                <div className="min-w-0">
                  <Link to={`/interviews/${encodeURIComponent(item.interviewId)}`} className="block truncate text-sm font-medium text-ink hover:underline">{item.candidateName}</Link>
                  <p className="mt-0.5 text-xs text-ink-muted">{item.channel} · Updated {formatRelative(item.updatedAt)}</p>
                </div>
                <Badge tone={item.status === 'completed' || item.status === 'decided' ? 'success' : item.status === 'platform_failed' || item.status === 'expired' ? 'danger' : 'neutral'}>{item.status.replace(/_/g, ' ')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Saved resumes">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-ink">Resume screening</h4>
          {resumes.data && <Badge>{resumes.data.counts.total}</Badge>}
        </div>
        {resumes.loading && <p className="mt-2 text-xs text-ink-muted">Loading saved resumes…</p>}
        {resumes.error && <p role="alert" className="mt-2 text-xs text-danger">{resumes.error.message}</p>}
        {resumes.data?.resumes.length === 0 && <p className="mt-2 text-xs text-ink-muted">No resumes have been screened for this role yet.</p>}
        {resumes.data && resumes.data.resumes.length > 0 && (
          <>
            <ul className="mt-2 divide-y divide-border rounded-md border border-border">
              {resumes.data.resumes.slice(0, 5).map((resume) => (
                <li key={resume.resumeId} className="flex items-center justify-between gap-3 p-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">{resume.candidateName ?? resume.fileName}</p>
                    <p className="truncate text-xs text-ink-muted">{resume.email ?? resume.fileName}</p>
                  </div>
                  <Badge tone={resume.match?.tier === 'best' ? 'success' : resume.match?.tier === 'not_fit' ? 'danger' : 'neutral'}>{resume.match ? `${resume.match.score}% match` : 'Not screened'}</Badge>
                </li>
              ))}
            </ul>
            <Button asChild size="sm" variant="ghost" className="mt-2 px-0">
              <Link to={`/resume-screening?job=${encodeURIComponent(jobDescriptionId)}`}>Open resume shortlist</Link>
            </Button>
          </>
        )}
      </section>
    </div>
  )
}

/** Split "Node.js, REST APIs; MongoDB\nDocker" into distinct skills. */
export const parseSkills = (s: string) => [...new Set(s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))].slice(0, 30)

/**
 * Job descriptions are what the AI reads to plan an interview: the full text,
 * the required skills (one competency each) and the seniority. Created here,
 * they appear in the AI Interview Room's job description dropdown.
 */
export function JobDescriptionsPage() {
  const { api } = useServices()
  const { me } = useAuth()
  const list = useAsync(() => api.jobDescriptions(), [])
  const [form, setForm] = useState(empty)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const canCreate = me?.role === 'admin' || me?.role === 'recruiter'
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const skills = parseSkills(form.skills)
  const [drafts, setDrafts] = useState<string[]>([])
  const [drafting, setDrafting] = useState(false)
  const canDraft = form.title.trim().length > 1 && skills.length > 0

  /** Write the description from title, seniority and skills. Each press sends earlier drafts so the next one reads differently. */
  const generate = async () => {
    if (!canDraft) {
      setError('Enter the job title and at least one skill first, then press Generate.')
      return
    }
    setDrafting(true)
    setError(null)
    try {
      const previous = [...drafts, ...(form.description.trim() && !drafts.includes(form.description) ? [form.description] : [])].slice(-5)
      const r = await api.draftJobDescription({ title: form.title.trim(), seniority: form.seniority, requiredSkills: skills, previous })
      set('description', r.description.slice(0, 10_000))
      setDrafts([...previous, r.description].slice(-5))
      if (r.source === 'template') toast.info('The AI is busy, so a template was used', { description: 'Edit it, or press Try another in a moment.' })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not generate a description')
    } finally {
      setDrafting(false)
    }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!form.title.trim() || form.description.trim().length < 50 || skills.length === 0) {
      setError('Enter a title, at least one skill, and the job description text (50+ characters).')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const jd = await api.createJobDescription({ title: form.title.trim(), description: form.description.trim(), requiredSkills: skills, seniority: form.seniority })
      toast.success('Job description saved', { description: `“${jd.title}” is now available when scheduling.` })
      setForm(empty)
      setDrafts([])
      setCreateOpen(false)
      await list.reload()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the job description')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Job Descriptions"
        description="Paste the real job description. The AI reads it to plan questions — the first question comes straight from it — and each skill becomes a scored competency."
        breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Job Descriptions' }]}
        meta={<Badge tone="neutral">Role library</Badge>}
        actions={
          <>
            <Button asChild variant="secondary">
              <Link to="/interview-room">Schedule an interview</Link>
            </Button>
            {canCreate && (
              <Button onClick={() => { setError(null); setCreateOpen(true) }}>
                <Plus aria-hidden />
                Add JD
              </Button>
            )}
          </>
        }
      />
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto p-0">
          <DialogHeader className="mb-0 border-b border-border bg-surface-muted/50 px-5 py-5 pr-14 sm:px-7">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-black text-white">
                  <BriefcaseBusiness aria-hidden className="size-4" />
                </span>
                <div>
                  <p className="text-[11px] font-semibold tracking-[0.14em] text-ink-muted uppercase">Role builder</p>
                  <DialogTitle className="mt-1 text-xl">Create a job description</DialogTitle>
                  <DialogDescription className="mt-1">Synthetic or real role text — no candidate personal data.</DialogDescription>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs text-ink-muted">
                <span className="flex size-6 items-center justify-center rounded-full bg-black text-[10px] font-semibold text-white">01</span>
                Role details
                <span aria-hidden className="mx-1 h-px w-5 bg-border-strong" />
                <span className="flex size-6 items-center justify-center rounded-full border border-border bg-surface text-[10px] font-semibold text-ink">02</span>
                Brief
              </div>
            </div>
          </DialogHeader>
          <form onSubmit={submit} noValidate>
            <div className="grid gap-7 p-5 sm:p-7 xl:grid-cols-[minmax(280px,0.82fr)_minmax(0,1.18fr)]">
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <Label htmlFor="jd-title">Job title</Label>
                  <Input id="jd-title" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Senior Frontend Engineer (React)" maxLength={200} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="jd-seniority">Seniority</Label>
                  <Select id="jd-seniority" value={form.seniority} onChange={(e) => set('seniority', e.target.value)}>
                    {SENIORITY.map((s) => (
                      <option key={s} value={s}>
                        {s[0]!.toUpperCase() + s.slice(1)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="jd-skills">Required skills</Label>
                  <Input id="jd-skills" value={form.skills} onChange={(e) => set('skills', e.target.value)} placeholder="React, TypeScript, Testing, Accessibility, Performance" />
                  <p className="text-xs leading-relaxed text-ink-muted">Separate skills with commas. Each one becomes a scored competency in the interview report.</p>
                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Parsed skills">
                      {skills.map((s) => <Badge key={s} tone="neutral">{s}</Badge>)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-border bg-surface-muted/40 p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-ink">
                      <Sparkles aria-hidden className="size-3.5" />
                    </span>
                    <div>
                      <p className="text-sm font-medium text-ink">Built for better interviews</p>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">The role brief helps the AI tailor questions. The skills you add are evaluated one by one.</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Label htmlFor="jd-description">Job description</Label>
                    <p className="mt-1 text-xs text-ink-muted">Include responsibilities, the team, and what success looks like.</p>
                  </div>
                  <Button type="button" size="sm" variant={drafts.length ? 'secondary' : 'primary'} onClick={generate} disabled={drafting || busy} title={canDraft ? undefined : 'Enter the title and skills first'}>
                    {drafts.length ? <RefreshCw aria-hidden className={drafting ? 'animate-spin' : undefined} /> : <Sparkles aria-hidden className={drafting ? 'animate-pulse' : undefined} />}
                    {drafting ? 'Writing…' : drafts.length ? 'Try another' : 'Generate with AI'}
                  </Button>
                </div>
                <Textarea
                  id="jd-description"
                  rows={8}
                  className="h-48 min-h-0 resize-none overflow-y-auto leading-6"
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                  maxLength={10_000}
                  placeholder="Paste the full job description here, or generate a starting draft from the role details."
                />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                  <span>{form.description.length < 50 ? 'At least 50 characters required to save' : 'Ready to save'}</span>
                  <span className="tabular-nums">{form.description.length.toLocaleString()} / 10,000</span>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-muted/30 px-5 py-4 sm:px-7">
              {error ? <p role="alert" className="text-sm text-danger">{error}</p> : <p className="text-xs text-ink-muted">You can review and edit an AI draft before saving.</p>}
              <Button type="submit" disabled={busy} className="min-w-52">
                <Plus aria-hidden />
                {busy ? 'Saving…' : 'Save job description'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <div className="space-y-10">
        <section aria-labelledby="saved-jds-heading">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold tracking-[0.14em] text-ink-muted uppercase">Your workspace</p>
              <h2 id="saved-jds-heading" className="mt-1 text-2xl font-medium tracking-[-0.04em] text-ink">Saved job descriptions</h2>
              <p className="mt-1 text-sm text-ink-secondary">Role briefs ready to use when scheduling interviews.</p>
            </div>
            {list.data && <Badge tone="neutral">{list.data.length} {list.data.length === 1 ? 'role' : 'roles'}</Badge>}
          </div>
          <QueryState state={list} rows={4}>
            {(jds) =>
              jds.length === 0 ? (
                <Card className="border border-border">
                  <EmptyState icon={FileText} title="No job descriptions yet" description="Create your first role brief above to start scheduling interviews." />
                </Card>
              ) : (
                <Paginated items={jds} noun="job descriptions" footerClassName="mt-4 border-0 px-0">
                  {(rows) => (
                    <ul aria-label="Saved job descriptions" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {rows.map((j) => {
                        const expanded = open === j.jobDescriptionId
                        const visibleSkills = j.requiredSkills.slice(0, 4)
                        const extraSkills = j.requiredSkills.length - visibleSkills.length
                        const descriptionId = `jd-description-${j.jobDescriptionId}`
                        return (
                          <li key={j.jobDescriptionId} className="min-w-0">
                            <Card className={cn('h-full overflow-hidden border border-border transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-[var(--shadow-card)]', expanded && 'border-border-strong shadow-[var(--shadow-card)]')}>
                              <div className="flex h-full flex-col p-5">
                                <div className="flex items-start gap-3">
                                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink">
                                    <BriefcaseBusiness aria-hidden className="size-4" />
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                                      <Badge tone="neutral">{j.seniority[0]!.toUpperCase() + j.seniority.slice(1)}</Badge>
                                      <span className="text-xs text-ink-muted">{j.requiredSkills.length} {j.requiredSkills.length === 1 ? 'skill' : 'skills'}</span>
                                    </div>
                                    <h3 className="truncate text-base font-semibold tracking-[-0.02em] text-ink" title={j.title}>{j.title}</h3>
                                    <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-ink-muted">
                                      <Clock3 aria-hidden className="size-3" />
                                      Added {formatDateTime(j.createdAt)}
                                    </p>
                                  </div>
                                </div>
                                <p className="mt-4 line-clamp-3 text-sm leading-relaxed text-ink-secondary">{j.description}</p>
                                <div className="mt-4 flex flex-wrap gap-1.5">
                                  {visibleSkills.map((skill) => <Badge key={skill} tone="neutral">{skill}</Badge>)}
                                  {extraSkills > 0 && <Badge tone="neutral">+{extraSkills} more</Badge>}
                                </div>
                                <div className="mt-auto pt-4">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    aria-expanded={expanded}
                                    aria-controls={descriptionId}
                                    onClick={() => setOpen(expanded ? null : j.jobDescriptionId)}
                                    className="px-0 text-ink hover:bg-transparent"
                                  >
                                    {expanded ? 'Close full brief' : 'View full brief'}
                                    <ChevronDown aria-hidden className={cn('transition-transform', expanded && 'rotate-180')} />
                                  </Button>
                                  <Button asChild size="sm" variant="secondary" className="ml-3">
                                    <Link to={`/interview-room?jobDescriptionId=${encodeURIComponent(j.jobDescriptionId)}`}>Schedule for this role</Link>
                                  </Button>
                                  <div id={descriptionId} hidden={!expanded} className={cn('mt-3 rounded-xl border border-border bg-surface-muted/40 p-4', !expanded && 'hidden')}>
                                    <p className="mb-2 text-[11px] font-semibold tracking-[0.12em] text-ink-muted uppercase">Full job description</p>
                                    <p className="max-h-72 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">{j.description}</p>
                                    {expanded && <JobPipeline jobDescriptionId={j.jobDescriptionId} />}
                                  </div>
                                </div>
                              </div>
                            </Card>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Paginated>
              )
            }
          </QueryState>
        </section>
      </div>
    </>
  )
}
