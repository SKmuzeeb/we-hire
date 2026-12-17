import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeMedia } from '@/test/fakeMedia'
import { mockBackend, silentTts, testServices } from '@/test/mockBackend'

// The lobby's system check waits to hear the candidate: the test microphone speaks up.
vi.mock('./media/useAudioLevel', () => ({ useAudioLevel: () => 1 }))
import { renderRoute } from '@/test/renderRoute'
import type { SpeechToTextProvider } from '@/services/speech/types'
import { createFakeMic } from '@/test/fakeMic'

const ID = 'int_cand'
const session = (over: Record<string, unknown> = {}) => ({
  interviewId: ID,
  title: 'Senior Backend Engineer (Node.js)',
  channel: 'voice',
  status: 'scheduled',
  deadlineAt: new Date(Date.now() + 86_400_000).toISOString(),
  remainingS: 600,
  timeUsedS: 0,
  plannedDurationS: 1800,
  lastSeq: 0,
  questions: [1, 2].map((n) => ({ questionId: `${ID}_q${n}`, ordinal: n, competency: 'API design', answerType: 'open', text: `Configured question ${n}?`, expectedSeconds: 60 })),
  progress: [1, 2].map((n) => ({ questionId: `${ID}_q${n}`, status: 'not_asked' })),
  currentQuestionId: null,
  drafts: {},
  finalised: false,
  ...over,
})

function backend(opts: { session?: Record<string, unknown>; failFirstEvents?: number; failFollowUps?: number; followUps?: string[] } = {}) {
  const received: { eventId: string; type: string; seq: number; payload: Record<string, unknown> }[] = []
  const integrity: Record<string, unknown>[] = []
  const followUps = [...(opts.followUps ?? [])]
  let failures = opts.failFirstEvents ?? 0
  let followUpFailures = opts.failFollowUps ?? 0
  const be = mockBackend({
    'GET /candidate/session': () => session(opts.session),
    'GET /health/db': () => ({ status: 'ok', database: 'x', pingMs: 1, transactionsSupported: true }),
    'GET /health/llm': () => ({ provider: 'stub', ok: true, detail: 'stub' }),
    'POST /candidate/turn': ({ body }) => {
      const b = body as { kind: string; questionId?: string }
      return { say: b.questionId ? `Phrased ${b.questionId}` : 'Welcome', questionId: b.questionId ?? null, source: 'stub-deterministic@2' }
    },
    // The server's graph decides; here a script: for question 1, ask these follow-ups one per call, then finish.
    'POST /candidate/followup': ({ body }) => {
      if (followUpFailures > 0) {
        followUpFailures--
        return { status: 503, body: { title: 'The AI interviewer is temporarily unavailable.' } }
      }
      const q = (body as { questionId: string }).questionId
      const next = q === `${ID}_q1` ? followUps.shift() : undefined
      return next ? { ask: true, say: next } : { ask: false, say: null }
    },
    'POST /candidate/integrity': ({ body }) => {
      integrity.push(body as Record<string, unknown>)
      return { status: 201, body: { integrityId: `int_${integrity.length}`, snapshot: false } }
    },
    'POST /events': ({ body }) => {
      if (failures > 0) {
        failures--
        return { status: 503, body: { title: 'The database is unavailable.' } }
      }
      const events = (body as { events: typeof received }).events
      const results = events.map((e) => {
        const dup = received.some((r) => r.eventId === e.eventId)
        if (!dup) received.push(e)
        return { eventId: e.eventId, status: dup ? 'duplicate' : 'stored' }
      })
      return { status: 202, body: { results } }
    },
  })
  return { ...be, received, integrity }
}

beforeEach(() => {
  mic = createFakeMic()
  installFakeMedia()
  window.location.hash = ''
})

async function start(user: ReturnType<typeof userEvent.setup>) {
  // HITA-style lobby: details → instructions → system check → join.
  await screen.findByTestId('lobby-wizard')
  while (!screen.queryByTestId('join-interview')) await user.click(screen.getByTestId('lobby-next'))
  for (const box of screen.getAllByRole('checkbox')) if (!(box as HTMLInputElement).checked && box.getAttribute('data-testid') !== 'consent-azure-speech') await user.click(box)
  const btn = screen.getByTestId('join-interview')
  await waitFor(() => expect(btn).toBeEnabled())
  await user.click(btn)
  await screen.findByTestId('interview-room')
}

const path = `/interview/${ID}#token=cand-token`

