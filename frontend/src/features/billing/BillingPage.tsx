import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { CheckCircle2, Clock3, Gift, Mail, QrCode, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { QueryState } from '@/components/feedback/QueryState'
import { useAuth } from '@/app/providers/AuthContext'
import { useServices } from '@/app/providers/ServicesContext'
import { useAsync } from '@/hooks/useAsync'
import { ApiError } from '@/api/client'
import type { Billing, Plan, PlanId, Purchase } from '@/api/types'
import { env } from '@/config/env'
import { formatDateTime } from '@/utils/format'
import { cn } from '@/utils/cn'
import { payWithCashfree } from './cashfreeCheckout'
import { payWithRazorpay } from './razorpayCheckout'

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`
const PLAN_NOTE: Record<PlanId, string> = {
  basic: 'Try it with one candidate',
  growth: 'For a hiring round',
  scale: 'For teams hiring all year',
  custom: 'Your plan, set up for your company',
}

/** The product walkthrough, so a new company sees what HIRENZO does before paying. */
export function DemoVideo({ className }: { className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border border-border bg-black shadow-card', className)}>
      <div className="relative aspect-video">
        <iframe src={env.demoVideoUrl} title="HIRENZO product walkthrough" className="absolute inset-0 size-full" allow="fullscreen; picture-in-picture" allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    </div>
  )
}

/**
 * Plans & billing. Companies buy interview credits in packs and pay by scanning a UPI QR
 * (amount and reference prefilled). After paying they enter the 12-digit UPI transaction
 * number; the product admin checks it against the bank statement and the credits appear.
 * New companies land here once after their first sign-in (?welcome=1) with the demo video.
 */
export function BillingPage() {
  const { api } = useServices()
  const { me, refresh } = useAuth()
  const [params, setParams] = useSearchParams()
  const welcome = params.get('welcome') === '1'
  const billing = useAsync(() => api.billing(), [], { pollMs: 30_000 })
  const lastCredits = useRef<number | null>(null)
  const [active, setActive] = useState<Purchase | null>(null)
  const [starting, setStarting] = useState<PlanId | null>(null)
  const [confirming, setConfirming] = useState(false)
  const isAdmin = me?.role === 'admin'

  useEffect(() => {
    const credits = billing.data?.credits
    if (credits === undefined) return
    if (lastCredits.current !== null && lastCredits.current !== credits) void refresh()
    lastCredits.current = credits
  }, [billing.data?.credits, refresh])

  // Re-open an unpaid manual-QR purchase after a reload, so the QR is still there (only while that is the way to pay).
  useEffect(() => {
    if (!active && billing.data?.paymentMode === 'upi_manual') setActive(billing.data.purchases.find((p) => p.status === 'awaiting_payment' && p.method === 'upi_manual') ?? null)
  }, [billing.data, active])

  // Back from a Cashfree bank/UPI page (/billing?cf_order=<purchase id>): confirm that order.
  const returnedOrder = params.get('cf_order')
  useEffect(() => {
    if (!returnedOrder) return
    setParams((p) => {
      p.delete('cf_order')
      return p
    })
    setConfirming(true)
    void waitForPayment(returnedOrder, () => api.confirmCashfree(returnedOrder), true).finally(() => setConfirming(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnedOrder])

  // The payer's mobile number is asked before every payment (Cashfree needs a real one). Remembered on this device.
  const [askPhoneFor, setAskPhoneFor] = useState<Plan | null>(null)
  const [phone, setPhone] = useState(() => localStorage.getItem('hirenzo.payPhone') ?? '')
  const phoneOk = /^[6-9]\d{9}$/.test(phone)
  const choose = (plan: Plan) => setAskPhoneFor(plan)
  const startWithPhone = (e: FormEvent) => {
    e.preventDefault()
    if (!askPhoneFor || !phoneOk) return
    localStorage.setItem('hirenzo.payPhone', phone)
    const plan = askPhoneFor
    setAskPhoneFor(null)
    void startPurchase(plan)
  }
  const startPurchase = async (plan: Plan) => {
    setStarting(plan.planId)
    try {
      const started = await api.startPurchase(plan.planId, phone)
      if (started.checkout) {
        await payOnline(plan, started.purchaseId, started.checkout)
        return
      }
      setActive(started)
      document.getElementById('checkout')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not start the payment')
    } finally {
      setStarting(null)
    }
  }

  /**
   * Ask the server to confirm a gateway payment. If it can't yet (slow bank, lost connection), the
   * webhook settles it: watch the purchase for up to 2 minutes.
   */
  const waitForPayment = async (purchaseId: string, confirm: () => Promise<unknown>, expectPaid: boolean) => {
    const done = (n?: number) => toast.success('Payment received', { description: n ? `${n} interview credits added.` : 'Your interview credits were added.' })
    try {
      const r = (await confirm()) as { interviews?: number }
      done(r.interviews)
    } catch (err) {
      // Closed the popup without paying: nothing to wait for.
      if (!expectPaid && err instanceof ApiError && err.status === 402) {
        toast('Payment not completed', { description: 'No money was taken. You can try again any time.' })
        return
      }
      const until = Date.now() + 120_000
      let settled: Purchase | undefined
      while (!settled && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 5000))
        settled = (await api.billing().catch(() => null))?.purchases.find((x) => x.purchaseId === purchaseId && x.status === 'approved')
        if (!settled) settled = (await confirm().catch(() => null)) as Purchase | undefined
      }
      if (settled) done(settled.interviews)
      else toast.error('We could not confirm the payment yet', { description: 'If money was taken, the credits are added automatically as soon as the payment service confirms it. Otherwise it is refunded to you.' })
    } finally {
      await Promise.all([billing.reload(), refresh()])
    }
  }

  /** Gateway window (Cashfree or Razorpay) → verify on the server → credits. */
  const payOnline = async (plan: Plan, purchaseId: string, checkout: NonNullable<Awaited<ReturnType<typeof api.startPurchase>>['checkout']>) => {
    if (checkout.provider === 'cashfree') {
      const outcome = await payWithCashfree(checkout)
      if (outcome === 'redirected') return
      setConfirming(true)
      await waitForPayment(purchaseId, () => api.confirmCashfree(purchaseId), outcome === 'completed').finally(() => setConfirming(false))
      return
    }
    const paid = await payWithRazorpay(checkout, { description: `${plan.name}: ${plan.interviews} ${plan.interviews === 1 ? 'interview' : 'interviews'}`, prefill: { name: me?.displayName, email: me?.email } })
    if (!paid) return
    setConfirming(true)
    await waitForPayment(purchaseId, () => api.confirmRazorpay(purchaseId, paid), true).finally(() => setConfirming(false))
  }

  const onSubmitted = async () => {
    setActive(null)
    await Promise.all([billing.reload(), refresh()])
  }

  return (
    <>
      {welcome ? (
        <div className="relative mb-8 overflow-hidden rounded-2xl bg-[#0b0d2a] px-6 py-8 text-white sm:px-10">
          <div aria-hidden className="pointer-events-none absolute -top-24 -right-16 size-80 rounded-full bg-primary/50 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-24 left-10 size-72 rounded-full bg-accent/40 blur-3xl" />
          <div className="relative grid items-center gap-8">
            <div>
              <Badge tone="primary" className="border-white/20 bg-white/10 text-blue-100">
                <Sparkles aria-hidden className="size-3.5" /> Welcome
              </Badge>
              <h1 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Welcome to HIRENZO{me?.tenantName ? `, ${me.tenantName}` : ''}.</h1>
              <p className="mt-3 max-w-md text-blue-100/80">Watch the 2-minute walkthrough to see how an AI interview runs, then pick a plan to schedule your first candidate.</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button size="lg" onClick={() => document.getElementById('plans')?.scrollIntoView({ behavior: 'smooth' })}>
                  See plans
                </Button>
                <Button size="lg" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" asChild>
                  <Link to="/" onClick={() => setParams({})}>
                    Explore first
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <PageHeader title="Plans & billing" description="Buy interview credits. One credit schedules one interview." breadcrumbs={[{ label: 'Overview', to: '/' }, { label: 'Plans & billing' }]} />
      )}

      <QueryState state={billing} rows={6}>
        {(b) => (
          <div className="space-y-8">
            <section id="plans" className="scroll-mt-6 space-y-4">
              {confirming && (
                <p role="status" className="flex items-center gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary-ink">
                  <Clock3 aria-hidden className="size-4 animate-spin" /> Confirming your payment… this can take up to 2 minutes.
                </p>
              )}
              <div className="grid items-stretch gap-6 md:grid-cols-2">
                <Card className="h-full">
                  <CardHeader>
                    <div>
                      <CardTitle>Interview credits</CardTitle>
                      <CardDescription>{b.creditsRequired ? 'Each scheduled interview uses one credit.' : 'Credits are not required on this deployment.'}</CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-5xl font-semibold tracking-tight text-ink tabular-nums">{b.credits}</p>
                    <p className="mt-1 text-sm text-ink-muted">{b.credits === 1 ? 'interview left' : 'interviews left'}</p>
                    {(b.grants?.length ?? 0) > 0 && (
                      <ul className="mt-4 space-y-1.5" aria-label="Free credits from HIRENZO">
                        {b.grants.map((g) => (
                          <li key={g.createdAt} className="flex items-center gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm text-primary-ink">
                            <Gift aria-hidden className="size-4 shrink-0" />
                            <span>
                              <b>{g.credits} free {g.credits === 1 ? 'credit' : 'credits'}</b> from HIRENZO · {g.note}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {b.purchases.some((p) => p.status === 'submitted') && (
                      <p className="mt-4 flex items-center gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
                        <Clock3 aria-hidden className="size-4" /> A payment is being verified. Credits appear once it is confirmed.
                      </p>
                    )}
                  </CardContent>
                </Card>
                {b.plans.length > 0 ? (
                  b.plans.map((plan) => (
                    <PlanCard key={plan.planId} plan={plan} featured disabled={!isAdmin || !b.paymentsEnabled || starting !== null || confirming} busy={starting === plan.planId} onChoose={() => void choose(plan)} />
                  ))
                ) : (
                  <Card className="h-full">
                    <CardHeader>
                      <div>
                        <CardTitle className="flex items-center gap-2">
                          <Mail aria-hidden className="size-4 text-primary" /> Custom plan
                        </CardTitle>
                        <CardDescription>A plan made for your company: the interviews you need, at one price.</CardDescription>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-4 text-sm text-ink-secondary">
                      <p>
                        {b.credits > 0 ? 'Need more interviews?' : 'You have no interview credits yet.'} Email us with how many interviews you need. We'll set up your plan, and it will appear here to pay.
                      </p>
                      <Button asChild>
                        <a href="mailto:contact@hiretarget.in?subject=HIRENZO%20plan%20request">Email contact@hiretarget.in</a>
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </div>
              <p className="text-sm text-ink-secondary">{b.paymentMode === 'razorpay' || b.paymentMode === 'cashfree' ? 'Pay by UPI (scan the QR), card or net banking. Credits are added the moment the payment goes through and never expire.' : 'Pay once by UPI. Credits never expire.'}</p>
              {!isAdmin && <p className="text-sm text-ink-muted">Only a company admin can buy a plan.</p>}
              {!b.paymentsEnabled && <p className="text-sm text-ink-muted">Payments are not set up on this deployment yet.</p>}
            </section>

            <Dialog open={askPhoneFor !== null} onOpenChange={(o) => !o && setAskPhoneFor(null)}>
              <DialogContent>
                <form onSubmit={startWithPhone}>
                  <DialogHeader>
                    <DialogTitle>Your mobile number</DialogTitle>
                    <DialogDescription>Needed by our payment partner to confirm the payment. Use the number you pay from.</DialogDescription>
                  </DialogHeader>
                  <div className="mt-4 space-y-1.5">
                    <Label htmlFor="pay-phone">Mobile number</Label>
                    <div className="flex items-center gap-2">
                      <span className="flex h-10 items-center rounded-xl border border-border bg-surface-muted px-3 text-sm text-ink-secondary">+91</span>
                      <Input id="pay-phone" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={10} placeholder="10-digit mobile number" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} aria-invalid={phone.length === 10 && !phoneOk} required autoFocus />
                    </div>
                    {phone.length === 10 && !phoneOk && <p className="text-xs text-danger">Enter a valid Indian mobile number (starts with 6, 7, 8 or 9).</p>}
                  </div>
                  <DialogFooter className="mt-6">
                    <Button type="button" variant="ghost" onClick={() => setAskPhoneFor(null)}>Cancel</Button>
                    <Button type="submit" disabled={!phoneOk}>Continue to pay {askPhoneFor ? inr(askPhoneFor.amount) : ''}</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>

            {active && <Checkout key={active.purchaseId} purchase={active} plan={b.plans.find((p) => p.planId === active.planId)} onSubmitted={onSubmitted} />}

            <History billing={b} onRetry={isAdmin ? (p) => setActive(p) : undefined} />
          </div>
        )}
      </QueryState>
    </>
  )
}

function PlanCard({ plan, featured, disabled, busy, onChoose }: { plan: Plan; featured: boolean; disabled: boolean; busy: boolean; onChoose: () => void }) {
  return (
    <div className={cn('relative flex flex-col rounded-2xl border bg-surface p-6 shadow-card', featured ? 'border-primary ring-1 ring-primary' : 'border-border')}>
      {featured && <span className="absolute -top-3 left-6 rounded-full bg-primary px-3 py-0.5 text-xs font-medium text-white">Best value</span>}
      <p className="text-sm font-medium text-ink-secondary">{plan.name}</p>
      <p className="mt-3 flex items-baseline gap-1.5">
        <span className="text-4xl font-semibold tracking-tight text-ink">{inr(plan.amount)}</span>
      </p>
      <p className="mt-1 text-sm text-ink-muted">
        {plan.interviews} {plan.interviews === 1 ? 'interview' : 'interviews'} · {inr(plan.perInterview)} each
      </p>
      <p className="mt-4 text-sm text-ink-secondary">{PLAN_NOTE[plan.planId]}</p>
      <ul className="mt-4 space-y-2 text-sm text-ink-secondary">
        {['AI questions from your job description', 'Voice or 3D avatar interview', 'Scored report with quoted proof'].map((f) => (
          <li key={f} className="flex items-start gap-2">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            {f}
          </li>
        ))}
        {plan.features?.includeCodingRound && (
          <li className="flex items-start gap-2">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            Coding round {plan.features.codingQuestionLimit ? `· up to ${plan.features.codingQuestionLimit} problem${plan.features.codingQuestionLimit === 1 ? '' : 's'}` : '(up to 3 problems)'}
          </li>
        )}
        {plan.features?.includeResumeAts && (
          <li className="flex items-start gap-2">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            Resume ATS screening
          </li>
        )}
        {plan.features && (
          <li className="flex items-start gap-2">
            <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
            {plan.features.questionLimit ? `Up to ${plan.features.questionLimit} interview questions` : 'Up to 30 interview questions'}
          </li>
        )}
      </ul>
      <Button className="mt-6 w-full" size="lg" variant={featured ? 'primary' : 'secondary'} disabled={disabled} onClick={onChoose}>
        {busy ? 'Preparing…' : `Buy ${plan.name}`}
      </Button>
    </div>
  )
}

/** The scan-and-pay step: QR only (no account details shown), then the UPI transaction number. */
function Checkout({ purchase, plan, onSubmitted }: { purchase: Purchase; plan: Plan | undefined; onSubmitted: () => Promise<void> }) {
  const { api } = useServices()
  const [qr, setQr] = useState<string | null>(null)
  const [utr, setUtr] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!purchase.upiLink) return
    void QRCode.toDataURL(purchase.upiLink, { width: 560, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0f172a', light: '#ffffff' } }).then(setQr)
  }, [purchase.upiLink])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.submitPayment(purchase.purchaseId, utr.trim())
      toast.success('Payment submitted', { description: 'We will confirm it shortly and add your credits.' })
      await onSubmitted()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit the payment')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card id="checkout" className="scroll-mt-6">
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <QrCode aria-hidden className="size-4 text-primary" /> Pay {inr(purchase.amount)} for {plan?.name ?? purchase.planId}
          </CardTitle>
          <CardDescription>
            {purchase.interviews} {purchase.interviews === 1 ? 'interview' : 'interviews'} · reference {purchase.reference}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <div className={cn('grid items-start gap-8', purchase.upiLink && 'md:grid-cols-2')}>
          {purchase.upiLink && (
          <div className="flex flex-col items-center">
            <div className="rounded-2xl border border-border bg-white p-4 shadow-card">
              {qr ? <img src={qr} alt={`UPI QR code to pay ${inr(purchase.amount)}`} className="size-60" /> : <div className="size-60 animate-pulse rounded-lg bg-surface-muted" />}
            </div>
            <p className="mt-3 text-center text-sm text-ink-secondary">Scan with any UPI app: Google Pay, PhonePe, Paytm or BHIM.</p>
            <p className="text-center text-xs text-ink-muted">The amount and reference are filled in for you.</p>
          </div>
          )}
          <form className="space-y-4" onSubmit={submit}>
            <ol className="space-y-2 text-sm text-ink-secondary">
              <li>
                <span className="font-medium text-ink">1.</span> Scan the QR and pay <b className="text-ink">{inr(purchase.amount)}</b>.
              </li>
              <li>
                <span className="font-medium text-ink">2.</span> Copy the 12-digit UPI transaction number (UTR) from your payment app.
              </li>
              <li>
                <span className="font-medium text-ink">3.</span> Paste it below. Your credits appear once we confirm the payment.
              </li>
            </ol>
            <div className="space-y-1.5">
              <Label htmlFor="utr">UPI transaction number</Label>
              <Input id="utr" inputMode="numeric" autoComplete="off" placeholder="e.g. 412345678901" pattern="\d{12}" maxLength={12} required value={utr} onChange={(e) => setUtr(e.target.value.replace(/\D/g, ''))} className="h-11 font-mono tracking-widest" />
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" disabled={busy || utr.length !== 12}>
              {busy ? 'Submitting…' : 'I have paid, submit'}
            </Button>
            <p className="flex items-start gap-2 text-xs text-ink-muted">
              <ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              Each transaction number can be used once. Payments are matched by amount and the reference in the note.
            </p>
          </form>
        </div>
      </CardContent>
    </Card>
  )
}

const STATUS: Record<Purchase['status'], { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger'; icon: typeof Clock3 }> = {
  awaiting_payment: { label: 'Awaiting payment', tone: 'neutral', icon: Clock3 },
  submitted: { label: 'Verifying', tone: 'warning', icon: Clock3 },
  approved: { label: 'Credits added', tone: 'success', icon: CheckCircle2 },
  rejected: { label: 'Not found', tone: 'danger', icon: XCircle },
}

function History({ billing, onRetry }: { billing: Billing; onRetry?: (p: Purchase) => void }) {
  const rows = billing.purchases.filter((p) => p.status !== 'awaiting_payment')
  if (!rows.length) return null
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Payments</CardTitle>
          <CardDescription>A payment we could not find can be submitted again with the correct transaction number.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Plan</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Submitted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => {
              const s = STATUS[p.status]
              return (
                <TableRow key={p.purchaseId}>
                  <TableCell className="capitalize">
                    {p.planId} · {p.interviews}
                  </TableCell>
                  <TableCell className="tabular-nums">{inr(p.amount)}</TableCell>
                  <TableCell className="font-mono text-xs">{p.reference}</TableCell>
                  <TableCell>
                    <Badge tone={s.tone}>
                      <s.icon aria-hidden className="size-3.5" />
                      {s.label}
                    </Badge>
                    {p.rejectReason && <p className="mt-1 text-xs text-ink-muted">{p.rejectReason}</p>}
                    {p.status === 'rejected' && onRetry && (
                      <Button size="sm" variant="link" className="mt-1 text-xs" onClick={() => onRetry(p)}>
                        Submit the correct number
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-ink-muted">{p.submittedAt ? formatDateTime(p.submittedAt) : '—'}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
