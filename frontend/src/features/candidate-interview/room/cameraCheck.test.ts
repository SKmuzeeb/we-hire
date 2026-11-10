import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '@/api/client'
import { CameraJudge, type Detection } from './cameraCheck'
import { useIntegrityReporter } from './useIntegrityReporter'

const me: Detection = { class: 'person', score: 0.9 }
const phone = (score: number): Detection => ({ class: 'cell phone', score })

describe('camera check rules', () => {
  it('flags a phone shown for one second when the detector is confident, and only once per 30 s', () => {
    const j = new CameraJudge()
    expect(j.push([me, phone(0.72)], 0)).toEqual([{ kind: 'phone_detected', detail: 'Phone visible on camera (confidence 72%)' }])
    // Still visible a few seconds later: the same moment, no second photo.
    expect(j.push([me, phone(0.8)], 3_000)).toEqual([])
    expect(j.push([me, phone(0.8)], 31_000)).toHaveLength(1)
  })

  it('needs two of three frames for a less certain phone, so one blurry frame is not a flag', () => {
    const j = new CameraJudge()
    expect(j.push([me, phone(0.45)], 0)).toEqual([])
    expect(j.push([me], 1_000)).toEqual([])
    expect(j.push([me, phone(0.42)], 2_000)).toEqual([{ kind: 'phone_detected', detail: 'Phone visible on camera (confidence 45%)' }])
  })

  it('flags another person in view', () => {
    const j = new CameraJudge()
    expect(j.push([me, { class: 'person', score: 0.65 }], 0)).toEqual([])
    expect(j.push([me, { class: 'person', score: 0.66 }], 1_000)).toEqual([{ kind: 'multiple_people', detail: '2 people visible on camera' }])
    // Two clear people in a single frame are enough.
    expect(new CameraJudge().push([me, { class: 'person', score: 0.8 }], 0)).toHaveLength(1)
  })

  it('flags nobody in front of the camera after 5 seconds, once, until the candidate is back', () => {
    const j = new CameraJudge()
    const empty = (t: number) => j.push([], t)
    for (let s = 0; s < 4; s++) expect(empty(s * 1000)).toEqual([])
    expect(empty(4_000)).toEqual([{ kind: 'candidate_absent', detail: 'No one in front of the camera for 5 s' }])
    expect(empty(5_000)).toEqual([])
    j.push([me], 6_000)
    for (let s = 7; s < 11; s++) expect(empty(s * 1000)).toEqual([])
    expect(empty(11_000)).toHaveLength(1)
  })

  it('does not count time with the camera off or the tab hidden as being away', () => {
    const j = new CameraJudge()
    for (let s = 0; s < 4; s++) j.push([], s * 1000)
    j.pause()
    expect(j.push([], 5_000)).toEqual([])
  })
})

describe('camera check in the interview room', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('checks a frame every second and reports what it finds, with the question on screen', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const integrity = vi.fn(async () => ({ integrityId: 'int_1', snapshot: false }))
    const api = { integrity, uploadSnapshot: vi.fn() } as unknown as ApiClient
    const frames: Detection[][] = [[me], [me, phone(0.9)], [me, { class: 'person', score: 0.85 }]]
    const detector = vi.fn(async () => ({ detect: async () => frames.shift() ?? [me] }))
    const stream = { getVideoTracks: () => [{}], getTracks: () => [] } as unknown as MediaStream
    renderHook(() => useIntegrityReporter({ api, stream, questionId: 'q1', detector }))
    for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
    expect(integrity.mock.calls.map((c) => (c as unknown as [{ kind: string; questionId: string }])[0])).toEqual([
      expect.objectContaining({ kind: 'phone_detected', questionId: 'q1' }),
      expect.objectContaining({ kind: 'multiple_people', questionId: 'q1' }),
    ])
  })

  it('stays quiet while the camera is switched off', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const integrity = vi.fn(async () => ({ integrityId: 'int_1', snapshot: false }))
    const api = { integrity, uploadSnapshot: vi.fn() } as unknown as ApiClient
    const detector = async () => ({ detect: async () => [] })
    const stream = { getVideoTracks: () => [{}], getTracks: () => [] } as unknown as MediaStream
    renderHook(() => useIntegrityReporter({ api, stream, questionId: 'q1', cameraOn: false, detector }))
    for (let i = 0; i < 8; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
    expect(integrity).not.toHaveBeenCalled()
  })
})
