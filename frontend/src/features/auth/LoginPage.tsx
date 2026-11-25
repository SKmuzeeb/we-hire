import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ApiError } from '@/api/client'
import type { CodeSent } from '@/api/types'
import { Button } from '@/components/ui/button'
import { GoogleButton } from './GoogleButton'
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

function Field({ id, label, hint, aside, ...props }: { id: string; label: string; hint?: string; aside?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <Label htmlFor={id}>{label}</Label>
        {aside}
      </div>
      <Input id={id} name={id} required className="h-11" {...props} />
      {hint && <p className="text-xs text-ink-muted">{hint}</p>}
    </div>
  )
}

/** A quiet text link used for switching between steps. */
function TextLink({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="font-medium text-primary hover:underline disabled:opacity-50" disabled={disabled} onClick={onClick}>
      {children}
    </button>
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
  let footer: ReactNode = (
    <>
      Remembered it? <TextLink onClick={() => go('signin')}>Back to sign in</TextLink>
    </>
  )
  if (mode === 'signin') {
    title = 'Sign in'
    footer = (
      <>
        New to HIRENZO? <TextLink onClick={() => go('register')}>Create a company account</TextLink>
      </>
    )
    body = (
      <form className="space-y-5" onSubmit={submit((f) => login(email, str(f, 'password')))}>
        <Field id="email" label="Work email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          aside={
            <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => go('forgot')}>
              Forgot password?
            </button>
          }
        />
        <Button type="submit" size="lg" className="mt-2 h-11 w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
        <GoogleButton text="signin_with" disabled={busy} onCredential={(credential) => void run(async () => acceptSession((await api.googleSignIn({ credential, mode: 'signin' })).token))} />
      </form>
    )
  } else if (mode === 'register') {
    title = 'Create your account'
    footer = (
      <>
        Already have an account? <TextLink onClick={() => go('signin')}>Sign in</TextLink>
      </>
    )
    body = (
      <form
        className="space-y-5"
        onSubmit={submit(async (f) => {
          const r = await api.register({ name: str(f, 'name').trim(), email, password: str(f, 'password'), companyName: str(f, 'company').trim() })
          go('verify', sentMessage(r))
        })}
      >
        <Field id="company" label="Company name" autoComplete="organization" maxLength={160} />
        <Field id="name" label="Your name" autoComplete="name" maxLength={120} />
        <Field id="email" label="Work email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="mt-2 h-11 w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </Button>
        <GoogleButton
          text="signup_with"
          disabled={busy}
          onCredential={(credential) =>
            void run(async () => {
              // Your name and email come from Google; the company name comes from this form.
              const companyName = (document.getElementById('company') as HTMLInputElement | null)?.value.trim() ?? ''
              if (!companyName) throw new Error('Enter your company name first, then continue with Google.')
              acceptSession((await api.googleSignIn({ credential, mode: 'register', companyName })).token)
            })
          }
        />
      </form>
    )
  } else if (mode === 'verify') {
    title = 'Confirm your email'
    footer = (
      <>
        No email? <TextLink disabled={busy || !email} onClick={() => void run(async () => setInfo(sentMessage(await api.resendVerification(email))))}>Send a new code</TextLink>
      </>
    )
    body = (
      <form className="space-y-5" onSubmit={submit(async (f) => acceptSession((await api.verifyEmail({ email, code: str(f, 'code').trim() })).token))}>
        <Field id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className="h-11 text-center font-mono text-lg tracking-[0.5em]" />
        <Button type="submit" size="lg" className="mt-2 h-11 w-full" disabled={busy}>
          {busy ? 'Checking…' : 'Confirm and sign in'}
        </Button>
      </form>
    )
  } else if (mode === 'forgot') {
    title = 'Reset your password'
    body = (
      <form
        className="space-y-5"
        onSubmit={submit(async () => {
          const r = await api.forgotPassword(email)
          go('reset', `If an account exists for ${email}, we emailed it a 6-digit code.${r.devCode ? ` (Local development code: ${r.devCode})` : ''}`)
        })}
      >
        <Field id="email" label="Work email" type="email" autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" size="lg" className="mt-2 h-11 w-full" disabled={busy}>
          {busy ? 'Sending…' : 'Email me a code'}
        </Button>
      </form>
    )
  } else {
    title = 'Set a new password'
    footer = (
      <>
        No email? <TextLink disabled={busy || !email} onClick={() => void run(async () => setInfo(sentMessage(await api.forgotPassword(email))))}>Send a new code</TextLink>
      </>
    )
    body = (
      <form className="space-y-5" onSubmit={submit(async (f) => acceptSession((await api.resetPassword({ email, code: str(f, 'code').trim(), password: str(f, 'password') })).token))}>
        <Field id="email" label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code from the email" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className="h-11 text-center font-mono text-lg tracking-[0.5em]" />
        <Field id="password" label="New password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="mt-2 h-11 w-full" disabled={busy}>
          {busy ? 'Saving…' : 'Save password and sign in'}
        </Button>
      </form>
    )
  }

  const subtitle: Record<Mode, string> = {
    signin: 'Welcome back. Enter your details to continue.',
    register: 'Free to start. You become your company’s admin.',
    verify: 'Enter the 6-digit code we emailed you.',
    forgot: 'We’ll email you a 6-digit code.',
    reset: 'Choose a password you don’t use anywhere else.',
  }

  return (
    <div className="flex min-h-dvh bg-surface">
      <AuthShowcase mode={mode === 'register' ? 'register' : mode === 'signin' ? 'signin' : 'other'} />
      <main className="flex flex-1 items-center justify-center px-6 py-12 sm:px-10">
        <div key={mode} className="w-full max-w-[400px]" style={{ animation: 'wh-fade-up .45s both' }}>
          <Logo className="mb-12 lg:hidden" />
          {mode !== 'signin' && mode !== 'register' && (
            <button type="button" className="mb-6 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink" onClick={() => go('signin')}>
              <ArrowLeft aria-hidden className="size-4" />
              Back
            </button>
          )}
          <h1 className="text-3xl font-semibold tracking-tight text-ink">{title}</h1>
          <p className="mt-2 mb-10 text-[15px] text-ink-secondary">{subtitle[mode]}</p>
          {info && (
            <p role="status" className="mb-6 rounded-lg bg-primary-soft px-4 py-3 text-sm text-primary-ink">
              {info}
            </p>
          )}
          {body}
          {(error || sessionError) && (
            <p role="alert" className="mt-5 rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger">
              {error ?? sessionError}
            </p>
          )}
          <p className="mt-10 text-center text-sm text-ink-secondary">{footer}</p>
          {/* Links the three Hire Target sites together (also how search engines learn they are one company). */}
          <p className="mt-6 text-center text-xs text-ink-muted">
            HIRENZO by{' '}
            <a href="https://www.hiretarget.in/" className="font-medium text-primary hover:underline">
              Hire Target
            </a>
            {' · '}
            <a href="https://hita.hiretarget.in/" className="hover:underline">
              HITA for candidates
            </a>
          </p>
        </div>
      </main>
    </div>
  )
}
