import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/renderRoute'

describe('evaluation report', () => {
  it('displays non-answer classifications without a score', async () => {
    renderRoute('/reports/RPT-2201')
    expect(await screen.findByText('Don’t know')).toBeInTheDocument()
    expect(screen.getByText('Not scored')).toBeInTheDocument()
  })

  it('displays the prompt-injection integrity flag', async () => {
    renderRoute('/reports/RPT-2201')
    expect(await screen.findByText('Prompt injection')).toBeInTheDocument()
  })

  it('shows the human-decision statement and disables re-score with an explanation', async () => {
    renderRoute('/reports/RPT-2201')
    expect(
      await screen.findByText('AI-generated evaluation supports human review. Final hiring decisions remain with authorized humans.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /re-score/i })).toBeDisabled()
  })
})
