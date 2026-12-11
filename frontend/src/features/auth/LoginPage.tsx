import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, Building2, Eye, EyeOff, KeyRound, Lock, Mail, UserRound, type LucideIcon } from 'lucide-react'
import { ApiError } from '@/api/client'
import type { CodeSent } from '@/api/types'
import { Button } from '@/components/ui/button'
import { GoogleButton } from './GoogleButton'
import { AuthBrandBar, AuthShowcase } from './AuthShowcase'
import { Input, Label } from '@/components/ui/input'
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

function Field({ id, label, hint, aside, icon: Icon, className, type = 'text', ...props }: { id: string; label: string; hint?: string; aside?: ReactNode; icon?: LucideIcon } & InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false)
  const isPassword = type === 'password'
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <Label htmlFor={id}>{label}</Label>
        {aside}
      </div>
      <div className="relative">
        {Icon && <Icon aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-ink-muted" />}
        <Input id={id} name={id} type={isPassword && show ? 'text' : type} required className={`h-12 text-[15px] ${Icon ? 'pl-11' : ''} ${isPassword ? 'pr-11' : ''} ${className ?? ''}`} {...props} />
        {isPassword && (
          <button type="button" onClick={() => setShow((value) => !value)} className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-focus" aria-label={show ? 'Hide password' : 'Show password'}>
            {show ? <EyeOff aria-hidden className="size-[18px]" /> : <Eye aria-hidden className="size-[18px]" />}
          </button>
        )}
      </div>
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
    title = 'Sign in to HIRENZO'
    footer = (
      <>
        New to HIRENZO? <TextLink onClick={() => go('register')}>Create a company account</TextLink>
      </>
    )
    body = (
      <form className="space-y-5" onSubmit={submit((f) => login(email, str(f, 'password')))}>
        <Field id="email" label="Work email" type="email" icon={Mail} autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field
          id="password"
          label="Password"
          type="password"
          icon={Lock}
          autoComplete="current-password"
          placeholder="Your password"
        />
        <div className="-mt-2 flex justify-end text-sm">
          <TextLink onClick={() => go('forgot')}>Forgot password?</TextLink>
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
          {!busy && <ArrowRight aria-hidden />}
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
        className="space-y-4"
        onSubmit={submit(async (f) => {
          const r = await api.register({ name: str(f, 'name').trim(), email, password: str(f, 'password'), companyName: str(f, 'company').trim() })
          go('verify', sentMessage(r))
        })}
      >
        <Field id="company" label="Company name" icon={Building2} autoComplete="organization" maxLength={160} />
        <Field id="name" label="Your name" icon={UserRound} autoComplete="name" maxLength={120} />
        <Field id="email" label="Work email" type="email" icon={Mail} autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="password" label="Password" type="password" icon={Lock} autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
          {!busy && <ArrowRight aria-hidden />}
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
        <Field id="email" label="Email" type="email" icon={Mail} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className="text-center font-mono text-lg tracking-[0.5em]" />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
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
        <Field id="email" label="Work email" type="email" icon={Mail} autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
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
        <Field id="email" label="Email" type="email" icon={Mail} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field id="code" label="6-digit code from the email" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className="text-center font-mono text-lg tracking-[0.5em]" />
        <Field id="password" label="New password" type="password" icon={KeyRound} autoComplete="new-password" minLength={10} maxLength={128} hint={PASSWORD_HINT} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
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
    <div className="flex min-h-dvh flex-col bg-canvas lg:flex-row">
      <AuthShowcase mode={mode === 'register' ? 'register' : mode === 'signin' ? 'signin' : 'other'} />
      <AuthBrandBar mode={mode === 'register' ? 'register' : mode === 'signin' ? 'signin' : 'other'} />
      <main className="flex flex-1 items-start justify-center bg-[radial-gradient(ellipse_at_top_right,var(--color-light-blue),transparent_60%)] px-4 py-6 sm:px-8 lg:items-center lg:py-10">
        <div key={mode} className="-mt-4 w-full max-w-[480px] rounded-xl border border-border/70 bg-surface p-6 shadow-[var(--shadow-elevated)] sm:p-9 lg:mt-0" style={{ animation: 'wh-fade-up .4s both' }}>
          {mode !== 'signin' && mode !== 'register' && (
            <button type="button" className="mb-6 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink" onClick={() => go('signin')}>
              <ArrowLeft aria-hidden className="size-4" />
              Back
            </button>
          )}
          <h1 className="text-[28px] leading-tight font-bold tracking-tight text-ink sm:text-[34px]">
            {title.endsWith('HIRENZO') ? (
              <>
                {title.slice(0, -7)}
                <span className="text-primary">HIRENZO</span>
              </>
            ) : title}
          </h1>
          <p className="mt-2 mb-7 text-[15px] text-ink-secondary">{subtitle[mode]}</p>
          {info && (
            <p role="status" className="mb-6 rounded-md border border-info/15 bg-info-soft px-4 py-3 text-sm text-info">
              {info}
            </p>
          )}
          {body}
          {(error || sessionError) && (
            <p role="alert" className="mt-4 flex items-start gap-1.5 text-[13px] leading-snug font-medium text-danger" data-testid="form-error">
              <AlertCircle aria-hidden className="mt-px size-3.5 shrink-0" />
              {error ?? sessionError}
            </p>
          )}
          <p className="mt-6 text-center text-[15px] text-ink-secondary">{footer}</p>
          {/* Links the three Hire Target sites together (also how search engines learn they are one company). */}
          <footer className="mt-7 space-y-2.5 border-t border-divider pt-5 text-xs text-ink-secondary">
            <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            HIRENZO by{' '}
            <a href="https://www.hiretarget.in/" className="font-medium text-primary hover:underline">
              Hire Target
            </a>
            {' · '}
            <a href="https://hita.hiretarget.in/" className="hover:underline">
              HITA for candidates
            </a>
            {' · '}
            <a href="https://www.linkedin.com/company/145476088/" className="hover:underline" target="_blank" rel="noopener noreferrer">
              Hire Target on LinkedIn
            </a>
            </p>
          </footer>
        </div>
      </main>
    </div>
  )
}
