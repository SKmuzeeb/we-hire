import type { CashfreeCheckout } from '@/api/types'

interface CashfreeResult {
  error?: { message?: string; code?: string; type?: string }
  redirect?: boolean
  paymentDetails?: { paymentMessage?: string }
}
interface CashfreeInstance {
  checkout(options: { paymentSessionId: string; redirectTarget: '_modal' | '_self' }): Promise<CashfreeResult>
}
type CashfreeFactory = (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance
declare global {
  interface Window {
    Cashfree?: CashfreeFactory
  }
}

const SCRIPT = 'https://sdk.cashfree.com/js/v3/cashfree.js'
let loading: Promise<void> | null = null
const instances: Partial<Record<'sandbox' | 'production', CashfreeInstance>> = {}

/** Load Cashfree's official checkout script once (allowed by the site's Content-Security-Policy). */
function loadScript(): Promise<void> {
  if (window.Cashfree) return Promise.resolve()
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = SCRIPT
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      loading = null
      reject(new Error('Could not load the payment window. Check your connection and try again.'))
    }
    document.head.appendChild(s)
  })
  return loading
}

function getCashfree(mode: 'sandbox' | 'production'): CashfreeInstance {
  const cached = instances[mode]
  if (cached) return cached
  const factory = window.Cashfree
  if (!factory) throw new Error('Cashfree checkout could not be initialized. Refresh the page and try again.')
  const instance = factory({ mode })
  instances[mode] = instance
  return instance
}

const isDomainNotApproved = (result: CashfreeResult) =>
  result.error?.type === 'feature_not_enabled' ||
  /not enabled or approved|domain_name_not_approved|domain/i.test(`${result.error?.code ?? ''} ${result.error?.message ?? ''}`)

const checkoutError = (result: CashfreeResult) =>
  new Error(result.error?.message || 'Cashfree could not open checkout. Please try again.')

/**
 * Open Cashfree's modal, falling back to its hosted checkout if this domain is not approved.
 * Resolves 'completed' when Cashfree reports success, 'closed' when the buyer closes checkout,
 * or 'redirected' when Cashfree takes over the current tab.
 */
export type CashfreeOutcome = 'completed' | 'closed' | 'redirected'

export async function payWithCashfree(checkout: CashfreeCheckout): Promise<CashfreeOutcome> {
  await loadScript()
  const cashfree = getCashfree(checkout.mode)
  const result = await cashfree.checkout({ paymentSessionId: checkout.paymentSessionId, redirectTarget: '_modal' }).catch((error: unknown): CashfreeResult => ({
    error: { message: error instanceof Error ? error.message : 'Cashfree could not open checkout. Please try again.' },
  }))

  if (result.error && isDomainNotApproved(result)) {
    const fallback = await cashfree.checkout({ paymentSessionId: checkout.paymentSessionId, redirectTarget: '_self' }).catch((error: unknown): CashfreeResult => ({
      error: { message: error instanceof Error ? error.message : 'Cashfree could not open its hosted checkout. Please try again.' },
    }))
    if (fallback.error) throw checkoutError(fallback)
    if (fallback.redirect) return 'redirected'
    return fallback.paymentDetails ? 'completed' : 'closed'
  }

  if (result.error) throw checkoutError(result)
  if (result.redirect) return 'redirected'
  return result.paymentDetails ? 'completed' : 'closed'
}
