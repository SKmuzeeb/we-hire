import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { termsOf, TypedCaption } from './TypedCaption'

const visible = (c: HTMLElement) => c.querySelector('p[aria-hidden]')!.textContent

describe('typed interviewer caption', () => {
  const realMatchMedia = window.matchMedia
  afterEach(() => {
    window.matchMedia = realMatchMedia
    vi.useRealTimers()
  })

  it('picks technical terms from the visible question only', () => {
    expect([...termsOf('How would you use React.memo, useMemo and SQL indexes in Node.js or C#?')]).toEqual(['react.memo', 'usememo', 'sql', 'node.js', 'c#'])
    expect([...termsOf('How do you keep a large React page fast? Would Docker help?')]).toEqual(['react', 'docker'])
    expect(termsOf('Tell me about a time you disagreed with a teammate.').size).toBe(0)
  })

  it('types the line while the voice speaks and shows the rest when it stops; screen readers get the full line at once', () => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
    vi.useFakeTimers()
    const text = 'Question 2 of 5. How would you design rate limiting for a public API?'
    const { container, rerender } = render(<TypedCaption text={text} speaking question="How would you design rate limiting for a public API?" />)
    expect(container.querySelector('.sr-only')!.textContent).toBe(text)
    act(() => vi.advanceTimersByTime(1000))
    const partial = visible(container)!
    expect(partial.length).toBeGreaterThan(5)
    expect(partial.length).toBeLessThan(text.length)
    // "API" is highlighted as a technical term once typed; the question sentence is bold.
    rerender(<TypedCaption text={text} speaking={false} question="How would you design rate limiting for a public API?" />)
    expect(visible(container)).toBe(text)
    const api = [...container.querySelectorAll('span')].find((s) => s.textContent === 'API?')!
    expect(api.className).toContain('font-bold')
  })
})
