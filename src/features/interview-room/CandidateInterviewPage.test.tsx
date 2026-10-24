import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/renderRoute'
import { backendEngineerSet } from '@/data/demo/questionSets'

const q = backendEngineerSet.questions

describe('candidate interview room (preview)', () => {
  it('shows the configured first question after starting', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    expect(screen.getByRole('heading', { level: 2, name: q[0]!.prompt })).toBeInTheDocument()
    expect(screen.getAllByText(`Question 1 of ${q.length}`).length).toBeGreaterThan(0)
  })

  it('rejects an empty answer and keeps the current question', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/enter an answer/i)
    expect(screen.getByRole('heading', { level: 2, name: q[0]!.prompt })).toBeInTheDocument()
  })

  it('advances to the next configured question after a valid answer', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    await user.type(screen.getByLabelText('Your answer'), 'The event loop has phases.')
    await user.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(screen.getByRole('heading', { level: 2, name: q[1]!.prompt })).toBeInTheDocument()
    expect(screen.getByText('1 answered')).toBeInTheDocument()
  })

  it('completes the full interview', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    for (let i = 0; i < q.length; i++) {
      await user.type(screen.getByLabelText('Your answer'), `Answer ${i + 1}`)
      await user.click(screen.getByRole('button', { name: /submit answer/i }))
    }
    expect(screen.getByRole('heading', { name: 'Interview complete' })).toBeInTheDocument()
    expect(screen.getByText(`You answered ${q.length} of ${q.length} questions. Thank you for your time.`)).toBeInTheDocument()
  })

  it('resumes an interrupted session at the next unanswered question', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session?resume=1')
    await user.click(await screen.findByRole('button', { name: /resume interview/i }))
    expect(screen.getByRole('heading', { level: 2, name: q[3]!.prompt })).toBeInTheDocument()
    expect(screen.getByText('3 answered')).toBeInTheDocument()
  })

  it('asks for confirmation before exiting', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    await user.click(screen.getByRole('button', { name: /^exit$/i }))
    expect(screen.getByRole('dialog', { name: /exit the interview/i })).toBeInTheDocument()
  })

  it('never claims answers are saved in preview mode', async () => {
    const user = userEvent.setup()
    renderRoute('/candidate/session/demo-session')
    await user.click(await screen.findByRole('button', { name: /start interview/i }))
    expect(screen.getByText('Not persisted (preview)')).toBeInTheDocument()
  })
})
