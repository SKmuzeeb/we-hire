import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { FileText, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label, Select, Textarea } from '@/components/ui/input'
import { Paginated } from '@/components/ui/pagination'
import { EmptyState } from '@/components/feedback/EmptyState'
import { QueryState } from '@/components/feedback/QueryState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { JobDescription } from '@/api/types'
import { formatDateTime } from '@/utils/format'

const SENIORITY: JobDescription['seniority'][] = ['junior', 'mid', 'senior', 'staff']
const empty = { title: '', seniority: 'mid' as JobDescription['seniority'], skills: '', description: '' }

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
        actions={
          <Button asChild variant="secondary">
            <Link to="/interview-room">Schedule an interview</Link>
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-5">
        {canCreate && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <div>
                <CardTitle>Create a job description</CardTitle>
                <CardDescription>Synthetic or real role text — no candidate personal data.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={submit} noValidate>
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
                  <p className="text-xs text-ink-muted">Comma separated. Each skill is scored separately in the report.</p>
                  {skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5" aria-label="Parsed skills">
                      {skills.map((s) => (
                        <Badge key={s} tone="primary">
                          {s}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="jd-description">Job description</Label>
                    <Button type="button" size="sm" variant={drafts.length ? 'secondary' : 'primary'} onClick={generate} disabled={drafting || busy} title={canDraft ? undefined : 'Enter the title and skills first'}>
                      {drafts.length ? <RefreshCw aria-hidden className={drafting ? 'animate-spin' : undefined} /> : <Sparkles aria-hidden className={drafting ? 'animate-pulse' : undefined} />}
                      {drafting ? 'Writing…' : drafts.length ? 'Try another' : 'Generate'}
                    </Button>
                  </div>
                  <p className="text-xs text-ink-muted">Press Generate to write it from the title, seniority and skills. Not right? Try another gives a new version each time. You can edit it afterwards.</p>
                  <Textarea
                    id="jd-description"
                    rows={12}
                    value={form.description}
                    onChange={(e) => set('description', e.target.value)}
                    maxLength={10_000}
                    placeholder="Press Generate above, or paste the full job description: responsibilities, the tech stack, what a great hire does in the first 6 months…"
                  />
                  <p className="text-right text-xs text-ink-muted tabular-nums">{form.description.length} / 10,000</p>
                </div>
                {error && (
                  <p role="alert" className="text-sm text-danger">
                    {error}
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={busy}>
                  <Plus aria-hidden />
                  {busy ? 'Saving…' : 'Save job description'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
        <Card className={canCreate ? 'lg:col-span-3' : 'lg:col-span-5'}>
          <CardHeader>
            <CardTitle>Saved job descriptions</CardTitle>
          </CardHeader>
          <CardContent>
            <QueryState state={list} rows={4}>
              {(jds) =>
                jds.length === 0 ? (
                  <EmptyState icon={FileText} title="No job descriptions yet" description="Create one to start scheduling interviews." />
                ) : (
                  <Paginated items={jds} noun="job descriptions" footerClassName="mt-3 px-0">
                    {(rows) => (
                  <ul className="space-y-3">
                    {rows.map((j) => (
                      <li key={j.jobDescriptionId} className="rounded-md border border-border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-ink">{j.title}</p>
                            <p className="text-xs text-ink-muted">
                              {j.seniority} · {j.requiredSkills.length} skills · {formatDateTime(j.createdAt)}
                            </p>
                          </div>
                          <Button variant="ghost" size="sm" aria-expanded={open === j.jobDescriptionId} onClick={() => setOpen(open === j.jobDescriptionId ? null : j.jobDescriptionId)}>
                            {open === j.jobDescriptionId ? 'Hide text' : 'Show text'}
                          </Button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {j.requiredSkills.map((s) => (
                            <Badge key={s}>{s}</Badge>
                          ))}
                        </div>
                        {open === j.jobDescriptionId && <p className="mt-3 text-sm whitespace-pre-wrap text-ink-secondary">{j.description}</p>}
                      </li>
                    ))}
                  </ul>
                    )}
                  </Paginated>
                )
              }
            </QueryState>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
