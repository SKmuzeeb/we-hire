import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { ArrowLeft, LogIn, MailCheck, UserPlus } from 'lucide-react'
import { ApiError } from '@/api/client'
import type { CodeSent } from '@/api/types'
import { Button } from '@/components/ui/button'
import { AuthShowcase } from './AuthShowcase'
import { Input, Label } from '@/components/ui/input'
import { Logo } from '@/components/layout/Logo'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'

type Mode = 'signin' | 'register' | 'verify' | 'forgot' | 'reset'

/** Links in our emails open "/?verify=<email>" or "/?reset=<email>" to land on the right step. */
function initialStep(): { mode: Mode; email: string } {
  const q = new URLSearchParams(window.location.search)
  if (q.get('verify')) return { mode: 'verify', email: q.get('verify')! }
  if (q.get('reset')) return { mode: 'reset', email: q.get('reset')! }
  return { mode: 'signin', email: '' }
}

const PASSWORD_HINT = 'At least 10 characters, with a letter and a digit.'

function Field({ id, label, hint, ...props }: { id: string; label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} name={id} required {...props} />
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  )
}

/**
 * The staff sign-in screen, shown by AppShell when nobody is signed in.
 * Sign in · create a company account · confirm the email with a 6-digit code ·
 * forgot password → reset with a code (invited teammates use the same step to set their first password).
 */
export function LoginPage() {
  const { api } = useServices()
  const { login, acceptSession, error: sessionError } = useAuth()
  const [{ mode, email: startEmail }, setStep] = useState(initialStep)
  const [email, setEmail] = useState(startEmail)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const go = (next: Mode, message: string | null = null) => {
    setStep({ mode: next, email })
    setError(null)
    setInfo(message)
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname)
  }
  const sentMessage = (r: Pick<CodeSent, 'sentTo' | 'devCode'>) => `We emailed a 6-digit code to ${r.sentTo}.${r.devCode ? ` (Local development code: ${r.devCode})` : ''}`

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      if (e instanceof ApiError && e.body.code === 'email_not_verified') {
        go('verify', sentMessage(e.body as unknown as CodeSent))
        return
      }
      setError(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const submit = (fn: (form: FormData) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    void run(() => fn(form))
  }
  const str = (form: FormData, k: string) => String(form.get(k) ?? '')

  let title: string
  let body: ReactNode
  if (mode === 'signin') {
    title = 'Sign in'
    body = (
      <form className="space-y-4" onSubmit={submit((f) => login(email, str(f, 'password')))}>
        <Field id="email" label="Work email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" autoComplete="current-password" />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          <LogIn aria-hidden />
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <div className="text-right text-sm">
          <button type="button" className="text-primary hover:underline" onClick={() => go('forgot')}>
            Forgot password?
          </button>
        </div>
        <div className="flex items-center gap-3 pt-2 text-xs text-ink-muted">
          <span className="h-px flex-1 bg-border" />
          New to We Hire?
          <span className="h-px flex-1 bg-border" />
        </div>
        <Button type="button" variant="secondary" size="lg" className="w-full" onClick={() => go('register')}>
          <UserPlus aria-hidden />
          Create a company account
        </Button>
      </form>
    )
  } else if (mode === 'register') {
    title = 'Create your company account'
    body = (
      <form
        className="space-y-4"
        onSubmit={submit(async (f) => {
          const r = await api.register({ name: str(f, 'name').trim(), email, password: str(f, 'password'), companyName: str(f, 'company').trim() })
          go('verify', sentMessage(r))
        })}
      >
        <Field id="company" label="Company name" autoComplete="organization" maxLength={160} />
        <Field id="name" label="Your name" autoComplete="name" maxLength={120} />
        <Field id="email" label="Work email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          <UserPlus aria-hidden />
          {busy ? 'Creating…' : 'Create account'}
        </Button>
        <p className="text-xs text-ink-muted">You become this company’s admin and can invite recruiters and reviewers from the Team page.</p>
      </form>
    )
  } else if (mode === 'verify') {
    title = 'Confirm your email'
    body = (
      <form className="space-y-4" onSubmit={submit(async (f) => acceptSession((await api.verifyEmail({ email, code: str(f, 'code').trim() })).token))}>
        <Field id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          <MailCheck aria-hidden />
          {busy ? 'Checking…' : 'Confirm and sign in'}
        </Button>
        <button type="button" className="text-sm text-primary hover:underline" disabled={busy || !email} onClick={() => void run(async () => setInfo(sentMessage(await api.resendVerification(email))))}>
          Send a new code
        </button>
      </form>
    )
  } else if (mode === 'forgot') {
    title = 'Reset your password'
    body = (
      <form
        className="space-y-4"
        onSubmit={submit(async () => {
          const r = await api.forgotPassword(email)
          go('reset', `If an account exists for ${email}, we emailed it a 6-digit code.${r.devCode ? ` (Local development code: ${r.devCode})` : ''}`)
        })}
      >
        <Field id="email" label="Work email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Sending…' : 'Email me a code'}
        </Button>
      </form>
    )
  } else {
    title = 'Set a new password'
    body = (
      <form className="space-y-4" onSubmit={submit(async (f) => acceptSession((await api.resetPassword({ email, code: str(f, 'code').trim(), password: str(f, 'password') })).token))}>
        <Field id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code from the email" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} />
        <Field id="password" label="New password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Saving…' : 'Save password and sign in'}
        </Button>
        <button type="button" className="text-sm text-primary hover:underline" disabled={busy || !email} onClick={() => void run(async () => setInfo(sentMessage(await api.forgotPassword(email))))}>
          Send a new code
        </button>
      </form>
    )
  }

  const subtitle: Record<Mode, string> = {
    signin: 'Sign in to your company workspace.',
    register: 'Free to start. You become your company’s admin.',
    verify: 'One last step: prove this email is yours.',
    forgot: 'We’ll email you a 6-digit code.',
    reset: 'Choose a password you don’t use anywhere else.',
  }

  return (
    <div className="flex min-h-dvh bg-canvas">
      <AuthShowcase mode={mode === 'register' ? 'register' : mode === 'signin' ? 'signin' : 'other'} />
      <main className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
        {/* Soft brand glow behind the form */}
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-40 right-0 size-96 rounded-full bg-primary-soft blur-3xl" />
          <div className="absolute -bottom-40 left-10 size-80 rounded-full bg-accent-soft blur-3xl" />
        </div>
        <div key={mode} className="relative w-full max-w-sm" style={{ animation: 'wh-fade-up .45s both' }}>
          <Logo subtitle="AI interviews, human decisions" className="mb-10 lg:hidden" />
          {mode !== 'signin' && (
            <button type="button" className="mb-4 inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink" onClick={() => go('signin')}>
              <ArrowLeft aria-hidden className="size-3.5" />
              Back to sign in
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mt-1.5 mb-7 text-sm text-ink-secondary">{subtitle[mode]}</p>
          {info && (
            <p role="status" className="mb-5 rounded-md border border-primary/15 bg-primary-soft px-3 py-2 text-sm text-primary-ink">
              {info}
            </p>
          )}
          {body}
          {(error || sessionError) && (
            <p role="alert" className="mt-4 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
              {error ?? sessionError}
            </p>
          )}
          <p className="mt-10 text-xs text-ink-muted">Protected by email verification, account lockout and hashed passwords.</p>
        </div>
      </main>
    </div>
  )
}
