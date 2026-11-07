import type { CashfreeCheckout } from '@/api/types'

interface CashfreeResult {
  error?: { message?: string }
  redirect?: boolean
  paymentDetails?: { paymentMessage?: string }
}
interface CashfreeInstance {
  checkout(options: { paymentSessionId: string; redirectTarget: '_modal' | '_self' }): Promise<CashfreeResult>
}
declare global {
  interface Window {
    Cashfree?: (options: { mode: 'sandbox' | 'production' }) => CashfreeInstance
  }
}

const SCRIPT = 'https://sdk.cashfree.com/js/v3/cashfree.js'
let loading: Promise<void> | null = null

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

/**
 * Open the Cashfree checkout popup (UPI QR, UPI apps, cards, net banking).
 * Resolves 'completed' when Cashfree reports the payment finished, 'closed' when the buyer closed
 * the popup or it failed. The server decides whether it was really paid either way.
 */
export async function payWithCashfree(checkout: CashfreeCheckout): Promise<'completed' | 'closed'> {
  await loadScript()
  const result = await window.Cashfree!({ mode: checkout.mode }).checkout({ paymentSessionId: checkout.paymentSessionId, redirectTarget: '_modal' })
  return result.paymentDetails ? 'completed' : 'closed'
}
