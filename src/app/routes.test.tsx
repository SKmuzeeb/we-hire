import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderRoute } from '@/test/renderRoute'

describe('route rendering', () => {
  it.each([
    ['/', 'Overview'],
    ['/interviews', 'Interviews'],
    ['/interviews/INT-1042', 'Avery Lin'],
    ['/interview-room', 'AI Interview Room'],
    ['/reports', 'Evaluation Reports'],
    ['/reports/RPT-2201', 'Jordan Okafor · RPT-2201'],
    ['/inbox', 'Review Inbox'],
    ['/simulation', 'Simulation Lab'],
    ['/reliability', 'Reliability Center'],
    ['/settings', 'Settings'],
  ])('renders %s', async (path, heading) => {
    renderRoute(path)
    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
  })

  it('renders a not-found state for unknown paths', async () => {
    renderRoute('/does-not-exist')
    expect(await screen.findByText('Page not found')).toBeInTheDocument()
  })

  it('shows a not-found state for an unknown interview', async () => {
    renderRoute('/interviews/INT-0000')
    expect(await screen.findByText('Interview not found')).toBeInTheDocument()
  })

  it('renders the candidate room without recruiter navigation', async () => {
    renderRoute('/candidate/session/demo-session')
    expect(await screen.findByRole('button', { name: /start interview/i })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  it('labels synthetic data on the dashboard', async () => {
    renderRoute('/')
    expect((await screen.findAllByText('Demo data')).length).toBeGreaterThan(0)
  })

  it('applies URL filters from dashboard deep links', async () => {
    renderRoute('/interviews?state=interrupted')
    expect(await screen.findByText('3 interviews')).toBeInTheDocument()
  })
})
