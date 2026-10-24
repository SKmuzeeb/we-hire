import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderRoute } from '@/test/renderRoute'
import { installFakeMedia, type FakeMedia } from '@/test/fakeMedia'
import { createTestServices } from '@/test/testServices'
import { backendEngineerSet } from '@/data/demo/questionSets'
import { getDemoSessionConfig } from '@/data/demo/sessions'
import { LocalDemoPersistenceAdapter, memoryStore } from '@/services/persistence/LocalDemoPersistenceAdapter'
import { ProviderError } from '@/services/ai/errors'
import type { AIConversationProvider } from '@/services/ai/types'
import { idempotencyKey } from '@/services/session/sessionRules'
import type { AnswerSubmission } from '@/types/session'

const SESSION = 'qs-node-senior-v3--test'
const PATH = `/interview/${SESSION}`
const q = backendEngineerSet.questions
let media: FakeMedia

beforeEach(() => {
  media = installFakeMedia()
})

async function startInterview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('checkbox', { name: /i agree to camera and microphone/i }))
  const start = screen.getByRole('button', { name: /(start|resume) interview/i })
  await waitFor(() => expect(start).toBeEnabled())
  await user.click(start)
  await screen.findByTestId('interview-room')
}

function currentQuestionId() {
  return document.querySelector('[data-question-id]')?.getAttribute('data-question-id')
}

async function answer(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByRole('textbox', { name: /your answer/i }), text)
  await user.click(screen.getByRole('button', { name: /submit (final )?answer/i }))
}

describe('pre-flight', () => {
  it('keeps Start disabled until required checks pass and consent is given', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    const start = await screen.findByRole('button', { name: /start interview/i })
    expect(start).toBeDisabled()
    await waitFor(() => expect(screen.getByTestId('check-camera')).toHaveAttribute('data-state', 'pass'))
    expect(start).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /i agree/i }))
    expect(start).toBeEnabled()
  })

  it('shows a specific permission-denied error with a working retry', async () => {
    media = installFakeMedia({ failWith: 'NotAllowedError' })
    const user = userEvent.setup()
    renderRoute(PATH)
    expect(await screen.findByRole('alert')).toHaveTextContent('Camera or microphone access was blocked')
    await user.click(screen.getByRole('button', { name: /retry/i }))
    await waitFor(() => expect(screen.getByTestId('check-camera')).toHaveAttribute('data-state', 'pass'))
    expect(media.getUserMedia).toHaveBeenCalledTimes(2)
  })

  it('explains a device that is in use by another app', async () => {
    installFakeMedia({ failWith: 'NotReadableError' })
    renderRoute(PATH)
    expect(await screen.findByRole('alert')).toHaveTextContent(/in use by another app/i)
    expect(screen.getByRole('alert')).toHaveTextContent(/close apps that may be using them/i)
  })

  it('fails the secure-context check outside HTTPS/localhost', async () => {
    installFakeMedia({ secure: false })
    renderRoute(PATH)
    expect(await screen.findByRole('alert')).toHaveTextContent(/not running in a secure context/i)
    expect(screen.getByTestId('check-secure')).toHaveAttribute('data-state', 'fail')
  })
})

