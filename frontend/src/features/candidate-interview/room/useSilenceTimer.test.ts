import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSilenceTimer } from './useSilenceTimer'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useSilenceTimer', () => {
  it('prompts after N seconds and records a silence non-answer once after 2N', () => {
    const onSilenceRecorded = vi.fn()
    const { result } = renderHook(() => useSilenceTimer({ seconds: 10, enabled: true, resetKey: 'q1', onSilenceRecorded }))
    act(() => vi.advanceTimersByTime(11_000))
    expect(result.current.phase).toBe('prompt')
    act(() => vi.advanceTimersByTime(10_000))
    expect(result.current.phase).toBe('recorded')
    act(() => vi.advanceTimersByTime(30_000))
    expect(onSilenceRecorded).toHaveBeenCalledTimes(1)
  })

  it('activity clears the prompt and restarts the clock', () => {
    const onSilenceRecorded = vi.fn()
    const { result } = renderHook(() => useSilenceTimer({ seconds: 10, enabled: true, resetKey: 'q1', onSilenceRecorded }))
    act(() => vi.advanceTimersByTime(11_000))
    act(() => result.current.activity())
    expect(result.current.phase).toBe('none')
    act(() => vi.advanceTimersByTime(15_000))
    expect(onSilenceRecorded).not.toHaveBeenCalled()
  })

  it('does not run while disabled (e.g. interviewer speaking)', () => {
    const onSilenceRecorded = vi.fn()
    renderHook(() => useSilenceTimer({ seconds: 5, enabled: false, resetKey: 'q1', onSilenceRecorded }))
    act(() => vi.advanceTimersByTime(60_000))
    expect(onSilenceRecorded).not.toHaveBeenCalled()
  })
})
