import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { MailPlus, UserPlus } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label, Select } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Paginated } from '@/components/ui/pagination'
import { QueryState } from '@/components/feedback/QueryState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { TeamMember } from '@/api/types'
import { formatDateTime } from '@/utils/format'
import { CandidateEmails, mergeCandidates, parseCandidates, type CandidateEntry } from '@/features/interview-room/CandidateEmails'

type TeamRole = 'admin' | 'recruiter' | 'reviewer'
const ROLES: { value: TeamRole; label: string; what: string }[] = [
  { value: 'recruiter', label: 'Recruiter', what: 'schedules interviews and sends invites' },
  { value: 'reviewer', label: 'Reviewer', what: 'reads reports and decides in the Review Inbox' },
  { value: 'admin', label: 'Admin', what: 'everything, including the team and settings' },
]

/** The company's staff accounts. Admins invite people (they set their own password from the email) and can turn access off. */
export function TeamPage() {
  const { api } = useServices()
  const { me } = useAuth()
  const team = useAsync(() => api.team(), [])
  // One or many people (type, paste, or upload an Excel / CSV sheet); they all get the chosen role.
  const [people, setPeople] = useState<CandidateEntry[]>([])
  const [role, setRole] = useState<TeamRole>('recruiter')
  const [failed, setFailed] = useState<{ email: string; reason: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState<string | null>(null)
  const isAdmin = me?.role === 'admin'

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    const typed = (document.getElementById('tm-emails') as HTMLInputElement | null)?.value ?? ''
    const list = typed.trim() ? mergeCandidates(people, parseCandidates(typed).found) : people
    if (!list.length) {
      setError('Add at least one work email.')
      return
    }
    if (list.some((p) => !p.name.trim())) {
      setError('Every person needs a name.')
      return
    }
    setBusy(true)
    setError(null)
    setFailed([])
    const bad: { email: string; reason: string }[] = []
    let sent = 0
    let devCodes = ''
    for (const p of list) {
      try {
        const r = await api.inviteTeammate({ name: p.name.trim(), email: p.email.trim(), role })
        sent++
        if (r.devCode) devCodes += ` ${r.sentTo}: ${r.devCode}`
      } catch (err) {
        bad.push({ email: p.email, reason: err instanceof ApiError ? err.message : 'Could not send the invite' })
      }
    }
    setBusy(false)
    // Whoever could not be invited stays in the list to fix and retry.
    setPeople(list.filter((p) => bad.some((b) => b.email === p.email)))
    setFailed(bad)
    if (sent) toast.success(sent === 1 ? 'Invite sent' : `${sent} invites sent`, { description: `Each person gets an email to set a password.${devCodes ? ` Dev codes:${devCodes}` : ''}` })
    if (bad.length && !sent) setError(bad[0]!.reason)
    await team.reload()
  }

  const act = async (m: TeamMember, fn: () => Promise<unknown>, done: string) => {
    setWorking(m.userId)
    try {
      await fn()
      toast.success(done)
      await team.reload()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'That did not work')
    } finally {
      setWorking(null)
    }
  }

  return (
    <>
      <PageHeader title="Team" description="Everyone in your company who can sign in. Each person only ever sees your company’s data." breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Team' }]} />
      <div className="grid items-start gap-6 xl:grid-cols-5">
        {isAdmin && (
          <Card className="xl:col-span-2">
            <CardHeader>
              <div>
                <CardTitle>Invite teammates</CardTitle>
                <CardDescription>They get an email with a code to set their own password. The code works for 3 days.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={invite}>
                <div className="space-y-1.5">
                  <Label htmlFor="tm-emails">Work emails</Label>
                  <CandidateEmails value={people} onChange={setPeople} disabled={busy} inputId="tm-emails" people="teammates" templateName="hirenzo-team-template.csv" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tm-role">Role</Label>
                  <Select id="tm-role" value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
                    {ROLES.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label} — {r.what}
                      </option>
                    ))}
                  </Select>
                </div>
                {failed.length > 0 && (
                  <ul role="alert" className="space-y-1 rounded-md border border-danger/30 bg-danger-soft p-3 text-xs text-danger">
                    {failed.map((f) => (
                      <li key={f.email}>
                        <b className="font-semibold">{f.email}</b>: {f.reason}
                      </li>
                    ))}
                  </ul>
                )}
                {error && (
                  <p role="alert" className="text-sm text-danger">
                    {error}
                  </p>
                )}
                <Button type="submit" className="w-full" disabled={busy}>
                  <UserPlus aria-hidden />
                  {busy ? 'Sending…' : people.length > 1 ? `Send ${people.length} invites` : 'Send invite'}
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
        <Card className={isAdmin ? 'xl:col-span-3' : 'xl:col-span-5'}>
          <CardHeader>
            <div>
              <CardTitle>People</CardTitle>
              <CardDescription>Turning access off signs the person out at once.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <QueryState state={team} rows={4}>
              {(list) => (
                <Paginated items={list} noun="people">
                  {(page) => (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Person</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Last sign-in</TableHead>
                          {isAdmin && <TableHead className="text-right">Actions</TableHead>}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {page.map((m) => {
                          const self = m.userId === me?.userId
                          return (
                            <TableRow key={m.userId}>
                              <TableCell>
                                <p className="font-medium text-ink">
                                  {m.displayName} {self && <span className="text-xs text-ink-muted">(you)</span>}
                                </p>
                                <p className="text-xs text-ink-muted">{m.email}</p>
                              </TableCell>
                              <TableCell>
                                {isAdmin && !self ? (
                                  <Select aria-label={`Role for ${m.displayName}`} className="h-8 w-32 text-xs" value={m.role} disabled={working === m.userId} onChange={(e) => void act(m, () => api.updateTeammate(m.userId, { role: e.target.value as TeamRole }), 'Role updated')}>
                                    {ROLES.map((r) => (
                                      <option key={r.value} value={r.value}>
                                        {r.label}
                                      </option>
                                    ))}
                                  </Select>
                                ) : (
                                  <span className="capitalize">{m.role === 'platform_admin' ? 'Product admin' : m.role}</span>
                                )}
                              </TableCell>
                              <TableCell>
                                {m.status === 'disabled' ? <Badge tone="danger">Access off</Badge> : m.invitePending ? <Badge tone="warning">Invite pending</Badge> : <Badge tone="success">Active</Badge>}
                              </TableCell>
                              <TableCell className="text-xs text-ink-muted">{m.lastLoginAt ? formatDateTime(m.lastLoginAt) : '—'}</TableCell>
                              {isAdmin && (
                                <TableCell className="text-right">
                                  {!self && (
                                    <div className="flex justify-end gap-2">
                                      {m.invitePending && m.status === 'active' && (
                                        <Button size="sm" variant="ghost" disabled={working === m.userId} onClick={() => void act(m, () => api.resendTeamInvite(m.userId), 'Invite sent again')}>
                                          <MailPlus aria-hidden />
                                          Resend
                                        </Button>
                                      )}
                                      <Button
                                        size="sm"
                                        variant={m.status === 'active' ? 'secondary' : 'primary'}
                                        disabled={working === m.userId}
                                        onClick={() => void act(m, () => api.updateTeammate(m.userId, { status: m.status === 'active' ? 'disabled' : 'active' }), m.status === 'active' ? 'Access turned off' : 'Access turned on')}
                                      >
                                        {m.status === 'active' ? 'Turn off access' : 'Turn on access'}
                                      </Button>
                                    </div>
                                  )}
                                </TableCell>
                              )}
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  )}
                </Paginated>
              )}
            </QueryState>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
