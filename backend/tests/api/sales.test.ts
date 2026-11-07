import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED } from '../../src/db/seed.ts'
import { LogEmailSender } from '../../src/email/sender.ts'
import { createTestApp, type TestApp } from '../helpers/testApp.ts'

const SID = 'AC' + '1'.repeat(32)
const TOKEN = 'twilio-test-token'.padEnd(32, 't')

/** A fake Twilio REST API: records the calls we place and hang up. */
const placed: Record<string, string[]>[] = []
/** Like a Twilio trial account: refuses Method, StatusCallbackMethod, Timeout and TimeLimit. */
let trialAccount = false
const realFetch = globalThis.fetch
const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input)
  if (!url.startsWith('https://api.twilio.com/')) return realFetch(input, init)
  const form: Record<string, string[]> = {}
  for (const [k, v] of new URLSearchParams(String(init?.body))) (form[k] ??= []).push(v)
  if (url.endsWith('/Calls.json')) {
    if (trialAccount && (form.TimeLimit || form.Timeout || form.Method || form.StatusCallbackMethod))
      return new Response(JSON.stringify({ code: 0, message: 'Invalid or disallowed parameters provided - trial accounts have limited parameter access, upgrade your account to unlock full functionality' }), { status: 400 })
    placed.push(form)
    return new Response(JSON.stringify({ sid: `CA${placed.length}`.padEnd(34, '0'), status: 'queued' }), { status: 201 })
  }
  return new Response(JSON.stringify({ sid: 'CA', status: 'completed' }), { status: 200 })
})

let t: TestApp
const mailbox = new LogEmailSender()
beforeAll(async () => {
  vi.stubGlobal('fetch', fakeFetch)
  t = await createTestApp({ email: mailbox, config: { FRONTEND_URL: 'https://vivaxai.example.test', TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN, TWILIO_FROM_NUMBER: '+15005550006' } })
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await t.close()
})

const admin = () => t.auth(SEED.users.platformAdmin)
const req = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, headers = admin()) => t.app.inject({ method, url, headers, payload })
const form = (url: string, body: Record<string, string>) => t.app.inject({ method: 'POST', url: url.replace('https://vivaxai.example.test/api', ''), headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: new URLSearchParams(body).toString() })
const company = { company: 'Example Logistics', contactName: 'Asha', phone: '98765 43210', email: 'hr@logistics.example.test', brief: 'Logistics firm hiring 40 drivers and 10 dispatchers a month; HR is overloaded with phone screens.', region: 'india', consent: true }