// Answers are spoken: every room test gets a fake microphone, and "speak" says an answer into it once the room
// is listening (never while the interviewer is talking).
let mic = createFakeMic()
const services = (be: { fetchImpl: typeof fetch }) => ({ ...testServices(be.fetchImpl), speechInputs: () => [mic.provider] })
async function speak(text: string) {
  await waitFor(() => expect(mic.listening).toBe(true), { timeout: 4000 })
  act(() => mic.say(text))
  await screen.findByText(text)
}

describe('candidate interview room (server-backed)', () => {
  it('unlocks interviewer audio from the join gesture before opening the room', async () => {
    const be = backend()
    const user = userEvent.setup()
    const unlock = vi.fn(async () => {})
    renderRoute(
      path,
      { ...services(be), speechOutput: { ...silentTts, unlock } },
      { signedIn: false },
    )

    await start(user)
    expect(unlock).toHaveBeenCalledOnce()
  })

  it('rejects a link without a token', async () => {
    const be = backend()
    renderRoute(`/interview/${ID}`, testServices(be.fetchImpl), { signedIn: false })
    expect(await screen.findByText(/missing its access token/i)).toBeInTheDocument()
  })

  it('asks for the emailed code first, then opens the interview with the verified token', async () => {
    const be = mockBackend({
      'GET /candidate/session': ({ headers }) =>
        headers.authorization === 'Bearer verified-token' ? session() : { status: 403, body: { title: 'Verify your email to open this interview', code: 'verification_required', maskedEmail: 'sk••••66@gmail.com' } },
      'POST /candidate/verify/start': () => ({ sentTo: 'sk••••66@gmail.com', expiresInS: 600 }),
      'POST /candidate/verify/confirm': ({ body }) => ((body as { code: string }).code === '123456' ? { token: 'verified-token' } : { status: 400, body: { title: 'That code is not right. 4 tries left.', code: 'invalid_code' } }),
      'GET /health/db': () => ({ status: 'ok', database: 'x', pingMs: 1, transactionsSupported: true }),
      'GET /health/llm': () => ({ provider: 'stub', ok: true, detail: 'stub' }),
    })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    expect(await screen.findByRole('heading', { name: 'Verify your email' })).toBeInTheDocument()
    expect(screen.getByText('sk••••66@gmail.com')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send code' }))
    await user.type(await screen.findByLabelText('6-digit code'), '000000')
    await user.click(screen.getByRole('button', { name: /verify and continue/i }))
    expect(await screen.findByText(/4 tries left/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('6-digit code'), '123456')
    await user.click(screen.getByRole('button', { name: /verify and continue/i }))
    expect(await screen.findByTestId('lobby-wizard')).toBeInTheDocument()
    expect(sessionStorage.getItem(`vivaxai.candidate.${ID}`)).toBe('verified-token')
  })

  it('an expired link says so (with the deadline) instead of asking for a code or claiming the interview is complete', async () => {
    const deadlineAt = '2026-01-10T12:00:00.000Z'
    const unverified = mockBackend({
      'GET /candidate/session': () => ({ status: 403, body: { title: 'Verify your email', code: 'verification_required', maskedEmail: 'sk••66@gmail.com', linkExpired: true, deadlineAt } }),
    })
    const { unmount } = renderRoute(path, testServices(unverified.fetchImpl), { signedIn: false })
    expect(await screen.findByRole('heading', { name: 'This interview link has expired' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Verify your email' })).not.toBeInTheDocument()
    expect(screen.getByText(/contact the company/i)).toBeInTheDocument()
    unmount()

    const verified = backend({ session: { status: 'expired', finalised: true, linkExpired: true, deadlineAt } })
    renderRoute(path, testServices(verified.fetchImpl), { signedIn: false })
    expect(await screen.findByRole('heading', { name: 'This interview link has expired' })).toBeInTheDocument()
    expect(screen.queryByText('Interview complete')).not.toBeInTheDocument()
  })

  it('avatar interviews use the 3D interviewer, falling back to the voice view without WebGL; voice interviews have no avatar', async () => {
    const user = userEvent.setup()
    const be = backend({ session: { channel: 'avatar' } })
    const { unmount } = renderRoute(path, services(be), { signedIn: false })
    await start(user)
    // jsdom has no WebGL, so the interview continues with the voice view instead of waiting for 3D.
    const avatar = await screen.findByTestId('avatar-interviewer')
    expect(avatar).toHaveAttribute('data-render', 'voice')
    expect(avatar).toHaveAccessibleName(/AI interviewer/)
    unmount()

    const voice = backend()
    renderRoute(path, testServices(voice.fetchImpl), { signedIn: false })
    await start(user)
    expect(screen.queryByTestId('avatar-interviewer')).not.toBeInTheDocument()
  })

  it('starts, presents the configured question, and saves an answer only after the server acknowledges it', async () => {
    const be = backend()
    const user = userEvent.setup()
    window.history.replaceState(null, '', path)
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    expect(screen.getByTestId('interview-main')).toHaveClass('overflow-hidden')
    expect(screen.getByTestId('participant-grid')).toHaveClass('h-[min(25rem,calc(100dvh-20rem))]')
    const controls = screen.getByRole('contentinfo')
    expect(controls).toHaveClass('shrink-0')
    expect(within(controls).getAllByRole('button').length).toBeGreaterThan(0)
    expect(await screen.findByText(`Phrased ${ID}_q1`)).toBeInTheDocument()
    await waitFor(() => expect(be.received.map((e) => e.type)).toEqual(expect.arrayContaining(['interview.started', 'question.asked', 'question.audio_completed'])))
    await speak('Use an idempotency key under a unique index.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    expect(screen.getByText('Saved to server')).toBeInTheDocument()
    const seg = be.received.find((e) => e.type === 'answer.segment')!
    expect(seg.payload).toMatchObject({ questionId: `${ID}_q1`, transcript: 'Use an idempotency key under a unique index.' })
    expect(be.received.some((e) => e.type === 'answer.completed' && e.payload.questionId === `${ID}_q1`)).toBe(true)
    // Seq numbers are monotonic and event ids are deterministic per seq.
    const seqs = be.received.map((e) => e.seq)
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs)
    expect(be.received.every((e) => e.eventId === `${ID}-c${e.seq}`)).toBe(true)
    expect(be.calls.find((c) => c.path === '/events')?.headers.authorization).toBe('Bearer cand-token')
  })

  it('sends every answer through the follow-up graph and keeps asking until it finishes, then completes the question', async () => {
    const be = backend({ followUps: ['Could you give a specific example from your own work?', 'What would you do differently next time?'] })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await speak('I would retry it.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText('Could you give a specific example from your own work?')).toBeInTheDocument()
    // Still on question 1: the main answer is saved but not completed while the graph is asking.
    expect(screen.getByRole('region', { name: 'Your answer to the follow-up' })).toHaveTextContent(/speak your answer/i)
    expect(be.received.some((e) => e.type === 'answer.completed')).toBe(false)

    // The answer to follow-up 1 goes back to the graph, which asks a second, different question.
    await speak('Our payment emails failed, so I added a retry queue.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText('What would you do differently next time?')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Your answer to the follow-up' })).toHaveTextContent(/speak your answer/i)
    expect(be.received.some((e) => e.type === 'answer.completed')).toBe(false)

    // The graph finishes after the second answer: the question is completed and the interview moves on.
    await speak('I would add an alert so we hear about it sooner.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    const segs = be.received.filter((e) => e.type === 'answer.segment' && e.payload.questionId === `${ID}_q1`)
    expect(segs.map((e) => e.payload.kind)).toEqual(['answer', 'follow_up', 'follow_up'])
    const types = be.received.filter((e) => e.payload?.questionId === `${ID}_q1` || e.type === 'answer.completed').map((e) => e.type)
    expect(types.filter((t) => t === 'followup.asked')).toHaveLength(2)
    expect(types.indexOf('answer.completed')).toBeGreaterThan(types.lastIndexOf('followup.asked'))
    expect(be.calls.filter((c) => c.path === '/candidate/followup' && (c.body as { questionId: string }).questionId === `${ID}_q1`)).toHaveLength(3)
  })

  it('waits when the candidate asks for thinking time without saving that phrase as an answer', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await waitFor(() => expect(mic.listening).toBe(true))

    act(() => mic.say('No, let me think for a moment.'))

    expect(screen.getByText('Take your time — I’m listening')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /show the conversation/i }))
    const conversation = within(screen.getByRole('complementary', { name: 'Conversation' }))
    expect(conversation.getByText('Of course. Take your time; I’ll wait.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /show the conversation/i }))
    expect(be.received.some((e) => e.type === 'answer.segment')).toBe(false)
    expect(be.calls.some((c) => c.path === '/candidate/followup')).toBe(false)

    await speak('I would use an idempotency key and retry safely.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    expect(be.received.filter((e) => e.type === 'answer.segment')).toHaveLength(1)
  })

  it('keeps the answer open when the follow-up service fails and advances only after a retry succeeds', async () => {
    const be = backend({ failFollowUps: 1 })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await speak('I would use an idempotency key under a unique index.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/your answer is saved; press Next to retry/i)
    expect(screen.getByText(`Phrased ${ID}_q1`)).toBeInTheDocument()
    expect(be.received.some((e) => e.type === 'answer.completed' && e.payload.questionId === `${ID}_q1`)).toBe(false)
    expect(be.received.filter((e) => e.type === 'answer.segment')).toHaveLength(1)

    const next = screen.getByRole('button', { name: /submit answer/i })
    await waitFor(() => expect(next).toBeEnabled())
    await user.click(next)
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    expect(be.received.filter((e) => e.type === 'answer.segment')).toHaveLength(1)
    expect(be.received.some((e) => e.type === 'answer.completed' && e.payload.questionId === `${ID}_q1`)).toBe(true)
  })

  it('the interview timer continues from the time already used when the candidate resumes', async () => {
    const be = backend({ session: { status: 'interrupted', timeUsedS: 754, plannedDurationS: 1800 } })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    const timer = await screen.findByRole('timer')
    expect(timer).toHaveTextContent(/12:3\d/)
    expect(timer).toHaveTextContent('30 min')
  })

  it('answers by voice only: no text box, the recorded words are shown and saved, and Submit completes them', async () => {
    // A fake speech recogniser the test can "speak" into.
    let say: ((t: string) => void) | null = null
    const recogniser: SpeechToTextProvider = { id: 'browser', label: 'Test mic', privacyNote: 'test', isSupported: () => true, start: (o) => (say = (t) => o.onFinal(t, 0.9)), stop: () => {} }
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, { ...testServices(be.fetchImpl), speechInputs: () => [recogniser] }, { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    expect(screen.queryByRole('textbox', { name: /your answer/i })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Recorded answer')).toHaveTextContent(/speak your answer/i)
    await waitFor(() => expect(say).not.toBeNull())
    act(() => say!('I would use an idempotency key under a unique index.'))
    expect(await screen.findByText('I would use an idempotency key under a unique index.')).toBeInTheDocument()
    await waitFor(() => expect(be.received.some((e) => e.type === 'answer.segment' && e.payload.transcript === 'I would use an idempotency key under a unique index.')).toBe(true))
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    expect(be.received.some((e) => e.type === 'answer.completed' && e.payload.questionId === `${ID}_q1`)).toBe(true)
  })

  it('uses the next question that comes back with the follow-up decision, without asking the server again', async () => {
    const be = backend()
    const original = be.fetchImpl.getMockImplementation()!
    be.fetchImpl.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/candidate/followup')) return new Response(JSON.stringify({ ask: false, say: null, next: { say: 'Thanks. Question 2 of 2. Configured question 2?', questionId: `${ID}_q2`, source: 'groq', kind: 'present_question' } }), { status: 200 })
      return original(input, init)
    })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await speak('Use an idempotency key under a unique index.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByText('Thanks. Question 2 of 2. Configured question 2?')).toBeInTheDocument()
    const turnsForQ2 = be.calls.filter((c) => c.path === '/candidate/turn' && (c.body as { questionId?: string }).questionId === `${ID}_q2`)
    expect(turnsForQ2).toHaveLength(0)
    await waitFor(() => expect(be.received.some((e) => e.type === 'question.asked' && e.payload.questionId === `${ID}_q2`)).toBe(true))
  })

  it('greets without an AI call, never records while the interviewer speaks, and the chat shows the questions and answers', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    // English greeting is fixed text: no greeting request to the AI.
    expect(be.calls.some((c) => c.path === '/candidate/turn' && (c.body as { kind: string }).kind === 'greeting')).toBe(false)
    // The interviewer's own words coming back through the speakers are not recorded as the answer.
    await waitFor(() => expect(mic.listening).toBe(true), { timeout: 4000 })
    act(() => mic.say(`Phrased ${ID}_q1`))
    expect(be.received.some((e) => e.type === 'answer.segment')).toBe(false)
    await speak('I would use an idempotency key.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    await screen.findByText(`Phrased ${ID}_q2`)
    await user.click(screen.getByRole('button', { name: /conversation/i }))
    const chat = screen.getByRole('complementary', { name: 'Conversation' })
    const lines = within(chat).getAllByRole('listitem').map((li) => li.textContent)
    expect(lines.some((l) => l?.includes(`Phrased ${ID}_q1`))).toBe(true)
    expect(lines.some((l) => l?.includes('I would use an idempotency key.'))).toBe(true)
    expect(lines.some((l) => l?.includes(`Phrased ${ID}_q2`))).toBe(true)
  })

  it('rejects an empty answer without sending anything', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    // As in HITA, the button waits (greyed) until the interviewer has finished speaking.
    await waitFor(() => expect(screen.getByRole('button', { name: /submit answer/i })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/nothing recorded yet/i)
    expect(be.received.some((e) => e.type === 'answer.completed')).toBe(false)
  })

  it('when the server is unavailable, keeps the answer queued and retries with the SAME event ids', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await waitFor(() => expect(be.received.length).toBeGreaterThanOrEqual(3))
    let fail = 1
    const attempts: string[] = []
    const original = be.fetchImpl.getMockImplementation()!
    be.fetchImpl.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/events')) {
        attempts.push((JSON.parse(String(init?.body)) as { events: { eventId: string }[] }).events.map((e) => e.eventId).join(','))
        if (fail-- > 0) return new Response(JSON.stringify({ title: 'The database is unavailable.' }), { status: 503 })
      }
      return original(input, init)
    })
    // Spoken words are saved at once; with the server down they stay on screen and are retried.
    await speak('Answer during an outage.')
    expect((await screen.findAllByText(/Not saved yet/)).length).toBeGreaterThan(0)
    expect(screen.getByText('Answer during an outage.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    await waitFor(() => expect(screen.getByText(`Phrased ${ID}_q2`)).toBeInTheDocument(), { timeout: 4000 })
    // The retry resends the same events with the same ids (a newer event may ride along in the same batch).
    expect(attempts[1]!.split(',')).toEqual(expect.arrayContaining(attempts[0]!.split(',')))
    expect(be.received.filter((e) => e.type === 'answer.segment')).toHaveLength(1)
  })

  it('resumes after a reload: continues seq from the server and shows the already-saved answer count', async () => {
    const be = backend({ session: { status: 'interrupted', lastSeq: 9, progress: [{ questionId: `${ID}_q1`, status: 'answered' }, { questionId: `${ID}_q2`, status: 'partially_answered' }], drafts: { [`${ID}_q2`]: 'half of my answer' } } })
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    expect(await screen.findByText(/continue your interview/i)).toBeInTheDocument()
    await start(user)
    expect(await screen.findByText(`Phrased ${ID}_q2`)).toBeInTheDocument()
    expect(screen.queryByText(`Phrased ${ID}_q1`)).not.toBeInTheDocument()
    expect(screen.getByText('half of my answer')).toBeInTheDocument()
    await waitFor(() => expect(be.received[0]?.seq).toBe(10))
  })

  it('exiting sends an interruption (not a completion) and stopping sends a withdrawal', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await user.click(screen.getByRole('button', { name: /exit interview/i }))
    await user.click(screen.getByRole('button', { name: /^exit interview$/i }))
    expect(await screen.findByRole('heading', { name: 'Interview paused' })).toBeInTheDocument()
    expect(be.received.at(-1)).toMatchObject({ type: 'connection.dropped', payload: { reason: 'device_off' } })
  })

  it('"I want to stop" withdraws and explains it is not a rejection', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    await user.click(screen.getByRole('button', { name: /i want to stop/i }))
    await user.click(screen.getAllByRole('button', { name: /i want to stop/i }).at(-1)!)
    expect(await screen.findByText(/not an automatic rejection/i)).toBeInTheDocument()
    expect(be.received.at(-1)?.type).toBe('candidate.stop_requested')
  })

  it('shows a retry action when the stop request is rejected by the server', async () => {
    const be = backend()
    const user = userEvent.setup()
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q1`)
    const original = be.fetchImpl.getMockImplementation()!
    be.fetchImpl.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/events')) {
        const events = (JSON.parse(String(init?.body)) as { events: { type: string }[] }).events
        if (events.some((event) => event.type === 'candidate.stop_requested')) {
          return new Response(JSON.stringify({ title: 'The event could not be saved.' }), { status: 422 })
        }
      }
      return original(input, init)
    })

    await user.click(screen.getByRole('button', { name: /i want to stop/i }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /i want to stop/i }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/interview is still open/i)
    expect(within(dialog).getByRole('button', { name: /try again/i })).toBeEnabled()
    expect(screen.getByTestId('interview-room')).toBeInTheDocument()
  })

  it('completes after the last answer with the human-decision message', async () => {
    const be = backend({ session: { progress: [{ questionId: `${ID}_q1`, status: 'answered' }, { questionId: `${ID}_q2`, status: 'not_asked' }], status: 'in_progress', lastSeq: 5 } })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderRoute(path, services(be), { signedIn: false })
    await start(user)
    await screen.findByText(`Phrased ${ID}_q2`)
    // As in HITA there is no Skip button in the controls: after a silence the room offers to skip.
    await act(async () => { vi.advanceTimersByTime(25_000) })
    await user.click(await screen.findByRole('button', { name: /skip question/i }))
    vi.useRealTimers()
    expect(await screen.findByText('Interview complete. A human reviewer will make the decision.')).toBeInTheDocument()
    expect(be.received.find((e) => e.type === 'answer.segment')?.payload.transcript).toBe('')
  })
})

describe('technical coding round (round 2)', () => {
  const q = { questionId: `${ID}_c1`, position: 1, title: 'Sum of Even Numbers', difficulty: 'easy', topic: 'Arrays', statement: 'Print the sum of the **even** numbers.', inputFormat: 'n, then n integers', outputFormat: 'One integer', constraints: '1 ≤ n ≤ 10^5', examples: [{ input: '3\n1 2 4', expected: '6', explanation: '2 + 4 = 6.' }], hiddenTests: 4, best: null }
  const round = (status: string, over: Record<string, unknown> = {}) => ({
    status, error: null, questionCount: 1, visibleTests: 1, startedAt: null, completedAt: null, score: null, timeLimitS: 3,
    availability: { available: true, runner: 'local', languages: ['javascript'], allLanguages: [] },
    starters: { python: '', javascript: '// read stdin\n', java: '', cpp: '', c: '' },
    questions: [q],
    ...over,
  })

  it('goes on to the coding round after the voice round, runs and submits code, and finishes without showing a score', async () => {
    let state = 'ready'
    const calls: string[] = []
    const be = mockBackend({
      'GET /candidate/session': () => session({ status: 'completed', finalised: true, coding: { status: state, questionCount: 1 } }),
      'GET /candidate/coding': () => round(state),
      'POST /candidate/coding/start': () => {
        state = 'in_progress'
        return round(state, { startedAt: new Date().toISOString() })
      },
      [`POST /candidate/coding/${ID}_c1/run`]: ({ body }) => {
        calls.push(`run:${(body as { language: string }).language}`)
        return { kind: 'run', passed: 1, total: 1, status: 'accepted', compileError: null, results: [{ index: 1, visible: true, status: 'passed', input: '3\n1 2 4', expected: '6', output: '6\n', stderr: '', ms: 12 }], custom: null }
      },
      [`POST /candidate/coding/${ID}_c1/submit`]: () => {
        calls.push('submit')
        return { kind: 'submit', passed: 5, total: 5, status: 'accepted', compileError: null, results: [{ index: 1, visible: true, status: 'passed', ms: 10 }, { index: 2, visible: false, status: 'passed', ms: 9 }], custom: null }
      },
      'POST /candidate/coding/finish': () => {
        calls.push('finish')
        state = 'completed'
        return round(state, { score: 100, questions: [{ ...q, best: { language: 'javascript', code: 'x', passed: 5, total: 5, status: 'accepted' } }] })
      },
    })
    const user = userEvent.setup()
    renderRoute(path, testServices(be.fetchImpl), { signedIn: false })
    expect(await screen.findByRole('heading', { name: 'Technical coding round' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /start coding round/i }))
    expect(await screen.findByRole('heading', { name: '1. Sum of Even Numbers' })).toBeInTheDocument()
    expect(screen.getByText('even')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^run$/i }))
    expect(await screen.findByText('1/1 test cases passed')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^submit$/i }))
    expect(await screen.findByText('5/5 test cases passed')).toBeInTheDocument()
    expect(screen.getByText('hidden test')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: /finish round/i })[0]!)
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /finish round/i }))
    expect(await screen.findByRole('heading', { name: 'Your code is submitted' })).toBeInTheDocument()
    expect(screen.queryByText(/100/)).toBeNull()
    expect(calls).toEqual(['run:javascript', 'submit', 'finish'])
    await user.click(screen.getByRole('button', { name: /^finish$/i }))
    expect(await screen.findByText('Interview complete. A human reviewer will make the decision.')).toBeInTheDocument()
  })
})
