import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { ME, mockBackend, testServices } from '@/test/mockBackend'
import { renderRoute } from '@/test/renderRoute'
import type { PitchSession, SalesCall, SalesProspect } from '@/api/types'

const PLATFORM_ME = { ...ME, userId: 'usr_platform_admin', role: 'platform_admin', tenantId: 'tenant_platform', tenantName: 'HIRENZO (product admin)', displayName: 'Product Admin' }
const now = () => new Date().toISOString()

describe('B2B sales room', () => {
  it('adds a company, rehearses the AI call, reads the feedback, and emails a proposal', async () => {
    const prospects: SalesProspect[] = []
    let call: SalesCall | null = null
    const sent: unknown[] = []
    const be = mockBackend({
      'GET /me': () => PLATFORM_ME,
      'GET /sales/status': () => ({ callsEnabled: false, publicUrl: true, fromNumber: null, emailEnabled: true }),
      'GET /sales/prospects': () => ({ prospects }),
      'POST /sales/prospects': ({ body }) => {
        const b = body as SalesProspect
        const p: SalesProspect = { ...b, prospectId: 'prs_1', phone: '+919876543210', doNotCall: false, stage: 'new', lastInterest: null, lastCallAt: null, emails: [], createdAt: now(), updatedAt: now() }
        prospects.push(p)
        return { status: 201, body: p }
      },
      'GET /sales/prospects/:id': () => ({ prospect: prospects[0], calls: call ? [call] : [] }),
      'POST /sales/prospects/:id/rehearse': () => {
        call = { callId: 'call_1', prospectId: 'prs_1', mode: 'rehearsal', status: 'in_progress', turns: [{ role: 'agent', text: 'Hello, this is Viva, an AI assistant calling from HIRENZO.', at: now() }], feedback: null, durationS: null, error: null, createdAt: now(), endedAt: null }
        return { status: 201, body: call }
      },
      'POST /sales/calls/:id/reply': ({ body }) => {
        call = {
          ...call!,
          status: 'completed',
          turns: [...call!.turns, { role: 'prospect', text: (body as { text: string }).text, at: now() }, { role: 'agent', text: 'Thank you! I will email you a proposal today.', at: now() }],
          feedback: { summary: 'They want a trial.', interest: 'hot', theySaid: ['We screen 200 people a month'], objections: ['Price'], improvements: ['Quote the Growth plan earlier'], nextStep: 'Email the proposal.' },
          durationS: 65,
        }
        prospects[0] = { ...prospects[0]!, stage: 'interested', lastInterest: 'hot' }
        return call
      },
      // The mock treats a top-level "body" as the response wrapper, so wrap the draft explicitly.
      'POST /sales/prospects/:id/proposal/draft': () => ({ status: 200, body: { subject: 'AI interviews for Example Logistics', body: 'Hello Asha,\n\nHIRENZO runs your first-round interviews. Plans: Growth ₹1000 for 30 interviews.\n\nThe HIRENZO team' } }),
      'POST /sales/prospects/:id/proposal/send': ({ body }) => {
        sent.push(body)
        prospects[0] = { ...prospects[0]!, stage: 'proposal_sent', emails: [{ subject: 'AI interviews for Example Logistics', to: 'hr@logistics.example.test', sentAt: now() }] }
        return { prospect: prospects[0], calls: [call] }
      },
      'GET /sales/practice': () => ({ sessions: [] }),
    })
    renderRoute('/sales', testServices(be.fetchImpl))
    expect(await screen.findByRole('heading', { level: 1, name: 'B2B Sales Room' })).toBeInTheDocument()
    expect(await screen.findByText('Real phone calls are not switched on yet')).toBeInTheDocument()

    const user = userEvent.setup()
    await user.click(screen.getAllByRole('button', { name: /Add company/ })[0]!)
    await user.type(screen.getByLabelText('Company'), 'Example Logistics')
    await user.type(screen.getByLabelText('Mobile number'), '98765 43210')
    await user.type(screen.getByLabelText('Email (optional)'), 'hr@logistics.example.test')
    await user.type(screen.getByLabelText('How to start the call'), 'Logistics firm hiring 40 drivers a month; ask how they screen today.')
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Add company' }))

    // Real calls are off: Call now is disabled with the reason; Rehearse works.
    expect(await screen.findByRole('button', { name: /Call now/ })).toBeDisabled()
    expect(screen.getByText('Add Twilio keys to switch on real calls.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Rehearse/ }))
    expect(await screen.findByText(/AI assistant calling from HIRENZO/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Your reply as the company'), 'Yes, send me the details')
    await user.click(screen.getByRole('button', { name: /Send/ }))
    expect(await screen.findByText('They want a trial.')).toBeInTheDocument()
    expect(screen.getByText('• We screen 200 people a month')).toBeInTheDocument()
    expect(screen.getByText('• Quote the Growth plan earlier')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Email proposal/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByDisplayValue('AI interviews for Example Logistics')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: /Send proposal/ }))
    expect(await screen.findByText('Proposal sent to hr@logistics.example.test')).toBeInTheDocument()
    expect(sent[0]).toMatchObject({ to: 'hr@logistics.example.test', subject: 'AI interviews for Example Logistics' })
  })

  it('global business discussions: pitches to an AI buyer and shows the score', async () => {
    let session: PitchSession | null = null
    const be = mockBackend({
      'GET /me': () => PLATFORM_ME,
      'GET /sales/status': () => ({ callsEnabled: true, publicUrl: true, fromNumber: '+150…006', emailEnabled: true }),
      'GET /sales/prospects': () => ({ prospects: [] }),
      'GET /sales/practice': () => ({ sessions: session ? [session] : [] }),
      'POST /sales/practice': ({ body }) => {
        const b = body as { title: string; scenario: string }
        session = { sessionId: 'pitch_1', ...b, turns: [{ role: 'buyer', text: 'I run HR at a bank in Dubai. You have five minutes.', at: now() }], ended: false, score: null, createdAt: now(), updatedAt: now() }
        return { status: 201, body: session }
      },
      'POST /sales/practice/:id/reply': ({ body }) => {
        session = { ...session!, turns: [...session!.turns, { role: 'me', text: (body as { text: string }).text, at: now() }, { role: 'buyer', text: 'What about data privacy?', at: now() }] }
        return session
      },
      'POST /sales/practice/:id/score': () => {
        session = { ...session!, ended: true, score: { score: 72, verdict: 'interested', summary: 'Good discovery, weak close.', strengths: ['Asked about volume'], improvements: ['Ask for a trial'], betterLines: ['Instead of "thanks", say "Shall I set up 3 free interviews?"'] } }
        return session
      },
    })
    renderRoute('/sales', testServices(be.fetchImpl))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: /Global business discussions/ }))
    await user.click(await screen.findByRole('button', { name: 'Dubai bank' }))
    await user.click(screen.getByRole('button', { name: 'Start the discussion' }))
    expect(await screen.findByText('I run HR at a bank in Dubai. You have five minutes.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Your pitch'), 'How many people do you hire each month?')
    await user.click(screen.getByRole('button', { name: /Send/ }))
    expect(await screen.findByText('What about data privacy?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /End & get my score/ }))
    expect(await screen.findByText('Your pitch score')).toBeInTheDocument()
    expect(screen.getAllByText('72').length).toBeGreaterThan(0)
    expect(screen.getByText('Buyer: Interested')).toBeInTheDocument()
    expect(screen.getByText('• Ask for a trial')).toBeInTheDocument()
  })
})
