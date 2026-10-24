import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/renderRoute'

describe('review inbox', () => {
  it('validates the decision form', async () => {
    const user = userEvent.setup()
    renderRoute('/inbox?task=REV-501')
    await user.click(await screen.findByRole('button', { name: /decide/i }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /record decision/i }))
    expect(within(dialog).getByText('Choose a decision.')).toBeInTheDocument()
    expect(within(dialog).getByText(/at least 10 characters/i)).toBeInTheDocument()
  })

  it('records a simulated decision and resolves the task', async () => {
    const user = userEvent.setup()
    renderRoute('/inbox?task=REV-501')
    await user.click(await screen.findByRole('button', { name: /decide/i }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByLabelText('Hold'))
    await user.type(within(dialog).getByLabelText('Justification'), 'Need a second reviewer on Q3.')
    await user.click(within(dialog).getByRole('button', { name: /record decision/i }))
    expect(await screen.findByText(/Decision: Hold/)).toBeInTheDocument()
    expect(screen.getByText(/Decision recorded: Hold \(simulated\)/)).toBeInTheDocument()
  })

  it('states that exactly-once is not verified in frontend mode', async () => {
    renderRoute('/inbox')
    expect(await screen.findByText(/exactly-once decisions are not verified/i)).toBeInTheDocument()
  })
})
