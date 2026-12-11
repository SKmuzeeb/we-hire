import { afterEach, describe, expect, it } from 'vitest'
import type { CashfreeCheckout } from '@/api/types'
import { payWithCashfree } from './cashfreeCheckout'

describe('Cashfree checkout', () => {
  afterEach(() => {
    delete window.Cashfree
  })

  it('retries the same payment session through hosted checkout when the site is not approved', async () => {
    const calls: { paymentSessionId: string; redirectTarget: '_modal' | '_self' }[] = []
    const responses = [
      { error: { message: 'http://127.0.0.1:5173 is not enabled or approved. Please whitelist your domain.' } },
      { redirect: true },
    ]
    window.Cashfree = () => ({
      checkout: async (options) => {
        calls.push(options)
        return responses.shift()!
      },
    })

    const checkout: CashfreeCheckout = {
      provider: 'cashfree',
      mode: 'sandbox',
      orderId: 'purchase_123',
      paymentSessionId: 'session_123',
    }

    await expect(payWithCashfree(checkout)).resolves.toBe('redirected')
    expect(calls).toEqual([
      { paymentSessionId: 'session_123', redirectTarget: '_modal' },
      { paymentSessionId: 'session_123', redirectTarget: '_self' },
    ])
  })
})