describe('B2B sales room', () => {
  it('only the product admin can use it', async () => {
    for (const user of [SEED.users.acmeAdmin, SEED.users.globexAdmin]) {
      expect((await req('GET', '/sales/prospects', undefined, t.auth(user))).statusCode).toBe(403)
      expect((await req('POST', '/sales/practice', { title: 'x', scenario: 'A bank in Dubai hiring 50 people a month' }, t.auth(user))).statusCode).toBe(403)
    }
  })

  it('adds a company with an Indian mobile number normalised to +91', async () => {
    const r = await req('POST', '/sales/prospects', company)
    expect(r.statusCode, r.body).toBe(201)
    expect(r.json()).toMatchObject({ phone: '+919876543210', stage: 'new', doNotCall: false })
    expect((await req('POST', '/sales/prospects', { ...company, phone: 'call me' })).statusCode).toBe(400)
    expect((await req('GET', '/sales/prospects')).json().prospects).toHaveLength(1)
  })

  it('rehearses the call in the browser: AI opens as an AI, replies, and writes feedback at the end', async () => {
    const id = (await req('GET', '/sales/prospects')).json().prospects[0].prospectId
    const call = (await req('POST', `/sales/prospects/${id}/rehearse`)).json()
    expect(call.mode).toBe('rehearsal')
    expect(call.turns[0].text).toMatch(/AI assistant/)
    const next = (await req('POST', `/sales/calls/${call.callId}/reply`, { text: 'We screen by phone, it takes forever. What does it cost?' })).json()
    expect(next.turns.map((x: { role: string }) => x.role)).toEqual(['agent', 'prospect', 'agent'])
    const done = (await req('POST', `/sales/calls/${call.callId}/reply`, { text: 'Yes, interested, send the details' })).json()
    expect(done.status).toBe('completed')
    expect(done.feedback).toMatchObject({ interest: 'hot', nextStep: expect.any(String) })
    const prospect = (await req('GET', `/sales/prospects/${id}`)).json().prospect
    expect(prospect).toMatchObject({ stage: 'interested', lastInterest: 'hot' })
  })

  it('places a real call through Twilio, runs the conversation over its webhooks, and refuses forged ones', async () => {
    const id = (await req('GET', '/sales/prospects')).json().prospects[0].prospectId
    const r = await req('POST', `/sales/prospects/${id}/call`)
    expect(r.statusCode, r.body).toBe(201)
    const callId = r.json().callId as string
    const sent = placed.at(-1)!
    expect(sent.To).toEqual(['+919876543210'])
    expect(sent.From).toEqual(['+15005550006'])
    const voiceUrl = sent.Url![0]!
    expect(voiceUrl).toContain(`callId=${callId}`)
    expect(JSON.stringify(r.json())).not.toContain(TOKEN)

    // A second call while this one runs is refused.
    expect((await req('POST', `/sales/prospects/${id}/call`)).statusCode).toBe(409)

    // Twilio fetches the first instructions: the opening line, then listen.
    const voice = await form(voiceUrl, { AccountSid: SID, CallSid: 'CA1', CallStatus: 'in-progress' })
    expect(voice.statusCode, voice.body).toBe(200)
    expect(voice.headers['content-type']).toContain('text/xml')
    expect(voice.body).toMatch(/<Gather input="speech"[^>]*language="en-IN"/)
    expect(voice.body).toContain('AI assistant')
    const turnUrl = voice.body.match(/action="([^"]+)"/)![1]!.replace(/&amp;/g, '&')

    // Forged requests: wrong key, other Twilio account.
    expect((await form(turnUrl.replace(/k=[a-f0-9]+/, 'k=' + '0'.repeat(40)), { AccountSid: SID, SpeechResult: 'hi' })).statusCode).toBe(403)
    expect((await form(turnUrl, { AccountSid: 'AC' + '9'.repeat(32), SpeechResult: 'hi' })).statusCode).toBe(403)

    const turn = await form(turnUrl, { AccountSid: SID, SpeechResult: 'Okay, how does it work?' })
    expect(turn.body).toContain('<Gather')
    const bye = await form(turnUrl, { AccountSid: SID, SpeechResult: 'Not interested. Please do not call again.' })
    expect(bye.body).toContain('<Hangup/>')

    const statusUrl = sent.StatusCallback![0]!
    await form(statusUrl, { AccountSid: SID, CallStatus: 'completed', CallDuration: '74' })
    const call = (await req('GET', `/sales/calls/${callId}`)).json()
    expect(call).toMatchObject({ status: 'completed', durationS: 74, feedback: { interest: 'cold' } })
    expect(call.turns.filter((x: { role: string }) => x.role === 'prospect')).toHaveLength(2)

    // They asked not to be called: the next call is refused.
    expect((await req('GET', `/sales/prospects/${id}`)).json().prospect.doNotCall).toBe(true)
    expect((await req('POST', `/sales/prospects/${id}/call`)).statusCode).toBe(409)
  })

  it('on a Twilio trial account, retries the call with only the settings trials accept', async () => {
    trialAccount = true
    try {
      const id = (await req('POST', '/sales/prospects', { ...company, company: 'Trial Ltd', phone: '+919000000001' })).json().prospectId as string
      const r = await req('POST', `/sales/prospects/${id}/call`)
      expect(r.statusCode, r.body).toBe(201)
      const sent = placed.at(-1)!
      expect(sent.To).toEqual(['+919000000001'])
      expect(sent.TimeLimit).toBeUndefined()
      expect(sent.StatusCallbackEvent).toEqual(['initiated', 'ringing', 'answered', 'completed'])
    } finally {
      trialAccount = false
    }
  })

  it('requires consent before an AI call', async () => {
    const r = (await req('POST', '/sales/prospects', { ...company, company: 'No Consent Ltd', consent: false })).json()
    const c = await req('POST', `/sales/prospects/${r.prospectId}/call`)
    expect(c.statusCode).toBe(400)
    expect(c.json().code).toBe('consent_required')
  })

  it('drafts a proposal (different on retry) and emails it', async () => {
    const id = (await req('GET', '/sales/prospects')).json().prospects.find((x: { company: string }) => x.company === 'Example Logistics').prospectId
    const a = (await req('POST', `/sales/prospects/${id}/proposal/draft`, { previous: [] })).json()
    expect(a.body).toContain('₹1000')
    const b = (await req('POST', `/sales/prospects/${id}/proposal/draft`, { previous: [a.subject] })).json()
    expect(b.subject).not.toBe(a.subject)
    const sent = await req('POST', `/sales/prospects/${id}/proposal/send`, { to: 'hr@logistics.example.test', subject: a.subject, body: a.body })
    expect(sent.statusCode, sent.body).toBe(200)
    expect(sent.json().prospect.emails).toHaveLength(1)
    const mail = mailbox.sent.at(-1)!
    expect(mail.to).toBe('hr@logistics.example.test')
    expect(mail.text).toContain('unsubscribe')
  })

  it('practises a pitch against an AI buyer and scores it', async () => {
    const s = (await req('POST', '/sales/practice', { title: 'Dubai bank', scenario: 'Head of HR at a bank in Dubai, 3000 staff, hires 50 people a month, worried about data privacy.' })).json()
    expect(s.turns[0].role).toBe('buyer')
    const after = (await req('POST', `/sales/practice/${s.sessionId}/reply`, { text: 'How many people do you interview each month?' })).json()
    expect(after.turns).toHaveLength(3)
    const scored = (await req('POST', `/sales/practice/${s.sessionId}/score`)).json()
    expect(scored.score).toMatchObject({ score: expect.any(Number), verdict: expect.any(String), betterLines: expect.any(Array) })
    expect((await req('GET', '/sales/practice')).json().sessions).toHaveLength(1)
  })
})

describe('body-less requests behind proxies', () => {
  it('accepts an empty body whatever Content-Type a proxy adds, but still refuses unknown non-empty bodies', async () => {
    const id = (await req('POST', '/sales/prospects', { ...company, company: 'Proxy Test Ltd' })).json().prospectId as string
    const empty = await t.app.inject({ method: 'POST', url: `/sales/prospects/${id}/rehearse`, headers: { ...admin(), 'content-type': 'application/octet-stream' } })
    expect(empty.statusCode, empty.body).toBe(201)
    const del = await t.app.inject({ method: 'DELETE', url: `/sales/prospects/${id}`, headers: { ...admin(), 'content-type': 'text/plain' } })
    expect(del.statusCode, del.body).toBe(200)
    const junk = await t.app.inject({ method: 'POST', url: '/sales/prospects', headers: { ...admin(), 'content-type': 'application/xml' }, payload: '<company>x</company>' })
    expect(junk.statusCode).toBe(415)
  })
})
