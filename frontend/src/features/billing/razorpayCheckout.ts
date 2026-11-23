import type { RazorpayCheckout } from '@/api/types'

/** The fields Razorpay Checkout returns to the success handler. */
export interface RazorpaySuccess {
  razorpay_payment_id: string
  razorpay_order_id: string
  razorpay_signature: string
}

interface RazorpayInstance {
  open(): void
  on(event: 'payment.failed', cb: (r: { error?: { description?: string } }) => void): void
}
declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance
  }
}

const SCRIPT = 'https://checkout.razorpay.com/v1/checkout.js'
let loading: Promise<void> | null = null

/** Load Razorpay's official checkout script once (allowed by the site's Content-Security-Policy). */
function loadScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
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
 * Open Razorpay Checkout (UPI QR, UPI apps, cards, net banking, wallets).
 * Resolves with the signed result on success, null when the buyer closes the window.
 */
export async function payWithRazorpay(checkout: RazorpayCheckout, opts: { description: string; prefill: { name?: string; email?: string } }): Promise<RazorpaySuccess | null> {
  await loadScript()
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay!({
      key: checkout.keyId,
      order_id: checkout.orderId,
      amount: checkout.amountPaise,
      currency: checkout.currency,
      name: checkout.name,
      description: opts.description,
      prefill: opts.prefill,
      theme: { color: '#1455c0' },
      handler: (r: RazorpaySuccess) => resolve(r),
      modal: { ondismiss: () => resolve(null), confirm_close: true },
    })
    rzp.on('payment.failed', (r) => reject(new Error(r.error?.description ?? 'The payment failed. No money was taken; you can try again.')))
    rzp.open()
  })
}