describe('interview room', () => {
  it('presents only configured questions and advances after the adapter acknowledges', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    await startInterview(user)
    await waitFor(() => expect(currentQuestionId()).toBe('q1'))
    expect(screen.getByText(q[0]!.prompt)).toBeInTheDocument()

    await answer(user, 'Timers, then poll, then check; microtasks drain between.')
    await waitFor(() => expect(currentQuestionId()).toBe('q2'))
  })

  it('rejects an empty answer without advancing', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    await startInterview(user)
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/your answer is empty/i)
    expect(currentQuestionId()).toBe('q1')
  })

  it('records a skipped question as a labelled non-answer', async () => {
    const store = memoryStore()
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store }))
    await startInterview(user)
    await user.click(screen.getByRole('button', { name: /skip question/i }))
    await waitFor(() => expect(currentQuestionId()).toBe('q2'))
    const snap = await new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }).loadSession('tenant_acme_demo', SESSION)
    expect(snap!.answers.q1).toMatchObject({ nonAnswer: 'skipped', idempotencyKey: `${SESSION}:q1:1` })
  })

  it('labels "I don’t know" answers as non-answers', async () => {
    const store = memoryStore()
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store }))
    await startInterview(user)
    await answer(user, "I don't know")
    await waitFor(() => expect(currentQuestionId()).toBe('q2'))
    const snap = await new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }).loadSession('tenant_acme_demo', SESSION)
    expect(snap!.answers.q1!.nonAnswer).toBe('dont_know')
  })

  it('resumes at the first unanswered question with the partial transcript preserved', async () => {
    const store = memoryStore()
    const seed = new LocalDemoPersistenceAdapter({ store, latencyMs: 0 })
    const config = getDemoSessionConfig(SESSION)
    await seed.createSession(config, 'en')
    for (const [i, id] of ['q1', 'q2'].entries()) {
      const sub: AnswerSubmission = {
        tenantId: config.tenantId,
        sessionId: SESSION,
        questionId: id,
        attempt: 1,
        idempotencyKey: idempotencyKey(SESSION, id, 1),
        sequence: i + 1,
        text: `answer ${id}`,
        nonAnswer: null,
        language: 'en',
        source: 'text',
        submittedAt: new Date().toISOString(),
      }
      await seed.submitAnswer(sub)
    }
    await seed.recordAttempt(config.tenantId, SESSION, 'q3', 1)
    await seed.saveDraft(config.tenantId, SESSION, 'q3', 'half of my answer')
    await seed.setStatus(config.tenantId, SESSION, 'interrupted')

    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store }))
    expect(await screen.findByText(/2 of 10 answers are saved/i)).toBeInTheDocument()
    await startInterview(user)
    await waitFor(() => expect(currentQuestionId()).toBe('q3'))
    expect(screen.getByRole('textbox', { name: /your answer/i })).toHaveValue('half of my answer')

    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    await waitFor(() => expect(currentQuestionId()).toBe('q4'))
    const snap = (await seed.loadSession(config.tenantId, SESSION))!
    // Re-asked question gets a new attempt, so a new idempotency key.
    expect(snap.answers.q3!.idempotencyKey).toBe(`${SESSION}:q3:2`)
    const presented = snap.events.filter((e) => e.type === 'question.presented').map((e) => e.questionId)
    expect(presented).not.toContain('q1')
    expect(presented).not.toContain('q2')
    // Sequence numbers are monotonic.
    const seqs = snap.events.map((e) => e.sequence)
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs)
    expect(new Set(seqs).size).toBe(seqs.length)
  })

  it('retries a failed save with the same idempotency key', async () => {
    const store = memoryStore()
    const inner = new LocalDemoPersistenceAdapter({ store, latencyMs: 0 })
    const keys: string[] = []
    let fail = true
    const flaky = Object.create(inner) as LocalDemoPersistenceAdapter
    flaky.submitAnswer = async (sub) => {
      keys.push(sub.idempotencyKey)
      if (fail) {
        fail = false
        throw new Error('network down')
      }
      return inner.submitAnswer(sub)
    }
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ persistence: flaky }))
    await startInterview(user)
    await answer(user, 'my answer')
    expect(await screen.findByText(/your answer was not saved/i)).toBeInTheDocument()
    expect(screen.getByText('Not saved')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /retry save/i }))
    await waitFor(() => expect(currentQuestionId()).toBe('q2'))
    expect(keys).toEqual([`${SESSION}:q1:1`, `${SESSION}:q1:1`])
  })

  it('shows "Saved locally (demo, not crash-safe)" only after acknowledgement', async () => {
    let release!: () => void
    const store = memoryStore()
    const inner = new LocalDemoPersistenceAdapter({ store, latencyMs: 0 })
    const slow = Object.create(inner) as LocalDemoPersistenceAdapter
    slow.submitAnswer = async (sub) => {
      await new Promise<void>((r) => (release = r))
      return inner.submitAnswer(sub)
    }
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ persistence: slow }))
    await startInterview(user)
    await answer(user, 'answer')
    expect(await screen.findByText('Saving…')).toBeInTheDocument()
    expect(screen.queryByText('Saved locally (demo, not crash-safe)')).not.toBeInTheDocument()
    await act(async () => release())
    expect(await screen.findByText('Saved locally (demo, not crash-safe)')).toBeInTheDocument()
  })

  it('exiting interrupts (not completes) the session and stops media tracks', async () => {
    const store = memoryStore()
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store }))
    await startInterview(user)
    await user.click(screen.getByRole('button', { name: /exit interview/i }))
    expect(screen.getByRole('dialog', { name: /exit the interview/i })).toHaveTextContent(/does not complete it/i)
    await user.click(screen.getByRole('button', { name: /^exit interview$/i, hidden: false }))
    expect(await screen.findByRole('heading', { name: 'Interview paused' })).toBeInTheDocument()
    const snap = await new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }).loadSession('tenant_acme_demo', SESSION)
    expect(snap!.status).toBe('interrupted')
    expect(media.streams.at(-1)!.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true)
  })

  it('logs fullscreen exit and shows a non-blocking return banner', async () => {
    const store = memoryStore()
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store }))
    await startInterview(user)
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'))
    })
    expect(await screen.findByText(/you left full screen/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /return to full screen/i })).toBeInTheDocument()
    expect(currentQuestionId()).toBe('q1')
    await waitFor(async () => {
      const snap = await new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }).loadSession('tenant_acme_demo', SESSION)
      expect(snap!.events.some((e) => e.type === 'fullscreen_exited')).toBe(true)
    })
  })

  it('warns when a device is unplugged without ending the interview', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    await startInterview(user)
    act(() => media.streams.at(-1)!.tracks.find((t) => t.kind === 'audio')!.unplug())
    expect(await screen.findByText(/microphone disconnected/i)).toBeInTheDocument()
    expect(currentQuestionId()).toBe('q1')
  })

  it('falls back to the mock interviewer and says so when the primary provider fails', async () => {
    const down: AIConversationProvider = {
      id: 'proxy',
      label: 'Proxy',
      generative: true,
      healthCheck: async () => ({ providerId: 'proxy', status: 'unavailable', detail: 'down' }),
      generateTurn: vi.fn(async () => {
        throw new ProviderError('proxy', 'unavailable', 'connection refused')
      }),
    }
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ providers: [down] }))
    expect(await screen.findByText(/the scripted interviewer will be used/i)).toBeInTheDocument()
    await startInterview(user)
    expect(await screen.findByText(/continuing with mock interviewer/i)).toBeInTheDocument()
    await waitFor(() => expect(currentQuestionId()).toBe('q1'))
  })

  it('discards a provider turn that asks an unconfigured question', async () => {
    const store = memoryStore()
    const rogue: AIConversationProvider = {
      id: 'proxy',
      label: 'Proxy',
      generative: true,
      healthCheck: async () => ({ providerId: 'proxy', status: 'ok', detail: 'ok' }),
      generateTurn: async (req) =>
        req.kind === 'present_question'
          ? { say: 'Explain Kubernetes operators.', questionId: 'q-k8s', providerId: 'proxy' }
          : { say: 'Hello!', questionId: null, providerId: 'proxy' },
    }
    const user = userEvent.setup()
    renderRoute(PATH, createTestServices({ store, providers: [rogue] }))
    await startInterview(user)
    await waitFor(() => expect(currentQuestionId()).toBe('q1'))
    expect(screen.queryByText('Explain Kubernetes operators.')).not.toBeInTheDocument()
    await waitFor(async () => {
      const snap = await new LocalDemoPersistenceAdapter({ store, latencyMs: 0 }).loadSession('tenant_acme_demo', SESSION)
      expect(snap!.events.some((e) => e.type === 'unconfigured_question')).toBe(true)
    })
  })

  it('completes the full interview, then states a human will decide', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    await startInterview(user)
    for (let i = 0; i < q.length; i++) {
      await waitFor(() => expect(currentQuestionId()).toBe(q[i]!.id))
      await answer(user, `Answer ${i + 1}`)
    }
    expect(await screen.findByText('Interview complete. A human reviewer will make the decision.')).toBeInTheDocument()
    expect(media.streams.at(-1)!.tracks.every((t) => t.stop.mock.calls.length > 0)).toBe(true)
  }, 20_000)

  it('supports Ctrl+Enter to submit', async () => {
    const user = userEvent.setup()
    renderRoute(PATH)
    await startInterview(user)
    await user.type(screen.getByRole('textbox', { name: /your answer/i }), 'keyboard answer')
    await user.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(currentQuestionId()).toBe('q2'))
  })
})
