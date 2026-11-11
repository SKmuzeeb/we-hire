import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ME, mockBackend, testServices } from '@/test/mockBackend'
import { renderRoute } from '@/test/renderRoute'
import type { SalesCall, SalesProspect } from '@/api/types'

const now = () => new Date().toISOString()

describe('live phone call', () => {
  it('follows a real call from dialling to the feedback without crashing', async () => {
    const errors = vi.spyOn(console, 'error')
    const prospect: SalesProspect = { prospectId: 'prs_1', company: 'Example Logistics', contactName: null, phone: '+919000000001', email: null, brief: 'Logistics firm hiring drivers.', region: 'india', consent: true, doNotCall: false, stage: 'new', lastInterest: null, lastCallAt: null, emails: [], createdAt: now(), updatedAt: now() }
    const base: SalesCall = { callId: 'call_1', prospectId: 'prs_1', mode: 'twilio', status: 'queued', turns: [{ role: 'agent', text: 'Hello, this is Viva, an AI assistant.', at: now() }], feedback: null, durationS: null, error: null, createdAt: now(), endedAt: null }
    let polls = 0
    let placed = false
    const be = mockBackend({
      'GET /me': () => ({ ...ME, userId: 'usr_platform_admin', role: 'platform_admin', tenantId: 'tenant_platform', tenantName: 'HIRENZO (product admin)', displayName: 'Product Admin' }),
      'GET /sales/status': () => ({ callsEnabled: true, publicUrl: true, fromNumber: '+173…034', emailEnabled: true }),
      'GET /sales/prospects': () => ({ prospects: [prospect] }),
      'GET /sales/prospects/:id': () => ({ prospect, calls: placed && polls >= 2 ? [{ ...base, status: 'completed', feedback: { summary: 'They want a trial.', interest: 'hot', theySaid: [], objections: [], improvements: [], nextStep: 'Email them.' } }] : [] }),
      'GET /sales/practice': () => ({ sessions: [] }),
      'POST /sales/prospects/:id/call': () => {
        placed = true
        return { status: 201, body: base }
      },
      'GET /sales/calls/:id': () => {
        polls++
        if (polls === 1) return { ...base, status: 'in_progress', turns: [...base.turns, { role: 'prospect', text: 'Yes, tell me more.', at: now() }] }
        return { ...base, status: 'completed', durationS: 42, turns: [...base.turns, { role: 'prospect', text: 'Yes, tell me more.', at: now() }], feedback: { summary: 'They want a trial.', interest: 'hot', theySaid: ['Yes, tell me more.'], objections: [], improvements: [], nextStep: 'Email them.' } }
      },
    })
    renderRoute('/sales', testServices(be.fetchImpl))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Call now/ }, { timeout: 5000 }))
    expect(await screen.findByText('Yes, tell me more.', {}, { timeout: 5000 })).toBeInTheDocument()
    expect((await screen.findAllByText('They want a trial.', {}, { timeout: 6000 })).length).toBeGreaterThan(0)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(await screen.findByText('Last call')).toBeInTheDocument()
    const effectErrors = errors.mock.calls.map((c) => String(c[0])).filter((m) => /effect|destroy|not a function/i.test(m))
    expect(effectErrors).toEqual([])
  }, 20000)
})
